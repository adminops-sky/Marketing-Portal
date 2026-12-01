import 'server-only'
import { cloudinaryConfig } from '@/modules/integrations/cloudinary'
import type { requireWorkspace } from './session'

const batchSize = 200

export async function workspaceAvatarPhotos(ctx: Awaited<ReturnType<typeof requireWorkspace>>, memberIds: readonly string[]) {
  const photos = new Map<string, string>()
  if (!cloudinaryConfig()) return photos

  const ids = [...new Set(memberIds)]
  const batches = Array.from({ length: Math.ceil(ids.length / batchSize) }, (_, index) =>
    ctx.db.rpc('workspace_avatar_photos', { wid: ctx.workspace.id, member_ids: ids.slice(index * batchSize, (index + 1) * batchSize) }))
  for (const { data } of await Promise.all(batches)) {
    for (const { member_id, avatar_revision } of data ?? []) {
      photos.set(member_id, '/api/workspace-avatar?' + new URLSearchParams({ w: ctx.workspace.id, u: member_id, v: avatar_revision }))
    }
  }
  return photos
}
