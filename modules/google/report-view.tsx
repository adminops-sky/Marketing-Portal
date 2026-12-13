import 'server-only'

import Form from 'next/form'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Settings2 } from 'lucide-react'
import { Empty } from '@/components/fields'
import { PageHeading } from '@/components/page-heading'
import { Button, buttonVariants } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { formatPortalTime, portalWallTime } from '@/lib/portal-time'
import { sourceAdmins } from '@/modules/workspace/contracts'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import type { requireWorkspace } from '@/modules/workspace/session'
import { googleReportLimit, googleSourceLabels, googleSources, type GoogleDateRange, type GoogleMetric, type GoogleReport, type GoogleReportPeriod, type GoogleReportStatus } from './contracts'
import { ReportDateField } from './report-date-fields'
import { GoogleReportDetails, MetricReading } from './report-details'
import { comparisonRange } from './report-math'
import { asGoogleSource, googlePeakDay, formatGoogleChange, formatGoogleDate, googleMappingLabels, googleMetricLabels, googleMetricUnit, reportPeriod, sourceMetrics } from './report-presentation'
import { GoogleTagReport } from './report-tags'
import { GoogleReportTrend } from './report-trend'
import { getGoogleClients, getGoogleReport, getGoogleReportState } from './server'
import styles from './google.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
type Query = Record<string, string | string[] | undefined>

const tabLabels = { ads: 'Ads', ga4: 'Analytics 4', search_console: 'Search Console', tag_manager: 'Tag Manager' }
const states: Record<GoogleReportStatus, { title: string; detail: string }> = {
  pending: { title: googleMappingLabels.pending, detail: 'Values will appear after Google returns data for a successful sync.' },
  unverified: { title: googleMappingLabels.unverified, detail: 'The saved client resource still needs to be verified with Google.' },
  ready: { title: 'Data available', detail: '' },
  permission: { title: googleMappingLabels.permission, detail: 'Check the Google authorization and access to this client resource.' },
  delayed: { title: googleMappingLabels.delayed, detail: 'Recent data may be delayed. Available saved values appear below.' },
  failed: { title: googleMappingLabels.failed, detail: 'The latest sync failed. Available saved values appear below.' },
  disconnected: { title: googleMappingLabels.disconnected, detail: 'Ask an integration admin to reconnect this source to resume sync.' },
  paused: { title: googleMappingLabels.paused, detail: 'New data will appear after an integration admin resumes this client source.' },
  unavailable: { title: 'Google setup required', detail: 'Configure Google OAuth and authorize this source. Figures appear after the first successful sync.' },
  unmapped: { title: 'Client resource needed', detail: 'Ask an integration admin to map a Google resource to this client.' },
  partial: { title: 'Coverage incomplete', detail: 'Values shown cover the available days. Full-period change is available once both periods are complete.' },
}

function DateWindow({ range }: { range: GoogleDateRange }) {
  return <><time dateTime={range.from}>{formatGoogleDate(range.from)}</time> to <time dateTime={range.to}>{formatGoogleDate(range.to)}</time></>
}

function Coverage({ label, period }: { label: string; period: GoogleReportPeriod }) {
  return <span>{label} <strong>{period.coveredDays}/{period.expectedDays}</strong> days{period.lastCoveredDate &&
    <> through <time dateTime={period.lastCoveredDate}>{formatGoogleDate(period.lastCoveredDate, true)}</time></>}</span>
}

