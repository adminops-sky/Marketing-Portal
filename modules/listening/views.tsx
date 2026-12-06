import Link from 'next/link'
import { ArrowRight, ArrowUpRight, AudioLines, CalendarClock, CheckCircle2, ChevronDown, CircleAlert, CircleMinus, Clock3, Database, LoaderCircle, Pencil, Play, Plus, ShieldAlert, SlidersHorizontal } from 'lucide-react'
import { z } from 'zod'
import { Empty, Field } from '@/components/fields'
import { PageHeading } from '@/components/page-heading'
import { Pagination } from '@/components/pagination'
import { Submit } from '@/components/submit'
import { Button, buttonVariants } from '@/components/ui/button'
import { DatePickerField } from '@/components/ui/date-picker'
import { FilterSelect, FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { workspaceAction } from '@/modules/workspace/actions'
import { deleteWorkspaceRecord, editListeningSource } from '@/modules/workspace/record-actions'
import { DeleteRecordDialog, RecordEditForm, RecordRemovalDialog } from '@/modules/workspace/record-controls'
import { DetailSheet } from '@/modules/workspace/detail-sheet'
import { CollectionUsage, collectionBudgetStatus } from './collection-usage'
import { listeningPurposes, listeningRoles, reportExportRoles, reviews, sentiments, sourceAdmins, taskManagers } from '@/modules/workspace/contracts'
import { collectionProviders, projects, reports, signals, sourceCollectionStatuses, sources, syncRuns } from '@/modules/workspace/data'
import { requireWorkspace } from '@/modules/workspace/session'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { ProjectField } from '@/modules/workspace/work-views'
import { collectionPlatforms, platformNames } from './scrapecreators'
import { CopySignalSummary, SignalsLiveBanner } from './realtime'
import { keywordRulesSchema, signalSegments, signalTopicLabel, signalTopicName, signalTopics } from './classify'
import { CategorySettings, SentimentSettings } from './category-settings'
import { KeywordSettings } from './keyword-settings'
import { signalSentiment, signalSentimentLabel } from './signal-sentiment'
import { removeCollectionHistory, removeListeningRecord } from './removal-actions'
import { MarketingAdviceCard } from './marketing-advice-card'
import { SourceSchedule } from './source-schedule'
import { SourceEligibility } from './source-eligibility'
import { saveSourceEligibility } from './source-eligibility-action'
import { ActivityChart } from './activity-chart'
import { formatPortalTime, portalWallTime } from '@/lib/portal-time'
import { reportWindow } from './report-snapshot'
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
      Requested <time dateTime={run.created_at}>{formatPortalTime(run.created_at)}</time>{empty && <> · 0 portal credits used</>}
    </span></div>
  </div>
}

