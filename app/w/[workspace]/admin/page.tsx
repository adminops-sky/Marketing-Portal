import { redirect } from 'next/navigation'
import { z } from 'zod'
import { requireWorkspace } from '@/modules/workspace/session'
import { workspaceViewPath } from '@/modules/workspace/navigation'

export default async function AdminShortcut({ params, searchParams }: {
  params: Promise<{ workspace: string }>
  searchParams: Promise<{ panel?: string; account?: string }>
}) {
  const { workspace } = await params
  const { role } = await requireWorkspace(workspace)
  const { panel, account } = await searchParams
  if (panel === 'accounts' || panel === 'assignments') {
    const id = z.uuid().safeParse(account)
    redirect(workspaceViewPath(workspace,'accounts')+(id.success ? '?account='+id.data : ''))
  }
  redirect(workspaceViewPath(workspace,panel==='departments' || role==='md' ? 'team' : 'staff'))
}
