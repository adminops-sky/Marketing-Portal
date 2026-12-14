import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { Notice } from '@/components/fields'
import { WorkspaceSkeleton } from '@/components/workspace-skeleton'
import { CustomRoles } from '@/modules/administration/custom-roles-view'
import { GoogleReports } from '@/modules/google/report-view'
import { getGoogleReportAccess } from '@/modules/google/server'
import { Assets } from '@/modules/integrations/assets-view'
import { IntegrationSettings } from '@/modules/integrations/settings-view'
import { CompetitorWatch } from '@/modules/listening/competitor-watch'
import { CrisisWatch, MarketIntelligence, Reports, Signals, Sources } from '@/modules/listening/views'
import { Portfolio } from '@/modules/meta/portfolio-view'
import { canOpenWorkspaceView, workspaceView, workspaceViewName } from '@/modules/workspace/navigation'
import { Overview } from '@/modules/workspace/overview'
import { DepartmentManager } from '@/modules/workspace/owner-staff-view'
import { ClientAccounts, Operations } from '@/modules/workspace/operations-view'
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
  const ctx = await requireWorkspace(route.workspace)
  const googleReports = view === 'googleReports' && await getGoogleReportAccess(ctx)
  if (!canOpenWorkspaceView(view,ctx.role,ctx.features,googleReports)) notFound()
  const content = {
    overview: <Overview ctx={ctx} query={query}/>,
    team: <Team ctx={ctx} query={query}/>,
    profile: <Profile ctx={ctx} member={query.member} from={query.from}/>,
    assets: <Assets ctx={ctx}/>,
    integrations: <IntegrationSettings ctx={ctx} query={query} classificationNotice={typeof query.classificationNotice==='string' ? query.classificationNotice : undefined}/>,
    projects: <Projects ctx={ctx} selected={query.project}/>,
    tasks: <Tasks ctx={ctx} mine={query.mine==='1'} create={query.create==='1'} layout={query.layout==='board'?'board':'list'}
      signal={query.signal} department={query.department} page={query.page} person={query.person} selected={query.task} timeQuery={query}/>,
    campaigns: <Campaigns ctx={ctx} page={query.page}/>,
    sources: <Sources ctx={ctx}/>,
    signals: <Signals ctx={ctx} query={query}/>,
    time: <TimeTracker ctx={ctx} query={query}/>,
    reports: <Reports ctx={ctx}/>,
    googleReports: <GoogleReports ctx={ctx} query={query}/>,
    portfolio: <Portfolio ctx={ctx} query={query}/>,
    listening: <MarketIntelligence ctx={ctx}/>,
    competitors: <CompetitorWatch ctx={ctx} query={query}/>,
    watch: <CrisisWatch ctx={ctx}/>,
    operations: <Operations ctx={ctx} query={query}/>,
    accounts: <ClientAccounts ctx={ctx} selected={query.account} manageGroups={query.manageGroups === '1'}/>,
    staff: <StaffManagement ctx={ctx} query={query}/>,
    departments: <DepartmentManager ctx={ctx} query={query}/>,
    roles: <CustomRoles ctx={ctx} editing={query.role}/>,
  }
  return <>
    <Notice code={typeof query.notice==='string'?query.notice:undefined}/>
    <Suspense key={view} fallback={<WorkspaceSkeleton view={view} role={ctx.role}/>}>{content[view]}</Suspense>
  </>
}
