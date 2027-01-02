import { LeadRecovery } from './recycle'
import { Assistant, AiSettings } from './assistant-view'
import { providerConfig } from './assistant-provider'
import { editable, type LinkedTask } from './journey'
import { canonicalAppOrigin } from '@/lib/config'
import { Suspense } from 'react'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import { cloudinaryConfig } from '@/modules/integrations/cloudinary'
import { LoadFailure } from '@/components/load-failure'
import { PageHeading } from '@/components/page-heading'
import { Pagination } from '@/components/pagination'
import { Skeleton } from '@/components/ui/skeleton'
import { pageSize } from '@/lib/page-size'
import type { LoadError } from '@/lib/load-problem'
import { serviceDatabase } from '@/lib/supabase'
import { classificationProviderNames } from '@/modules/listening/work-classification'
import { chartPeriod } from '@/modules/workspace/command-center-period'
import { ClientAlert, ClientAttention } from '@/modules/workspace/client-attention'
import { clientChoices } from '@/modules/workspace/client-data'
import { addsTasks, closedTasks, sourceAdmins, type TaskState } from '@/modules/workspace/contracts'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { PersonPhotos } from '@/modules/workspace/person'
import { workspaceAvatarPhotos } from '@/modules/workspace/workspace-avatar-photos'
import { OwnTasksDue, PersonalSection } from '@/modules/workspace/personal-section'
import { canManageAccounts } from '@/modules/workspace/time-management'
import type { WorkspaceSession } from './access'
import { canRecycle, crmTabsOf, crmViews, pagesFor, type CrmPage } from './pages'
import { PageTabs } from './page-tabs'
import type { Viewer } from './roles'
import { WorkflowSettings } from './config-editor'
import { accounts } from './import-api'
import { Imports } from './imports'
import { NeedsReview } from './needs-review'
import { Routing } from './routing'
import { Capture } from './capture'
import type { IntakeData } from './intake-types'
import { FailedSources, MonthPanels, MonthTotals, SalesReports } from './reports'
import { targetPeriods } from './target-pace'
import { Targets } from './targets'
import { Automation } from './automation'
import { filterQuery, type Filter } from './filters'
import { SalesDesk } from './sales-desk'
import { SalesOverview } from './sales-overview'
import { SocialPage } from './social-page'
import { WhatsappSettings } from './whatsapp-settings'
import { CrmSettings } from './settings'

const panel = <Skeleton className="h-48 w-full" aria-hidden/>
type Props = { page: CrmPage; viewer: Viewer; ctx: WorkspaceSession; filter?:Filter; index?:number; lead?: string | string[] }

/** Row security answers only with the tasks this person may open. */
async function linkedTasks({db,user,workspace}:WorkspaceSession,lead:string):Promise<LinkedTask[]|null> {
  const wid=workspace.id
  const {data,error}=await db.from('tasks').select('id,title,status,due_on,due_time,assignee').eq('workspace_id',wid).eq('lead_id',lead)
    .order('due_on').order('due_time').order('created_at')
  if (error) { console.warn('Tasks of a lead unavailable',{code:error.code});return null }
  const {data:people}=data.some(task=>task.assignee && task.assignee!==user) ? await db.rpc('workspace_people',{wid}) : {data:null}
  return data.map(({assignee,status,...task})=>({...task,status:status as TaskState,
    person:!assignee ? 'Nobody yet' : assignee===user ? 'You' : people?.find(person=>person.member_id===assignee)?.display_name || 'Workspace member'}))
    .sort((a,b)=>Number(closedTasks.includes(a.status))-Number(closedTasks.includes(b.status)))
}

