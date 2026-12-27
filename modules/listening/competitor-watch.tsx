import { FixedTable } from '@/components/data-table'
import { Button, buttonVariants } from '@/components/ui/button'
import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import { z } from 'zod'
import { BulkBar, BulkPick, BulkPickAll, BulkRows } from '@/components/bulk-actions'
import { Empty } from '@/components/fields'
import { FormSelect } from '@/components/ui/filter-select'
import { PageHeading } from '@/components/page-heading'
import { FilterForm } from '@/components/filter-form'
import { Submit } from '@/components/submit'
import { cn } from '@/lib/utils'
import { DirectorySelect } from '@/modules/workspace/directory-select'
import { collectionProviders, projectNames, projects } from '@/modules/workspace/data'
import { workspaceAction } from '@/modules/workspace/actions'
import { sourceAdmins } from '@/modules/workspace/contracts'
import { RecordRemovalDialog } from '@/modules/workspace/record-controls'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import type { requireWorkspace } from '@/modules/workspace/session'
import { platformNames } from './scrapecreators'
import { signalSentimentLabel } from './signal-sentiment'
import { sourceProviderName } from './collection-providers'
import { classifyWorkRecord } from './work-classification-actions'
import { builtInCompetitorClassifications, classificationProviderNames, competitorClassificationCatalog } from './work-classification'
import { removeListeningRecord } from './removal-actions'
import { changeRecords } from '@/modules/workspace/bulk-changes'
import { formatPortalTime } from '@/lib/portal-time'
import styles from './competitor-watch.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
type Query = Record<string,string|string[]|undefined>
const breakdown = z.array(z.object({label:z.string(),total:z.number(),evidence_id:z.uuid()}))
const voiceResult = z.object({
  sources:z.array(z.string()), evidence:z.number(), denominator:z.number(),
  brands:z.array(z.object({brand:z.string(),mentions:z.number(),sentiment:breakdown,audience:breakdown})),
})
const number = new Intl.NumberFormat('en')
const percent = new Intl.NumberFormat('en',{style:'percent',maximumFractionDigits:1})

function EvidenceLinks({rows,path,names}: {rows:z.infer<typeof breakdown>;path:string;names?:ReadonlyMap<string,string>}) {
  if (!rows.length) return <span className={styles.noEvidence}>No matched comments</span>
  return <ul className={styles.evidenceLinks}>
    {rows.map(row=><li key={row.label}><Link href={path+'?id='+row.evidence_id}>
      <span>{signalSentimentLabel(row.label,names)}</span><strong>{number.format(row.total)}</strong>
    </Link></li>)}
  </ul>
}

const columns = 'id,post_category,content,url,observed_at,published_at,reactions,comment_count,shares,views,metrics_observed_at,review_status,sources!inner(name,brand_name,platform,provider,listening_purpose,eligibility)'
const categoryColumns = `${columns},ai_category_provider,ai_post_category` as const

async function competitorPosts(ctx: Context, projectId: string, days: number|null, category: string, source: string|undefined, includeAI: boolean, filterDismissed: boolean) {
  const signals = ctx.db.from('signals')
  let posts = (includeAI ? signals.select(categoryColumns) : signals.select(columns))
      .eq('workspace_id',ctx.workspace.id).eq('project_id',projectId).eq('evidence_kind','post')
      .eq('sources.listening_purpose','competitor')
  if (days!==null) posts = posts.gte('observed_at',new Date(Date.now()-days*86400000).toISOString())
  if (source) posts = posts.eq('source_id',source)
  if (filterDismissed) posts = posts.is('competitor_dismissed_at',null)
  if (category) posts = posts.eq('post_category',category)
  return posts.order('observed_at',{ascending:false}).order('id').limit(50)
}

