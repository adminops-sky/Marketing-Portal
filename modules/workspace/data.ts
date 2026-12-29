import 'server-only'
import { cache } from 'react'
import { z } from 'zod'
import type { Database } from '@/lib/supabase'
import type { LoadError } from '@/lib/load-problem'
import { searchPatterns } from '@/modules/listening/scrapecreators'
import type { ModelProvider } from '@/modules/listening/classify'
import { canAdministerAccounts, requireWorkspace } from './session'
import { durationBounds } from './duration-filter'
import { periods,reviewStates,type TimeQuery } from './time-management'
import { closedTasks, type TaskState } from './contracts'
import { teamDirectoryScopedRoles } from './member-profiles'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
type Result = { data: unknown; error: { code?: string } | null }
function read<T>(result: Result, operation: string): T {
  if (result.error) {
    console.error('Workspace read failed', { operation, code: result.error.code })
    throw new Error('Workspace data unavailable')
  }
  return result.data as T
}

/** `brand` is the text from before clients. It only shows while the project has no client. */
export type Project = {id: string; name: string; brand: string; description: string; client_id: string | null}
export type Task = { id: string; project_id: string | null; client_account_id: string | null; signal_id: string | null; title: string; description: string; status: TaskState; priority: string; due_on: string | null; assignee: string | null; review_rating?: number | null; review_note?: string | null; reviewed_at?: string | null; logged_seconds?:number|null }
export type Campaign = {id: string; project_id: string; name: string; objective: string; starts_on: string | null;
  ends_on: string | null; status: string; meta_campaign_id?: string | null; ai_category?:string|null; ai_category_provider?:ModelProvider|null}
type Report = {id: string; title: string; created_at: string; period_start: string; period_end: string;
  snapshot: {signals: number; negative: number; reviewed: number; window_start?: string; window_end?: string;
    sources: {name: string; provider: string}[]}}
/** `source_id` is null for a business search. */
type Sync = { sources: {name:string} | null; id: string; source_id: string | null; state: string; created_at: string; started_at: string | null; credits: number | null; rows_saved: number;
  approval_triggered: boolean; scheduled: boolean; parent_signal_id: string | null }

/** Can be sent before the workspace is known. Read the answer through `workspaceShellContext`. */
export const shellRead = cache(async (db:Database,wid:string) => db.rpc('portal_shell_context',{wid}))

export async function workspaceShellContext(ctx: Context) {
  const wid = ctx.workspace.id
  const { data, error } = await shellRead(ctx.db,wid)
  if (data && !error) return data
  if (!error || !['PGRST202','42883'].includes(error.code)) throw new Error('Workspace menu unavailable')

  // Support databases that have not installed the batched RPC yet.
  const [menu, role, demo, canCreate] = await Promise.all([
    ctx.db.from('workspaces').select('id,name').order('name').order('id').limit(101),
    ctx.platformAdmin ? null : ctx.db.rpc('workspace_member_custom_roles',{wid,member_ids:[ctx.user]}),
    ctx.db.rpc('my_demo_workspace'),
    canAdministerAccounts(),
  ])
  return {
    workspaces:read<{id:string;name:string}[]>(menu,'workspace menu'),
    custom_role:role?.data?.[0]?.name, demo:demo.data===wid, can_create:canCreate, can_delete:ctx.role==='owner', presence:undefined,
  }
}

export async function directoryPage<T>(wanted:number, size:number,
  fetchPage:(from:number,to:number)=>PromiseLike<{data:T[]|null;error:LoadError|null;count:number|null}>) {
  let page=wanted
  const load=()=>fetchPage((page-1)*size,page*size-1)
  let result=await load()
  // The list became shorter after the link was made.
  if (page>1 && (result.error?.code==='PGRST103' || (!result.error && !result.data?.length))) {
    page=1
    result=await load()
  }
  return {rows:result.data ?? [],total:result.count ?? 0,page,error:result.error}
}

