'use server'

import { revalidatePath } from 'next/cache'
import { redirect, RedirectType } from 'next/navigation'
import { database, serviceDatabase } from '@/lib/supabase'
import { deleteProfilePhoto } from '@/modules/integrations/cloudinary-avatar'
import { profileAvatarRevision } from './profile-avatar'

export async function deleteOwnAccount(_: string, form: FormData) {
  const db = await database()
  const { data, error: authError } = await db.auth.getUser()
  if (authError || !data.user) redirect('/login')
  const { id, email, user_metadata: metadata } = data.user
  const confirmation = form.get('confirmation')
  const mismatch = 'Enter the email address for your current account.'
  if (typeof confirmation !== 'string' || !email || confirmation.trim().toLowerCase() !== email.toLowerCase()) return mismatch

  const service = serviceDatabase()
  if (!service) return 'Account deletion is unavailable. Try again later.'
  const { error } = await service.rpc('delete_own_account', { member: id, confirmation })
  if (error?.code === '23514') return mismatch
  if (error?.code === 'PT409') return 'Give another member ownership of every workspace you own before deleting your account.'
  if (error?.code === 'PT412') return 'Create another Super Admin account before deleting the last Super Admin.'
  if (error?.code === 'PGRST202') return 'Update the database to delete accounts.'
  if (error) {
    console.error('Account deletion failed', { code: error.code })
    return 'Your account could not be deleted. Try again.'
  }
  const avatar = profileAvatarRevision(metadata)
  if (avatar) await deleteProfilePhoto(id, avatar).catch(() => console.error('Could not remove deleted account profile photo'))
  await db.auth.signOut({ scope: 'local' })
  revalidatePath('/', 'layout')
  redirect('/login?notice=account-deleted', RedirectType.replace)
}
