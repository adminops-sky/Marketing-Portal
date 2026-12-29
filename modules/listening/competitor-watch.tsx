import { FixedTable } from '@/components/data-table'
import { Button, buttonVariants } from '@/components/ui/button'
import Link from 'next/link'
import { z } from 'zod'
import { BulkBar, BulkPickAll, BulkRows } from '@/components/bulk-actions'
import { Empty, Field } from '@/components/fields'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { PageHeading } from '@/components/page-heading'
import { Pagination } from '@/components/pagination'
import { FilterForm } from '@/components/filter-form'
import { formatPortalTime } from '@/lib/portal-time'
import { tableState } from '@/lib/table-state'
import { DirectorySelect } from '@/modules/workspace/directory-select'
import { clientChoices } from '@/modules/workspace/client-data'
import { clientProjects, collectionProviders, projectNames, signals } from '@/modules/workspace/data'
import { sourceAdmins } from '@/modules/workspace/contracts'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import type { requireWorkspace } from '@/modules/workspace/session'
import { LabelsButton } from './label-settings'
import { canRemoveSignals, canSetLabels, signalAbilities } from './signal-access'
import { sentimentChoices, signalName, textStart } from './signal-labels'
import { SignalRow } from './signal-row'
import { signalSentimentLabel } from './signal-sentiment'
import { builtInCompetitorClassifications, competitorClassificationCatalog } from './work-classification'
import { changeRecords } from '@/modules/workspace/bulk-changes'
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

function EvidenceLinks({rows,href,names}: {rows:z.infer<typeof breakdown>;href:(id:string)=>string;names?:ReadonlyMap<string,string>}) {
  if (!rows.length) return <span className={styles.noEvidence}>No matched comments</span>
  return <ul className={styles.evidenceLinks}>
    {rows.map(row=><li key={row.label}><Link href={href(row.evidence_id)}>
      <span>{signalSentimentLabel(row.label,names)}</span><strong>{number.format(row.total)}</strong>
    </Link></li>)}
  </ul>
}

