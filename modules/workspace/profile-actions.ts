'use server'

import { redirect } from 'next/navigation'
import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { cloudinaryConfig } from '@/modules/integrations/cloudinary'
import { deleteProfilePhoto, uploadProfilePhoto } from '@/modules/integrations/cloudinary-avatar'
import { maxAssetBytes } from '@/modules/integrations/file-format'
import { avatarInputFormat, profileAvatarRevision } from './profile-avatar'
import { prepareProfilePhoto } from './prepare-profile-photo'
import { requireWorkspace } from './session'

export async function updateProfile(workspace: string, form: FormData) {
  const { db } = await requireWorkspace(workspace)
  const destination = '/w/'+workspace+'/profile'
  const label = z.string().trim().min(1).max(80).safeParse(form.get('display_name'))
  if (!label.success) redirect(destination+'?notice=invalid')

  const { error } = await db.rpc('save_own_name',{ wid:workspace, label:label.data })
  if (error) redirect(destination+'?notice='+(error.code==='PT429' ? 'rate' : 'server'))
  // The platform pages read the name from the session.
  await db.auth.refreshSession()
  revalidatePath('/w/[workspace]', 'layout')
  redirect(destination+'?notice=saved')
}

export async function updateProfilePhoto(workspace: string, form: FormData) {
  const { db, user } = await requireWorkspace(workspace)
  const destination = '/w/'+workspace+'/profile'
  const removing = form.get('intent') === 'remove'
  let bytes: Buffer | null = null
  if (!removing) {
    const file = form.get('photo')
    if (!(file instanceof File) || file.size === 0 || file.size > maxAssetBytes) {
      redirect(destination+'?notice=avatarFile')
    }
    bytes = Buffer.from(await file.arrayBuffer())
    if (!avatarInputFormat(bytes, file.type)) redirect(destination+'?notice=avatarFile')
  }
  if (!cloudinaryConfig()) redirect(destination+'?notice=upload')
  const budget = await db.rpc('take_workspace_budget', { wid: workspace, operation_name: 'upload' })
  if (budget.error) redirect(destination+'?notice=server')
  if (!budget.data) redirect(destination+'?notice=rate')

  let photo: Awaited<ReturnType<typeof prepareProfilePhoto>> | null = null
  if (bytes) {
    try {
      photo = await prepareProfilePhoto(bytes)
    } catch {
      redirect(destination+'?notice=avatarFile')
    }
  }

  const { data, error } = await db.auth.getUser()
  if (error || data.user?.id !== user) redirect(destination+'?notice=server')
  const previous = profileAvatarRevision(data.user.user_metadata)
  const pending = z.uuidv4().safeParse(data.user.user_metadata.avatar_cleanup_revision)
  const revision = photo ? randomUUID() : null
  try {
    // Retire an older object before replacing its cleanup marker. Deletion is idempotent.
    if (pending.success && pending.data !== previous) await deleteProfilePhoto(user, pending.data)
    if (revision && photo) await uploadProfilePhoto(user, revision, photo)
  } catch {
    if (revision) await deleteProfilePhoto(user, revision).catch(() => undefined)
    redirect(destination+'?notice=upload')
  }

  const change = await db.auth.updateUser({ data: {
    avatar_revision: revision, avatar_format: revision ? 'webp' : null, avatar_cleanup_revision: previous,
  } })
  if (change.error) {
    if (revision) {
      // A timeout can occur after Auth committed. Recheck before removing an uploaded image.
      const confirmed = await db.auth.getUser()
      if (confirmed.data.user?.id === user && profileAvatarRevision(confirmed.data.user.user_metadata) !== revision) {
        await deleteProfilePhoto(user, revision).catch(() => undefined)
      }
    }
    redirect(destination+'?notice=server')
  }
  // A transient Cloudinary failure leaves the marker for the next edit. Reads already select the new revision.
  if (previous) await deleteProfilePhoto(user, previous).catch(() => undefined)
  await db.auth.refreshSession()
  revalidatePath('/w/[workspace]', 'layout')
  redirect(destination+'?notice=saved')
}
