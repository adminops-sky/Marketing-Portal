import 'server-only'
import { normalizeSearch } from '@/modules/listening/scrapecreators'
import type { ModelProvider } from '@/modules/listening/classify'
import { canAdministerAccounts, requireWorkspace } from './session'
import { durationBounds } from './duration-filter'
import { periods,reviewStates,type TimeQuery } from './time-management'
import type { TaskState } from './contracts'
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

export type Project = {id: string; name: string; brand: string; description: string}
export type Task = { id: string; project_id: string | null; client_account_id: string | null; signal_id: string | null; title: string; description: string; status: TaskState; priority: string; due_on: string | null; assignee: string | null; review_rating?: number | null; review_note?: string | null; reviewed_at?: string | null; logged_seconds?:number|null }
export type Campaign = {id: string; project_id: string; name: string; objective: string; starts_on: string | null;
  ends_on: string | null; status: string; meta_campaign_id?: string | null; ai_category?:string|null; ai_category_provider?:ModelProvider|null}
type Report = {id: string; title: string; created_at: string; period_start: string; period_end: string;
  snapshot: {signals: number; negative: number; reviewed: number; window_start?: string; window_end?: string;
    sources: {name: string; provider: string}[]}}
type Sync = { sources: {name:string} | null; id: string; source_id: string; state: string; created_at: string; credits: number | null; rows_saved: number;
  approval_triggered: boolean; scheduled: boolean; parent_signal_id: string | null }

export async function workspaceShellContext(ctx: Context) {
  const wid = ctx.workspace.id
  const { data, error } = await ctx.db.rpc('portal_shell_context',{wid})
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
    custom_role:role?.data?.[0]?.name, demo:demo.data===wid, can_create:canCreate, can_delete:ctx.role==='owner',
  }
}

export async function directoryPage<T>(raw: unknown, size: number, operation: string,
  fetchPage: (from:number,to:number) => PromiseLike<Result & {data:T[]|null}>) {
  let page = typeof raw === 'string' && /^[1-9]\d{0,4}$/.test(raw) ? Number(raw) : 1
  // PostgREST ranges are inclusive. One extra row avoids a full RLS count.
  const load = () => fetchPage((page-1)*size,page*size)
  let result = await load()
  if (page>1 && (result.error?.code==='PGRST103' || (!result.error && !result.data?.length))) {
    page=1
    result=await load()
  }
  const rows=read<T[]>(result,operation)
  return {rows:rows.slice(0,size),page,hasNext:rows.length>size}
}

function namePattern(term:string) {
  return '%'+term.replace(/[\\%_]/g,ch=>'\\'+ch)+'%'
}

export function projectDirectory(ctx: Context, page:unknown, term:string) {
  return directoryPage<Project>(page,100,'projects',(from,to)=>{
    const query=ctx.db.from('projects').select('id,name,brand,description').eq('workspace_id',ctx.workspace.id)
    if (term) query.ilike('name',namePattern(term))
    return query.order('name').order('id').range(from,to)
  })
}

export async function projectById(ctx:Context,id:string) {
  return read<Project[]>(await ctx.db.from('projects').select('id,name,brand,description')
    .eq('workspace_id',ctx.workspace.id).eq('id',id),'project')
}

