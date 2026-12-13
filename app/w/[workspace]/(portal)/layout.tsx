import { cookies } from 'next/headers'
import type { ReactNode } from 'react'
import { RefreshAccess } from '@/modules/workspace/refresh-access'
import { WorkspaceShell } from '@/components/workspace-shell'
import { getGoogleReportAccess } from '@/modules/google/server'
import { workspaceList } from '@/modules/workspace/data'
import { canAdministerAccounts, requireWorkspace } from '@/modules/workspace/session'

export default async function PortalLayout({children,params}: {
  children:ReactNode; params:Promise<{workspace:string}>
}) {
  const { workspace } = await params
  const ctx = await requireWorkspace(workspace)
  const [workspaces,jar,customRole,demoWorkspace,googleReports,canCreate] = await Promise.all([
    workspaceList(ctx),
    cookies(),
    ctx.platformAdmin ? null : ctx.db.rpc('workspace_member_custom_roles',{wid:workspace,member_ids:[ctx.user]}),
    ctx.db.rpc('my_demo_workspace'),
    getGoogleReportAccess(ctx),
    canAdministerAccounts(),
  ])
  return <WorkspaceShell canCreate={canCreate} workspace={ctx.workspace} workspaces={workspaces} features={ctx.features}
    initialOpen={jar.get('sidebar_state')?.value!=='false'} role={ctx.role} email={ctx.email} displayName={ctx.displayName}
    avatarRevision={ctx.avatarRevision} viewerId={ctx.user} platformAdmin={ctx.platformAdmin} demo={demoWorkspace.data===workspace} googleReports={googleReports}
    canManageTopics={(ctx.role==='owner' || ctx.role==='admin') && ctx.features.includes('staff') && ctx.sectionLevels.staff==='full'}
    workspaceRoleName={customRole?.data?.[0]?.name ?? ctx.roleNames[ctx.role]}>
    <RefreshAccess/>
    {children}
  </WorkspaceShell>
}
