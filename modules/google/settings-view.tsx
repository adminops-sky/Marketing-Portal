import { FilterForm } from '@/components/filter-form'
import { ConfirmAction } from '@/modules/workspace/record-controls'
import 'server-only'

import Link from 'next/link'
import { ChartLine } from 'lucide-react'
import { Empty } from '@/components/fields'
import { Submit } from '@/components/submit'
import { Button, buttonVariants } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { LoadFailure } from '@/components/load-failure'
import { formatPortalTime } from '@/lib/portal-time'
import { IntegrationRow } from '@/modules/integrations/integration-row'
import { SetupSheet } from '@/modules/integrations/setup-sheet'
import { googleStanding, googleStuck } from '@/modules/integrations/standing'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import type { requireWorkspace } from '@/modules/workspace/session'
import { googleSourceLabels, type GoogleSource } from './contracts'
import { asGoogleSource, googleMappingLabels } from './report-presentation'
import { editGoogleMapping, updateGoogleIntegration } from './settings-actions'
import { GoogleMappingForm } from './settings-forms'
import { googleSyncDiagnostic } from './oauth'
import { getGoogleReportState, getGoogleSettings } from './server'
import rows from '@/modules/integrations/settings.module.css'
import styles from './google.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
type Query = Record<string, string | string[] | undefined>

const about: Record<GoogleSource, string> = {
  ads: 'Campaign results for each client', ga4: 'Website visits for each client', search_console: 'Google search results for each client',
}

const settingNotices: Record<string, string> = {
  connected: 'Google authorization is ready. Choose the client and resource to report on.',
  denied: 'Google access was declined. Reconnect and approve read access to use this source.',
  enableFirst: 'Enable Google reports in this workspace before authorizing a source.',
  error: 'Google authorization did not complete. Try connecting again.',
  disconnected: 'This Google source was disconnected from the workspace.',
  paused: 'Sync paused for this client resource.',
  resumed: 'Sync resumed for this client resource.',
  removed: 'The resource and its saved reports were removed from this client.',
  settingsSaved: 'Google reporting settings saved.',
  settingsError: 'Google reporting settings could not be changed. Try again.',
  setup: 'Google authorization could not start. Check the deployment setup below and sign in again if needed.',
  canonical: 'Authorize this source from the production portal.',
  syncSaved: 'Sync completed. Open Google reports to view the saved data.',
  syncWaiting: 'This client source is up to date, paused, or already syncing. Check its status below.',
  syncFailed: 'This sync did not finish. Check the client source status below.',
  syncMigration: 'On-demand sync requires the latest Google reporting database migration.',
  syncRate: 'Too many sync requests. Wait a minute and try again.',
}