function ReportStatus({ report, settings }: { report: GoogleReport; settings: string | null }) {
  const { status, source, mapping, current, previous } = report
  const state = states[status]
  const detail = settings && status === 'disconnected' ? 'Reconnect this source to resume sync.'
    : settings && status === 'unmapped' ? 'Choose a Google resource for this client.' : state.detail
  return <section className={'panel ' + styles.reportStatus} aria-label="Source and freshness">
    <div className={styles.sourceOverview}>
      <div>
        <div className={styles.reportResource}>
          <h2>{googleSourceLabels[source]}</h2>
          <span className={'badge ' + styles.sourceStatus} data-status={status}>{state.title}</span>
        </div>
        {mapping && <p className={styles.resourceName}><bdi>{mapping.resourceName || mapping.resourceId}</bdi></p>}
      </div>
      {mapping && <dl className={styles.reportMetadata}>
        <div><dt>Last successful sync</dt><dd>{mapping.lastSuccessAt ?
          <time dateTime={mapping.lastSuccessAt}>{formatPortalTime(mapping.lastSuccessAt)}</time> : 'No successful sync yet'}</dd></div>
        {mapping.timezone && <div><dt>Source time zone</dt><dd>{mapping.timezone}</dd></div>}
        {mapping.currency && <div><dt>Currency</dt><dd>{mapping.currency}</dd></div>}
      </dl>}
    </div>
    {detail && <div className={styles.statusDetail}><p>{detail}</p>
      {settings && status !== 'partial' && status !== 'delayed' && <Link href={settings} className="quiet-link">Open source settings</Link>}
    </div>}
    {(current || previous) && <div className={styles.coverage} aria-label="Data coverage">
      {current && <Coverage label="Selected" period={current}/>}
      {previous && <Coverage label="Previous" period={previous}/>}
    </div>}
  </section>
}

function HeadlineMetrics({ report, metrics }: { report: GoogleReport; metrics: readonly GoogleMetric[] }) {
  const currency = report.mapping?.currency ?? null
  const comparable = report.current?.complete === true && report.previous?.complete === true
  return <dl className={styles.metrics} aria-label="Headline metrics">
    {metrics.map(metric => {
      const current = report.current?.totals?.[metric]
      const previous = report.previous?.totals?.[metric]
      return <div className={styles.metric} key={metric}>
        <dt>{googleMetricLabels[metric]}</dt>
        <dd className={styles.metricValue}><MetricReading metric={metric} value={current} currency={currency}/></dd>
        <dd className={styles.metricUnit}>{googleMetricUnit(metric, currency)}</dd>
        <dd className={styles.metricCompare}>Previous <MetricReading metric={metric} value={previous} currency={currency}/></dd>
        {comparable && current != null && previous != null && <dd className={styles.metricChange} aria-label={'Change ' + formatGoogleChange(metric, current, previous)}>
          {formatGoogleChange(metric, current, previous)}
        </dd>}
      </div>
    })}
  </dl>
}