export async function Sources({ctx}:{ctx:Context}) {
  const wid = ctx.workspace.id
  const admin = sourceAdmins.includes(ctx.role)
  const canEdit = admin && ctx.listeningWrite
  const managesProviders = admin && ctx.sectionLevels.integrations === 'full' && ctx.features.includes('integrations')
  const integrationsPath = workspaceViewPath(wid,'integrations')
  const [items, projectRows, runs, statuses, readiness, dailyUsage] = await Promise.all([
    sources(ctx),ctx.features.includes('projects') ? projects(ctx) : [],syncRuns(ctx),sourceCollectionStatuses(ctx),collectionProviders(ctx),
    admin && ctx.features.includes('integrations') ? ctx.db.rpc('collection_daily_usage',{wid}) : null,
  ])
  if (dailyUsage?.error) throw new Error('Daily collection usage is unavailable.')
  const action = workspaceAction.bind(null,ctx.workspace.id,'source')
  const collect = workspaceAction.bind(null,ctx.workspace.id,'collect')
  const schedule = workspaceAction.bind(null,wid,'source-schedule')
  const sourceNames = new Map(items.map(item=>[item.id,item.name]))
  const configured = new Set([...readiness].filter(([,state])=>state.configured).map(([provider])=>provider))
  const collecting = [...statuses.values()].some(run=>run.state==='queued' || run.state==='running')
  const canClearHistory = canEdit && ctx.sectionLevels.listening==='full'
  return <>
    <PageHeading title="Sources" description="Collect from approved communities, competitor profiles, and owned channels."
      action={managesProviders && <Link className={buttonVariants({variant:'outline',size:'lg'})} href={integrationsPath}>Manage providers</Link>} />
    <div className={styles.collectorStatus} aria-label="Collection providers">
      {[...readiness].map(([provider, state]) => <span key={provider}><Database size={15} aria-hidden="true"/>
        <strong>{providerNames[provider]}</strong><span className={state.configured && !state.retry_at ? 'badge badge-green' : 'badge'}>
          {state.retry_at ? 'Provider cooldown' : state.configured ? 'Key saved' : 'API key required'}</span>
      </span>)}
    </div>
    {ctx.listeningWrite && ['owner','admin','manager','analyst'].includes(ctx.role) && projectRows.length ? <details className="panel create-panel" open={!items.length}>
      <summary><Plus size={17}/> Register source</summary>
      <form action={action} className="form-grid">
        <Field label="Name"><input required maxLength={100} name="name"/></Field><ProjectField items={projectRows}/>
        <FormSelect label="Platform" name="platform" options={collectionPlatforms.map(value=>({value,label:platformNames[value]}))}/>
        <Field label="Public handle, Page reference or numeric group ID"><input required maxLength={100} name="reference"/></Field>
        <FormSelect label="Collection provider" name="provider" defaultValue={configured?.has('creatorcrawl') && !configured.has('scrapecreators') ? 'creatorcrawl' : 'scrapecreators'}
          options={[{value:'scrapecreators',label:'ScrapeCreators'},{value:'creatorcrawl',label:'CreatorCrawl'}]}/>
        <FormSelect label="Monitoring purpose" name="listening_purpose"
          options={Object.entries(listeningPurposes).map(([value,label])=>({value,label}))}/>
        <Field label="Brand name"><input name="brand_name" maxLength={100} placeholder="Required for owned and competitor sources"/></Field>
        <div className="form-actions"><Submit>Register source</Submit></div>
      </form>
    </details> : null}
    {items.length ? <section className={styles.sourceGrid} aria-label="Registered sources">{items.map(item=>{
      const provider = readiness.get(item.provider)
      const budget = dailyUsage?.data?.find(row => row.provider===item.provider)
      const latest = statuses.get(item.id)
      const active = latest?.state==='queued' || latest?.state==='running'
      const available = !active && provider?.configured && !provider.retry_at && (budget?.can_reserve ?? true)
      const scheduled = item.next_collection_at ? portalWallTime(item.next_collection_at) : null
      const cadence = item.schedule_mode==='daily' && item.schedule_local_time ? `Daily at ${item.schedule_local_time.slice(0,5)}`
        : item.schedule_mode==='once' ? 'One-time run' : `Every ${item.schedule_minutes ?? 60} minutes`
      const scheduleSummary = item.next_collection_at ? <>{cadence} · Next <time dateTime={item.next_collection_at}>{formatPortalTime(item.next_collection_at)}</time></>
        : item.schedule_mode==='once' && item.scheduled_by ? 'One-time run dispatched' : null
      const evidencePath = item.listening_purpose==='competitor'
        ? workspaceViewPath(wid,'competitors')+'?'+new URLSearchParams({project:item.project_id,source:item.id,days:'all'})
        : workspaceViewPath(wid,'signals')+'?source='+item.id
      return <article key={item.id} className={`panel ${styles.source}`}>
        <header className={styles.sourceHeader}>
          <h2 dir="auto">{item.name}</h2><span className={'badge '+(item.eligibility==='approved'?'badge-green':'')}>{label(item.eligibility)}</span>
          <p>{platformNames[item.platform as keyof typeof platformNames]} · {providerNames[item.provider]} · {listeningPurposes[item.listening_purpose as keyof typeof listeningPurposes]}</p>
          <p>Reference <bdi>{item.reference}</bdi>{item.last_success_at && <> · <Link className="quiet-link" href={evidencePath}>View posts</Link></>}</p>
        </header>
        {latest ? <SourceRunResult run={latest}/> : item.last_success_at && <p className={styles.lastCollection}>
          Last collected <time dateTime={item.last_success_at}>{formatPortalTime(item.last_success_at)}</time>
        </p>}
        {canEdit && item.provider!=='fixture' ? <>
          {item.eligibility==='approved' && <div className={styles.sourceActions}>
            {available ?
              <form action={collect}><input type="hidden" name="source" value={item.id}/><Submit><Play aria-hidden="true"/>Collect now</Submit>
                {item.continuation_available && <Submit secondary name="page" value="next">Collect next page <ArrowRight aria-hidden="true"/></Submit>}</form>
              : !active && <Button type="button" size="lg" disabled><Play aria-hidden="true"/>Collect now</Button>}
            {!provider?.configured && <small>{managesProviders ? <>Save a {providerNames[item.provider]} API key in <Link className="quiet-link" href={integrationsPath+'#'+item.provider}>Integrations</Link>.</> : 'Ask a workspace administrator to save the provider key.'}</small>}
            {provider?.retry_at && <small>Retry after <time dateTime={provider.retry_at}>{formatPortalTime(provider.retry_at)}</time>.</small>}
            {provider?.configured && !provider.schedule_ready && !provider.retry_at &&
              <small>The hosted scheduler has not checked in recently. You can still collect now.</small>}
            {budget?.can_reserve === false && <small>{collectionBudgetStatus(budget)}.</small>}
          </div>}
          {item.eligibility==='approved' && (provider?.configured || item.scheduled_by) &&
            <SourceSchedule key={[item.id,item.scheduled_by,item.schedule_mode,item.schedule_minutes,item.schedule_local_time,item.schedule_mode==='once' && item.next_collection_at].join(':')}
              action={schedule} source={item.id} mode={item.schedule_mode??'interval'} minutes={item.schedule_minutes??60}
              time={item.schedule_local_time?.slice(0,5) ?? (item.schedule_mode==='once' ? scheduled?.time : undefined) ?? '09:00'}
              date={item.schedule_mode==='once' ? scheduled?.day??'' : ''} active={!!item.scheduled_by} summary={scheduleSummary}/>}
          <details className={styles.sourceDisclosure}><summary>Review collection rights <ChevronDown size={15} aria-hidden="true"/></summary>
            <SourceEligibility eligibility={item.eligibility} rights={item.rights_note??''}
              action={saveSourceEligibility.bind(null,wid,item.id)}/>
          </details>
        </> : scheduleSummary && <p className={styles.scheduleReadonly}><CalendarClock size={16} aria-hidden="true"/><span>{scheduleSummary}</span></p>}
        {canEdit && <div className={styles.sourceManagement} role="group" aria-label={'Manage '+item.name}>
          <DetailSheet title="Edit source" description={item.name} triggerVariant="ghost"
            label={<><Pencil aria-hidden="true"/>Edit source</>} accessibleLabel={'Edit source '+item.name}>
            <RecordEditForm action={editListeningSource.bind(null,wid,item.id,item.platform)} kind="source">
              <Field label="Source name"><Input name="name" defaultValue={item.name} maxLength={100} required/></Field>
              <Field label="Public reference"><Input name="reference" defaultValue={item.reference} maxLength={100} required/></Field>
              <FormSelect label="Monitoring purpose" name="purpose" defaultValue={item.listening_purpose}
                options={Object.entries(listeningPurposes).map(([value,label])=>({value,label}))}/>
              <Field label="Brand name"><Input name="brand" defaultValue={item.brand_name} maxLength={100}/></Field>
              <p className="text-sm text-muted-foreground">Changing the monitoring purpose moves existing posts to the matching view and keeps the collection schedule. Changing the public reference requires a new approval.</p>
            </RecordEditForm>
          </DetailSheet>
          {ctx.sectionLevels.listening==='full' && <DeleteRecordDialog kind="source" name={item.name}
            action={deleteWorkspaceRecord.bind(null,wid,'source',item.id)}/>}
        </div>}
      </article>
    })}</section> : <section className="panel"><Empty title="No sources registered">Create a project, then register a source and review its collection rights.</Empty></section>}
    <CollectionUsage rows={dailyUsage?.data ?? []}/>
    <section className="panel table-panel history">
      <div className="panel-header"><div><h2>Collection history</h2><p>Latest 25 runs · One page per run · Up to 20 supplier requests per workspace per budget day</p></div>
        <div className="flex flex-wrap items-center gap-2">
          <SignalsLiveBanner workspace={wid} refreshWhileCollecting={collecting}/>
          {canClearHistory && runs.some(run=>run.state!=='queued' && run.state!=='running') &&
            <RecordRemovalDialog label="Clear history" accessibleLabel="Clear collection history" triggerVariant="ghost"
              description="Clear finished runs from this history? Signals, quota usage, and supplier charges are kept."
              action={removeCollectionHistory.bind(null,wid,null)}/>}
        </div>
      </div>
      {runs.length ? <table><thead><tr><th>Source</th><th>Status</th><th>New signals</th><th>Supplier credits</th><th>Quota used</th><th>Requested</th>{canClearHistory && <th>Actions</th>}</tr></thead><tbody>
        {runs.map(run=><tr key={run.id}>
          <th scope="row">{sourceNames.get(run.source_id)??'Source'}<small className="block font-normal">{run.approval_triggered?'After approval':run.scheduled?'Scheduled':'Manual'} · {run.parent_signal_id?'Comments':'Feed'}</small></th>
          <td><span className={'badge '+(run.state==='complete'?'badge-green':'capitalize')}>{label(run.state)}</span></td>
          <td>{run.rows_saved}</td><td>{run.credits??'Unknown'}</td><td>{run.rows_saved>0 ? run.credits??0 : 0}</td><td><time dateTime={run.created_at}>{formatPortalTime(run.created_at)}</time></td>
          {canClearHistory && <td>{run.state!=='queued' && run.state!=='running' && <RecordRemovalDialog label="Remove run" size="sm"
            accessibleLabel={'Remove collection run requested '+formatPortalTime(run.created_at)}
            description="Remove this run from history? Signals, quota usage, and supplier charges are kept."
            action={removeCollectionHistory.bind(null,wid,run.id)}/>}</td>}
        </tr>)}
      </tbody></table> : <Empty title="No collection runs">An approved source requires provider configuration before collection can be queued.</Empty>}
    </section>
  </>
}