type Listing = {page:number;size:number;sort:string}
export const ordering = (sort:string) => [sort.replace(/^-/,''),{ascending:!sort.startsWith('-'),nullsFirst:false}] as const

export function namePattern(term:string) {
  return '%'+term.replace(/[\\%_]/g,ch=>'\\'+ch)+'%'
}

/** The client a list is filtered by. Anything that is not an id is no filter. */
export const askedClient = (query:Record<string,unknown>) => z.uuid().safeParse(query.client).data ?? ''

export const projectSorts=['name']
export function projectDirectory(ctx: Context, {page,size,sort}:Listing, term:string, client:string) {
  return directoryPage<Project>(page,size,(from,to)=>{
    const query=ctx.db.from('projects').select('id,name,brand,description,client_id',{count:'exact'}).eq('workspace_id',ctx.workspace.id)
    if (term) query.ilike('name',namePattern(term))
    if (client) query.eq('client_id',client)
    return query.order(...ordering(sort)).order('id').range(from,to)
  })
}

export async function projectById(ctx:Context,id:string) {
  return read<Project[]>(await ctx.db.from('projects').select('id,name,brand,description,client_id')
    .eq('workspace_id',ctx.workspace.id).eq('id',id),'project')
}

export async function projects(ctx:Context) {
  return read<Pick<Project,'id'|'name'>[]>(await ctx.db.from('projects').select('id,name')
    .eq('workspace_id',ctx.workspace.id).order('name').order('id').limit(101),'project choices')
}

/** Projects with their client, by name. */
// shortcut: the first 1000 projects, load the projects of the chosen client when a workspace has more.
export async function clientProjects(ctx:Context) {
  return read<Pick<Project,'id'|'name'|'client_id'>[]>(await ctx.db.from('projects').select('id,name,client_id')
    .eq('workspace_id',ctx.workspace.id).order('name').order('id').limit(1000),'project choices')
}

// A row may refer to a project beyond the current picker page.
export async function projectNames(ctx:Context,ids:(string|null)[],loaded:Pick<Project,'id'|'name'>[]=[]) {
  const names=new Map(loaded.map(project=>[project.id,project.name]))
  const missing=[...new Set(ids.filter((id):id is string=>!!id && !names.has(id)))]
  if (ctx.features.includes('projects') && missing.length) {
    const {data}=await ctx.db.from('projects').select('id,name').eq('workspace_id',ctx.workspace.id).in('id',missing)
    for (const row of data??[]) names.set(row.id,row.name)
  }
  return names
}

export const missingColumn = (code?:string|null) => code==='42703' || code==='PGRST204'

