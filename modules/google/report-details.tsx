'use client'

import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from 'recharts'
import { ArrowDown, ArrowDownUp, ArrowUp, ChevronRight } from 'lucide-react'
import { Empty } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'
import { FormSelect } from '@/components/ui/filter-select'
import { DetailSheet } from '@/modules/workspace/detail-sheet'
import { googleSourceLabels, type GoogleDimension, type GoogleMetric, type GoogleReport, type GoogleReportRow } from './contracts'
import { compareReportNumbers, formatGoogleMetric, googleMetricLabels } from './report-presentation'
import styles from './google.module.css'

const dimensions: Record<string, string> = {
  customer: 'Customer', campaign: 'Campaign', ad_group: 'Ad group', adGroup: 'Ad group',
  channel: 'Channel', sessionDefaultChannelGroup: 'Channel', sessionCampaignName: 'Campaign',
  landing_page: 'Landing page', landingPage: 'Landing page', landingPagePlusQueryString: 'Landing page',
  sourceMedium:'Source / medium', searchTerm:'Search term', query: 'Search query', page: 'Page', country: 'Country', device: 'Device',
}
const pageSize = 25
const charted = 8
const groupKey = (row: GoogleReportRow) => row.grain === 'detail'
  ? row.dimensions.map(dimension => dimension.key).join('/') : row.grain
const groupLabel = (value:string) => value.split('/').map(dimensionName).join(' · ')

type Order = { key: GoogleMetric | 'dimension'; direction: 'asc' | 'desc' }

export function MetricReading({ metric, value, currency }: { metric: GoogleMetric; value?: number | null; currency: string | null }) {
  return value == null ? <><span aria-hidden="true">—</span><span className="sr-only">Unavailable</span></> : formatGoogleMetric(metric, value, currency)
}

const dimensionName = (key: string) => Object.hasOwn(dimensions, key) ? dimensions[key] : key.replaceAll('_', ' ')
const lastDimension = (row: GoogleReportRow) => row.dimensions.at(-1)

function DimensionTrail({ values }: { values: GoogleDimension[] }) {
  return <dl className={styles.dimensionTrail}>
    {values.map(({ key, label, id }) => <div key={key}><dt>{dimensionName(key)}</dt><dd>{label}{label !== id && <small>{id}</small>}</dd></div>)}
  </dl>
}

