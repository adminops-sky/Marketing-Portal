import { DirectorySelect } from '@/modules/workspace/directory-select'
import Link from 'next/link'
import { ArrowRight, ArrowUpRight, AudioLines, CalendarClock, CheckCircle2, ChevronDown, CircleAlert, CircleMinus, Clock3, Database, LoaderCircle, Pencil, Play, Plus, ShieldAlert } from 'lucide-react'
import { Suspense } from 'react'
import { z } from 'zod'
import { FixedTable, TableFilters } from '@/components/data-table'
import { LoadFailure } from '@/components/load-failure'
import { tableState } from '@/lib/table-state'
import { Empty, Field } from '@/components/fields'
import { PageHeading } from '@/components/page-heading'
import { Pagination } from '@/components/pagination'
import { FilterForm } from '@/components/filter-form'
import { Submit } from '@/components/submit'
import { Button, buttonVariants } from '@/components/ui/button'
import { FilterSelect, FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { workspaceAction } from '@/modules/workspace/actions'
import { addWorkspaceRecord, deleteWorkspaceRecord, editListeningSource } from '@/modules/workspace/record-actions'
import { DeleteRecordDialog, RecordEditForm, RecordRemovalDialog } from '@/modules/workspace/record-controls'
import { DetailSheet } from '@/modules/workspace/detail-sheet'
import { CollectionUsage, collectionBudgetStatus } from './collection-usage'
import { listeningPurposes, listeningRoles, managers, reviews, sourceAdmins } from '@/modules/workspace/contracts'
import { clientProjects, collectionProviders, sourceDirectory, signals, sourceCollectionStatuses, sources, syncRuns } from '@/modules/workspace/data'
import { requireWorkspace } from '@/modules/workspace/session'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { clientChoices, clientList } from '@/modules/workspace/client-data'
import { ClientFilter } from '@/modules/workspace/work-views'
import { collectionPlatforms } from './scrapecreators'
import { SignalsLiveBanner } from './realtime'
import { signalSegments, signalTopicName } from './classify'
import { LabelsButton } from './label-settings'
import { canRemoveSignals, canSetLabels, signalAbilities } from './signal-access'
import { SignalDetail } from './signal-detail'
import { platformNames, sentimentChoices, signalTopicLabel, textStart } from './signal-labels'
import { SignalRow } from './signal-row'
import { signalSentiment, signalSentimentLabel } from './signal-sentiment'
import { removeCollectionHistory, removeListeningRecord } from './removal-actions'
import { BulkBar, BulkPick, BulkPickAll, BulkRows, type BulkAction } from '@/components/bulk-actions'
import { changeRecords } from '@/modules/workspace/bulk-changes'
import { MarketingAdviceCard } from './marketing-advice-card'
import { SourceForm } from './source-form'
import { SourceSchedule } from './source-schedule'
import { SourceEligibility } from './source-eligibility'
import { saveSourceEligibility } from './source-eligibility-action'
import { startOfActivityRange } from '@/modules/workspace/command-center-period'
import { ActivityChart } from './charts'
import { pageNumber, pageSize, sizeParam } from '@/lib/page-size'
import { formatPortalTime, portalWallTime } from '@/lib/portal-time'
import styles from './signals.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
type Query = Record<string,string|string[]|undefined>
const onlyString = (value: Query[string]) => typeof value === 'string' ? value : ''
const nullableId = (value: Query[string]) => z.uuid().safeParse(onlyString(value)).data
const label = (status: string) => status.replaceAll('_', ' ')
const providerNames: Record<string, string> = { scrapecreators: 'ScrapeCreators', creatorcrawl: 'CreatorCrawl', fixture: 'Demo fixture' }
const topics = ['safety','delivery','price','service','quality','availability','other','unclassified'] as const
const alertTypes = ['complaint','possible emergency'] as const
const evidenceTypes = ['post','comment'] as const
const collectionOutcomes: Record<string,string> = {
  queued:'Collection queued', running:'Collecting signals', failed:'Collection failed',
  restricted:'Provider access restricted', unavailable:'Source unavailable', credits_exhausted:'Provider out of credits',
}
const signalCount = (value: number | null, noun: string) =>
  value == null ? `${noun[0].toUpperCase()}${noun.slice(1)}s unavailable` : `${value.toLocaleString('en')} ${noun}${value === 1 ? '' : 's'}`
const filterOptions = (values: readonly string[], all: string) => [{ value:'', label:all }, ...values.map(value => ({
  value, label:value[0].toUpperCase() + label(value).slice(1),
}))]

function SourceRunResult({run}:{run:{state:string;created_at:string;rows_saved:number}}) {
  const finished = run.state==='complete' || run.state==='partial'
  const pending = run.state==='queued' || run.state==='running'
  const empty = finished && run.rows_saved===0
  const Icon = finished ? (empty ? CircleMinus : CheckCircle2) : run.state==='queued' ? Clock3 : pending ? LoaderCircle : CircleAlert
  const outcome = finished ? (empty ? 'No new signals' : signalCount(run.rows_saved,'new signal'))
    : collectionOutcomes[run.state] ?? 'Collection status unavailable'
  return <div className={styles.sourceResult} role="status" data-result={finished ? (empty ? 'empty' : 'saved') : pending ? 'pending' : 'issue'}>
    <Icon size={17} aria-hidden="true"/>
    <div><strong>{outcome}</strong><span>
      Requested <time dateTime={run.created_at}>{formatPortalTime(run.created_at)}</time>
    </span></div>
  </div>
}

/** The scheduler looks every minute, so an hour is not a queue any more. */
const overdue = (at:string) => Date.parse(at)<Date.now()-3600000
const runName = (run:{source_id:string|null;sources:{name:string}|null}) => run.source_id ? run.sources?.name ?? 'Source' : 'Business search'

export async function Sources({ctx,query}:{ctx:Context;query:Query}) {
  const wid = ctx.workspace.id
  const admin = sourceAdmins.includes(ctx.role)
  const canEdit = admin && ctx.listeningWrite
  const managesProviders = admin && ctx.sectionLevels.integrations === 'full' && ctx.features.includes('integrations')
  const integrationsPath = workspaceViewPath(wid,'integrations')
  const table = tableState(workspaceViewPath(wid,'sources'),query)
  const seesUsage = admin && ctx.features.includes('integrations')
  const canAdd = ctx.listeningWrite && listeningRoles.includes(ctx.role) && ctx.features.includes('projects') && ctx.features.includes('accounts')
  const [directory, clientAnswer, projectRows, runs, statuses, readiness, dailyUsage, monthlyUsage] = await Promise.all([
    sourceDirectory(ctx,table.page,table.size),ctx.features.includes('accounts') ? clientList(ctx) : null,canAdd ? clientProjects(ctx) : [],
    syncRuns(ctx),sourceCollectionStatuses(ctx),collectionProviders(ctx),
    seesUsage ? ctx.db.rpc('collection_daily_usage',{wid}) : null,
    seesUsage ? ctx.db.rpc('collection_monthly_usage',{wid}) : null,
  ])
  if (dailyUsage?.error || monthlyUsage?.error) throw new Error('Collection usage is unavailable.')
  const clients = clientAnswer?.data?.clients ?? []
  const choices = canAdd ? clients.filter(({status})=>status!=='ended').map(({id,name})=>({id,name,
    projects:projectRows.filter(({client_id})=>client_id===id).map(({id,name})=>({id,name}))})) : []
  const action = addWorkspaceRecord.bind(null,ctx.workspace.id,'source')
  const collect = workspaceAction.bind(null,ctx.workspace.id,'collect')
  const schedule = workspaceAction.bind(null,wid,'source-schedule')
  const items = directory.rows
  const collecting = [...statuses.values()].some(run=>run.state==='queued' || run.state==='running')
  const canClearHistory = canEdit && ctx.sectionLevels.listening==='full'
  return <>
    <PageHeading title="Sources" description="Collect from the pages, groups and search words of your clients, and of their competitors."
      action={managesProviders && <Link className={buttonVariants({variant:'outline',size:'lg'})} href={integrationsPath}>Manage providers</Link>} />
    <div className={styles.collectorStatus} aria-label="Collection providers">
      {[...readiness].map(([provider, state]) => <span key={provider}><Database size={15} aria-hidden="true"/>
        <strong>{providerNames[provider]}</strong><span className="badge">
          {state.retry_at ? 'Provider cooldown' : state.configured ? 'Key saved' : 'API key required'}</span>
      </span>)}
    </div>
    {canAdd && clientAnswer?.error ? <LoadFailure what="Clients" from="Sources" error={clientAnswer.error}/> : choices.length ? <details className="panel create-panel" open={!items.length}>
      <summary><Plus size={17}/> Add source</summary>
      <SourceForm action={action} clients={choices} platforms={collectionPlatforms.map(value=>({value,label:platformNames[value]}))}
        projectsPath={managers.includes(ctx.role) && ctx.sectionLevels.projects!=='view' ? workspaceViewPath(wid,'projects') : undefined}/>
    </details> : null}
    {items.length ? <section className={styles.sourceGrid} aria-label="Registered sources">{items.map(item=>{
      const provider = readiness.get(item.provider)
      const budget = dailyUsage?.data?.find(row => row.provider===item.provider)
      const latest = statuses.get(item.id)
      const active = latest?.state==='queued' || latest?.state==='running'
      const client = clients.find(({id})=>id===item.time_account_id)
      const off = client?.status==='paused' ? <>Collecting is off while <bdi>{client.name}</bdi> is paused.</>
        : client?.status==='ended' ? <>Collecting is off because <bdi>{client.name}</bdi> has ended.</> : null
      const monthUsed = monthlyUsage?.data?.some(row=>row.used>=row.quota && (!row.account_id || row.account_id===item.time_account_id))
      const available = !active && !off && !monthUsed && provider?.configured && !provider.retry_at && (budget?.can_reserve ?? true)
      const scheduled = item.next_collection_at ? portalWallTime(item.next_collection_at) : null
      const cadence = item.schedule_mode==='daily' && item.schedule_local_time ? `Daily at ${item.schedule_local_time.slice(0,5)}`
        : item.schedule_mode==='once' ? 'One-time run' : `Every ${item.schedule_minutes ?? 60} minutes`
      const scheduleSummary = item.next_collection_at ? <>{cadence}{!off && <> · {overdue(item.next_collection_at) ? 'Waiting since' : 'Next'} <time dateTime={item.next_collection_at}>{formatPortalTime(item.next_collection_at)}</time></>}</>
        : item.schedule_mode==='once' && item.scheduled_by ? 'One-time run dispatched' : null
      const evidencePath = item.listening_purpose==='competitor'
        ? workspaceViewPath(wid,'competitors')+'?'+new URLSearchParams({project:item.project_id,source:item.id,days:'all'})
        : workspaceViewPath(wid,'signals')+'?source='+item.id
      return <article key={item.id} className={`panel ${styles.source}`}>
        <header className={styles.sourceHeader}>
          <h2 dir="auto">{item.name}</h2><span className="badge">{label(item.eligibility)}</span>
          <p>{item.time_account_id ? <>Client <bdi>{client?.name ?? 'Unavailable'}</bdi></> : 'No client'} · {listeningPurposes[item.listening_purpose as keyof typeof listeningPurposes]}</p>
          <p>{platformNames[item.platform as keyof typeof platformNames]} · {providerNames[item.provider]} · {item.platform==='tiktok_search' ? 'Search word' : 'Reference'} <bdi>{item.reference}</bdi>{item.last_success_at && <><br/><Link className="quiet-link" href={evidencePath}>View posts</Link></>}</p>
        </header>
        {latest ? <SourceRunResult run={latest}/> : item.last_success_at && <p className={styles.lastCollection}>
          Last collected <time dateTime={item.last_success_at}>{formatPortalTime(item.last_success_at)}</time>
        </p>}
        {off && <div className="mb-3 text-sm">{off}</div>}
        {canEdit && item.provider!=='fixture' ? <>
          {item.eligibility==='approved' && <div className={styles.sourceActions}>
            {available ?
              <form action={collect}><input type="hidden" name="source" value={item.id}/><Submit><Play aria-hidden="true"/>Collect now</Submit>
                {item.continuation_available && <Submit secondary name="page" value="next">Collect next page <ArrowRight aria-hidden="true"/></Submit>}</form>
              : !active && <Button type="button" size="lg" disabled><Play aria-hidden="true"/>Collect now</Button>}
            {!provider?.configured && <small>{managesProviders ? <>Save a {providerNames[item.provider]} API key in <Link className="quiet-link" href={integrationsPath+'?setup='+item.provider}>Integrations</Link>.</> : 'Ask a workspace administrator to save the provider key.'}</small>}
            {provider?.retry_at && <small>Retry after <time dateTime={provider.retry_at}>{formatPortalTime(provider.retry_at)}</time>.</small>}
            {available && !provider.schedule_ready &&
              <small>The hosted scheduler has not checked in recently. You can still collect now.</small>}
            {monthUsed ? <small>This month’s credits are used up.</small> : budget?.can_reserve === false && <small>{collectionBudgetStatus(budget)}.</small>}
          </div>}
          {item.eligibility==='approved' && (provider?.configured || item.scheduled_by) &&
            <SourceSchedule key={[item.id,item.scheduled_by,item.schedule_mode,item.schedule_minutes,item.schedule_local_time,item.schedule_mode==='once' && item.next_collection_at].join(':')}
              action={schedule} source={item.id} mode={item.schedule_mode??'daily'} minutes={item.schedule_minutes??60}
              time={item.schedule_local_time?.slice(0,5) ?? (item.schedule_mode==='once' ? scheduled?.time : undefined) ?? '09:00'}
              date={item.schedule_mode==='once' ? scheduled?.day??'' : ''} active={!!item.scheduled_by} summary={scheduleSummary}/>}
          <details className={styles.sourceDisclosure}><summary>Review collection rights <ChevronDown size={15} aria-hidden="true"/></summary>
            <SourceEligibility eligibility={item.eligibility} rights={item.rights_note??''} word={item.platform==='tiktok_search'}
              action={saveSourceEligibility.bind(null,wid,item.id)}/>
          </details>
        </> : scheduleSummary && <p className={styles.scheduleReadonly}><CalendarClock size={16} aria-hidden="true"/><span>{scheduleSummary}</span></p>}
        {canEdit && <div className={styles.sourceManagement} role="group" aria-label={'Manage '+item.name}>
          <DetailSheet title="Edit source" description={item.name} triggerVariant="ghost"
            label={<><Pencil aria-hidden="true"/>Edit source</>} accessibleLabel={'Edit source '+item.name}>
            <RecordEditForm action={editListeningSource.bind(null,wid,item.id,item.platform)} kind="source">
              <Field label="Source name"><Input name="name" defaultValue={item.name} maxLength={100} dir="auto" required/></Field>
              <Field label={item.platform==='tiktok_search' ? 'Search word' : 'Public reference'}><Input name="reference" defaultValue={item.reference} maxLength={100} dir="auto" required/></Field>
              <FormSelect label="Purpose" name="purpose" defaultValue={item.listening_purpose}
                options={Object.entries(listeningPurposes).map(([value,label])=>({value,label}))}/>
              <Field label="Brand name"><Input name="brand" defaultValue={item.brand_name} maxLength={100} dir="auto"/></Field>
              <p className="text-sm text-muted-foreground">A client’s own page and a competitor need a brand name. Changing the purpose moves existing posts to the matching view and keeps the collection schedule. Changing the {item.platform==='tiktok_search' ? 'search word' : 'public reference'} requires a new approval.</p>
            </RecordEditForm>
          </DetailSheet>
          {ctx.sectionLevels.listening==='full' && <DeleteRecordDialog kind="source" name={item.name}
            action={deleteWorkspaceRecord.bind(null,wid,'source',item.id)}/>}
        </div>}
      </article>
    })}</section> : directory.error ? <LoadFailure what="Sources" from="Sources" error={directory.error}/>
      : <section className="panel"><Empty title="No sources registered">{choices.length ? 'Add a page, a group or a search word of a client. An Owner or Admin approves it before anything is collected.'
        : 'A source belongs to a client. The sources of the clients you can open appear here.'}</Empty></section>}
    <Pagination label="Source pages" page={directory.page} size={table.size} total={directory.total}
      href={n=>table.href({page:String(n)})} sizeHref={n=>table.href({size:String(n)})}/>
    <CollectionUsage rows={dailyUsage?.data ?? []}/>
    <section className="panel history">
      <div className="panel-header"><div><h2>Collection history</h2><p>Latest 25 runs · One page per run</p></div>
        <div className="flex flex-wrap items-center gap-2">
          <SignalsLiveBanner workspace={wid} refreshWhileCollecting={collecting}/>
          {canClearHistory && runs.some(run=>run.state!=='queued' && run.state!=='running') &&
            <RecordRemovalDialog label="Clear history" accessibleLabel="Clear collection history" triggerVariant="ghost"
              description="Clear finished runs from this history? Signals and used credits are kept."
              action={removeCollectionHistory.bind(null,wid,null)}/>}
        </div>
      </div>
      {runs.length ? <BulkRows noun="run" rows={runs.filter(run=>canClearHistory && run.state!=='queued' && run.state!=='running')
        .map(run=>({id:run.id,name:runName(run)+' · '+formatPortalTime(run.created_at)}))}>
        <FixedTable label="Collection runs"><thead><tr>{canClearHistory && <th data-pick><BulkPickAll/></th>}<th>Source</th><th>Status</th><th>New signals</th><th>Credits</th><th>Requested</th>{canClearHistory && <th>Actions</th>}</tr></thead><tbody>
        {runs.map(run=><tr key={run.id}>{canClearHistory && <td data-pick><BulkPick id={run.id}/></td>}
          <th scope="row"><bdi>{runName(run)}</bdi><small className="block font-normal">{run.approval_triggered?'After approval':run.scheduled?'Scheduled':'Manual'}{run.source_id && (run.parent_signal_id?' · Comments':' · Feed')}</small></th>
          <td><span className="badge capitalize">{label(run.state)}</span></td>
          <td>{run.rows_saved}</td><td>{run.credits ?? (!run.started_at ? 0 : run.state==='running' ? 'Not known yet' : '1, price unknown')}</td><td><time dateTime={run.created_at}>{formatPortalTime(run.created_at)}</time></td>
          {canClearHistory && <td>{run.state!=='queued' && run.state!=='running' && <RecordRemovalDialog label="Remove run" size="sm"
            accessibleLabel={'Remove collection run requested '+formatPortalTime(run.created_at)}
            description="Remove this run from history? Signals and used credits are kept."
            action={removeCollectionHistory.bind(null,wid,run.id)}/>}</td>}
        </tr>)}
      </tbody></FixedTable>
        <BulkBar actions={[{label:'Remove',done:'removed from history',run:changeRecords.bind(null,wid,'removeRuns'),
          confirm:'Signals and used credits are kept.'}]}/></BulkRows> : <Empty title="No collection runs">An approved source requires provider configuration before collection can be queued.</Empty>}
    </section>
  </>
}

/** Announces new posts. Those of competitors are left out, because the Signals list does not show them. */
async function NewSignals({ctx,destination}:{ctx:Context;destination:string}) {
  const wid = ctx.workspace.id
  const {data} = await ctx.db.from('sources').select('id').eq('workspace_id',wid).eq('listening_purpose','competitor')
  return <SignalsLiveBanner workspace={wid} destination={destination} competitors={data?.map(({id})=>id)}/>
}

export async function Signals({ ctx,query }: {ctx:Context;query:Query}) {
  const id = nullableId(query.id)
  if (id) return <SignalDetail ctx={ctx} query={query} id={id}/>
  const wid = ctx.workspace.id
  const parent = nullableId(query.parent)
  const term = onlyString(query.q).slice(0,120)
  const sentiment = signalSentiment.safeParse(onlyString(query.sentiment)).data
  const source = nullableId(query.source)
  const client = nullableId(query.client)
  const requestedTopic = onlyString(query.topic)
  const topic = requestedTopic==='unclassified' ? requestedTopic : signalTopicName.safeParse(requestedTopic).data
  const evidence = z.enum(evidenceTypes).safeParse(onlyString(query.evidence)).data
  const segment = z.enum(signalSegments).safeParse(onlyString(query.segment)).data
  const flag = z.enum([...alertTypes,'waiting']).safeParse(onlyString(query.flag)).data
  const period = onlyString(query.period) === '30d' ? '30d' : ''
  const recentFirst = onlyString(query.order)==='recent'
  const size = pageSize(query.size)
  const kept = sizeParam(size)
  const [result,sourceChoices,clients,readiness,alerts,sentimentCatalog,topicCatalog] = await Promise.all([
    signals(ctx,{term,sentiment,source,client,topic,evidence,segment,flag:flag==='waiting' ? undefined : flag,waiting:flag==='waiting',parent,days:period ? 30 : null,priority:!recentFirst && !parent,
      page:Math.min(1000,pageNumber(query.page)),size}),
    sources(ctx,source),
    clientChoices(ctx),
    sourceAdmins.includes(ctx.role) ? collectionProviders(ctx) : null,
    ctx.db.rpc('listening_flags',{wid}),
    ctx.db.rpc('signal_sentiment_catalog',{wid}),
    ctx.db.rpc('workspace_signal_topic_types',{wid}),
  ])
  const choices = sentimentChoices(sentimentCatalog.data), can = signalAbilities(ctx,readiness)
  const clientNames = new Map(clients.map(({id,name})=>[id,name]))
  const openAlerts = alerts.data?.filter(alert => !client || alert.client_id === client) ?? []
  const activeAlerts = openAlerts.reduce((total, alert) => total + alert.records, 0)
  const emergencyCount = openAlerts.filter(alert => alert.flag === 'possible emergency').reduce((total, alert) => total + alert.records, 0)
  const bulkActions:BulkAction[] = [
    ...(ctx.listeningWrite ? [{label:'Set review status',done:'updated',run:changeRecords.bind(null,wid,'reviewSignals'),options:reviews.map(value=>({value,label:signalTopicLabel(value)}))}] : []),
    ...(canRemoveSignals(ctx) ? [{label:'Remove',done:'removed',run:changeRecords.bind(null,wid,'removeSignals'),
      confirm:'They leave the active listening views for everyone in the workspace. Existing work and saved reports are kept.'}] : []),
  ]
  const path = workspaceViewPath(wid,'signals')
  const sourceRows=sourceChoices.rows
  const applied = new URLSearchParams()
  for (const [key,value] of Object.entries({ q:term,sentiment,source,client,topic,evidence,segment,flag,period,parent,order:recentFirst?'recent':'' })) {
    if (value) applied.set(key,value)
  }
  const address = (page:number,rows = size) => new URLSearchParams([...applied,...Object.entries({...sizeParam(rows),...(page>1 && {page:String(page)})})])
  const href = (params:URLSearchParams) => path+(params.size ? '?'+params : '')
  const here = address(result.page)
  const additionalCount = [topic,evidence,segment,flag,period].filter(Boolean).length
  return <>
    <PageHeading title="Signals" description="Search collected posts and comments, review sentiment, and follow up. Posts of competitors are in Competitor Watch."
      action={canSetLabels(ctx) && <LabelsButton ctx={ctx} path={path} params={here} tab="topics" asked={query.settings}/>}/>
    <Suspense><NewSignals ctx={ctx} destination={href(address(1))}/></Suspense>
    {activeAlerts > 0 && <aside className={`panel ${styles.alertStrip}`} aria-label="Open crisis flags">
      <ShieldAlert className={styles.alertIcon} size={19} aria-hidden="true"/>
      <div>
        <strong>{activeAlerts} unresolved {activeAlerts === 1 ? 'flag' : 'flags'}</strong>
        <p>Last seven days{emergencyCount > 0 && ` · ${emergencyCount} possible ${emergencyCount === 1 ? 'emergency' : 'emergencies'}`}</p>
      </div>
      <Link className={buttonVariants({variant:'outline', className:styles.button})} href={workspaceViewPath(wid,'watch')+(client ? '?client='+client : '')}>
        Open crisis watch <ArrowUpRight size={14} aria-hidden="true"/>
      </Link>
    </aside>}
    {parent && <p className={styles.commentsOf}>Only the comments of one post. <Link className="quiet-link" href={path+'?id='+parent}>Back to post</Link> <Link className="quiet-link" href={path}>Show all signals</Link></p>}
    <FilterForm action={path} className={`panel ${styles.filters}`} aria-label="Filter signals">
      {parent && <input type="hidden" name="parent" value={parent}/>}
      {kept.size && <input type="hidden" name="size" value={kept.size}/>}
      {client && clients.length<2 && <input type="hidden" name="client" value={client}/>}
      <div className={styles.primaryFilters}>
        <Field label="Search content"><Input key={term} name="q" type="search" maxLength={120} dir="auto" defaultValue={term} placeholder="Search in English or Arabic"/></Field>
        {clients.length>1 && <ClientFilter clients={clients} value={client??''}/>}
        <FilterSelect label="Sentiment" name="sentiment" value={sentiment??''} options={[
          {value:'',label:'All sentiments'}, ...choices.map(({value,label,retired})=>({value,label,detail:retired ? 'Retired' : undefined})),
          ...(sentiment && !choices.some(({value})=>value===sentiment) ? [{value:sentiment,label:'Custom sentiment'}] : []),
        ]}/>
        <DirectorySelect key={source??''} scope="sources" wid={wid} name="source" selected={source}
          more={sourceChoices.more} items={[
            ...(source && !sourceRows.some(row=>row.id===source) ? [{id:source,name:'Selected source'}] : []),
            ...sourceRows.map(({id,name})=>({id,name})),
          ]}/>
      </div>
      <details key={applied.toString()} className={styles.additionalFilters} open={additionalCount > 0 ? true : undefined}>
        <summary>More filters{additionalCount > 0 && <span className="badge">{additionalCount} applied</span>}
          <ChevronDown size={16} aria-hidden="true"/></summary>
        <div className={styles.filterOptions}>
          <FilterSelect label="Evidence" name="evidence" value={evidence??''} options={filterOptions(evidenceTypes,'All evidence')}/>
          <FilterSelect label="Topic" name="topic" value={topic??''} options={[
            ...filterOptions(topics,'All topics'),
            ...[...new Set([...(topicCatalog?.data ?? []),...(topic && !topics.some(item=>item===topic)?[topic]:[])])]
              .map(value=>({value,label:signalTopicLabel(value)})),
          ]}/>
          <FilterSelect label="Conversation segment" name="segment" value={segment??''} options={filterOptions(signalSegments,'All segments')}/>
          <FilterSelect label="Flag" name="flag" value={flag??''} options={[...filterOptions(alertTypes,'All flags'),{value:'waiting',label:'Complaints to review'}]}/>
          <FilterSelect label="Collected" name="period" value={period} options={[{value:'',label:'Any time'},{value:'30d',label:'Last 30 days'}]}/>
        </div>
      </details>
      <div className={styles.filterActions}>
        {!parent && <FilterSelect label="Sort signals" hideLabel name="order" value={recentFirst?'recent':''} options={[
          {value:'',label:'Most relevant'},{value:'recent',label:'Newest collected'},
        ]}/>}
        {applied.size > 0 && <Link href={href(new URLSearchParams(kept))} className={buttonVariants({variant:'ghost', className:styles.button})}>Clear filters</Link>}
        <Button type="submit" size="lg" className={styles.button}>Apply filters</Button>
      </div>
    </FilterForm>
    <p id="signal-results" className="result-count">{result.total.toLocaleString('en')} matching {result.total===1?'signal':'signals'}</p>
    {result.rows.length ? <BulkRows noun="signal" rows={bulkActions.length ? result.rows.map(row=>({id:row.id,version:row.sentiment,
      name:row.sources.name+' · '+(textStart(row.content,80) || formatPortalTime(row.published_at??row.observed_at))})) : []}>
      <div className="mb-2"><BulkPickAll/></div>
      <div className="signal-list">{result.rows.map(row=><SignalRow key={row.id} wid={wid} signal={row} sentiments={choices} can={can(row)}
        client={clientNames.get(row.sources.time_account_id??'')} href={path+'?'+new URLSearchParams([...here,['id',row.id]])} back={here.toString()}/>)}</div>
      <BulkBar actions={bulkActions}/></BulkRows>
      : <section className="panel">{!sourceRows.length && !parent ? <Empty title="None of your clients has a source yet">
        Posts appear here after a page of a client is added in <Link className="quiet-link" href={workspaceViewPath(wid,'sources')}>Sources</Link> and approved. Posts of competitors are in Competitor Watch.</Empty>
        : <Empty title="No matching signals">Change the filters or collect evidence from an approved source.{term && !parent && <>{' '}
        Posts of competitors are not in this list. <Link className="quiet-link" href={workspaceViewPath(wid,'competitors')+'?'+new URLSearchParams({q:term,days:'all'})+'#posts'}>Search Competitor Watch</Link></>}</Empty>}</section>}
    <Pagination label="Signal pages" page={result.page} total={Math.min(result.total,size*1000)} size={size} href={n=>href(address(n))+'#signal-results'}
      sizeHref={n=>href(address(1,n))+'#signal-results'}/>
  </>
}

export async function MarketIntelligence({ ctx,query }: { ctx: Context; query:Query }) {
  const today=portalWallTime(new Date()).day
  const from=z.iso.date().safeParse(query.from).data
  const to=z.iso.date().safeParse(query.to).data
  const custom=!!from && !!to && from>='0001-01-01' && from<=to
  const invalid=!custom && (query.from!==undefined || query.to!==undefined)
  const wid = ctx.workspace.id
  const [breakdown, flags, activity, sentiments] = await Promise.all([
    ctx.db.rpc('listening_breakdown',{wid}),
    ctx.db.rpc('listening_flags',{wid}),
    custom ? ctx.db.rpc('listening_activity_range',{wid,from_day:from,to_day:to}) : ctx.db.rpc('listening_activity',{wid}),
    ctx.db.rpc('signal_sentiment_catalog',{wid}),
  ])
  if (breakdown.error || flags.error) throw new Error('Listening activity is unavailable.')
  const sentimentTotals = new Map<string, number>()
  const topicTotals = new Map<string, number>()
  for (const row of breakdown.data) {
    const topic = row.topic ?? 'unclassified'
    sentimentTotals.set(row.sentiment, (sentimentTotals.get(row.sentiment) ?? 0) + row.records)
    topicTotals.set(topic, (topicTotals.get(topic) ?? 0) + row.records)
  }
  const collected = breakdown.data.reduce((sum,row)=>sum+row.records,0)
  const destination = workspaceViewPath(wid,'signals')
  const emergencyCount = flags.data.filter(row=>row.flag==='possible emergency').reduce((sum,row)=>sum+row.records,0)

  return <>
    <PageHeading title="Market Intelligence" description="Follow public conversations and competitor activity across your monitored sources."
      action={<Link className={buttonVariants({variant:'outline',size:'lg'})} href={workspaceViewPath(wid,'sources')}>Manage sources</Link>}/>
    <Suspense><NewSignals ctx={ctx} destination={destination}/></Suspense>
    {emergencyCount>0 && <Link className="notice warning" href={workspaceViewPath(wid,'watch')}>
      {emergencyCount} possible {emergencyCount===1?'emergency':'emergencies'} awaiting review
    </Link>}
    <ActivityChart days={activity.data} invalid={invalid} resetHref={workspaceViewPath(wid,'listening')}
      from={custom ? from : activity.data?.[0]?.day ?? startOfActivityRange(today)} to={custom ? to : activity.data?.at(-1)?.day ?? today}/>
    <div className="hub-links">
      <Link className="panel hub-link" href={destination+'?period=30d'}>
        <span className="metric-icon"><AudioLines size={18} aria-hidden="true"/></span>
        <div><strong>Signals</strong><p>{collected.toLocaleString('en')} collected in the last 30 days</p></div><ArrowUpRight size={16} aria-hidden="true"/>
      </Link>
      <Link className="panel hub-link" href={workspaceViewPath(wid,'watch')}>
        <span className="metric-icon"><ShieldAlert size={18} aria-hidden="true"/></span>
        <div><strong>Crisis watch</strong><p>{emergencyCount} possible {emergencyCount===1?'emergency':'emergencies'} awaiting review in the past 7 days</p></div><ArrowUpRight size={16} aria-hidden="true"/>
      </Link>
    </div>
    <div className={styles.breakdowns}>
      <Breakdown title="Topic clusters" data={topicTotals} path={destination} filter="topic"/>
      <Breakdown title="Sentiment" data={sentimentTotals} path={destination} filter="sentiment" names={new Map(sentiments.data?.map(item=>[item.code,item.name]))}/>
    </div>
    {ctx.listeningWrite && <MarketingAdviceCard workspace={wid} canManageProvider={ctx.sectionLevels.integrations==='full' && sourceAdmins.includes(ctx.role) && ctx.features.includes('integrations')}/>}
  </>
}

function Breakdown({title,data,path,filter,names}:{title:string;data:Map<string,number>;path:string;filter:string;names?:Map<string,string>}) {
  const sorted=[...data].sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0]))
  const total=sorted.reduce((sum,[,records])=>sum+records,0)
  return <section className="panel self-start">
    <header className="panel-header"><h2>{title}</h2><small>Last 30 days</small></header>
    {sorted.length ? <ul className={styles.breakdown}>{sorted.map(([key,records])=><li key={key}>
      <Link href={path+'?'+new URLSearchParams({[filter]:key,period:'30d'})}>
        <strong>{signalSentimentLabel(key,names)}</strong>
        <span>{records.toLocaleString('en')}</span><small>{Math.round(records*100/total)}%</small>
        <span aria-hidden="true"><span style={{width:records*100/total+'%'}}/></span>
      </Link>
    </li>)}</ul> : <Empty title="No collected signals">Data will appear after an approved source is collected.</Empty>}
  </section>
}

