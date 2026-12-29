import Link from 'next/link'
import { ArrowLeft, ArrowUpRight } from 'lucide-react'
import { Empty } from '@/components/fields'
import { PageHeading } from '@/components/page-heading'
import { Pagination } from '@/components/pagination'
import { buttonVariants } from '@/components/ui/button'
import { formatPortalTime } from '@/lib/portal-time'
import { tableState } from '@/lib/table-state'
import { sourceAdmins } from '@/modules/workspace/contracts'
import { clientChoices } from '@/modules/workspace/client-data'
import { collectionProviders, signals } from '@/modules/workspace/data'
import directory from '@/modules/workspace/directory.module.css'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import type { requireWorkspace } from '@/modules/workspace/session'
import { sourceProviderName } from './collection-providers'
import { CopySignalSummary } from './realtime'
import { signalAbilities } from './signal-access'
import { SignalActions, SignalReview } from './signal-controls'
import { SignalFlag, SignalTime } from './signal-facts'
import { listQuery, sentimentChoices, signalKind, signalName, signalNumbers, signalTopicLabel } from './signal-labels'
import { SignalRow } from './signal-row'
import { classificationProviderNames } from './work-classification'
import s from './signal-record.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

/** One post or comment on its own page: the text and its comments on the left, where it stands on the right. */
export async function SignalDetail({ctx,query,id}:{ctx:Context;query:Record<string,string|string[]|undefined>;id:string}) {
  const wid = ctx.workspace.id
  const list = listQuery(new URLSearchParams(Object.entries(query).filter((entry):entry is [string,string]=>typeof entry[1]==='string')).toString())
  list.delete('id')
  const path = workspaceViewPath(wid,'signals'), competitors = list.get('from')==='competitors'
  const rows = new URLSearchParams([...list].filter(([key])=>key!=='from'))
  const listHref = (competitors ? workspaceViewPath(wid,'competitors') : path)+(rows.size ? '?'+rows : '')
  const open = (signal:string) => path+'?'+new URLSearchParams([...list,['id',signal]])
  const back = <Link className={buttonVariants({variant:'outline',size:'lg'})} href={listHref}>
    <ArrowLeft aria-hidden="true"/>Back to {competitors ? 'Competitor Watch' : 'Signals'}</Link>
  const table = tableState(path,query,{prefix:'comment',keep:{...Object.fromEntries(list),id},hash:'#comments'})
  const [{rows:[signal]},comments,catalog,providers,clients,task] = await Promise.all([
    signals(ctx,{id,page:1,size:1}), signals(ctx,{parent:id,page:table.page,size:table.size}),
    ctx.db.rpc('signal_sentiment_catalog',{wid}), sourceAdmins.includes(ctx.role) ? collectionProviders(ctx) : null, clientChoices(ctx),
    ctx.features.includes('tasks') ? ctx.db.from('tasks').select('id,title').eq('workspace_id',wid).eq('signal_id',id)
      .order('created_at',{ascending:false}).limit(1).maybeSingle() : null,
  ])
  if (task?.error) console.warn('Task of a signal unavailable',{code:task.error.code})
  if (!signal) return <><PageHeading title="Signal" description="One post or comment." action={back}/>
    <section className="panel"><Empty title="This signal is no longer here">It was removed from the listening views, or the link is not complete.</Empty></section></>
  const sentiments = sentimentChoices(catalog.data), can = signalAbilities(ctx,providers)
  const name = signalName(signal,true), post = signal.evidence_kind==='post'
  const ai = signal.ai_post_category===signal.post_category && signal.ai_category_provider
  const client = clients.find(({id})=>id===signal.sources.time_account_id)
  const facts = [
    ['Client',client && <bdi key="client">{client.name}</bdi>],
    ['Flag',signal.alert_type && <SignalFlag key="flag" signal={signal}/>],
    ['Topic',signal.topic && <bdi key="topic">{signalTopicLabel(signal.topic)}</bdi>],
    ['Segment',signal.segment && signal.segment!=='unassigned' && signalTopicLabel(signal.segment)],
    ['Category',signal.sources.listening_purpose==='competitor' && signal.post_category],
    ['Classified by',ai ? classificationProviderNames[ai] : signal.classification_method==='keyword' && 'Keyword match'],
  ].filter(([,value])=>value)
  const numbers = signalNumbers(signal)
  return <>
    <PageHeading title={signalKind(signal)} description={<><bdi>{name}</bdi> · <SignalTime signal={signal}/></>} action={back}/>
    <div className={directory.record+' '+s.page}>
      <section className="panel" aria-labelledby="signal-text">
        <header className="panel-header"><h2 id="signal-text">Text</h2>
          {signal.url && <a href={signal.url} rel="noreferrer" target="_blank" className="quiet-link">Open original <ArrowUpRight size={14} aria-hidden="true"/></a>}</header>
        <p className={s.full} dir="auto">{signal.content || <span className="text-muted-foreground">Text unavailable</span>}</p>
        {signal.summary && <div className="signal-summary mx-4 mb-4"><p dir="auto">{signal.summary}</p><CopySignalSummary summary={signal.summary}/></div>}
      </section>
      <aside className={'panel '+directory.recordInfo} aria-label="Signal details">
        <SignalReview {...{wid,signal,name,sentiments}} can={can(signal)} className={directory.facts}/>
        {facts.length>0 && <dl className={directory.facts}>{facts.map(([label,value])=><div key={String(label)}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
        <dl className={directory.facts}>
          {numbers.map(([label,value])=><div key={label}><dt>{label}</dt><dd className="tabular-nums">{value.toLocaleString('en')}</dd></div>)}
          {!numbers.length && <div><dt>Numbers</dt><dd>Not reported</dd></div>}
          {signal.metrics_observed_at && <div><dt>Counted on</dt><dd><time dateTime={signal.metrics_observed_at}>{formatPortalTime(signal.metrics_observed_at)}</time></dd></div>}
        </dl>
        <dl className={directory.facts}>
          <div><dt>Collected on</dt><dd><time dateTime={signal.observed_at}>{formatPortalTime(signal.observed_at)}</time></dd></div>
          <div><dt>Collected by</dt><dd>{sourceProviderName(signal.sources.provider)}</dd></div>
          {signal.parent_signal_id && <div><dt>Written under</dt><dd><Link className="quiet-link" href={open(signal.parent_signal_id)}>Open the post</Link></dd></div>}
        </dl>
        <SignalActions {...{wid,signal,name}} made={task?.data} can={can(signal)} back={new URLSearchParams([...list,['id',id]]).toString()} list={listHref}/>
      </aside>
      {post && <section className={s.comments} id="comments" aria-labelledby="signal-comments">
        <header><h2 id="signal-comments">Collected comments</h2>
          {comments.total>0 && <Link className="quiet-link" href={path+'?parent='+id}>Search and filter these comments</Link>}</header>
        {comments.rows.map(row=><SignalRow key={row.id} {...{wid,sentiments}} signal={row} href={open(row.id)}
          back={new URLSearchParams([...list,['id',id]]).toString()} can={can(row)} reply/>)}
        {!comments.rows.length && <div className="panel"><Empty title="No comments collected">{can(signal).collect ? 'Use Collect comments to ask the platform for them.'
          : 'Comments appear here after they are collected.'}</Empty></div>}
        <Pagination label="Comment pages" page={comments.page} total={comments.total} size={table.size}
          href={n=>table.href({page:String(n)})} sizeHref={n=>table.href({size:String(n)})}/>
      </section>}
    </div>
  </>
}