export async function GoogleReports({ ctx, query }: { ctx: Context; query: Query }) {
  const wid = ctx.workspace.id
  const path = workspaceViewPath(wid, 'googleReports')
  const state = await getGoogleReportState(ctx)
  if (state!=='enabled') return <>
    <PageHeading title="Google reports" description="Review performance and tracking for one client at a time."/>
    <section className="panel">
      <Empty title={state==='migration'?'Google reporting needs a database update':state==='error'?'Google reports could not load':'Google reports are disabled'}>
        {state==='error'?'Reload this page to try again.':state==='migration'?'Apply the Google reporting migration to configure client resources.':'Enable reporting in Integrations and connect a client’s Google resources.'}
      </Empty>
      <div className="panel-footer"><Link className="quiet-link" href={workspaceViewPath(wid,'integrations')+'#google'}>Open Google settings</Link></div>
    </section>
  </>
  const clients = await getGoogleClients(ctx)
  const client = typeof query.client === 'string' ? clients.find(client => client.id === query.client) : clients[0]
  if (query.client && !client) notFound()
  const source = asGoogleSource(query.source) ?? 'ads'
  const today = portalWallTime(new Date()).day
  const period = reportPeriod(typeof query.from === 'string' ? query.from : undefined, typeof query.to === 'string' ? query.to : undefined, today)
  const defaults = reportPeriod(undefined, undefined, today)
  const isTagManager = source === 'tag_manager'
  const report = client && (!period.invalid || isTagManager)
    ? await getGoogleReport(ctx, { clientId: client.id, source, ...(isTagManager ? defaults : period) }).catch(() => undefined)
    : undefined
  if (report === null) notFound()
  const settingsQuery = new URLSearchParams({ googleSource: source })
  if (client) settingsQuery.set('googleClient', client.id)
  const settings = sourceAdmins.includes(ctx.role) && ctx.sectionLevels.integrations === 'full'
    ? `${workspaceViewPath(wid, 'integrations')}?${settingsQuery.toString()}#google` : null
  const metrics = !isTagManager ? sourceMetrics[source] : null
  const peak = report?.current && googlePeakDay(report.source,report.current)
  const hasTotals = metrics?.some(metric => report?.current?.totals?.[metric] != null || report?.previous?.totals?.[metric] != null)
  const viewKey = [client?.id, source, period.from, period.to].join(':')

  return <div className={styles.report}>
    <PageHeading title="Google reports" description="Review performance and tracking for one client at a time."
      action={settings && <Link className={buttonVariants({ variant: 'outline', size: 'lg' })} href={settings}>
        <Settings2 size={16} aria-hidden="true"/> Manage Google sources
      </Link>}/>
    {!client ? <section className="panel"><Empty title="No client accounts available">
      Google reports follow access to client accounts in this workspace.
    </Empty></section> : <>
      <section className={'panel ' + styles.filters} aria-label="Google report filters">
        <nav className={styles.sourceTabs+' portal-scroll'} aria-label="Google report source">
          {googleSources.map(item => <Link key={item} prefetch={false} aria-current={item === source ? 'page' : undefined}
            href={path + '?' + new URLSearchParams({ client: client.id, source: item,
              from: period.invalid ? defaults.from : period.from, to: period.invalid ? defaults.to : period.to }).toString()}>
            {tabLabels[item]}
          </Link>)}
        </nav>
        <Form className={styles.reportFilters} action={path} prefetch={false} scroll={false} data-dates={!isTagManager} key={viewKey}>
          <input type="hidden" name="source" value={source}/>
          <FormSelect label="Client" name="client" defaultValue={client.id}
            options={clients.map(item => ({ value: item.id, label: item.name }))}/>
          {!isTagManager ? <>
            <ReportDateField label="From" name="from" initialDate={period.from} today={today}/>
            <ReportDateField label="To" name="to" initialDate={period.to} today={today}/>
          </> : <><input type="hidden" name="from" value={period.invalid ? defaults.from : period.from}/>
            <input type="hidden" name="to" value={period.invalid ? defaults.to : period.to}/></>}
          <Button type="submit" size="lg">Apply filters</Button>
        </Form>
        {period.invalid && !isTagManager ? <p className={styles.comparison} role="alert">Choose valid dates in order, up to {googleReportLimit} days through today.</p>
          : !isTagManager && <p className={styles.comparison}>Previous period <strong><DateWindow range={comparisonRange(period)}/></strong></p>}
      </section>
      {report && <>
        <ReportStatus report={report} settings={settings}/>
        {report.current && metrics && <>
          {hasTotals && <HeadlineMetrics report={report} metrics={metrics}/>}
          {peak && <p className={styles.comparison}>{peak}</p>}
          <GoogleReportTrend key={viewKey} current={report.current} previous={report.previous} metrics={metrics} currency={report.mapping?.currency ?? null}
            awaitingData={report.current.coveredDays === 0 && !report.previous?.coveredDays && !report.mapping?.lastSuccessAt}/>
          {(report.current.coveredDays > 0 || report.rows.length > 0) && <GoogleReportDetails key={viewKey + ':rows'} report={report} metrics={metrics}/>}
        </>}
        {report.tagComparison && <GoogleTagReport comparison={report.tagComparison}/>}
        {isTagManager && !report.tagComparison && report.mapping && <section className="panel">
          <Empty title="No published versions captured">Published container versions appear here after a successful sync.</Empty>
        </section>}
      </>}
      {!report && (!period.invalid || isTagManager) && <section className="panel"><Empty title="Report unavailable">Reload the report to try again.</Empty></section>}
    </>}
  </div>
}
