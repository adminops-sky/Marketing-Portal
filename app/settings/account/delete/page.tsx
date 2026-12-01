import type { Metadata } from 'next'
import { authenticated } from '@/lib/supabase'
import { DeleteAccountView } from '@/modules/workspace/delete-account-view'

export const metadata: Metadata = { title: 'Delete your account' }

export default async function DeleteAccountPage() {
  const { email } = await authenticated()
  return <DeleteAccountView email={email} back="/"/>
}
