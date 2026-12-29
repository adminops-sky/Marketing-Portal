import { Toaster } from '@/components/ui/sonner'
import { sessionDatabase } from '@/lib/supabase'
import { crmAccess, crmRead } from '@/modules/crm/access'
import { cookies } from 'next/headers'
import type { ReactNode } from 'react'
import { RefreshAccess } from '@/modules/workspace/refresh-access'
import { WorkspaceShell } from '@/components/workspace-shell'
import { getGoogleReportAccess } from '@/modules/google/server'
import { integrationNeeds } from '@/modules/integrations/needs'
import { shellRead, workspaceShellContext } from '@/modules/workspace/data'
import { requireWorkspace } from '@/modules/workspace/session'

export default async function PortalLayout({children,params}: {
  children:ReactNode; params:Promise<{workspace:string}>
}) {
  const { workspace } = await params
  // The menu travels with the account check. `requireWorkspace` still decides whether any of it is shown.
  const db = await sessionDatabase()
  if (db) {
    void shellRead(db,workspace)
    void crmRead(db,workspace)
  }
  const ctx = await requireWorkspace(workspace)
  const [shell,jar,googleReports,crm] = await Promise.all([workspaceShellContext(ctx),cookies(),getGoogleReportAccess(ctx),crmAccess(ctx)])
  return <WorkspaceShell canDelete={shell.can_delete ?? ctx.role==='owner'} canCreate={shell.can_create} workspace={ctx.workspace} workspaces={shell.workspaces} features={ctx.features}
    needs={integrationNeeds(ctx).then(({needs})=>needs.length,()=>0)}
    initialOpen={jar.get('sidebar_state')?.value!=='false'} role={ctx.role} email={ctx.email} displayName={ctx.displayName}
    avatarRevision={ctx.avatarRevision} viewerId={ctx.user} platformAdmin={ctx.platformAdmin} demo={shell.demo} googleReports={googleReports} crm={crm.pages}
    canManageTopics={(ctx.role==='owner' || ctx.role==='admin') && ctx.features.includes('staff') && ctx.sectionLevels.staff==='full'}
    presence={shell.presence===true} workspaceRoleName={shell.custom_role ?? ctx.roleNames[ctx.role]}>
    <RefreshAccess/>
    <Toaster/>
    {children}
  </WorkspaceShell>
}
