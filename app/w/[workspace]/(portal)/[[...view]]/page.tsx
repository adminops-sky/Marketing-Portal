import { LoadFailure } from '@/components/load-failure'
import { notFound, redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { Notice } from '@/components/fields'
import { WorkspaceSkeleton } from '@/components/workspace-skeleton'
import { CustomRoles } from '@/modules/administration/custom-roles-view'
import { GoogleReports } from '@/modules/google/report-view'
import { isCrmPage } from '@/modules/crm/pages'
import { sessionDatabase } from '@/lib/supabase'
import { crmAccess, crmRead } from '@/modules/crm/access'
import { readFilter } from '@/modules/crm/filters'
import { CrmHome } from '@/modules/crm/home'
import { getGoogleReportAccess, googleStateRead } from '@/modules/google/server'
import { Assets } from '@/modules/integrations/assets-view'
import { IntegrationSettings } from '@/modules/integrations/settings-view'
import { Businesses } from '@/modules/listening/businesses-view'
import { CompetitorWatch } from '@/modules/listening/competitor-watch'
import { Reports } from '@/modules/listening/reports-view'
import { CrisisWatch, MarketIntelligence, Signals, Sources } from '@/modules/listening/views'
import { Portfolio } from '@/modules/meta/portfolio-view'
import { canOpenWorkspaceView, crmOnly, workspaceView, workspaceViewName, workspaceViewPath } from '@/modules/workspace/navigation'
import { Overview } from '@/modules/workspace/overview'
import { DepartmentManager } from '@/modules/workspace/owner-staff-view'
import { ClientPage } from '@/modules/workspace/client-page'
import { Clients } from '@/modules/workspace/clients-view'
import { Operations } from '@/modules/workspace/operations-view'
import { Profile } from '@/modules/workspace/profile-view'
import { requireWorkspace } from '@/modules/workspace/session'
import { Team } from '@/modules/workspace/team-view'
import { StaffManagement } from '@/modules/workspace/staff-view'
import { TimeTracker } from '@/modules/workspace/time-view'
import { Projects, Tasks } from '@/modules/workspace/work-views'
import { Campaigns } from '@/modules/workspace/campaign-view'

type Params = Promise<{ workspace: string; view?: string[] }>

export const maxDuration = 60

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const route = await params
  const view = workspaceView(route.view)
  if (!view) return { title:'Page unavailable' }
  if (view === 'team') {
    const { role, features } = await requireWorkspace(route.workspace)
    return { title:workspaceViewName(view,role,features) }
  }
  return { title:workspaceViewName(view) }
}

export default async function Workspace({ params,searchParams }: {
  params: Params;
  searchParams: Promise<Record<string,string|string[]|undefined>>
}) {
  const [route,query] = await Promise.all([params,searchParams])
  const view = workspaceView(route.view)
  if (!view) notFound()
  // Moving between pages renders this page without the layout, so the reads also start here.
  const crm = view === 'crm' || view === 'businesses' || view === 'tasks' || isCrmPage(view)
  const db = crm || view === 'googleReports' ? await sessionDatabase() : null
  if (db) void (crm ? crmRead : googleStateRead)(db,route.workspace)
  const ctx = await requireWorkspace(route.workspace)
  // Signing in, the logo and the workspace menu all lead here, and this person has nothing on an Overview.
  if (view === 'overview' && crmOnly(ctx.features) && (await crmAccess(ctx)).pages.length) redirect(workspaceViewPath(ctx.workspace.id,'crm'))
  const googleReports = view === 'googleReports' && await getGoogleReportAccess(ctx)
  if (view === 'crm' || view === 'businesses' || isCrmPage(view)) {
    const { viewer, pages, problem } = await crmAccess(ctx)
    if (problem) return <LoadFailure what="CRM access" from="CRM access" error={problem}/>
    if (!viewer || !canOpenWorkspaceView(view,ctx.role,ctx.features,false,pages)) notFound()
    if (view === 'businesses') return <Businesses wid={ctx.workspace.id} me={ctx.user}/>
    if (view === 'crm') {
      if (Array.isArray(query.lead)) notFound()
      // The Sales overview is first in the menu, but Today has the leads that a saved link names.
      redirect(workspaceViewPath(ctx.workspace.id,pages.includes('crmToday') ? 'crmToday' : pages[0]) + (query.lead ? '?lead='+encodeURIComponent(query.lead) : ''))
    }
    return <Suspense key={ctx.workspace.id + viewer.code + view} fallback={<WorkspaceSkeleton view={view} role={ctx.role}/>}>
      <CrmHome page={view} viewer={viewer} ctx={ctx} lead={query.lead}
        filter={readFilter(query)}
        index={typeof query.p==='string' && /^[0-9]{1,6}$/.test(query.p)?Number(query.p):0}/>
    </Suspense>
  }
  if (!canOpenWorkspaceView(view,ctx.role,ctx.features,googleReports)) notFound()
  const content = {
    overview: <Overview ctx={ctx} query={query}/>,
    team: <Team ctx={ctx} query={query}/>,
    profile: <Profile ctx={ctx} query={query}/>,
    assets: <Assets ctx={ctx} query={query}/>,
    integrations: <IntegrationSettings ctx={ctx} query={query} classificationNotice={typeof query.classificationNotice==='string' ? query.classificationNotice : undefined}/>,
    projects: <Projects ctx={ctx} query={query}/>,
    tasks: <Tasks ctx={ctx} query={query}/>,
    campaigns: <Campaigns ctx={ctx} query={query}/>,
    sources: <Sources ctx={ctx} query={query}/>,
    signals: <Signals ctx={ctx} query={query}/>,
    time: <TimeTracker ctx={ctx} query={query}/>,
    reports: <Reports ctx={ctx} query={query}/>,
    googleReports: <GoogleReports ctx={ctx} query={query}/>,
    portfolio: <Portfolio ctx={ctx} query={query}/>,
    listening: <MarketIntelligence ctx={ctx} query={query}/>,
    competitors: <CompetitorWatch ctx={ctx} query={query}/>,
    watch: <CrisisWatch ctx={ctx} query={query}/>,
    operations: <Operations ctx={ctx} query={query}/>,
    accounts: query.account===undefined ? <Clients ctx={ctx} query={query}/> : <ClientPage ctx={ctx} query={query}/>,
    staff: <StaffManagement ctx={ctx} query={query}/>,
    departments: <DepartmentManager ctx={ctx} query={query}/>,
    roles: <CustomRoles ctx={ctx} editing={query.role}/>,
  }
  return <>
    {/* A drawer that is open shows its own answer. */}
    <Notice code={typeof query.notice==='string' && !query.setup?query.notice:undefined}/>
    <Suspense key={view} fallback={<WorkspaceSkeleton view={view} role={ctx.role}/>}>{content[view]}</Suspense>
  </>
}