export async function projects(ctx:Context) {
  return read<Pick<Project,'id'|'name'>[]>(await ctx.db.from('projects').select('id,name')
    .eq('workspace_id',ctx.workspace.id).order('name').order('id').limit(101),'project choices')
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

const missingColumn = (code?:string) => code==='42703' || code==='PGRST204'

export async function tasks(ctx: Context, mine: boolean, department: string | undefined, page: number, size: number, person?: string, selected?:string, timeQuery:TimeQuery={}) {
  const fields = 'id,project_id,signal_id,title,description,status,priority,due_on,assignee'
  const reviewFields = ',review_rating,review_note,reviewed_at'
  const wid = ctx.workspace.id
  const bounds=durationBounds(selected ? {} : timeQuery)
  const wantsDuration=!selected && (timeQuery.duration!==undefined && timeQuery.duration!=='any')
  const option=(value:unknown,choices:object,fallback:string)=>
    typeof value==='string' && Object.hasOwn(choices,value) ? value : fallback
  const period=option(timeQuery.taskPeriod,periods,'all')
  const review=option(timeQuery.taskReview,reviewStates,'all')
  if (!bounds.valid) return {rows:[] as Task[],total:0,reviewsReady:true,clientTasksReady:true,page:1,
    durationError:'Enter valid duration bounds in whole seconds.'}
  if (ctx.features.includes('time')) {
    const query=ctx.db.rpc('tasks_with_logged_time',{wid,department:department ?? null,person:(mine ? ctx.user : person) ?? null,
      task:selected ?? null,period_code:period,status_filter:review,min_seconds:bounds.min,max_seconds:bounds.max,exclusive_max:bounds.exclusive},
      {count:'exact'}).order('due_on',{nullsFirst:false}).order('id')
    const load=(number:number)=>query.range((number-1)*size,number*size-1)
    let currentPage=page
    let result=await load(currentPage)
    if (currentPage>1 && result.error?.code==='PGRST103') {
      currentPage=1
      result=await load(currentPage)
    }
    if (!result.error) return {rows:result.data as Task[],total:result.count ?? 0,
      reviewsReady:true,clientTasksReady:true,page:currentPage,durationError:null}
    if (!['PGRST202','42883'].includes(result.error.code)) read(result,'task durations')
  }
  if (wantsDuration) return {rows:[] as Task[],total:0,reviewsReady:true,clientTasksReady:true,page:1,
    durationError:'Duration filtering is unavailable for this workspace.'}
  function request(columns:string, requestedPage:number) {
    const offset = (requestedPage-1)*size
    let query = (department
      ? ctx.db.rpc('department_tasks', { wid, department }, { count:'exact' }).select(columns)
      : ctx.db.from('tasks').select(columns,{count:'exact'})).eq('workspace_id',wid)
    const assignee = mine ? ctx.user : person
    if (assignee) query = query.eq('assignee',assignee)
    if (selected) query = query.eq('id',selected).neq('status','cancelled')
    return query.order('due_on',{nullsFirst:false}).order('id').range(offset,offset+size-1)
  }
  async function readPage(requestedPage: number) {
    let result = await request(fields+',client_account_id'+reviewFields,requestedPage)
    if (!missingColumn(result.error?.code)) return {result,reviewsReady:true,clientTasksReady:true}
    result = await request(fields+reviewFields,requestedPage)
    if (!missingColumn(result.error?.code)) return {result,reviewsReady:true,clientTasksReady:false}
    result = await request(fields+',client_account_id',requestedPage)
    if (!missingColumn(result.error?.code)) return {result,reviewsReady:false,clientTasksReady:true}
    return {result:await request(fields,requestedPage),reviewsReady:false,clientTasksReady:false}
  }
  let currentPage = page
  let { result, reviewsReady, clientTasksReady } = await readPage(currentPage)
  if (currentPage>1 && result.error?.code==='PGRST103') {
    currentPage = 1
    ;({ result, reviewsReady, clientTasksReady } = await readPage(currentPage))
  }
  const last = Math.max(1,Math.ceil((result.count ?? 0)/size))
  const available = Math.min(page,last)
  if (!result.error && available!==currentPage) {
    currentPage = available
    ;({ result, reviewsReady, clientTasksReady } = await readPage(currentPage))
    // A concurrent change may shrink the last page again.
    if (result.error?.code==='PGRST103') {
      currentPage = 1
      ;({ result, reviewsReady, clientTasksReady } = await readPage(currentPage))
    }
  }
  const rows = read<Task[]>(result,'tasks').map(task=>({...task,client_account_id:task.client_account_id??null}))
  return { rows, total:result.count ?? 0, reviewsReady, clientTasksReady, page:currentPage, durationError:null }
}

export async function timeTaskChoices(ctx: Context, page:unknown) {
  const fields = 'id,title,project_id,projects(name)'
  function request<T extends string>(columns:T, from:number, to:number) {
    return ctx.db.from('tasks').select(columns).eq('workspace_id',ctx.workspace.id).neq('status','cancelled')
      .order('due_on',{nullsFirst:false}).order('id').range(from,to)
  }
  const result = await directoryPage(page,150,'timer task choices',async (from,to)=>{
    const current = await request(`${fields},time_accounts(name)`,from,to)
    const legacy = current.error?.code==='PGRST200' || missingColumn(current.error?.code)
    return legacy ? request(fields,from,to) : current
  })
  const rows: {id:string;title:string;project_id:string|null;projects?:{name:string}|null;time_accounts?:{name:string}|null}[] = result.rows
  return {...result,rows:rows.map(row=>({id:row.id,title:row.title,
    destination:row.project_id ? (row.projects?.name ? 'Project · '+row.projects.name : 'Linked project')
      : row.time_accounts?.name ? 'Client account · '+row.time_accounts.name : 'Linked client account'}))}
}

export async function signalForTask(ctx: Context, id: string) {
  return read<{id:string;project_id:string;content:string}|null>(await ctx.db.from('signals')
    .select('id,project_id,content').eq('workspace_id',ctx.workspace.id).eq('id',id).maybeSingle(), 'source signal')
}

export async function campaigns(ctx:Context,rawPage:unknown,size:number,term:string,status:string) {
  const columns = 'id,project_id,name,objective,starts_on,ends_on,status'
  let page=typeof rawPage==='string' && /^[1-9]\d{0,4}$/.test(rawPage) ? Number(rawPage) : 1
  const load = (selected:string) => {
    const query=ctx.db.from('campaigns').select(selected,{count:'exact'}).eq('workspace_id',ctx.workspace.id)
    if (term) query.ilike('name',namePattern(term))
    if (status) query.eq('status',status)
    return query.order('starts_on',{ascending:false,nullsFirst:false}).order('id').range((page-1)*size,page*size-1)
  }
  let selected=columns+',meta_campaign_id,ai_category,ai_category_provider'
  let result=await load(selected)
  const categoriesReady=!missingColumn(result.error?.code)
  if (!categoriesReady) {
    selected=columns+',meta_campaign_id'
    result=await load(selected)
    if (missingColumn(result.error?.code)) {
      selected=columns
      result=await load(selected)
    }
  }
  if (page>1 && (result.error?.code==='PGRST103' || (!result.error && !result.data?.length))) {
    page=1
    result=await load(selected)
  }
  return {rows:read<Campaign[]>(result,'campaigns'),total:result.count ?? 0,categoriesReady,page}
}

export function sourceDirectory(ctx: Context, page:unknown) {
  return directoryPage(page,100,'listening sources',(from,to)=>ctx.db.from('sources')
    .select('id,project_id,name,platform,reference,provider,eligibility,rights_note,last_success_at,continuation_available,listening_purpose,brand_name,time_account_id,next_collection_at,schedule_mode,schedule_minutes,schedule_local_time,scheduled_by')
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
  return read<Sync[]>(await ctx.db.from('sync_runs').select('id,source_id,state,created_at,credits,rows_saved,approval_triggered,scheduled,parent_signal_id,sources(name)')
    .eq('workspace_id',ctx.workspace.id).is('hidden_at',null).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(25),'collection history')
}

export async function sourceCollectionStatuses(ctx: Context) {
  const result = await ctx.db.rpc('source_collection_status',{wid:ctx.workspace.id})
  if (result.error) throw new Error('Source collection status is unavailable.')
  return new Map(result.data.map(run=>[run.source_id,run]))
}

export async function signals(ctx: Context, filters: {
  term?: string; sentiment?: string; source?: string; id?: string; topic?: string;
  evidence?: string; segment?: string; flag?: string; parent?: string; recent?: boolean; priority?: boolean; page: number
}) {
  const size = 20
  let query = ctx.db.from('signals')
    .select('id,project_id,source_id,content,url,sentiment,review_status,observed_at,published_at,reactions,comment_count,shares,metrics_observed_at,evidence_kind,parent_signal_id,alert_type,segment,topic,summary,classification_method,sources!inner(listening_purpose,name,provider,eligibility)',{count:'exact'})
    .eq('workspace_id',ctx.workspace.id)
  if (!filters.id && !filters.parent) query = query.neq('sources.listening_purpose','competitor')
  if (filters.id) query = query.eq('id', filters.id)
  if (filters.parent) query = query.eq('parent_signal_id', filters.parent)
  if (filters.sentiment) query = query.eq('sentiment', filters.sentiment)
  if (filters.source) query = query.eq('source_id', filters.source)
  if (filters.evidence) query = query.eq('evidence_kind', filters.evidence)
  if (filters.segment === 'unassigned') query = query.or('segment.is.null,segment.eq.unassigned')
  else if (filters.segment) query = query.eq('segment', filters.segment)
  if (filters.flag) query = query.eq('alert_type', filters.flag)
  if (filters.recent) query = query.gte('observed_at', new Date(Date.now() - 30 * 86_400_000).toISOString())
  if (filters.topic === 'unclassified') query = query.is('topic',null)
  else if (filters.topic) query = query.eq('topic',filters.topic)
  if (filters.term) {
    const needle = normalizeSearch(filters.term).replace(/[\\%_]/g, ch => '\\' + ch)
    if (needle) query = query.ilike('search_text', '%' + needle + '%')
  }
  const offset = (filters.page - 1) * size
  if (filters.priority) query = query.order('priority_score',{ascending:false})
  const result = await query.order('observed_at',{ascending:false}).order('id').range(offset,offset+size-1)
  if (result.error) throw new Error('Signals are unavailable.')
  return { rows: result.data, total: result.count ?? 0, size }
}

export async function reports(ctx: Context, page:unknown) {
  const result = await directoryPage(page,50,'reports',(from,to)=>ctx.db.from('reports')
    .select('id,title,created_at,period_start,period_end,snapshot')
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
