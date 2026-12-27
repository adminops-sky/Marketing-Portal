import 'server-only'
import { cloudinaryConfig } from '@/modules/integrations/cloudinary'
import type { requireWorkspace } from './session'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
type Photos = PromiseLike<{ data: { member_id: string; avatar_revision: string }[] | null }>

const batchSize = 200

async function photoLinks(memberIds: readonly string[], read: (ids: string[]) => Photos, scope?: { w: string }) {
  const photos = new Map<string, string>()
  if (!cloudinaryConfig()) return photos

  const ids = [...new Set(memberIds)]
  const batches = Array.from({ length: Math.ceil(ids.length / batchSize) }, (_, index) =>
    read(ids.slice(index * batchSize, (index + 1) * batchSize)))
  for (const { data } of await Promise.all(batches)) {
    for (const { member_id, avatar_revision } of data ?? []) {
      photos.set(member_id, '/api/workspace-avatar?' + new URLSearchParams({ ...scope, u: member_id, v: avatar_revision }))
    }
  }
  return photos
}

export function workspaceAvatarPhotos(ctx: Context, memberIds: readonly string[]) {
  const wid = ctx.workspace.id
  return photoLinks(memberIds, member_ids => ctx.db.rpc('workspace_avatar_photos', { wid, member_ids }), { w: wid })
}

/** Accounts outside a workspace. Only Super Admins get an answer. */
export function platformAvatarPhotos(db: Context['db'], memberIds: readonly string[]) {
  return photoLinks(memberIds, member_ids => db.rpc('platform_avatar_photos', { member_ids }))
}
