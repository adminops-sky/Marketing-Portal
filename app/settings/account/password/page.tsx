import type { Metadata } from 'next'
import { z } from 'zod'
import { authenticated } from '@/lib/supabase'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { AuthLayout } from '../../../login/auth-layout'
import { ChangePasswordForm } from './password-form'

export const metadata: Metadata = { title: 'Change password' }

export default async function ChangePasswordPage({ searchParams }: { searchParams: Promise<{ workspace?: string | string[]; from?: string }> }) {
  await authenticated()
  const query=await searchParams
  const workspace = z.uuid().safeParse(query.workspace)
  const back = workspace.success ? workspaceViewPath(workspace.data, 'profile') : query.from==='platform' ? '/platform' : '/'

  return <AuthLayout title="Change password" description="Enter your current password, then choose a new one.">
    <ChangePasswordForm back={back}/>
  </AuthLayout>
}
