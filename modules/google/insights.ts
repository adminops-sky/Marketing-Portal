import type { GoogleReport, GoogleReportRow, GoogleSource } from './contracts.ts'
import { formatGoogleMetric } from './report-presentation.ts'

export const metricNotes: Record<GoogleSource,string> = {
  ads: 'CPC divides spend by clicks. CPM uses 1,000 impressions. CPA divides spend by conversions. Conversion rate uses ad interactions. ROAS divides reported conversion value by spend. Verify tracking and attribution settings in Ads. Recent conversions can arrive later. The budget trend counts shared daily budgets of the returned campaigns once, as they stood when Google was asked for that day, which can be days later. Search terms exclude some traffic.',
  ga4: 'Users are distinct across the exact range. Missing user counts need a complete, unrestricted Analytics response. Engagement rate is the share of engaged sessions. Engagement time measures foreground activity in seconds. Session key event rate measures sessions with a key event. Revenue requires observed monetary activity.',
  search_console: 'Web search only, using final data in Pacific time. Click-through rate divides clicks by impressions. Position is weighted by impressions. Query privacy, top-row limits and page aggregation can make breakdowns differ from site totals. Search clicks and Analytics sessions measure different events.',
}

function byChange(rows:GoogleReportRow[], key:string, metric:'clicks'|'engagementRate') {
  return rows.flatMap(row=>{
    const now = row.metrics[metric]
    const before = row.previous?.[metric]
    const dimension = row.dimensions[0]
    if (row.dimensions.length !== 1 || dimension?.key !== key || now == null || before == null || now === before) return []
    if (metric==='engagementRate' && now.toFixed(1)===before.toFixed(1)) return []
    return [{name:dimension.label, now, before, delta:now-before}]
  }).sort((a,b)=>b.delta-a.delta)
}

export function googleInsights(report:GoogleReport): string[] {
  const {source,current,previous,rows,detailLimited} = report
  if (!current?.complete || !previous?.complete) return []
  const findings:string[] = []
  const metric = source === 'ga4' ? 'sessions' : 'clicks'
  const now = current.totals?.[metric]
  const prior = previous.totals?.[metric]
  if (now != null && prior != null && now < prior) {
    findings.push(`Review the traffic decline. Google reported ${now} ${metric}, down from ${prior}.`)
  }
  if (detailLimited) return findings
  if (source === 'ads') {
    const campaign = rows.filter(row=>row.grain==='campaign' && (row.metrics.spend ?? 0)>0 && row.metrics.conversions===0)
      .sort((a,b)=>Number(b.metrics.spend)-Number(a.metrics.spend))[0]
    if (campaign?.metrics.spend && campaign.dimensions[0]?.label) {
      findings.push(`Check conversion tracking for ${campaign.dimensions[0]?.label}. It had the highest spend among campaigns with no reported conversions at ${formatGoogleMetric('spend',campaign.metrics.spend,report.mapping?.currency ?? null)}.`)
    }
  } else if (source === 'ga4') {
    const change = byChange(rows,'landingPage','engagementRate').sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta))[0]
    if (change) findings.push(`Review ${change.name}. Its engagement rate changed from ${change.before.toFixed(1)}% to ${change.now.toFixed(1)}%.`)
  } else {
    const baseline = current.totals?.ctr
    const query = rows.filter(row => row.dimensions.length===1 && row.dimensions[0]?.key==='query'
      && (row.metrics.impressions ?? 0)>=100 && baseline != null && row.metrics.ctr != null && row.metrics.ctr<baseline)
      .sort((a,b)=>Number(b.metrics.impressions)-Number(a.metrics.impressions))[0]
    if (query && baseline != null) findings.push(`Review the search snippet for “${query.dimensions[0].label}”. It received ${query.metrics.impressions} impressions with ${query.metrics.ctr?.toFixed(2)}% CTR, below the site’s ${baseline.toFixed(2)}%.`)
    for (const key of ['query','page']) {
      const changes = byChange(rows,key,'clicks')
      for (const change of [changes.find(item=>item.delta>0),changes.findLast(item=>item.delta<0)]) {
        if (change) findings.push(`The ${key} “${change.name}” ${change.delta>0?'gained':'lost'} ${Math.abs(change.delta)} clicks, from ${change.before} to ${change.now}.`)
      }
    }
  }
  return findings
}
