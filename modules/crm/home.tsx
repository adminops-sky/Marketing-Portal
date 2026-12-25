import { LeadRecovery } from './recycle'
import { Assistant, AiSettings } from './assistant-view'
import { providerConfig } from './assistant-provider'
import { editable } from './journey'
import { canonicalAppOrigin } from '@/lib/config'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { PageHeading } from '@/components/page-heading'
import type { WorkspaceSession } from './access'
import { crmViews, type CrmPage } from './pages'
import type { Viewer } from './roles'
import { WorkflowSettings } from './config-editor'
import { Imports } from './imports'
import { Routing } from './routing'
import { Capture } from './capture'
import type { IntakeData } from './intake-types'
import { SalesReports } from './reports'
import { Automation } from './automation'
import { SalesDesk } from './sales-desk'
import { SocialPage } from './social-page'
import { WhatsappSettings } from './whatsapp-settings'
import { StaffAlerts } from './staff-alerts'
import { CrmSettings } from './settings'

type Props = { page: CrmPage; viewer: Viewer; ctx: WorkspaceSession; term?:string; index?:number; team?:string; lead?: string | string[] }

export async function CrmHome({ ctx, page, viewer, lead, team, term='', index=0 }: Props) {
  const { db, user, workspace } = ctx
  const wid = workspace.id
  const { label, description } = crmViews[page]
  const heading = <PageHeading title={label} description={description}/>
  const failure = <p role="alert">CRM records could not be loaded. Refresh to check access.</p>
  if (page==='crmDeleted' || (page==='crmLeads' && viewer.scope==='none')) {
    if (lead !== undefined) notFound()
    const deleted=page==='crmDeleted'
    const {data,error}=await db.rpc('crm_recycle',{wid,cmd:{kind:deleted?'deleted':'active',term,page:index}})
    if (error || !data || !('rows' in data)) return failure
    return <>{deleted ? heading : <PageHeading title="Leads" description="Manage inquiries by reference, source and group. Contact details are hidden for this role."/>}
      <LeadRecovery {...{wid,deleted,term,index,data}} contacts={viewer.permissions.includes('contacts')}/></>
  }
  if (page==='crmReports' || page==='crmAutomation') {
    if (lead !== undefined) notFound()
    return <>{heading}{page==='crmReports' ? <SalesReports wid={wid}/> : <Automation wid={wid}/>}</>
  }
  if (page==='crmSocial' || page==='crmReview' || page==='crmWhatsapp' || page==='crmAlerts') {
    if (lead !== undefined) notFound()
    return <>{heading}{page==='crmWhatsapp' ? <WhatsappSettings wid={wid}/> :
      page==='crmAlerts' ? <StaffAlerts wid={wid}/> : <SocialPage platform={ctx.platformAdmin} wid={wid} review={page==='crmReview'} db={db}/>}</>
  }
  if (page === 'crmAccess' || page === 'crmRoles' || page === 'crmVisibility' || page === 'crmHistory') {
    if (lead !== undefined) notFound()
    const settings = await db.rpc('crm_settings', { wid })
    if (settings.error || !settings.data) return failure
    return <>{heading}<CrmSettings wid={wid} user={user} data={settings.data} page={page}/></>
  }

  if (lead !== undefined && (typeof lead !== 'string' || !z.uuid().safeParse(lead).success || viewer.scope === 'none')) notFound()
  if (page==='crmAiSettings' || page==='crmAssistant') {
    const settings=await db.rpc('crm_ai',{wid,cmd:{kind:'read'}})
    if (!settings.data || !('policy' in settings.data)) return failure
    const state=settings.data
    if (page==='crmAiSettings') return <>{heading}<AiSettings key={wid} wid={wid} state={state}
      minimum={providerConfig()?.minimum} canUse={viewer.permissions.includes('ai')}/></>
    const desk=state.policy.mode!=='off' && viewer.scope!=='none' && viewer.permissions.includes('contacts')
      ? await db.rpc('crm_desk',{wid}):null
    if (desk?.error) return failure
    const leads=(desk?.data?.leads??[]).filter(l=>!l.legacy && l.contact?.optOut===false).map(l=>({
      id:l.id,label:[l.contact?.name,l.interest].filter(Boolean).join(' · '),
      editable:editable(l,user,viewer.permissions),draft:l.owner_id===user && !l.closed,qualify:!l.qualified_at && !l.closed,
    }))
    return <>{heading}<Assistant key={wid+state.revision+(lead??'')} {...{wid,state,viewer,leads,lead}}/></>
  }
  const workflow = page === 'crmFields' || page === 'crmPipelines' || page === 'crmCalls' || page === 'crmFeedback'
  if (lead && workflow) notFound()
  const today = page === 'crmToday' || page === 'crmTeamToday'
  const capture = page==='crmSources' || page==='crmDuplicates' || page==='crmMatching'
  const routing = page==='crmRouting' || page==='crmApprovals'
  const imports = page==='crmImports' || page==='crmBatches'
  if (lead && (capture || routing || imports)) notFound()
  const intakePage = capture || routing || imports
  const optionsOnly=workflow || imports || page==='crmRouting' || (page==='crmApprovals' && !team)
  const [desk, detail, queue, intake, options] = await Promise.all([
    capture || optionsOnly ? null : today || page==='crmLeads'
      ? db.rpc('crm_list_desk',{wid,section:page,term,group_name:team?.slice(0,200)??'',page_index:index})
      : db.rpc('crm_desk', {wid}),
    lead ? db.rpc('crm_record', {wid,lead,purpose:'read'}) : null,
    today && viewer.mode==='queue' && viewer.permissions.includes('claim') ? db.rpc('crm_queue', {wid}) : null,
    intakePage || today || (!workflow && viewer.permissions.includes('assign'))
      ? db.rpc('crm_intake',{wid,cmd:{kind:'data',page:intakePage?page:'summary'}}) : null,
    optionsOnly ? db.rpc('crm_workflow_options',{wid}) : null,
  ])
  const data = intake?.data as IntakeData | undefined
  if (intakePage && (!data || intake?.error)) return failure
  if (capture && data) return <>{heading}<Capture origin={canonicalAppOrigin()} {...{wid,page,data}}/></>
  const settings=options?.data??desk?.data
  if (!settings || options?.error || desk?.error || detail?.error || queue?.error) return failure
  if (routing && data) {
    const group=page==='crmApprovals' ? team : undefined
    const ids=group && new Set(desk?.data?.leads.filter(l=>l.team===group).map(l=>l.id))
    const scoped=ids ? {...data,reviews:data.reviews.filter(r=>ids.has(r.lead))} : data
    return <>{heading}<Routing {...{wid,page,group}} data={scoped} config={settings.config}/></>
  }
  if (routing) return failure
  if (imports) return <>{heading}<Imports key={wid+page} {...{wid,page}} data={data!} config={settings.config}/></>
  if (capture) return failure
  if (workflow) {
    return <>{heading}<WorkflowSettings wid={wid} page={page} config={settings.config} roles={settings.roles}/></>
  }
  if (!desk?.data) return failure
  if (lead && !detail?.data) notFound()
  return <SalesDesk routing={data} wid={wid} page={page} user={user} viewer={viewer}
    desk={desk.data} detail={detail?.data} queue={queue?.data ?? []} now={new Date().getTime()} />
}
