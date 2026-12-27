import 'server-only'

import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Suspense, type ReactNode } from 'react'
import { Download, Settings2 } from 'lucide-react'
import { Empty } from '@/components/fields'
import { FilterForm } from '@/components/filter-form'
import { PageHeading } from '@/components/page-heading'
import { PendingLink } from '@/components/pending-link'
import { Button, buttonVariants } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { formatPortalTime, portalWallTime } from '@/lib/portal-time'
import { sourceAdmins } from '@/modules/workspace/contracts'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import type { requireWorkspace } from '@/modules/workspace/session'
import { googleReportLimit, googleSourceLabels, googleSources, type GoogleDateRange, type GoogleMetric, type GoogleReport, type GoogleReportPeriod, type GoogleReportStatus } from './contracts'
import { ReportDateField } from './report-date-fields'
import { addGoogleDays, comparisonRange } from './report-math'
import { asGoogleSource, googlePeakDay, formatGoogleDate, googleMappingLabels, reportPeriod, sourceMetrics } from './report-presentation'
import { googleInsights, metricNotes } from './insights'
import { GoogleReportDetails, GoogleReportTrend } from './report-charts'
import { getDefaultGoogleClientId, getGoogleClients, getGoogleMappings, getGoogleReportState, getSavedGoogleReport } from './server'
import styles from './google.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
type Query = Record<string, string | string[] | undefined>