export async function CrisisWatch({ ctx,query }: { ctx: Context; query: Query }) {
  const wid = ctx.workspace.id
  const client = nullableId(query.client)
  const [{data,error},clients] = await Promise.all([ctx.db.rpc('listening_flags',{wid}),clientChoices(ctx)])
  if (error) throw new Error('Crisis alerts are unavailable.')
  const path = workspaceViewPath(wid,'signals')
  const table = tableState(workspaceViewPath(wid,'watch'),query,{filters:{client:client??''}})
  const rows = data.filter(row=>!client || row.client_id===client).map(row=>({...row,topic:signalTopicLabel(row.topic_name??'unclassified'),client:row.client_name??'No client'}))
  const canDismiss = ctx.listeningWrite && ctx.sectionLevels.listening === 'full' && sourceAdmins.includes(ctx.role)
  return <>
    <PageHeading title="Crisis watch" description="Review unresolved safety flags and complaints from the last seven days."/>
    <Suspense><NewSignals ctx={ctx} destination={path+(client ? '?client='+client : '')}/></Suspense>
    <section className="panel">
      {clients.length>1 && <TableFilters label="Filter alerts" table={table}><ClientFilter clients={clients} value={client??''} hideLabel/></TableFilters>}
      {rows.length ? <BulkRows noun="alert" rows={canDismiss ? rows.map(row=>({id:row.latest_id,name:row.flag+' · '+row.topic+' · '+row.client})) : []}>
        <FixedTable label="Crisis alerts"><thead><tr>{canDismiss && <th data-pick><BulkPickAll/></th>}<th scope="col">Alert</th><th scope="col">Client</th><th scope="col">Topic</th>
        <th scope="col">Signals</th><th scope="col">Actions</th></tr></thead>
        <tbody>{rows.map(row=><tr key={row.latest_id}>{canDismiss && <td data-pick><BulkPick id={row.latest_id}/></td>}
          <th scope="row"><span className={'badge '+(row.flag==='possible emergency'?'signal-alert':'')}>{row.flag}</span></th>
          <td><bdi>{row.client}</bdi></td><td>{row.topic}</td><td className="tabular-nums">{row.records}</td>
          <td><div className={styles.crisisActions}>
            <Link className="quiet-link" href={path+'?'+new URLSearchParams({...(row.client_id && {client:row.client_id}),flag:row.flag,id:row.latest_id})}>Review latest signal</Link>
            {canDismiss && <RecordRemovalDialog key={row.latest_id} label="Dismiss alert" pendingLabel="Dismissing…"
              accessibleLabel={'Dismiss '+row.flag+' alert for '+row.client+', '+row.topic}
              description={<>This closes the alert {row.client_id ? <>of <bdi>{row.client}</bdi></> : 'without a client'} only. The evidence stays in Signals, and newly observed alerts can still appear.</>}
              action={removeListeningRecord.bind(null,wid,'crisis',row.latest_id)}/>}
          </div></td>
        </tr>)}</tbody></FixedTable>
        <BulkBar actions={[{label:'Dismiss',done:'dismissed',run:changeRecords.bind(null,wid,'dismissAlerts'),
          confirm:'Each alert closes for its own client only. The evidence stays in Signals, and newly observed alerts can still appear.'}]}/>
      </BulkRows> : <Empty title={client ? 'No unresolved alerts for this client' : 'No unresolved alerts'}>New safety flags and complaints will appear here as signals are collected.</Empty>}
    </section>
  </>
}