export function GoogleReportDetails({ rows, source, detailLimited, metrics, currency, canCompare }:
  Pick<GoogleReport,'rows'|'source'|'detailLimited'> & {
    metrics: readonly GoogleMetric[]; currency:string|null; canCompare:boolean
  }) {
  const [grain, setGrain] = useState(rows.some(row => row.grain === 'campaign') ? 'campaign' : rows[0] ? groupKey(rows[0]) : 'detail')
  const [order, setOrder] = useState<Order>({ key: metrics[0] ?? 'dimension', direction: 'desc' })
  const [page, setPage] = useState(1)
  const sourceLabel = googleSourceLabels[source]
  const displayedRows = rows.filter(row => groupKey(row) === grain)
  const dimensionKeys = [...new Set(displayedRows.flatMap(row => row.dimensions.map(dimension => dimension.key)))].filter(key => key !== 'customer')
  const primaryKey = dimensionKeys[0] ?? 'customer'
  const label = (row: GoogleReportRow) => row.dimensions.find(dimension => dimension.key === primaryKey)?.label ?? lastDimension(row)?.label ?? 'Unnamed resource'
  const sortableRows = [...displayedRows].sort((a, b) => {
    if (order.key === 'dimension') {
      const difference = label(a).localeCompare(label(b))
      return order.direction === 'asc' ? difference : -difference
    }
    return compareReportNumbers(a.metrics[order.key], b.metrics[order.key], order.direction) || label(a).localeCompare(label(b))
  })
  const sort = (key: Order['key']) => {
    setOrder(current => ({ key, direction: current.key === key && current.direction === 'desc' ? 'asc' : key === 'dimension' && current.key !== key ? 'asc' : 'desc' }))
    setPage(1)
  }
  // A lower position is better, so its bars would read backwards.
  const measure = order.key === 'dimension' || order.key === 'position' ? metrics[0] : order.key
  const bars = displayedRows.flatMap(row => row.metrics[measure] ? [{ id:row.id, label:label(row), value:row.metrics[measure] }] : [])
    .sort((a, b) => b.value - a.value).slice(0, charted)
  const pageRows = sortableRows.slice((page - 1) * pageSize, page * pageSize)
  const pages = Math.ceil(sortableRows.length / pageSize)
  const availableGrains = [...new Set(rows.map(groupKey))]

  function heading(key: Order['key'], title: string) {
    const active = key === order.key
    const Icon = active ? (order.direction === 'asc' ? ArrowUp : ArrowDown) : ArrowDownUp
    return <th key={key} scope="col" aria-sort={active ? (order.direction === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button className={styles.sortButton} type="button" onClick={() => sort(key)}>{title}<Icon size={13} aria-hidden="true"/></button>
    </th>
  }

  return <section className="panel" aria-labelledby="google-breakdown-heading">
    <header className={'panel-header ' + styles.sectionHeader}>
      <div><h2 id="google-breakdown-heading">Source breakdown</h2>
        <p>{source === 'search_console' ? 'Search Console omits some queries from its detail rows. Site totals appear above.' : 'Open a row to inspect its dimensions and values for the selected period.'}</p>
      </div>
      {availableGrains.length > 1 && <FormSelect label="Breakdown level" value={grain} className={styles.sectionSelect}
        options={availableGrains.map(value => ({ value, label: groupLabel(value) }))}
        onValueChange={value => {
          const selection = availableGrains.find(grain => grain === value)
          if (selection) { setGrain(selection); setPage(1) }
        }}/>}
    </header>
    {!pageRows.length ? <Empty title="No breakdown rows">Rows appear when Google returns detail for this period.</Empty> : <>
      {detailLimited && <p className={styles.detailNotice}>The table shows a limited set of source rows. Narrow the dates to inspect more detail.</p>}
      {bars.length > 1 && <figure className={styles.ranking}>
        <figcaption>Highest {googleMetricLabels[measure].toLowerCase()} by {dimensionName(primaryKey).toLowerCase()}</figcaption>
        <ChartContainer config={{ value:{ label:googleMetricLabels[measure], color:'var(--primary)' } }} className="aspect-auto w-full"
          style={{ height:bars.length*36+8 }} aria-label={googleMetricLabels[measure] + ' by ' + dimensionName(primaryKey).toLowerCase()}>
          <BarChart data={bars} layout="vertical" accessibilityLayer margin={{ top:0, right:88, bottom:0, left:0 }}>
            <CartesianGrid horizontal={false} stroke="var(--line)"/>
            <XAxis type="number" hide domain={[0, 'dataMax']}/>
            <YAxis type="category" dataKey="id" width={116} tickLine={false} axisLine={false} interval={0}
              tickFormatter={(id:string) => { const text = bars.find(bar => bar.id === id)?.label ?? ''; return text.length > 17 ? text.slice(0, 16) + '…' : text }}/>
            <ChartTooltip cursor={{ fill:'var(--muted)' }} isAnimationActive={false} content={<ChartTooltipContent
              labelFormatter={(_, items) => items[0]?.payload?.label} formatter={value => formatGoogleMetric(measure, Number(value), currency)}/>}/>
            <Bar dataKey="value" fill="var(--color-value)" maxBarSize={18} radius={[0, 4, 4, 0]} isAnimationActive={false}>
              <LabelList dataKey="value" position="right" className="fill-foreground tabular-nums" formatter={value => formatGoogleMetric(measure, Number(value), currency)}/>
            </Bar>
          </BarChart>
        </ChartContainer>
      </figure>}
      <div className={styles.tableScroll} role="region" aria-label={sourceLabel + ' detail table'} tabIndex={0}>
        <table className={styles.detailTable}>
          <caption className="sr-only">{sourceLabel} breakdown for the selected period</caption>
          <thead><tr>{heading('dimension', dimensionName(primaryKey))}
            {dimensionKeys.slice(1).map(key => <th key={key} scope="col">{dimensionName(key)}</th>)}
            {metrics.map(metric => heading(metric, googleMetricLabels[metric]))}
          </tr></thead>
          <tbody>{pageRows.map(row => <tr key={row.id}>
            <th scope="row"><DetailSheet label={<>{label(row)} <ChevronRight aria-hidden="true"/></>} triggerVariant="ghost" triggerSize="default"
              accessibleLabel={'Inspect ' + label(row)} title={label(row)} description={sourceLabel + ' source breakdown'}>
              <DimensionTrail values={row.dimensions}/>
              {row.previous && canCompare && <p>Selected period compared with previous</p>}
              <dl className={styles.rowMetrics}>
                {metrics.map(metric => <div key={metric}><dt>{googleMetricLabels[metric]}</dt><dd><MetricReading metric={metric} value={row.metrics[metric]} currency={currency}/>
                  {row.previous && canCompare &&
                    <> vs <MetricReading metric={metric} value={row.previous[metric]} currency={currency}/></>}</dd></div>)}
              </dl>
              {row.grain === 'campaign' && <CampaignAdGroups rows={rows} campaign={row} currency={currency}/>}
            </DetailSheet></th>
            {dimensionKeys.slice(1).map(key => <td key={key}>{row.dimensions.find(dimension => dimension.key === key)?.label ?? 'Unavailable'}</td>)}
            {metrics.map(metric => <td className={styles.numeric} key={metric}><MetricReading metric={metric} value={row.metrics[metric]} currency={currency}/></td>)}
          </tr>)}</tbody>
        </table>
      </div>
      {pages > 1 && <div className={styles.pages}>
        <span aria-live="polite">Rows {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, displayedRows.length)} of {displayedRows.length}</span>
        <Button type="button" variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
        <Button type="button" variant="outline" disabled={page === pages} onClick={() => setPage(page + 1)}>Next</Button>
      </div>}
    </>}
  </section>
}

function CampaignAdGroups({ rows, campaign, currency }: { rows: GoogleReportRow[]; campaign: GoogleReportRow; currency: string | null }) {
  const campaignId = campaign.dimensions.find(item => item.key === 'campaign')?.id
  if (!campaignId) return null
  const adGroups = rows.filter(row => row.grain === 'ad_group' && row.dimensions.some(item => item.key === 'campaign' && item.id === campaignId))
  return <section className={styles.campaignGroups}>
    <h3>Ad groups</h3>
    {adGroups.length ? <dl className={styles.rowMetrics}>{adGroups.map(row => <div key={row.id}>
      <dt>{lastDimension(row)?.label ?? 'Ad group'}</dt>
      <dd><MetricReading metric="spend" value={row.metrics.spend} currency={currency}/></dd>
    </div>)}</dl> : <p>No ad group detail for this campaign is available in the selected period.</p>}
  </section>
}