export async function GoogleIntegrationSettings({ ctx, query }: { ctx: Context; query: Query }) {
  const wid = ctx.workspace.id
  const settingsPath = workspaceViewPath(wid, 'integrations')
  const reportState = await getGoogleReportState(ctx)
  const settings = reportState === 'migration' ? null : await getGoogleSettings(ctx).catch(() => null)
  const selected = settings?.clients.find(client => client.id === query.googleClient) ?? settings?.clients[0]
  const selectedSource = asGoogleSource(query.googleSource)
  const diagnostic = query.google==='syncFailed' ? googleSyncDiagnostic(query.googleIssue) : undefined
  const notice = diagnostic ?? (typeof query.google === 'string' && Object.hasOwn(settingNotices, query.google) ? settingNotices[query.google] : undefined)
  const noticeIsError = ['denied','error','settingsError','setup','syncFailed','syncMigration','syncRate'].some(code=>query.google===code)
  const now = new Date().getTime()
  const ready = settings?.setup.mappingStorage === true && settings.setup.missing.length === 0
  const update = updateGoogleIntegration.bind(null, wid)
  const answer = notice && <p className={styles.settingNotice} role={noticeIsError ? 'alert' : 'status'}>
    {selectedSource && <strong>{googleSourceLabels[selectedSource]}. </strong>}{notice}
  </p>

  return <section className={'panel ' + styles.settings} id="google" aria-labelledby="google-settings-heading">
    <header className="panel-header flex-wrap">
      <div>
        <h2 id="google-settings-heading"><ChartLine size={17} aria-hidden="true"/> Google reporting</h2>
        <p>Connect read-only Google sources and choose the resources to report on for each client.</p>
      </div>
      {settings?.enabled && ctx.features.includes('accounts') && <Link className={buttonVariants({ variant: 'outline', size: 'lg' })}
        href={workspaceViewPath(wid, 'googleReports')}>Open Google reports</Link>}
    </header>
    {(!selectedSource || !settings) && answer}
    {!settings ? (reportState==='migration'
      ? <Empty title="Google reporting needs a database update">This workspace can connect Google sources after the Google reporting migration is applied.</Empty>
      : <div className="px-4"><LoadFailure what="Google settings" from="Google settings"/></div>) : <>
      <div className={styles.workspaceSetting}>
        <div><strong>{settings.enabled ? 'Google reports enabled' : 'Google reports disabled'}</strong>
          <p>{settings.enabled ? 'People with the section Google reports can open those of their clients. It is closed for Members and Viewers unless you allow it.' : 'Enable reporting to make the pilot reports available in this workspace.'}</p>
        </div>
        <form action={update}>
          <input type="hidden" name="operation" value={settings.enabled ? 'disable' : 'enable'}/>
          {selected && <input type="hidden" name="client" value={selected.id}/>}
          <Submit secondary>{settings.enabled ? 'Disable reports' : 'Enable reports'}</Submit>
        </form>
      </div>
      {!selected && <Empty title="No clients available">Add a client under Clients to save its source mappings.</Empty>}
      <ul className={rows.rows}>
        {settings.sources.map(({ source, status }) => {
          const saved = settings.mappings.filter(item => item.source === source)
          const mappings = saved.filter(item => item.clientId === selected?.id)
          const mapping = mappings.find(item=>item.id === query.googleMapping) ?? mappings[0]
          const sourceLabel = googleSourceLabels[source]
          const connect = new URLSearchParams({ workspace: wid, source })
          if (selected) connect.set('client', selected.id)
          const canDiscover = ready && settings.enabled && status === 'connected'
          const standing = googleStanding({ready,enabled:settings.enabled,status,mappings:saved})
          const mapped = new Set(saved.map(item=>item.clientId)).size
          return <IntegrationRow key={source} name={sourceLabel} about={about[source]} standing={standing}
            detail={mapped>0 && <><p>{mapped} of {settings.clients.length} clients</p>
              {standing.tone==='need' && settings.clients.filter(client=>saved.some(item=>item.clientId===client.id && googleStuck(item))).map(client=>
                <Link key={client.id} prefetch={false} scroll={false} href={'?'+new URLSearchParams({setup:source,googleClient:client.id})}><bdi>{client.name}</bdi></Link>)}</>}>
            <SetupSheet name={source} answer={selectedSource===source && answer} title={sourceLabel} description={about[source]}
              label={standing.tone==='ok' ? 'Manage' : 'Set up'} primary={standing.tone==='need'}>
              {selected && <FilterForm action={settingsPath + '#google'} scroll={false} className={styles.settingsClient}>
                <FormSelect label="Client for resource mappings" name="googleClient" defaultValue={selected.id}
                  options={settings.clients.map(client => ({ value: client.id, label: client.name }))}/>
                <input type="hidden" name="googleSource" value={source}/>
                <Button variant="outline" size="lg" type="submit">Show client mappings</Button>
              </FilterForm>}
              <div className={styles.sourceSettingsBody}>
                {((ready && settings.enabled) || status === 'connected' || status === 'permission') && <div className={styles.authorization}>
                  {ready && settings.enabled && <a href={'/api/auth/google/start?' + connect.toString()}
                    className={buttonVariants({ variant: status === 'connected' ? 'outline' : 'default' })}>
                    {status === 'disconnected' ? 'Authorize' : 'Reconnect'} {sourceLabel}
                  </a>}
                  {(status === 'connected' || status === 'permission') && <details className={styles.disconnect}>
                    <summary>Disconnect {sourceLabel}</summary>
                    <p>Disconnecting pauses new syncs for every client using this source in the workspace.</p>
                    <form action={update}>
                      <input type="hidden" name="operation" value="disconnect"/>
                      <input type="hidden" name="source" value={source}/>
                      {selected && <input type="hidden" name="client" value={selected.id}/>}
                      <ConfirmAction label="Confirm disconnect"
                        description={'Disconnect '+sourceLabel+' and pause syncs for all clients using this source?'}/>
                    </form>
                  </details>}
                </div>}
                <p className={styles.resourceName}>{source==='ads' ? 'Google Ads API · adwords · Production accounts require Explorer access or higher for this Cloud project.'
                  : source==='ga4' ? 'Analytics Admin and Analytics Data APIs · analytics.readonly · Grant property read access.'
                  : 'Search Console API · webmasters.readonly · Grant access to the exact property.'}</p>
                {selected && <>
                  {mappings.length > 1 && <nav className={styles.actions} aria-label={sourceLabel + ' mapped resources'}>
                    {mappings.map(item=><Link key={item.id} aria-current={item===mapping ? 'page' : undefined}
                      className="quiet-link" href={settingsPath+'?'+new URLSearchParams({googleMapping:item.id,googleClient:selected.id,googleSource:source})+'#google'}>
                      <bdi>{item.resourceName} ({item.resourceId})</bdi> · {googleMappingLabels[item.status]}
                    </Link>)}
                  </nav>}
                  {!mapping && status==='connected' && <p>Choose a resource for this client to start collecting reports.</p>}
                  {mapping && <div className={styles.mappingStatus}>
                    <div><strong><bdi>{mapping.resourceName || mapping.resourceId}</bdi></strong>
                      <span className={'badge ' + styles.sourceStatus} data-status={mapping.status}>{googleMappingLabels[mapping.status]}</span>
                      {mapping.diagnostic && <span>{mapping.diagnostic}</span>}
                      {mapping.requestId && <span>Request ID <code>{mapping.requestId}</code></span>}
                      {mapping.syncEnabled && mapping.lastSuccessAt && now-Date.parse(mapping.lastSuccessAt)>mapping.refreshHours*3600000 &&
                        <span>Past the refresh interval. Sync now and check the worker schedule.</span>}
                      <span>{mapping.lastSuccessAt ? <>Last successful sync <time dateTime={mapping.lastSuccessAt}>{formatPortalTime(mapping.lastSuccessAt)}</time></>
                        : !ready ? 'Waiting for deployment setup' : status!=='connected' ? 'Authorize this source to start syncing' : 'Waiting for the first sync'}</span></div>
                    <form action={update}>
                      <input type="hidden" name="source" value={source}/>
                      <input type="hidden" name="mapping" value={mapping.id}/>
                      <input type="hidden" name="client" value={selected.id}/>
                      {canDiscover && mapping.syncEnabled && <Submit name="operation" value="sync">Sync now</Submit>}
                      <Submit secondary name="operation" value={mapping.syncEnabled ? 'pause' : 'resume'}>{mapping.syncEnabled ? 'Pause sync' : 'Resume sync'}</Submit>
                      <ConfirmAction name="operation" value="remove" label="Remove from this client"
                        description={<>Remove <bdi>{mapping.resourceName || mapping.resourceId}</bdi> from <bdi>{selected.name}</bdi>? Its saved reports are deleted for everyone.</>}/>
                    </form>
                  </div>}
                  <GoogleMappingForm key={selected.id+(mapping?.id ?? 'new')} source={source} mapping={mapping} canDiscover={canDiscover}
                    action={editGoogleMapping.bind(null, wid, selected.id, source)}/>
                </>}
              </div>
            </SetupSheet>
          </IntegrationRow>
        })}
        {(!ready || !settings.setup.workerSecret || settings.setup.vaultReady===false) && <IntegrationRow name={ready ? 'Scheduled sync setup' : 'Google OAuth setup required'}
          about={ready ? 'An authorized source can sync from this page. Configure the worker for automatic updates.'
            : 'Client resources can be saved now. Reports show figures after Google is authorized and the first sync completes.'}
          standing={{tone:'wait',label:'Waiting for deployment setup'}}>
          <SetupSheet name="google-server" title={ready ? 'Scheduled sync setup' : 'Google OAuth setup required'} label="Details"
            description="These settings are on the server, not in this workspace."><section className={styles.setup} aria-label="Google deployment setup">
            <dl>
              {!ready && <div><dt>Required server settings</dt><dd>
                {[...settings.setup.missing,...(settings.setup.mappingStorage ? [] : ['SUPABASE_SERVICE_ROLE_KEY'])].map(setting=>
                  <code key={setting}>{setting}</code>)}
              </dd></div>}
              {!ready && settings.setup.callbackUrl && <div><dt>Google OAuth redirect URI</dt><dd><code>{settings.setup.callbackUrl}</code></dd></div>}
              {settings.setup.vaultReady===false && <div><dt>Supabase schedule inactive</dt><dd>Match Vault entries <code>jupiter_google_worker_origin</code> and <code>jupiter_google_sync_secret</code> to the portal HTTPS origin and worker secret. Use Sync now while scheduling is offline.</dd></div>}
              {!settings.setup.workerSecret && <div><dt>Scheduled sync</dt><dd><code>GOOGLE_SYNC_CRON_SECRET</code> on the server and matching worker settings in Supabase Vault</dd></div>}
            </dl>
          </section></SetupSheet>
        </IntegrationRow>}
      </ul>
    </>}
  </section>
}