export async function Signals({ ctx,query }: {ctx:Context;query:Query}) {
  const wid = ctx.workspace.id
  const id = nullableId(query.id)
  const parent = nullableId(query.parent)
  const term = onlyString(query.q).slice(0,120)
  const sentiment = signalSentiment.safeParse(onlyString(query.sentiment)).data
  const source = nullableId(query.source)
  const requestedTopic = onlyString(query.topic)
  const topic = requestedTopic==='unclassified' ? requestedTopic : signalTopicName.safeParse(requestedTopic).data
  const evidence = z.enum(evidenceTypes).safeParse(onlyString(query.evidence)).data
  const segment = z.enum(signalSegments).safeParse(onlyString(query.segment)).data
  const flag = z.enum(alertTypes).safeParse(onlyString(query.flag)).data
  const period = onlyString(query.period) === '30d' ? '30d' : ''
  const recentFirst = onlyString(query.order)==='recent'
  const page = Math.min(1000, Math.max(1, Number.parseInt(onlyString(query.page),10)||1))
  const admin = sourceAdmins.includes(ctx.role)
  const canRemove = admin && ctx.listeningWrite && ctx.sectionLevels.listening === 'full'
  const canCreateTask = taskManagers.includes(ctx.role) && ctx.features.includes('tasks')
  const canConfigure = ctx.listeningWrite && ctx.sectionLevels.listening === 'full' && ['owner','admin','manager','analyst'].includes(ctx.role)
  const [result,sourceRows,readiness,alerts,settings,catalog,sentimentCatalog,topicCatalog] = await Promise.all([
    signals(ctx,{term,sentiment,source,id,topic,evidence,segment,flag,parent,recent:!!period,priority:!recentFirst && !parent,page}),
    sources(ctx),
    admin ? collectionProviders(ctx) : null,
    id ? null : ctx.db.rpc('listening_flags',{wid}),
    canConfigure && !id ? ctx.db.rpc('signal_keyword_rules',{wid}) : null,
    canConfigure && !id ? ctx.db.rpc('read_competitor_classifications',{wid}) : null,
    ctx.db.rpc('signal_sentiment_catalog',{wid}),
    id ? null : ctx.db.rpc('workspace_signal_topic_types',{wid}),
  ])
  const sentimentNames = new Map(sentimentCatalog.data?.map(option=>[option.code,option.name]))
  const sentimentName = (code:string) => signalSentimentLabel(code,sentimentNames)
  const builtInSentiments = filterOptions(sentiments,'All sentiments').slice(1)
  const customOptions = (sentimentCatalog.data??[]).map(option=>({
    value:option.code,label:option.name,disabled:option.archived,detail:option.archived?'Retired':undefined,
  }))
  const rules = settings?.error ? undefined : keywordRulesSchema.safeParse(settings?.data).data
  const activeAlerts = alerts?.data?.reduce((total, alert) => total + alert.records, 0) ?? 0
  const emergencyCount = alerts?.data?.filter(alert => alert.flag === 'possible emergency').reduce((total, alert) => total + alert.records, 0) ?? 0
  const reviewAction = workspaceAction.bind(null,wid,'signal-review')
  const collectComments = workspaceAction.bind(null,wid,'collect-comments')
  const path = workspaceViewPath(wid,'signals')
  const sourceById = new Map(sourceRows.map(item=>[item.id,item]))
  const applied = new URLSearchParams()
  for (const [key,value] of Object.entries({ q:term,sentiment,source,topic,evidence,segment,flag,period,id,parent,order:recentFirst?'recent':'' })) {
    if (value) applied.set(key,value)
  }
  const href = (next:number) => {
    const params = new URLSearchParams(applied)
    if (next > 1) params.set('page',String(next))
    return params.size ? path+'?'+params : path
  }
  const additionalCount = [topic,evidence,segment,flag,period].filter(Boolean).length
  return <>
    <PageHeading title="Signals" description="Search collected posts and comments, review sentiment, and follow up." />
    <SignalsLiveBanner workspace={wid} destination={path}/>
    {canConfigure && !id && <details id="classification" open={query.settings==='classification' || undefined} className={`panel ${styles.classification}`}>
      <summary><SlidersHorizontal size={17} aria-hidden="true"/><strong>Segmentation settings</strong><ChevronDown size={16} aria-hidden="true"/></summary>
      <section className={styles.rulesSection} aria-labelledby="signal-keywords">
        <header><div><h3 id="signal-keywords">Signal topic keywords</h3>
          <p>Add English or Arabic phrases to guide topic classification for new evidence.</p></div>
          {ctx.features.includes('integrations') && <Link className="quiet-link" href={workspaceViewPath(wid,'integrations')+'#classification'}>AI settings <ArrowUpRight size={14} aria-hidden="true"/></Link>}
        </header>
        {rules ? <KeywordSettings key={wid} workspace={wid} topics={signalTopics} rules={rules}/>
          : <p role="status">Keyword rules could not be loaded.</p>}
      </section>
      <CategorySettings wid={wid} catalog={catalog?.data}/>
      <SentimentSettings wid={wid} builtIns={builtInSentiments} catalog={sentimentCatalog.data??undefined}/>
    </details>}
    {activeAlerts > 0 && <aside className={`panel ${styles.alertStrip}`} aria-label="Open crisis flags">
      <ShieldAlert className={styles.alertIcon} size={19} aria-hidden="true"/>
      <div>
        <strong>{activeAlerts} unresolved {activeAlerts === 1 ? 'flag' : 'flags'}</strong>
        <p>Last seven days{emergencyCount > 0 && ` · ${emergencyCount} possible ${emergencyCount === 1 ? 'emergency' : 'emergencies'}`}</p>
      </div>
      <Link className={buttonVariants({variant:'outline', className:styles.button})} href={workspaceViewPath(wid,'watch')}>
        Open crisis watch <ArrowUpRight size={14} aria-hidden="true"/>
      </Link>
    </aside>}
    {(id || parent) && <Link href={path} className={styles.showAll}>Show all signals</Link>}
    {parent && <p><Link href={path+'?id='+parent} className={styles.showAll}>Back to post</Link></p>}
    <form method="get" action={path} className={`panel ${styles.filters}`} aria-label="Filter signals">
      {parent && <input type="hidden" name="parent" value={parent}/>}
      <div className={styles.primaryFilters}>
        <Field label="Search content"><Input name="q" type="search" maxLength={120} dir="auto" defaultValue={term} placeholder="Search in English or Arabic"/></Field>
        <FilterSelect label="Sentiment" name="sentiment" value={sentiment??''} options={[
          {value:'',label:'All sentiments'}, ...builtInSentiments,
          ...customOptions.map(option=>({...option,disabled:false})),
          ...(sentiment?.startsWith('custom_') && !sentimentNames.has(sentiment) ? [{value:sentiment,label:'Custom sentiment'}] : []),
        ]}/>
        <FilterSelect label="Source" name="source" value={source??''} options={[
          { value:'', label:'All sources' },
          ...(source && !sourceById.has(source) ? [{value:source,label:'Selected source'}] : []),
          ...sourceRows.filter(row=>row.listening_purpose!=='competitor' || row.id===source).map(row => ({ value:row.id, label:row.name })),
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
          <FilterSelect label="Flag" name="flag" value={flag??''} options={filterOptions(alertTypes,'All flags')}/>
          <FilterSelect label="Collected" name="period" value={period} options={[{value:'',label:'Any time'},{value:'30d',label:'Last 30 days'}]}/>
        </div>
      </details>
      <div className={styles.filterActions}>
        {!parent && <FilterSelect label="Sort signals" hideLabel name="order" value={recentFirst?'recent':''} options={[
          {value:'',label:'Most relevant'},{value:'recent',label:'Newest collected'},
        ]}/>}
        {applied.size > Number(Boolean(id)) && <Link href={path} className={buttonVariants({variant:'ghost', className:styles.button})}>Clear filters</Link>}
        <Button type="submit" size="lg" className={styles.button}>Apply filters</Button>
      </div>
    </form>
    <p id="signal-results" className="result-count">{result.total.toLocaleString('en')} matching {result.total===1?'signal':'signals'}</p>
    {result.rows.length ? <div className="signal-list">{result.rows.map(row=>{
      const origin = sourceById.get(row.source_id)
      return <article className="panel signal-record" key={row.id}>
        <header><div><strong>{origin?.name??'Source'}</strong><small>{origin?providerNames[origin.provider]:'Provider unavailable'} · {label(row.evidence_kind)} · {row.published_at?'Published':'Observed'} <time dateTime={row.published_at??row.observed_at}>{formatPortalTime(row.published_at??row.observed_at)}</time></small></div>
          <div className={`chips ${styles.chips}`}>
            {row.alert_type && <span className="badge signal-alert"><ShieldAlert size={14} aria-hidden="true"/>{row.alert_type}</span>}
            <span className={'badge sentiment-'+row.sentiment}><bdi>{sentimentName(row.sentiment)}</bdi></span>
            {row.topic && <span className="badge">{row.topic}</span>}
            {row.classification_method==='keyword' && <span className="badge">Keyword match</span>}
            {row.segment && row.segment!=='unassigned' && <span className="badge">{row.segment}</span>}
            <span className="badge">{label(row.review_status)}</span>
          </div>
        </header>
        <p dir="auto">{row.content||'Text unavailable'}</p>
        {row.summary && <div className="signal-summary"><p dir="auto">{row.summary}</p><CopySignalSummary summary={row.summary}/></div>}
        <div className="signal-actions"><span>{signalCount(row.reactions,'reaction')}
          {row.evidence_kind==='post' && <> · {signalCount(row.comment_count,'comment')} · {signalCount(row.shares,'share')}</>}</span>
          {row.evidence_kind==='post' && <Link className={styles.evidenceLink} href={path+'?parent='+row.id}>View collected comments</Link>}
          {row.parent_signal_id && <Link className={styles.evidenceLink} href={path+'?id='+row.parent_signal_id}>Parent post</Link>}
          {row.url ? <a href={row.url} rel="noreferrer" target="_blank" className={styles.evidenceLink}>Open original <ArrowUpRight size={15}/></a> : null}</div>
        {row.metrics_observed_at && <small className={styles.metricsTime}>Engagement observed <time dateTime={row.metrics_observed_at}>{formatPortalTime(row.metrics_observed_at)}</time></small>}
        {ctx.listeningWrite && (listeningRoles.includes(ctx.role)||ctx.role==='lead') ? <details className={`record-details ${styles.reviewDisclosure}`}><summary>Review signal <ChevronDown size={14} aria-hidden="true"/></summary>
          <form action={reviewAction} className="form-grid"><input type="hidden" name="signal" value={row.id}/>{id && <input type="hidden" name="focus" value="yes"/>}
            <FormSelect label="Sentiment" name="sentiment" defaultValue={row.sentiment} options={[
              ...builtInSentiments, ...customOptions.filter(option=>!option.disabled || option.value===row.sentiment)
                .map(option=>({...option,disabled:false})),
              ...(row.sentiment.startsWith('custom_') && !sentimentNames.has(row.sentiment) ? [{value:row.sentiment,label:sentimentName(row.sentiment)}] : []),
            ]}/>
            <FormSelect label="Review status" name="review" defaultValue={row.review_status} options={reviews.map(value=>({value,label:label(value)}))}/>
            <div className="form-actions"><Submit secondary>Save review</Submit></div>
          </form></details> : null}
        <div className="signal-followups">
          {canCreateTask && <Link className={styles.showAll}
            href={workspaceViewPath(wid,'tasks')+'?create=1&signal='+row.id+'#new-task'}>Create task from signal <ArrowUpRight size={15}/></Link>}
          {admin && ctx.listeningWrite && row.evidence_kind==='post' && row.url && origin?.eligibility==='approved' &&
            readiness?.get(origin.provider)?.configured && !readiness.get(origin.provider)?.retry_at &&
            <form action={collectComments}><input type="hidden" name="signal" value={row.id}/><Submit secondary>Collect comments</Submit></form>}
          {canRemove && <RecordRemovalDialog label="Remove signal" accessibleLabel={'Remove signal from '+(origin?.name??'this source')}
            description="Remove this evidence from active listening views for everyone in the workspace? Existing work and saved reports will still be available."
            action={removeListeningRecord.bind(null,wid,'signals',row.id)}/>}
        </div>
      </article>
    })}</div> : <section className="panel"><Empty title="No matching signals">Change the filters or collect evidence from an approved source.</Empty></section>}
    <Pagination label="Signal pages" page={page} total={Math.min(result.total,result.size*1000)} size={result.size} href={n=>href(n)+'#signal-results'}/>
  </>
}

export async function MarketIntelligence({ ctx }: { ctx: Context }) {
  const wid = ctx.workspace.id
  const [breakdown, flags, activity, sentiments] = await Promise.all([
    ctx.db.rpc('listening_breakdown',{wid}),
    ctx.db.rpc('listening_flags',{wid}),
    ctx.db.rpc('listening_activity',{wid}),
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
  const destination = workspaceViewPath(wid,'signals')
  const emergencyCount = flags.data.filter(row=>row.flag==='possible emergency').reduce((sum,row)=>sum+row.records,0)

  return <>
    <PageHeading title="Market Intelligence" description="Follow public conversations and competitor activity across your monitored sources."
      action={<Link className={buttonVariants({variant:'outline',size:'lg'})} href={workspaceViewPath(wid,'sources')}>Manage sources</Link>}/>
    <SignalsLiveBanner workspace={wid} destination={destination}/>
    <div className="hub-links">
      <Link className="panel hub-link" href={destination}>
        <span className="metric-icon"><AudioLines size={18} aria-hidden="true"/></span>
        <div><strong>Signals</strong><p>Browse and review collected posts and comments</p></div><ArrowUpRight size={16} aria-hidden="true"/>
      </Link>
      <Link className="panel hub-link" href={workspaceViewPath(wid,'watch')}>
        <span className="metric-icon"><ShieldAlert size={18} aria-hidden="true"/></span>
        <div><strong>Crisis watch</strong><p>{emergencyCount} possible {emergencyCount===1?'emergency':'emergencies'} awaiting review in the past 7 days</p></div><ArrowUpRight size={16} aria-hidden="true"/>
      </Link>
    </div>
    {activity.data ? <ActivityChart days={activity.data}/> : <section className="panel"><Empty title="Activity chart unavailable">Try again after the database is updated.</Empty></section>}
    <div className="overview-grid">
      <Breakdown title="Topic clusters" data={topicTotals} path={destination} filter="topic"/>
      <Breakdown title="Sentiment" data={sentimentTotals} path={destination} filter="sentiment" names={new Map(sentiments.data?.map(item=>[item.code,item.name]))}/>
    </div>
    {ctx.listeningWrite && <MarketingAdviceCard workspace={wid} canManageProvider={ctx.sectionLevels.integrations==='full' && sourceAdmins.includes(ctx.role) && ctx.features.includes('integrations')}/>}
  </>
}

function Breakdown({title,data,path,filter,names}:{title:string;data:Map<string,number>;path:string;filter:string;names?:Map<string,string>}) {
  const sorted=[...data].sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0]))
  return <section className="panel">
    <header className="panel-header"><div><h2>{title}</h2><p>Signals collected in the last 30 days</p></div></header>
    {sorted.length ? <ul className="queue-list">{sorted.map(([key,total])=><li key={key}>
      <Link href={path+'?'+new URLSearchParams({[filter]:key,period:'30d'})}><strong className="breakdown-label">{signalSentimentLabel(key,names)}</strong></Link>
      <span>{total.toLocaleString('en')}</span>
    </li>)}</ul> : <Empty title="No collected signals">Data will appear after an approved source is collected.</Empty>}
  </section>
}

export async function CrisisWatch({ ctx }: { ctx: Context }) {
  const wid = ctx.workspace.id
  const {data,error} = await ctx.db.rpc('listening_flags',{wid})
  if (error) throw new Error('Crisis alerts are unavailable.')
  const path = workspaceViewPath(wid,'signals')
  const canDismiss = ctx.listeningWrite && ctx.sectionLevels.listening === 'full' && sourceAdmins.includes(ctx.role)
  return <>
    <PageHeading title="Crisis watch" description="Review unresolved safety flags and complaints from the last seven days."/>
    <SignalsLiveBanner workspace={wid} destination={path}/>
    <section className="panel table-panel">
      {data.length ? <table className={styles.crisisTable}><thead><tr><th scope="col">Alert</th><th scope="col" className={styles.crisisTopic}>Topic</th>
        <th scope="col">Signals</th><th scope="col">Actions</th></tr></thead>
        <tbody>{data.map(row=><tr key={row.flag+':'+row.topic_name}>
          <th scope="row"><span className={'badge '+(row.flag==='possible emergency'?'signal-alert':'')}>{row.flag}</span>
            <small className={styles.crisisTopicCompact}>{row.topic_name??'Unclassified'}</small></th>
          <td className={styles.crisisTopic}>{row.topic_name??'Unclassified'}</td><td className="tabular-nums">{row.records}</td>
          <td><div className={styles.crisisActions}>
            <Link className="quiet-link" href={path+'?id='+row.latest_id}>Review latest signal</Link>
            {canDismiss && <RecordRemovalDialog key={row.latest_id} label="Dismiss alert" pendingLabel="Dismissing…"
              accessibleLabel={'Dismiss '+row.flag+' alert for '+(row.topic_name??'unclassified signals')}
              description="Dismiss the current signals in this group from Crisis watch? The evidence stays available in Signals and newly observed alerts can still appear."
              action={removeListeningRecord.bind(null,wid,'crisis',row.latest_id)}/>}
          </div></td>
        </tr>)}</tbody></table> : <Empty title="No unresolved alerts">New safety flags and complaints will appear here as signals are collected.</Empty>}
    </section>
  </>
}

export async function Reports({ ctx }: {ctx:Context}) {
  const items = await reports(ctx)
  const create = workspaceAction.bind(null,ctx.workspace.id,'report')
  const canDelete = sourceAdmins.includes(ctx.role) && ctx.sectionLevels.reports === 'full'
  return <>
    <PageHeading title="Reports" description="Save fixed counts from collected evidence for a selected date range."/>
    {ctx.listeningWrite && ctx.sectionLevels.reports !== 'view' && listeningRoles.includes(ctx.role) ? <details open={!items.length} className="panel create-panel"><summary><Plus size={17}/> Create report</summary>
      <form action={create} className="form-grid">
        <Field label="Report name"><input name="title" required maxLength={100}/></Field>
        <DatePickerField label="From date" name="period_start" required/>
        <DatePickerField label="To date, inclusive" name="period_end" required/>
        <div className="form-actions"><Submit>Save snapshot</Submit></div>
      </form>
    </details> : null}
    {items.length ? <div className="card-grid">{items.map(item=>{
      const window = reportWindow(item.period_start,item.period_end,item.snapshot)
      return <article key={item.id} className="panel item-panel">
      <span className="badge badge-green"><CheckCircle2 size={14}/> Snapshot</span><h2><Link href={'/w/'+ctx.workspace.id+'/reports/'+item.id}>{item.title}</Link></h2>
      <p><time dateTime={window.start}>{formatPortalTime(window.start)}</time> until <time dateTime={window.end}>{formatPortalTime(window.end)}</time></p>
      <dl className="metadata"><div><dt>Signals</dt><dd>{item.snapshot.signals}</dd></div><div><dt>Negative</dt><dd>{item.snapshot.negative}</dd></div>
        <div><dt>Reviewed</dt><dd>{item.snapshot.reviewed}</dd></div><div><dt>Source set</dt><dd>{item.snapshot.sources.length} sources</dd></div></dl>
      <small>Generated <time dateTime={item.created_at}>{formatPortalTime(item.created_at)}</time></small>
      {reportExportRoles.includes(ctx.role) ? <div className="record-details"><a className="quiet-link" href={'/w/'+ctx.workspace.id+'/reports/'+item.id+'/export'}>Download CSV <ArrowUpRight size={15}/></a></div> : null}
      {item.snapshot.sources.length ? <details className="record-details"><summary>View source set</summary>
        <ul>{item.snapshot.sources.map(source=><li key={source.name+source.provider}>{source.name} · {source.provider}</li>)}</ul>
      </details> : null}
      {canDelete && <div className="mt-3"><DeleteRecordDialog kind="report" name={item.title}
        action={deleteWorkspaceRecord.bind(null,ctx.workspace.id,'report',item.id)}/></div>}
    </article>})}</div> : <section className="panel"><Empty title="No report snapshots">Choose a reporting period to record its current source set and counts.</Empty></section>}
  </>
}