const closed='('+closedTasks+')'
export const taskSorts=['title','status','due_on','logged_seconds']
export async function tasks(ctx: Context, {page,size,sort}:Listing, {mine,department,person,client,open,selected,term,time}:{
  mine:boolean;department?:string;person?:string;client?:string;open?:boolean;selected?:string;term:string;time:TimeQuery
}) {
  const wid = ctx.workspace.id
  const bounds=durationBounds(selected ? {} : time)
  const option=(value:unknown,choices:object)=>typeof value==='string' && Object.hasOwn(choices,value) ? value : 'all'
  const none={rows:[] as Task[],total:0,reviewsReady:true,page:1,error:null}
  if (!bounds.valid) return {...none,durationError:'Enter valid duration bounds in whole seconds.'}
  // The same tasks that the client page counts: those of the client and those of its projects.
  // shortcut: the project ids go into the address, so a client with more than about 200 projects needs this filter in the database.
  let ofClient=''
  if (client && !selected) {
    const {data,error}=await ctx.db.from('projects').select('id').eq('workspace_id',wid).eq('client_id',client)
    if (error) return {...none,error,durationError:null}
    ofClient='client_account_id.eq.'+client+(data.length ? ',project_id.in.('+data.map(({id})=>id)+')' : '')
  }
  if (ctx.features.includes('time')) {
    const result=await directoryPage(page,size,(from,to)=>{
      const query=ctx.db.rpc('tasks_with_logged_time',{wid,department:department ?? null,person:(mine ? ctx.user : person) ?? null,
        task:selected ?? null,period_code:option(time.taskPeriod,periods),status_filter:option(time.taskReview,reviewStates),
        min_seconds:bounds.min,max_seconds:bounds.max,exclusive_max:bounds.exclusive},{count:'exact'})
      if (ofClient) query.or(ofClient)
      if (open && !selected) query.not('status','in',closed)
      if (term) query.ilike('title',namePattern(term))
      return query.order(...ordering(sort)).order('id').range(from,to)
    })
    if (!result.error?.code || !['PGRST202','42883'].includes(result.error.code))
      return {...result,rows:result.rows as Task[],reviewsReady:true,durationError:null}
  }
  if (!selected && time.duration!==undefined && time.duration!=='any')
    return {...none,durationError:'Duration filtering is unavailable for this workspace.'}
  const fields = 'id,project_id,signal_id,title,description,status,priority,due_on,assignee'
  const load=(columns:string)=>directoryPage<unknown>(page,size,(from,to)=>{
    const query = (department
      ? ctx.db.rpc('department_tasks', { wid, department }, { count:'exact' }).select(columns)
      : ctx.db.from('tasks').select(columns,{count:'exact'})).eq('workspace_id',wid)
    const assignee = mine ? ctx.user : person
    if (assignee) query.eq('assignee',assignee)
    if (ofClient) query.or(ofClient)
    if (open && !selected) query.not('status','in',closed)
    if (selected) query.eq('id',selected).neq('status','cancelled')
    if (term) query.ilike('title',namePattern(term))
    // Logged time comes with the time feature, so it cannot order this list.
    return query.order(...ordering(sort.endsWith('logged_seconds') ? 'due_on' : sort)).order('id').range(from,to)
  })
  let result=await load(fields+',client_account_id,review_rating,review_note,reviewed_at')
  const reviewsReady=!missingColumn(result.error?.code)
  if (!reviewsReady) result=await load(fields+',client_account_id')
  if (missingColumn(result.error?.code)) result=await load(fields)
  return {...result,rows:(result.rows as Task[]).map(task=>({...task,client_account_id:task.client_account_id??null})),reviewsReady,durationError:null}
}

export const taskChoicePage=150
export async function timeTaskChoices(ctx: Context, page:number) {
  const fields = 'id,title,project_id,projects(name)'
  function request<T extends string>(columns:T, from:number, to:number) {
    return ctx.db.from('tasks').select(columns,{count:'exact'}).eq('workspace_id',ctx.workspace.id).neq('status','cancelled')
      .order('due_on',{nullsFirst:false}).order('id').range(from,to)
  }
  const result = await directoryPage(page,taskChoicePage,async (from,to)=>{
    const current = await request(`${fields},time_accounts(name)`,from,to)
    const legacy = current.error?.code==='PGRST200' || missingColumn(current.error?.code)
    return legacy ? request(fields,from,to) : current
  })
  if (result.error) throw new Error('Task choices are unavailable.')
  const rows: {id:string;title:string;project_id:string|null;projects?:{name:string}|null;time_accounts?:{name:string}|null}[] = result.rows
  return {...result,rows:rows.map(row=>({id:row.id,title:row.title,
    destination:row.project_id ? (row.projects?.name ? 'Project · '+row.projects.name : 'Linked project')
      : row.time_accounts?.name ? 'Client · '+row.time_accounts.name : 'Linked client'}))}
}

