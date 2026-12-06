import { notFound } from 'next/navigation'
import { canAdministerAccounts } from '@/modules/workspace/session'
import type { Metadata } from 'next'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { requireWorkspace } from '@/modules/workspace/session'
import { DeleteAccountView } from '@/modules/workspace/delete-account-view'

export const metadata: Metadata = { title: 'Delete your account' }

export default async function DeleteAccountPage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace, email } = await requireWorkspace((await params).workspace)
  if (!await canAdministerAccounts()) notFound()
  return <DeleteAccountView email={email} back={workspaceViewPath(workspace.id, 'profile')}/>
}
