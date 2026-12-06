import { notFound } from 'next/navigation'
import { canAdministerAccounts } from '@/modules/workspace/session'
import type { Metadata } from 'next'
import { authenticated } from '@/lib/supabase'
import { DeleteAccountView } from '@/modules/workspace/delete-account-view'

export const metadata: Metadata = { title: 'Delete your account' }

export default async function DeleteAccountPage() {
  const { email } = await authenticated()
  if (!await canAdministerAccounts()) notFound()
  return <DeleteAccountView email={email} back="/"/>
}