export async function CrmHome({ ctx, page, viewer, lead, filter={}, index=0 }: Props) {
  const { q:term='', team } = filter
  const { db, user, workspace } = ctx
  const wid = workspace.id
  const { label, description } = crmViews[page]
  const size = pageSize(filter.size)
  const path = '/w/'+wid+'/'+crmViews[page].path
  const pager = (total:number,current:number) => <Pagination label={label+' pages'} page={current} total={total} size={size}
    href={n=>path+filterQuery({by:filter.by,size:filter.size},n-1)} sizeHref={n=>path+filterQuery({by:filter.by,size:String(n)})}/>
  const tabs = crmTabsOf(page,pagesFor(viewer))
  const heading = <><PageHeading title={label} description={description}/>
    {tabs && tabs.pages.length>1 && <PageTabs {...{wid,page,...tabs}}/>}</>
  const failure = (...results:({error:LoadError} | null | undefined)[]) =>
    <>{heading}<LoadFailure what={label} from={'CRM '+page} error={results.find(result=>result?.error)?.error}/></>
  const deleted=page==='crmLeads' && filter.state==='deleted'
  const attention=ctx.features.includes('accounts') && <Suspense fallback={panel}><ClientAttention ctx={ctx}/></Suspense>
  if (deleted && !canRecycle(viewer)) notFound()
  if (page==='crmLeads' && viewer.scope==='none') {
    if (lead !== undefined) notFound()
    const {data,error}=await db.rpc('crm_recycle',{wid,cmd:{kind:deleted?'deleted':'active',term,page:index,size}})
    if (error || !data || !('rows' in data)) return failure({error})
    // The last lead of the last page was restored or deleted.
    if (index && !data.rows.length) redirect(path+filterQuery({q:term,state:filter.state,size:filter.size}))
    return <>{deleted ? <PageHeading title="Deleted leads" description="Review removed inquiries and restore them with their original history."/>
      : <PageHeading title="Leads" description="Manage inquiries by reference, source and group. Contact details are hidden for this role."/>}
      <LeadRecovery {...{wid,deleted,term,index,data}} contacts={viewer.permissions.includes('contacts')}/></>
  }
  if (page==='crmReports' || page==='crmAutomation') {
    if (lead !== undefined) notFound()
    return <>{heading}{page==='crmReports' ? <SalesReports {...{wid,viewer,filter}}/> : <Automation wid={wid}/>}</>
  }
  if (page==='crmOverview') {
    if (lead !== undefined) notFound()
    return <>{heading}<SalesOverview ctx={ctx} viewer={viewer}/></>
  }
  if (page==='crmTargets') {
    if (lead !== undefined) notFound()
    const period=filter.period && Object.hasOwn(targetPeriods,filter.period) ? filter.period : 'month'
    const {data,error}=await db.rpc('crm_targets',{wid,cmd:{kind:'data',period,on:filter.on}})
    if (error || !data?.period || !data.start) return failure({error})
    return <>{heading}<Targets key={data.period+data.start} wid={wid} data={{...data,period:data.period,start:data.start}}/></>
  }
  if (page==='crmToday' && viewer.scope==='none') {
    if (lead !== undefined) notFound()
    return <><PageHeading title={label} description="This month so far, next to the same number of days before it."/>
      <aside className="mb-4 text-sm empty:hidden"><Suspense><OwnTasksDue ctx={ctx}/></Suspense></aside>{attention}<MonthTotals {...{wid,viewer}}/></>
  }
  if (page==='crmSocial' || page==='crmWhatsapp') {
    if (lead !== undefined) notFound()
    return <>{heading}{page==='crmWhatsapp' ? <WhatsappSettings wid={wid}/> : <SocialPage platform={ctx.platformAdmin} wid={wid} db={db}/>}</>
  }
  if (page === 'crmTeams' || page === 'crmAccess' || page === 'crmRoles' || page === 'crmHistory') {
    if (lead !== undefined) notFound()
    const opened=page==='crmHistory' && filter.by==='phones'
    const part={wid,page_index:index,page_size:size}
    const [settings,log,changes] = await Promise.all([db.rpc('crm_settings', { wid }),
      opened ? db.rpc('crm_phone_log',part) : null,page==='crmHistory' && !opened ? db.rpc('crm_change_log',part) : null])
    if (settings.error || !settings.data || log?.error || changes?.error) return failure(settings,log,changes)
    const shown=log?.data ?? changes?.data
    const numbers=log?.data?.rows.flatMap(row=>row.lead ?? []) ?? []
    // Row security answers only for leads this person can open, so the others stay plain text.
    const {data:leads}=numbers.length ? await db.from('crm_lead_records').select('id,number').eq('workspace_id',wid).is('deleted_at',null).in('number',numbers) : {data:null}
    return <>{heading}
      {page==='crmHistory' && <nav className="segmented interior" aria-label="Log">{([['','Access and settings'],['phones','Opened phone numbers']] as const).map(([by,name])=>
        <Link key={by} aria-current={opened===!!by ? 'page' : undefined} href={path+filterQuery({by,size:filter.size})}>{name}</Link>)}</nav>}
      <CrmSettings wid={wid} user={user} page={page} data={settings.data} changes={changes?.data?.rows}
        log={log?.data && {...log.data,rows:log.data.rows.map(row=>({...row,id:leads?.find(lead=>lead.number===row.lead)?.id}))}}/>
      {shown && pager(shown.total,shown.page+1)}</>
  }

  if (lead !== undefined && (typeof lead !== 'string' || !z.uuid().safeParse(lead).success || viewer.scope === 'none')) notFound()
  if (page==='crmAiSettings' || page==='crmAssistant') {
    const settings=await db.rpc('crm_ai',{wid,cmd:{kind:'read'}})
    if (!settings.data || !('policy' in settings.data)) return failure(settings)
    const state=settings.data
    if (page==='crmAiSettings') {
      const saved=await providerConfig(serviceDatabase(),wid)
      return <>{heading}<AiSettings key={wid} wid={wid} state={state} provider={saved ? classificationProviderNames[saved.provider] : undefined}
        setup={sourceAdmins.includes(ctx.role) && ctx.features.includes('integrations') && ctx.sectionLevels.integrations==='full' ? workspaceViewPath(wid,'integrations')+'?setup=ai#classification' : undefined}
        canUse={viewer.permissions.includes('ai')}/></>
    }
    const [desk,linked]=state.policy.mode!=='off' && viewer.scope!=='none' && viewer.permissions.includes('contacts')
      ? await Promise.all([db.rpc('crm_find',{wid,section:'crmLeads',filter:{q:term.slice(0,120)},page_index:0}),
        lead ? db.rpc('crm_record',{wid,lead,purpose:'read'}) : null]) : []
    if (desk?.error || linked?.error) return failure(desk,linked)
    const found=desk?.data?.leads ?? []
    const leads=[...(linked?.data && !found.some(l=>l.id===lead) ? [linked.data] : []),...found].filter(l=>!l.legacy && l.contact?.optOut===false).map(l=>({
      id:l.id,label:[l.contact?.name,l.interest].filter(Boolean).join(' · '),
      editable:editable(l,user,viewer.permissions),draft:l.owner_id===user && !l.closed,qualify:!l.qualified_at && !l.closed,
    }))
    return <>{heading}<Assistant key={wid+state.revision+(lead??'')} {...{wid,state,viewer,leads,lead,term}} total={desk?.data?.listing.total ?? 0}/></>
  }
  const workflow = page === 'crmFields' || page === 'crmPipelines' || page === 'crmCalls' || page === 'crmFeedback'
  if (lead && workflow) notFound()
  const today = page === 'crmToday'
  const capture = page==='crmSources' || page==='crmMatching'
  const reviewing = page==='crmNeedsReview'
  const routing = page==='crmRouting' || reviewing
  const imports = page==='crmImports' || page==='crmBatches'
  if (lead && !reviewing && (capture || routing || imports)) notFound()
  const intakePage = capture || routing || imports
  const optionsOnly=workflow || imports || routing
  const [desk, detail, linked, intake, options, targets, social, clients] = await Promise.all([
    // The board is the open leads of one pipeline. The database still knows it by its old name.
    capture || optionsOnly ? null : db.rpc('crm_find',{wid,section:page==='crmLeads' && filter.as==='board' && !deleted ? 'crmPipeline' : page,filter:{...filter,size:String(size)},page_index:index}),
    lead && !reviewing ? db.rpc('crm_record', {wid,lead,purpose:'read'}) : null,
    lead && !reviewing && ctx.features.includes('tasks') ? linkedTasks(ctx,lead) : undefined,
    intakePage || today || (!workflow && viewer.permissions.includes('assign'))
      ? db.rpc('crm_intake',{wid,cmd:{kind:'data',page:intakePage?page:'summary',...(page==='crmBatches' && {index,size})}}) : null,
    optionsOnly ? db.rpc('crm_workflow_options',{wid}) : null,
    today ? db.rpc('crm_targets',{wid,cmd:{kind:'data'}}) : null,
    reviewing && viewer.administrator ? db.rpc('crm_social',{wid,cmd:{kind:'review'}}) : null,
    capture || optionsOnly ? undefined : clientChoices(ctx),
  ])
  let data = intake?.data as IntakeData | undefined
  if (team && data?.reviews.length && (today || reviewing)) {
    const {data:group,error}=await db.from('crm_leads').select('id').eq('workspace_id',wid).eq('team',team).eq('pending',true)
    if (error) return failure({error})
    const ids=new Set(group.map(l=>l.id))
    data={...data,reviews:data.reviews.filter(r=>ids.has(r.lead))}
  }
  if (intakePage && (!data || intake?.error)) return failure(intake)
  if (capture && data) return <>{heading}<Capture origin={canonicalAppOrigin()} {...{wid,page,data}}/></>
  if (desk?.error?.code==='23514' && Object.keys(filter).length) return <>{heading}<div className="panel grid gap-2 p-4" role="alert">
    <p>One of these filters is not valid.</p><Link className="quiet-link" href={'/w/'+wid+'/'+crmViews[page].path}>Clear filters</Link></div></>
  const settings=options?.data??desk?.data
  if (!settings || options?.error || desk?.error || detail?.error) return failure(options,desk,detail)
  if (reviewing && data) {
    if (social?.error) return failure(social)
    return <>{heading}<NeedsReview {...{wid,data,path,lead}} by={filter.by} group={team} config={settings.config} events={social?.data?.events}/></>
  }
  if (routing && data) return <>{heading}<Routing {...{wid,data}} config={settings.config}/></>
  if (routing) return failure(intake)
  if (imports) return <>{heading}<Imports key={wid+page} {...{wid,page}} data={data!} config={settings.config} accounts={page==='crmImports' ? accounts(wid) : []}/>{page==='crmBatches' && pager(data!.total ?? 0,index+1)}</>
  if (capture) return failure(intake)
  if (workflow) {
    return <>{heading}<WorkflowSettings wid={wid} page={page} config={settings.config} roles={settings.roles}/></>
  }
  if (!desk?.data) return failure(desk)
  const {order}=desk.data.listing
  // The last lead of the last page was restored.
  if (deleted && index && !order.length) redirect(path+filterQuery(filter))
  const removed=deleted && order.length ? await db.rpc('crm_recycle',{wid,cmd:{kind:'deleted',ids:order,size:100}}) : null
  if (removed?.error) return failure(removed)
  const entries=removed?.data && 'rows' in removed.data ? removed.data.rows : []
  const missing = [['Targets',targets],['Needs review',intake]] as const
  return <>{missing.map(([what,result])=>result?.error &&
    <LoadFailure key={what} what={what} from={'CRM '+page} error={result.error}/>)}
  <PersonPhotos photos={workspaceAvatarPhotos(ctx,[...desk.data.leads.map(item=>item.owner_id),...(desk.data.listing.people ?? []).map(item=>item.id)].filter(id=>typeof id==='string'))}>
  <SalesDesk routing={data} storage={!!cloudinaryConfig()} wid={wid} page={page} user={user} viewer={viewer} targets={targets?.data ?? undefined}
    alerts={today && <>
      {viewer.administrator && <Suspense><FailedSources wid={wid}/></Suspense>}
      <Suspense><OwnTasksDue ctx={ctx}/></Suspense>
      {ctx.features.includes('accounts') && <Suspense><ClientAlert ctx={ctx}/></Suspense>}
    </>}
    aside={today && <>
      {attention}
      {ctx.features.includes('tasks') && <Suspense fallback={panel}><section className="panel @container"><PersonalSection ctx={ctx} section="work-queue" period={chartPeriod({})} mine/></section></Suspense>}
      {viewer.scope!=='assigned' && viewer.permissions.includes('reports') && viewer.permissions.includes('revenue') && <Suspense fallback={panel}><MonthPanels {...{wid,viewer}}/></Suspense>}
    </>}
    deleted={deleted ? order.flatMap(id=>entries.find(row=>row.id===id) ?? []) : undefined}
    desk={{...desk.data,clients,addClient:canManageAccounts(ctx.role) && ctx.features.includes('accounts') && ctx.sectionLevels.accounts!=='view',addTask:addsTasks(ctx)}} detail={detail?.data && {...detail.data,linked}} gone={!!lead && !detail?.data} now={new Date().getTime()} /></PersonPhotos></>
}
