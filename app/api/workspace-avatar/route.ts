import { z } from 'zod'
import { supabaseConfig } from '@/lib/config'
import { database } from '@/lib/supabase'
import { profilePhotoResponse, unavailableProfilePhoto } from '@/modules/workspace/profile-photo-response'

const avatarQuery = z.object({ w: z.uuid().optional(), u: z.uuid(), v: z.uuidv4() })

export async function GET(request: Request) {
  const query = avatarQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!query.success) return unavailableProfilePhoto(404)

  if (!supabaseConfig()) return unavailableProfilePhoto(503)
  const db = await database()
  const { data: auth, error: authError } = await db.auth.getClaims()
  if (authError || !auth?.claims.sub) return unavailableProfilePhoto(401)

  const { w, u, v } = query.data
  // Without a workspace, only Super Admins get an answer.
  const { data, error } = await (w ? db.rpc('workspace_avatar_photos', { wid: w, member_ids: [u] })
    : db.rpc('platform_avatar_photos', { member_ids: [u] }))
  if (error) return unavailableProfilePhoto(503)
  const photo = data?.[0]
  if (!photo || photo.avatar_revision !== v) return unavailableProfilePhoto(404)
  return profilePhotoResponse(request, photo.member_id, v, photo.avatar_format, 'thumbnail')
}