export async function CompetitorWatch({ctx,query={}}:{ctx:Context;query?:Query}) {
  const [projectRows,clients,defaultSource,catalog] = await Promise.all([
    ctx.features.includes('projects') ? clientProjects(ctx) : [],clientChoices(ctx),ctx.db.from('sources').select('project_id').eq('workspace_id',ctx.workspace.id)
      .eq('listening_purpose','competitor').order('created_at').order('id').limit(1).maybeSingle(),
    ctx.db.rpc('read_competitor_classifications',{wid:ctx.workspace.id}),
  ])
  const categories = competitorClassificationCatalog.safeParse(catalog.data).data ?? builtInCompetitorClassifications
  const selected=z.uuid().safeParse(query.project).data
  const fallback=defaultSource.data?.project_id
  const names=await projectNames(ctx,[selected??null,fallback??null],projectRows)
  const id=selected && names.has(selected) ? selected : fallback && names.has(fallback) ? fallback : projectRows[0]?.id ?? fallback
  const project=id ? projectRows.find(row=>row.id===id) ?? {id,name:names.get(id)??'Source project',client_id:null} : null
  const listed=projectRows.slice(0,100)
  if (project && !listed.some(row=>row.id===project.id)) listed.unshift(project)
  const clientNames=new Map(clients.map(({id,name})=>[id,name]))
  // shortcut: with more than 100 projects, "Find" and the next pages show names without the client, add it to directoryOptions then.
  const projectChoices=listed.map(({id,name,client_id})=>({id,name:[clientNames.get(client_id ?? ''),name].filter(Boolean).join(': ')})).sort((a,b)=>a.name.localeCompare(b.name))
  const source = z.uuid().safeParse(query.source).data
  const category = query.category==='Other post' ? 'Other' : categories.find(definition=>definition.name===query.category)?.name ?? ''
  const days = query.days==='all' ? null : query.days==='7' ? 7 : query.days==='90' ? 90 : 30
  const windowFilter = days===null ? 'all' : String(days)
  const term = typeof query.q==='string' ? query.q.slice(0,120) : ''
  const path = workspaceViewPath(ctx.workspace.id,'competitors')
  const table = tableState(path,query,{filters:{q:term,category,source:source??''},hash:'#posts',
    keep:{...(project && {project:project.id}),...(days!==30 && {days:windowFilter})}})
  const here = new URLSearchParams({...table.params,...(table.page>1 && {page:String(table.page)})})
  const heading = <PageHeading title="Competitor Watch"
    description="Compare brand mentions and review publishing activity across the sources in a project."
    action={canSetLabels(ctx) && <LabelsButton ctx={ctx} path={path} params={here} tab="categories" asked={query.settings}/>}/>
  if (!project) return <>{heading}<section className="panel"><Empty title="No projects">Add a project for a client, then add its competitors in Sources.</Empty></section></>
  const [voice, posts, readiness, sentimentCatalog] = await Promise.all([
    ctx.db.rpc('facebook_voice',{wid:ctx.workspace.id,pid:project.id,days:days??90}),
    signals(ctx,{term,source,days,competitor:{project:project.id,category},page:table.page,size:table.size}),
    sourceAdmins.includes(ctx.role) ? collectionProviders(ctx) : null,
    ctx.db.rpc('signal_sentiment_catalog',{wid:ctx.workspace.id}),
  ])
  if (voice.error) throw new Error('Competitor evidence is unavailable.')
  const shares = voiceResult.parse(voice.data)
  const sentimentNames = new Map(sentimentCatalog.data?.map(option=>[option.code,option.name]))
  const canRemove = canRemoveSignals(ctx), can = signalAbilities(ctx,readiness), choices = sentimentChoices(sentimentCatalog.data)
  // A signal opened from here leads back to these rows.
  const open = (id:string) => workspaceViewPath(ctx.workspace.id,'signals')+'?'+new URLSearchParams([['from','competitors'],...here,['id',id]])
  const hidden = (values:Record<string,string>) => Object.entries(values).map(([name,value])=>value && <input key={name} type="hidden" name={name} value={value}/>)
  return <>{heading}
    <FilterForm action={path} className={'panel '+styles.filters} aria-label="Choose a project and period">
      {hidden({q:term,category,size:table.kept.size ?? ''})}
      <DirectorySelect key={project.id} scope="projects" wid={ctx.workspace.id} name="project" selected={project.id}
        items={projectChoices} more={projectRows.length>100}/>
      <FormSelect label="Observation window" name="days" defaultValue={windowFilter}
        options={[...[7,30,90].map(days=>({value:String(days),label:'Last '+days+' days'})),{value:'all',label:'All dates'}]}/>
      <Button type="submit" variant="outline" size="lg" className={styles.filterButton}>Apply</Button>
    </FilterForm>
    <section className={'panel '+styles.voice} aria-labelledby="facebook-voice">
      <header className="panel-header"><h2 id="facebook-voice">Facebook share of voice</h2>{days===null && <span className="badge">Last 90 days</span>}</header>
      <dl className={styles.coverage}>
        <div><dt>Distinct posts and comments</dt><dd>{number.format(shares.evidence)}</dd></div>
        <div><dt>Brand mentions</dt><dd>{number.format(shares.denominator)}</dd></div>
        <div><dt>Registered Facebook sources</dt><dd>{number.format(shares.sources.length)}</dd></div>
      </dl>
      {shares.denominator ? <FixedTable label="Share of voice by brand"><thead><tr><th scope="col">Brand</th><th scope="col">Mentions</th>
        <th scope="col">Share</th><th scope="col">Comment sentiment</th>
        <th scope="col">Audience discussion</th></tr></thead><tbody>
        {shares.brands.map(brand=>{
          const share = brand.mentions/shares.denominator
          return <tr key={brand.brand}>
            <th scope="row"><bdi>{brand.brand}</bdi></th>
            <td>{number.format(brand.mentions)}</td>
            <td className={styles.share}><strong>{percent.format(share)}</strong><meter min={0} max={1} value={share} aria-hidden="true"/></td>
            <td><EvidenceLinks rows={brand.sentiment} href={open} names={sentimentNames}/></td>
            <td><EvidenceLinks rows={brand.audience} href={open}/></td>
          </tr>
        })}
      </tbody></FixedTable> : <Empty title="No matching brand mentions">The collected Facebook evidence in this window contains no tracked brand names.</Empty>}
      <details className={styles.methodology}><summary>Calculation and source coverage</summary>
        <p>Each retained post or comment counts once for each tracked brand named in its text. Share divides a brand’s mentions by all matched brand mentions. Duplicate Facebook IDs count once per evidence type. The window uses the first observation date. Sentiment and audience counts use matching comments only. Audience labels describe the conversation, and each count links to an example.</p>
        <p>Tracked brands · {shares.brands.map(b=>b.brand).join(', ')||'None configured'}</p>
        <p>Facebook sources · {shares.sources.join(', ')||'None registered'}</p>
      </details>
    </section>
    <div className={styles.posts} id="posts"><h2>Competitor posts</h2><p className="result-count">{number.format(posts.total)} {posts.total===1 ? 'post' : 'posts'}{source ? ' from the selected source' : ''}, newest first</p></div>
    <FilterForm action={path+'#posts'} className={'panel '+styles.filters} aria-label="Filter competitor posts">
      {hidden({...table.kept,source:source??''})}
      <Field label="Search posts"><Input key={term} name="q" type="search" maxLength={120} dir="auto" defaultValue={term} placeholder="Search in English or Arabic"/></Field>
      <FormSelect key={category} label="Post category" name="category" defaultValue={category}
        options={[{value:'',label:'All categories'}, ...categories.map(({name,description})=>({value:name,label:name,detail:description}))]}/>
      <div className={styles.filterActions}><Button type="submit" size="lg" className={styles.filterButton}>Apply filters</Button>
        {table.clear && <Link className={buttonVariants({variant:'ghost',size:'lg'})} href={table.clear}>Clear filters</Link>}</div>
    </FilterForm>
    {posts.rows.length ? <BulkRows noun="post" rows={canRemove ? posts.rows.map(post=>({id:post.id,
      name:signalName(post,true)+' · '+(textStart(post.content,80) || formatPortalTime(post.published_at??post.observed_at))})) : []}>
      <div className="my-2"><BulkPickAll label="Select this page"/></div>
      <div className="signal-list">{posts.rows.map(post=><SignalRow key={post.id} wid={ctx.workspace.id} signal={post} href={open(post.id)} back={here.toString()}
        sentiments={choices} can={can(post)} client={clientNames.get(post.sources.time_account_id??'')} competitors/>)}</div>
      <BulkBar actions={[{label:'Remove',done:'removed',run:changeRecords.bind(null,ctx.workspace.id,'removePosts'),
        confirm:'They leave Competitor Watch for everyone in this workspace. Existing evidence links and collection records are kept.'}]}/>
    </BulkRows> : <section className="panel mt-2"><Empty title="No competitor posts">{table.clear ? 'Change or clear the filters, or choose a longer window.'
      : 'Register a competitor source for this project or choose a longer window.'}</Empty></section>}
    <Pagination label="Competitor post pages" page={posts.page} total={posts.total} size={table.size}
      href={n=>table.href({page:String(n)})} sizeHref={n=>table.href({size:String(n)})}/>
  </>
}