const tabLabels = { ads: 'Ads', ga4: 'Analytics 4', search_console: 'Search Console' }
const states: Record<GoogleReportStatus, { title: string; detail: string }> = {
  pending: { title: googleMappingLabels.pending, detail: 'Values will appear after Google returns data for a successful sync.' },
  unverified: { title: googleMappingLabels.unverified, detail: 'The saved client resource still needs to be verified with Google.' },
  ready: { title: 'Data available', detail: '' },
  permission: { title: googleMappingLabels.permission, detail: 'Check the Google authorization and access to this client resource.' },
  delayed: { title: googleMappingLabels.delayed, detail: 'Recent data may be delayed. Available saved values appear below.' },
  failed: { title: googleMappingLabels.failed, detail: 'The latest sync failed. Available saved values appear below.' },
  disconnected: { title: googleMappingLabels.disconnected, detail: 'Ask an integration admin to reconnect this source to resume sync.' },
  paused: { title: googleMappingLabels.paused, detail: 'An integration admin can resume sync.' },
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

function ReportStatus({ report, settings, updating }: { report: GoogleReport; settings: string | null; updating: boolean }) {
  const { status, source, mapping, current } = report
  const state = states[status]
  const detail = settings && status === 'disconnected' ? 'Reconnect this source to resume sync.'
    : settings && status === 'unmapped' ? 'Choose a Google resource for this client.' : state.detail
  return <section className={styles.reportStatus} aria-label="Source and freshness">
    <div className={styles.reportResource}>
      <h2>{googleSourceLabels[source]}</h2>
      <span className={'badge ' + styles.sourceStatus} data-status={status}>{state.title}</span>
      {mapping && <bdi className={styles.resourceName}>{mapping.resourceName || mapping.resourceId}</bdi>}
      {settings && <Link prefetch={false} href={settings} className="quiet-link ms-auto" aria-label="Manage Google sources">
        <Settings2 size={16} aria-hidden="true"/> Sources
      </Link>}
    </div>
    {mapping?.diagnostic && settings && <p className={styles.statusDetail}>{mapping.diagnostic}</p>}
    {detail && <p className={styles.statusDetail}>{detail}</p>}
    {updating && <p className={styles.statusDetail} role="status">Saved values. Getting the exact totals from Google…</p>}
    {current && !current.complete && <p className={styles.resourceName}><Coverage label="Selected" period={current}/></p>}
  </section>
}

async function Latest({ report, children }: { report: Promise<GoogleReport>; children: (report: GoogleReport) => ReactNode }) {
  return children(await report)
}

export async function GoogleReports({ ctx, query }: { ctx: Context; query: Query }) {
  const wid = ctx.workspace.id
  const path = workspaceViewPath(wid, 'googleReports')
  const state = await getGoogleReportState(ctx)
  if (state!=='enabled') return <>
    <PageHeading title="Google reports" description="Compare performance for one client resource at a time."/>
    <section className="panel">
      <Empty title={state==='migration'?'Google reporting needs a database update':state==='error'?'Google reports could not load':'Google reports are disabled'}>
        {state==='error'?'Reload this page to try again.':state==='migration'?'Apply the Google reporting migration to configure client resources.':'Enable reporting in Integrations and connect a client’s Google resources.'}
      </Empty>
      <div className="panel-footer"><Link className="quiet-link" href={workspaceViewPath(wid,'integrations')+'#google'}>Open Google settings</Link></div>
    </section>
  </>
  const requestedSource = asGoogleSource(query.source)
  const retired = Boolean(query.source && !requestedSource)
  const source = requestedSource ?? 'ads'
  const mappingId = !retired && typeof query.mapping === 'string' ? query.mapping : undefined
  const [clients, defaultId] = await Promise.all([
    getGoogleClients(ctx),
    query.client === undefined ? getDefaultGoogleClientId(ctx, source, mappingId) : null,
  ])
  // A visible mapping cannot add a client to the authorized, non-archived list.
  const client = query.client === undefined
    ? clients.find(item => item.id === defaultId) ?? clients[0]
    : clients.find(item => item.id === query.client)
  if (query.client !== undefined && !client) notFound()
  const mappings = client ? await getGoogleMappings(ctx,client.id,source).catch(()=>null) : []
  const requested = !query.mappingClient || query.mappingClient === client?.id ? mappingId : undefined
  const mapping = requested ? mappings?.find(item=>item.id===requested) : mappings?.[0]
  if (requested && mappings && !mapping) notFound()
  const now = new Date()
  const today = portalWallTime(now).day
  const sourceDate = new Intl.DateTimeFormat('sv-SE', {timeZone:mapping?.timezone ?? (source==='search_console'?'America/Los_Angeles':'Africa/Cairo')}).format(now)
  const defaults = reportPeriod(undefined, undefined, source==='search_console' ? addGoogleDays(sourceDate,-2) : sourceDate)
  const period = reportPeriod(typeof query.from === 'string' ? query.from : defaults.from,
    typeof query.to === 'string' ? query.to : defaults.to, today)
  const saved = client && mappings && !period.invalid
    ? await getSavedGoogleReport(ctx, { clientId: client.id, source, mappingId:mapping?.id, ...period }).catch(() => undefined)
    : undefined
  if (saved === null) notFound()
  const report = saved?.report, live = saved?.live?.()
  const settingsQuery = new URLSearchParams({ googleSource: source })
  if (client) settingsQuery.set('googleClient', client.id)
  if (mapping) settingsQuery.set('googleMapping',mapping.id)
  const settings = sourceAdmins.includes(ctx.role) && ctx.sectionLevels.integrations === 'full'
    ? `${workspaceViewPath(wid, 'integrations')}?${settingsQuery.toString()}#google` : null
  const metrics = sourceMetrics[source]
  const trends: GoogleMetric[] = source==='ads' ? [...metrics,'dailyBudget'] : metrics
  const hasTotals = metrics?.some(metric => report?.current?.totals?.[metric] != null || report?.previous?.totals?.[metric] != null)
  const viewKey = [client?.id, source, mapping?.id, period.from, period.to].join(':')
  // The saved numbers show at once. Google's own totals take their place when they arrive.
  const show = (part: (report: GoogleReport, updating: boolean) => ReactNode) => report && (live
    ? <Suspense key={viewKey} fallback={part(report, true)}><Latest report={live}>{latest => part(latest, false)}</Latest></Suspense>
    : part(report, false))

  return <div className={styles.report}>
    <PageHeading title="Google reports" description="Compare current and previous periods."
      action={!report ? settings && <Link className={buttonVariants({ variant: 'outline', size: 'lg' })} href={settings}>
        <Settings2 size={16} aria-hidden="true"/> Manage Google sources
      </Link> : ctx.sectionLevels.accounts==='full' && client && mapping && report.current && hasTotals && <a className={buttonVariants({variant:'outline',size:'lg'})}
        href={'/api/google/export?'+new URLSearchParams({workspace:wid,client:client.id,mapping:mapping.id,source,from:period.from,to:period.to})}>
        <Download aria-hidden="true"/>Export CSV
      </a>}/>
    {!client ? <section className="panel"><Empty title="No client accounts available">
      Google reports follow access to client accounts in this workspace.
    </Empty></section> : <>
      {retired && <p role="status">That report is no longer available. Choose an active Google source.</p>}
      <section className={'panel ' + styles.filters} aria-label="Google report filters">
        <nav className={styles.sourceTabs+' portal-scroll'} aria-label="Google report source">
          {googleSources.map(item => <PendingLink key={item} prefetch={false} aria-current={item === source ? 'page' : undefined}
            href={path + '?' + new URLSearchParams({ ...(query.client !== undefined ? { client: client.id } : {}), source: item,
              ...(query.from && query.to && !period.invalid ? {from:period.from,to:period.to} : {}) }).toString()}>
            {tabLabels[item]}
          </PendingLink>)}
        </nav>
        <FilterForm key={viewKey} className={styles.reportFilters} action={path} scroll={false} data-multiple={mappings && mappings.length>1 || undefined}>
          <input type="hidden" name="source" value={source}/>
          <FormSelect label="Client" name="client" defaultValue={client.id}
            options={clients.map(item => ({ value: item.id, label: item.name }))}/>
          {mappings && mappings.length>1 && <>
            <input type="hidden" name="mappingClient" value={client.id}/>
            <FormSelect label="Resource" name="mapping" defaultValue={mapping?.id}
              options={mappings.map(item=>({value:item.id,label:item.resourceName,detail:item.resourceId}))}/>
          </>}
          <ReportDateField label="From" name="from" initialDate={period.from} today={today}/>
          <ReportDateField label="To" name="to" initialDate={period.to} today={today}/>
          <Button type="submit" size="lg">Apply filters</Button>
          {period.invalid ? <p className={styles.comparison} role="alert">Choose valid dates in order, up to {googleReportLimit} days through today.</p>
            : <p className={styles.comparison}>Previous period <strong><DateWindow range={comparisonRange(period)}/></strong></p>}
        </FilterForm>
        {show((report, updating) => <ReportStatus report={report} settings={settings} updating={updating}/>)}
      </section>
      {show(report => {
        if (!report.current) return null
        const insights = googleInsights(report)
        const peak = googlePeakDay(report.source,report.current)
        return <>
          <GoogleReportTrend key={viewKey} source={source} hasTotals={hasTotals} current={report.current} previous={report.previous} metrics={trends} currency={report.mapping?.currency ?? null}
            awaitingData={report.current.coveredDays === 0 && !report.previous?.coveredDays && !report.mapping?.lastSuccessAt}/>
          {(insights.length>0 || peak) && <section className={'panel '+styles.findings} aria-labelledby="google-findings">
            <h2 id="google-findings">What stands out</h2>
            <ul>
              {insights.map(text=><li key={text} dir="auto">{text}</li>)}
              {peak && <li>{peak}</li>}
            </ul>
          </section>}
          {(report.current.coveredDays > 0 || report.rows.length > 0) && <GoogleReportDetails key={viewKey + ':rows'} rows={report.rows} source={source}
            detailLimited={report.detailLimited} currency={report.mapping?.currency ?? null}
            canCompare={!!(report.current.complete && report.previous?.complete)} metrics={metrics}/>}
        </>
      })}
      {report && mapping && <footer className="panel">
        <dl className={styles.reportMetadata} aria-label="Source details">
        <div><dt>Last successful sync</dt><dd>{mapping.lastSuccessAt ?
          <time dateTime={mapping.lastSuccessAt}>{formatPortalTime(mapping.lastSuccessAt)}</time> : 'No successful sync yet'}</dd></div>
        {mapping.timezone && <div><dt>Source time zone</dt><dd>{mapping.timezone}</dd></div>}
        {mapping.currency && <div><dt>Currency</dt><dd>{mapping.currency}</dd></div>}
        </dl>
        {(report.current || report.previous) && <div className={styles.coverage}>
          {report.current && <Coverage label="Selected" period={report.current}/>}
          {report.previous && <Coverage label="Previous" period={report.previous}/>}
        </div>}
        {report.current && <p className={styles.about}>{metricNotes[source]}</p>}
      </footer>}
      {!report && !period.invalid && <section className="panel"><Empty title="Report unavailable">Reload the report to try again.</Empty></section>}
    </>}
  </div>
}
