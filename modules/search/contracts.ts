import { z } from 'zod'
import type { Role } from '../workspace/contracts.ts'
import type { WorkspaceFeature } from '../workspace/features.ts'
import { canOpenWorkspaceView, workspaceSections, workspaceViewName, workspaceViewPath, type WorkspaceView } from '../workspace/navigation.ts'

export const searchKinds = ['feature','task','client','project'] as const
export type SearchKind = typeof searchKinds[number]
export type SearchResult = { kind:SearchKind;id:string;title:string;href:string;subtitle?:string }
export type SearchPage = { results:SearchResult[];nextCursor?:string;partial?:boolean }
export type SearchRequest = { term:string;kind:SearchKind|'all';workspace?:string;limit:number;offset:number }

const kindField = z.enum(['all',...searchKinds])
const maxOffset = 1000
export function searchRequest(input: URLSearchParams): SearchRequest|null {
  if (['q','workspace','kind','limit','cursor'].some(key=>input.getAll(key).length>1)) return null
  const raw = input.get('q') ?? ''
  const workspace = z.uuid().optional().safeParse(input.get('workspace') ?? undefined)
  const kind = kindField.safeParse(input.get('kind') ?? 'all')
  const limit = z.coerce.number().int().min(1).max(50).safeParse(input.get('limit') ?? '20')
  if (raw.length>120 || !workspace.success || !kind.success || !limit.success || /[\p{Cc}\p{Cf}]/u.test(raw)) return null
  const term = raw.normalize('NFKC').trim().replace(/\s+/g,' ')
  if (term.length>120) return null
  const details = {term,workspace:workspace.data,kind:kind.data,limit:limit.data}
  const cursor = input.get('cursor')
  if (!cursor) return { ...details,offset:0 }
  if (!/^[A-Za-z0-9_-]{1,750}$/.test(cursor)) return null
  try {
    const parsed = z.tuple([z.string(),z.string(),kindField,z.number().int(),z.number().int().min(1).max(maxOffset)])
      .safeParse(JSON.parse(Buffer.from(cursor,'base64url').toString('utf8')))
    if (!parsed.success) return null
    const [boundWorkspace,boundTerm,boundKind,boundLimit,offset] = parsed.data
    if (boundWorkspace!==(details.workspace ?? '') || boundTerm!==term || boundKind!==details.kind || boundLimit!==details.limit) return null
    return { ...details,offset }
  } catch {
    return null
  }
}

export function searchCursor(request: SearchRequest, nextOffset:number) {
  return nextOffset<=maxOffset ? Buffer.from(JSON.stringify([
    request.workspace ?? '',request.term,request.kind,request.limit,nextOffset,
  ])).toString('base64url') : undefined
}

const entityViews = {
  task:{view:'tasks',param:'task'},
  project:{view:'projects',param:'project'},
  client:{view:'accounts',param:'account'},
} as const

export function entityResultPath(workspace:string,kind:Exclude<SearchKind,'feature'>,id:string) {
  const {view,param} = entityViews[kind]
  return workspaceViewPath(workspace,view)+'?'+new URLSearchParams({[param]:id})
}

const aliases:Partial<Record<WorkspaceView,readonly string[]>> = {
  overview:['Home','Dashboard','Command center'],
  operations:['Mission Control'],
  time:['Log time','Task time','Working hours','Time tracker'],
  tasks:['Task analytics','Member progress','Assignments'],
  listening:['Market intelligence','Social listening'],
  staff:['Staff','Users','Invitations','Create user'],
  accounts:['Customers','Client accounts'],
}
type WorkspaceSearch = { workspace:string;role:Role;features:readonly WorkspaceFeature[];googleReports:boolean }
const staticFeatures = [
  {id:'notifications',title:'Notifications',href:'/notifications'},
  {id:'password',title:'Change password',href:'/settings/account/password'},
] as const
const platformFeatures = [
  {id:'platform',title:'Platform',href:'/platform'},
  {id:'approvals',title:'Account approvals',href:'/platform#pending-accounts'},
  {id:'logs',title:'User logs',href:'/platform/logs'},
] as const

export function featureSearchResults(term:string,context?:WorkspaceSearch,platform?:'super-admin'|'workspace-admin'|null):SearchResult[] {
  const entries: (Omit<SearchResult,'kind'> & { labels?:readonly string[] })[] = [
    ...staticFeatures,
    ...(platform ? platformFeatures : []),
    ...(platform==='super-admin' ? [{id:'platform-users',title:'Super Admin accounts',href:'/platform/users'}] : []),
  ]
  if (context) {
    const {workspace,role,features,googleReports} = context
    for (const view of [...workspaceSections.flatMap(group=>group.items),'profile','departments'] as const) {
      if (view==='team' && canOpenWorkspaceView('staff',role,features)) continue
      if (!canOpenWorkspaceView(view,role,features,googleReports)) continue
      entries.push({id:view,title:workspaceViewName(view,role,features),href:workspaceViewPath(workspace,view),labels:aliases[view]})
    }
  }
  const normalized = term.toLocaleLowerCase()
  function rank(label:string) {
    const value = label.toLocaleLowerCase()
    return value===normalized ? 0 : value.startsWith(normalized) ? 1 : value.includes(normalized) ? 2 : 3
  }
  return entries.map(({labels,...entry})=>({entry,rank:Math.min(...[entry.title,...(labels ?? [])].map(rank))}))
    .filter(row=>row.rank<3)
    .sort((a,b)=>a.rank-b.rank || a.entry.title.localeCompare(b.entry.title) || a.entry.id.localeCompare(b.entry.id))
    .map(({entry})=>({kind:'feature',...entry}))
}