async function competitorStream(ctx: Context, projectId: string, days: number|null, category: string, source: string|undefined) {
  for (const categoriesReady of [true,false]) {
    const stream = await competitorPosts(ctx,projectId,days,category,source,categoriesReady,true)
    if (!['42703','PGRST204'].includes(stream.error?.code ?? '')) return { stream, categoriesReady, removalsReady:true }
    if (stream.error?.message.includes('competitor_dismissed_at')) break
  }
  const legacy = await competitorPosts(ctx,projectId,days,category,source,true,false)
  const categoriesReady = !['42703','PGRST204'].includes(legacy.error?.code ?? '')
  const stream = categoriesReady ? legacy : await competitorPosts(ctx,projectId,days,category,source,false,false)
  return { stream, categoriesReady, removalsReady:false }
}

export async function CompetitorWatch({ctx,query={}}:{ctx:Context;query?:Query}) {
  const [projectRows,defaultSource,catalog] = await Promise.all([
    ctx.features.includes('projects') ? projects(ctx) : [],ctx.db.from('sources').select('project_id').eq('workspace_id',ctx.workspace.id)
      .eq('listening_purpose','competitor').order('created_at').order('id').limit(1).maybeSingle(),
    ctx.db.rpc('read_competitor_classifications',{wid:ctx.workspace.id}),
  ])
  const categories = competitorClassificationCatalog.safeParse(catalog.data).data ?? builtInCompetitorClassifications
  const selected=z.uuid().safeParse(query.project).data
  const fallback=defaultSource.data?.project_id
  const names=await projectNames(ctx,[selected??null,fallback??null],projectRows)
  const id=selected && names.has(selected) ? selected : fallback && names.has(fallback) ? fallback : projectRows[0]?.id ?? fallback
  const project=id ? {id,name:names.get(id)??'Source project'} : null
  const choices=projectRows.slice(0,100)
  if (project && !choices.some(row=>row.id===project.id)) choices.unshift(project)
  const source = z.uuid().safeParse(query.source).data
  const category = query.category==='Other post' ? 'Other' : categories.find(definition=>definition.name===query.category)?.name ?? ''
  const days = query.days==='all' ? null : query.days==='7' ? 7 : query.days==='90' ? 90 : 30
  const windowFilter = days===null ? 'all' : String(days)
  const canManageCategories = ctx.listeningWrite && ctx.sectionLevels.listening === 'full'
    && ['owner','admin','manager','analyst'].includes(ctx.role)
  const heading = <PageHeading title="Competitor Watch"
    description="Compare brand mentions and review publishing activity across the sources in a project."
    action={canManageCategories && <Link className={buttonVariants({variant:'outline',size:'lg',className:styles.filterButton})}
      href={'/w/'+ctx.workspace.id+'/listening/signals?settings=classification#competitor-categories'}>
      Manage post categories <ArrowUpRight data-icon="inline-end" aria-hidden="true"/>
    </Link>}/>
  if (!project) return <>{heading}<section className="panel"><Empty title="No projects">Create a project and register its competitor accounts.</Empty></section></>
  const canCollect = ctx.listeningWrite && sourceAdmins.includes(ctx.role)
  const [voice, { stream, categoriesReady, removalsReady }, readiness, sentimentCatalog] = await Promise.all([
    ctx.db.rpc('facebook_voice',{wid:ctx.workspace.id,pid:project.id,days:days??90}),
    competitorStream(ctx,project.id,days,category,source),
    canCollect ? collectionProviders(ctx) : null,
    ctx.db.rpc('signal_sentiment_catalog',{wid:ctx.workspace.id}),
  ])
  if (voice.error || stream.error) throw new Error('Competitor evidence is unavailable.')
  const shares = voiceResult.parse(voice.data)
  const sentimentNames = new Map(sentimentCatalog.data?.map(option=>[option.code,option.name]))
  const signalsPath = '/w/'+ctx.workspace.id+'/listening/signals'
  const collectComments = workspaceAction.bind(null,ctx.workspace.id,'collect-comments')
  const canRemove = removalsReady && ctx.listeningWrite && ctx.sectionLevels.listening === 'full' && sourceAdmins.includes(ctx.role)
  return <>{heading}
    <FilterForm action={workspaceViewPath(ctx.workspace.id,'competitors')} className={'panel '+styles.filters} aria-label="Filter competitor posts">
      <DirectorySelect key={project.id} scope="projects" wid={ctx.workspace.id} name="project" selected={project.id}
        items={choices} more={projectRows.length>100}/>
      <FormSelect label="Observation window" name="days" defaultValue={windowFilter}
        options={[...[7,30,90].map(days=>({value:String(days),label:'Last '+days+' days'})),{value:'all',label:'All dates'}]}/>
      <FormSelect label="Post category" name="category" defaultValue={category}
        options={[{value:'',label:'All categories'}, ...categories.map(({name,description})=>({value:name,label:name,detail:description}))]}/>
      <Button type="submit" size="lg" className={styles.filterButton}>Apply filters</Button>
    </FilterForm>
    <section className={'panel '+styles.voice} aria-labelledby="facebook-voice">
      <header className="panel-header"><h2 id="facebook-voice">Facebook share of voice</h2>{days===null && <span className="badge">Last 90 days</span>}</header>
      {shares.denominator>0 && <ul className={styles.brandShares} aria-label="Share of brand mentions" data-work-chart>
        {shares.brands.map(brand=><li key={brand.brand}>
          <bdi>{brand.brand}</bdi>
          <span>{number.format(brand.mentions)} · <strong>{percent.format(brand.mentions/shares.denominator)}</strong></span>
          <meter min={0} max={shares.denominator} value={brand.mentions} aria-hidden="true"/>
        </li>)}
      </ul>}
      <dl className={styles.coverage}>
        <div><dt>Distinct posts and comments</dt><dd>{number.format(shares.evidence)}</dd></div>
        <div><dt>Brand mentions</dt><dd>{number.format(shares.denominator)}</dd></div>
        <div><dt>Registered Facebook sources</dt><dd>{number.format(shares.sources.length)}</dd></div>
      </dl>
      {shares.denominator ? <FixedTable label="Comment evidence by brand"><thead><tr><th scope="col">Brand</th><th scope="col">Mentions</th>
        <th scope="col">Share</th><th scope="col">Comment sentiment</th>
        <th scope="col">Audience discussion</th></tr></thead><tbody>
        {shares.brands.map(brand=>{
          const share = brand.mentions/shares.denominator
          return <tr key={brand.brand}>
            <th scope="row"><bdi>{brand.brand}</bdi></th>
            <td>{number.format(brand.mentions)}</td>
            <td><strong>{percent.format(share)}</strong></td>
            <td><EvidenceLinks rows={brand.sentiment} path={signalsPath} names={sentimentNames}/></td>
            <td><EvidenceLinks rows={brand.audience} path={signalsPath}/></td>
          </tr>
        })}
      </tbody></FixedTable> : <Empty title="No matching brand mentions">The collected Facebook evidence in this window contains no tracked brand names.</Empty>}
      <details className={styles.methodology}><summary>Calculation and source coverage</summary>
        <p>Each retained post or comment counts once for each tracked brand named in its text. Share divides a brand’s mentions by all matched brand mentions. Duplicate Facebook IDs count once per evidence type. The window uses the first observation date. Sentiment and audience counts use matching comments only. Audience labels describe the conversation, and each count links to an example.</p>
        <p>Tracked brands · {shares.brands.map(b=>b.brand).join(', ')||'None configured'}</p>
        <p>Facebook sources · {shares.sources.join(', ')||'None registered'}</p>
      </details>
    </section>
    <div className="panel-header"><div><h2>Competitor posts</h2><p>{source ? 'Selected source · ' : ''}Up to 50 posts, newest first.</p></div>
      {source && <Link className={buttonVariants({variant:'outline'})}
        href={'?'+new URLSearchParams({project:project.id,days:windowFilter,category})}>Show all sources</Link>}
    </div>
    {stream.data.length ? <BulkRows noun="post" rows={canRemove ? stream.data.map(post=>({id:post.id,
      name:post.sources.brand_name+' · '+(post.content.trim().slice(0,80) || formatPortalTime(post.published_at??post.observed_at))})) : []}>
      <div className="mb-2"><BulkPickAll label="Select all posts"/></div><div className="signal-list">{stream.data.map(post=>{
      const candidate = 'ai_post_category' in post && post.ai_post_category===post.post_category ? post.ai_category_provider : null
      const provider = candidate==='gemini' || candidate==='openai' || candidate==='anthropic' ? candidate : null
      const collector = readiness?.get(post.sources.provider)
      return <article className="panel signal-record" key={post.id}>
      <header><div><strong>{post.sources.brand_name} · {post.sources.name}</strong><small>{platformNames[post.sources.platform as keyof typeof platformNames]} · {sourceProviderName(post.sources.provider)} · {post.published_at ? 'Published' : 'Observed'} <time dateTime={post.published_at??post.observed_at}>{formatPortalTime(post.published_at??post.observed_at)}</time></small></div>
        <div className="chips"><span className={'badge '+(['Launch','Service','Announcement','Events'].includes(post.post_category??'')?'badge-green':'')}>{post.post_category}</span>{provider && <span className="badge">{classificationProviderNames[provider]}</span>}<span className="badge">{post.review_status}</span><BulkPick id={post.id}/></div></header>
      <p dir="auto">{post.content||'Post text unavailable'}</p>
      <dl className="metadata">{Object.entries({Reactions:post.reactions,Comments:post.comment_count,Shares:post.shares,Views:post.views}).map(([metric,value])=><div key={metric}><dt>{metric}</dt><dd>{value?.toLocaleString('en')??'Unavailable'}</dd></div>)}</dl>
      <footer className={styles.postFooter}>
        <small className={styles.metricsObserved}>{post.metrics_observed_at
          ? <>Metrics observed <time dateTime={post.metrics_observed_at}>{formatPortalTime(post.metrics_observed_at)}</time></>
          : 'Metric observation date unavailable'}</small>
        <div className={styles.postControls}>
          <Link className={buttonVariants({size:'lg',className:styles.reviewEvidence})} href={signalsPath+'?id='+post.id}>Review evidence</Link>
          <Link className={buttonVariants({variant:'outline',size:'lg'})} href={signalsPath+'?parent='+post.id}>View comments</Link>
          {collector?.configured && !collector.retry_at && post.url && post.sources.eligibility==='approved' &&
            <form action={collectComments}>
              <input type="hidden" name="signal" value={post.id}/>
              <input type="hidden" name="origin" value="competitors"/>
              <input type="hidden" name="project" value={project.id}/>
              <input type="hidden" name="days" value={windowFilter}/>
              <input type="hidden" name="category" value={category}/>
              {source && <input type="hidden" name="source_filter" value={source}/>}
              <Submit secondary>Collect comments</Submit>
            </form>}
          {post.url && <a className={cn(buttonVariants({variant:'outline',size:'lg'}))} href={post.url} rel="noreferrer" target="_blank">
            Open post <ArrowUpRight data-icon="inline-end" aria-hidden="true"/>
          </a>}
          {categoriesReady && ctx.sectionLevels.listening!=='view' && ctx.listeningWrite && post.content.trim() && post.sources.eligibility==='approved' &&
            <form action={classifyWorkRecord.bind(null,ctx.workspace.id,'competitor',post.id,{project:project.id,days:windowFilter,category,...(source && {source})})}>
              <Submit secondary>{provider ? 'Reclassify with AI' : 'Classify with AI'}</Submit>
            </form>}
          {canRemove && <RecordRemovalDialog label="Remove post" accessibleLabel={'Remove post from '+post.sources.name} triggerVariant="ghost"
            description="Remove this post from Competitor Watch for everyone in this workspace? Existing evidence links and collection records are kept."
            action={removeListeningRecord.bind(null,ctx.workspace.id,'competitor',post.id)}/>}
        </div>
      </footer>
    </article>})}</div>
      <BulkBar actions={[{label:'Remove',done:'removed',run:changeRecords.bind(null,ctx.workspace.id,'removePosts'),
        confirm:'They leave Competitor Watch for everyone in this workspace. Existing evidence links and collection records are kept.'}]}/>
    </BulkRows> : <section className="panel"><Empty title="No competitor posts">Register a competitor source for this project or choose a longer window.</Empty></section>}
  </>
}