export const campaignSorts=['name','starts_on','status']
export async function campaigns(ctx:Context,{page,size,sort}:Listing,term:string,status:string,client:string) {
  const columns = 'id,project_id,name,objective,starts_on,ends_on,status'
  const load = (selected:string) => directoryPage<unknown>(page,size,(from,to)=>{
    const query=ctx.db.from('campaigns').select(client ? selected+',projects!inner(client_id)' : selected,{count:'exact'}).eq('workspace_id',ctx.workspace.id)
    if (client) query.eq('projects.client_id',client)
    if (term) query.ilike('name',namePattern(term))
    if (status) query.eq('status',status)
    return query.order(...ordering(sort)).order('id').range(from,to)
  })
  let result=await load(columns+',meta_campaign_id,ai_category,ai_category_provider')
  const categoriesReady=!missingColumn(result.error?.code)
  if (!categoriesReady) result=await load(columns+',meta_campaign_id')
  if (missingColumn(result.error?.code)) result=await load(columns)
  return {...result,rows:result.rows as Campaign[],categoriesReady}
}

export function sourceDirectory(ctx: Context, page:number, size:number) {
  return directoryPage(page,size,(from,to)=>ctx.db.from('sources')
    .select('id,project_id,name,platform,reference,provider,eligibility,rights_note,last_success_at,continuation_available,listening_purpose,brand_name,time_account_id,next_collection_at,schedule_mode,schedule_minutes,schedule_local_time,scheduled_by',{count:'exact'})
    .eq('workspace_id',ctx.workspace.id).order('name').order('id').range(from,to))
}

export async function sources(ctx:Context, selected?:string) {
  const options = () => ctx.db.from('sources').select('id,name,provider,listening_purpose,eligibility,platform')
    .eq('workspace_id',ctx.workspace.id)
  const result = await options().neq('listening_purpose','competitor').order('name').order('id').limit(101)
  if (result.error) throw new Error('Listening sources are unavailable.')
  const rows=result.data.slice(0,100)
  const more=result.data.length>100
  if (!selected || rows.some(row=>row.id===selected)) return {rows,more}
  const current=await options().eq('id',selected).maybeSingle()
  if (current.error) throw new Error('Selected source is unavailable.')
  if (current.data) rows.unshift(current.data)
  return {rows,more}
}

export async function syncRuns(ctx: Context) {
  return read<Sync[]>(await ctx.db.from('sync_runs').select('id,source_id,state,created_at,started_at,credits,rows_saved,approval_triggered,scheduled,parent_signal_id,sources(name)')
    .eq('workspace_id',ctx.workspace.id).is('hidden_at',null).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(25),'collection history')
}

export async function sourceCollectionStatuses(ctx: Context) {
  const result = await ctx.db.rpc('source_collection_status',{wid:ctx.workspace.id})
  if (result.error) throw new Error('Source collection status is unavailable.')
  return new Map(result.data.map(run=>[run.source_id,run]))
}

const signalColumns = `id,source_id,content,url,sentiment,review_status,observed_at,published_at,reactions,comment_count,shares,views,
  metrics_observed_at,evidence_kind,parent_signal_id,alert_type,segment,topic,summary,classification_method,post_category,ai_post_category,
  ai_category_provider,sources!inner(listening_purpose,name,brand_name,platform,provider,eligibility,time_account_id)` as const

