'use client'

import { usePathname, useSearchParams } from 'next/navigation'
import { Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from 'recharts'
import { ChevronRight } from 'lucide-react'
import { DataTable, TablePanel, type Column } from '@/components/data-table'
import type { PageLink } from '@/components/pagination'
import { Empty } from '@/components/fields'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'
import { FormSelect } from '@/components/ui/filter-select'
import { slicePage } from '@/lib/page-size'
import { tableState } from '@/lib/table-state'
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
const charted = 8
const groupKey = (row: GoogleReportRow) => row.grain === 'detail'
  ? row.dimensions.map(dimension => dimension.key).join('/') : row.grain
const groupLabel = (value:string) => value.split('/').map(dimensionName).join(' · ')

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
  const query = Object.fromEntries(useSearchParams())
  const availableGrains = [...new Set(rows.map(groupKey))]
  const grain = availableGrains.find(value => value === query.level) ?? (availableGrains.includes('campaign') ? 'campaign' : availableGrains[0])
  const table = tableState(usePathname(), query, { prefix:'row', sorts:['dimension',...metrics], sort:metrics[0] ? '-'+metrics[0] : 'dimension',
    keep:Object.fromEntries(Object.entries(query).filter(([name]) => !name.startsWith('row'))) })
  const [key, direction] = table.sort.startsWith('-') ? [table.sort.slice(1), 'desc' as const] : [table.sort, 'asc' as const]
  const ordered = metrics.find(metric => metric === key)
  const sourceLabel = googleSourceLabels[source]
  const displayedRows = rows.filter(row => groupKey(row) === grain)
  const dimensionKeys = [...new Set(displayedRows.flatMap(row => row.dimensions.map(dimension => dimension.key)))].filter(key => key !== 'customer')
  const primaryKey = dimensionKeys[0] ?? 'customer'
  const label = (row: GoogleReportRow) => row.dimensions.find(dimension => dimension.key === primaryKey)?.label ?? lastDimension(row)?.label ?? 'Unnamed resource'
  const sortedRows = displayedRows.toSorted((a, b) => {
    const names = label(a).localeCompare(label(b))
    return ordered ? compareReportNumbers(a.metrics[ordered], b.metrics[ordered], direction) || names : direction === 'asc' ? names : -names
  })
  // A lower position is better, so its bars would read backwards.
  const measure = !ordered || ordered === 'position' ? metrics[0] : ordered
  const bars = displayedRows.flatMap(row => row.metrics[measure] ? [{ id:row.id, label:label(row), value:row.metrics[measure] }] : [])
    .sort((a, b) => b.value - a.value).slice(0, charted)
  const { rows:pageRows, page } = slicePage(sortedRows, table.page, table.size)
  const columns: Column<GoogleReportRow>[] = [
    { label:dimensionName(primaryKey), sort:'dimension', cell:row => <DetailSheet label={<>{label(row)} <ChevronRight aria-hidden="true"/></>} triggerVariant="ghost" triggerSize="default"
      accessibleLabel={'Inspect ' + label(row)} title={label(row)} description={sourceLabel + ' source breakdown'}>
      <DimensionTrail values={row.dimensions}/>
      {row.previous && canCompare && <p>Selected period compared with previous</p>}
      <dl className={styles.rowMetrics}>
        {metrics.map(metric => <div key={metric}><dt>{googleMetricLabels[metric]}</dt><dd><MetricReading metric={metric} value={row.metrics[metric]} currency={currency}/>
          {row.previous && canCompare &&
            <> vs <MetricReading metric={metric} value={row.previous[metric]} currency={currency}/></>}</dd></div>)}
      </dl>
      {row.grain === 'campaign' && <CampaignAdGroups rows={rows} campaign={row} currency={currency}/>}
    </DetailSheet> },
    ...dimensionKeys.slice(1).map((key): Column<GoogleReportRow> => ({ label:dimensionName(key),
      cell:row => row.dimensions.find(dimension => dimension.key === key)?.label ?? 'Unavailable' })),
    ...metrics.map((metric): Column<GoogleReportRow> => ({ label:googleMetricLabels[metric], sort:metric,
      cell:row => <MetricReading metric={metric} value={row.metrics[metric]} currency={currency}/> })),
  ]

  return <TablePanel label="Source breakdown">
    <header className={'panel-header ' + styles.sectionHeader}>
      <div><h2>Source breakdown</h2>
        <p>{source === 'search_console' ? 'Search Console omits some queries from its detail rows. Site totals appear above.' : 'Open a row to inspect its dimensions and values for the selected period.'}</p>
      </div>
      {availableGrains.length > 1 && <FormSelect label="Breakdown level" value={grain} className={styles.sectionSelect}
        options={availableGrains.map(value => ({ value, label: groupLabel(value) }))}
        onValueChange={value => showInPlace(table.path + '?' + new URLSearchParams({ ...table.kept, level:value }))}/>}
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
      <DataTable label={sourceLabel + ' breakdown'} table={{ ...table, page }} columns={columns} rows={pageRows} total={sortedRows.length} linkComponent={InPlaceLink}/>
    </>}
  </TablePanel>
}

// The browser already holds every row, so a new page or order changes the address without asking Google again.
const showInPlace = (href: string) => window.history.pushState(null, '', href)
const InPlaceLink: PageLink = ({ href, className, children, 'data-keep':keep, 'aria-current':current }) =>
  <a href={href} className={className} data-keep={keep} aria-current={current} onClick={event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    showInPlace(href)
  }}>{children}</a>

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