/** Posts and comments. With `competitor`, only the posts of a project's competitors. A list without it leaves them out. */
export async function signals(ctx: Context, filters: {
  term?: string; sentiment?: string; source?: string; id?: string; topic?: string; evidence?: string; segment?: string; flag?: string
  client?: string; /** Complaints and possible emergencies that were announced and nobody reviewed. The client page counts the same ones. */ waiting?: boolean
  /** By the time of writing. All posts of one collection have the same time of collection. */ newest?: boolean
  parent?: string; days?: number|null; priority?: boolean; competitor?: {project:string;category:string}; page: number; size: number
}) {
  const {competitor} = filters
  const result = await directoryPage(filters.page,filters.size,(from,to)=>{
    let query = ctx.db.from('signals').select(signalColumns,{count:'exact'}).eq('workspace_id',ctx.workspace.id)
    if (competitor) {
      query = query.eq('project_id',competitor.project).eq('evidence_kind','post').eq('sources.listening_purpose','competitor').is('competitor_dismissed_at',null)
      if (competitor.category) query = query.eq('post_category',competitor.category)
    } else if (!filters.id && !filters.parent) query = query.neq('sources.listening_purpose','competitor')
    if (filters.id) query = query.eq('id', filters.id)
    if (filters.parent) query = query.eq('parent_signal_id', filters.parent)
    if (filters.sentiment) query = query.eq('sentiment', filters.sentiment)
    if (filters.source) query = query.eq('source_id', filters.source)
    if (filters.client) query = query.eq('sources.time_account_id', filters.client)
    if (filters.waiting) query = query.not('alert_type','is',null).eq('review_status','pending').not('alerted_at','is',null).is('crisis_dismissed_at',null)
    if (filters.evidence) query = query.eq('evidence_kind', filters.evidence)
    if (filters.segment === 'unassigned') query = query.or('segment.is.null,segment.eq.unassigned')
    else if (filters.segment) query = query.eq('segment', filters.segment)
    if (filters.flag) query = query.eq('alert_type', filters.flag)
    if (filters.days) query = query.gte('observed_at', new Date(Date.now() - filters.days * 86_400_000).toISOString())
    if (filters.topic === 'unclassified') query = query.is('topic',null)
    else if (filters.topic) query = query.eq('topic',filters.topic)
    for (const pattern of searchPatterns(filters.term ?? '')) query = query.regexMatch('search_text',pattern)
    if (filters.priority) query = query.order('priority_score',{ascending:false})
    if (filters.newest) query = query.order('published_at',{ascending:false,nullsFirst:false})
    return query.order('observed_at',{ascending:false}).order('id').range(from,to)
  })
  if (result.error) throw new Error('Signals are unavailable.')
  return result
}
export type Signal = Awaited<ReturnType<typeof signals>>['rows'][number]

export async function reports(ctx: Context, page:number, size:number) {
  const result = await directoryPage(page,size,(from,to)=>ctx.db.from('reports')
    .select('id,title,created_at,period_start,period_end,snapshot',{count:'exact'})
    .eq('workspace_id',ctx.workspace.id).order('created_at',{ascending:false}).order('id',{ascending:false}).range(from,to))
  return {...result,rows:result.rows as Report[]}
}

export async function personalTotals(ctx: Context) {
  const wid = ctx.workspace.id
  const showProjects = ctx.features.includes('projects')
  if (!showProjects && !ctx.listening) return {projects:null,sources:null,signals:undefined,negative:undefined,review_queue:undefined}
  const result = await ctx.db.rpc('personal_dashboard_totals',{wid,show_listening:ctx.listening,show_projects:showProjects})
  if (result.error && ['42883','PGRST202'].includes(result.error.code)) {
    return read<NonNullable<typeof result.data>>(await ctx.db.rpc('overview',{wid}),'overview')
  }
  return read<typeof result.data>(result,'personal totals')
}

export async function directory(ctx: Context) {
  const roster = teamDirectoryScopedRoles.includes(ctx.role) ? 'workspace_team_directory' : 'workspace_directory'
  const result = await ctx.db.rpc(roster,{wid:ctx.workspace.id})
  return read<{member_id:string;email:string|null;member_role:string}[]>(result,'workspace directory')
}

export async function collectionProviders(ctx: Context) {
  const providers = ['scrapecreators','creatorcrawl'] as const
  const result = await ctx.db.rpc('collection_provider_status',{wid:ctx.workspace.id})
  if (result.error && !['PGRST202','42883'].includes(result.error.code)) throw new Error('Collection status is unavailable.')
  return new Map(providers.map((provider): [string,{configured:boolean;schedule_ready:boolean;retry_at:string|null}] =>
    [provider,result.data?.find(row=>row.provider===provider) ?? {configured:false,schedule_ready:false,retry_at:null}]))
}
