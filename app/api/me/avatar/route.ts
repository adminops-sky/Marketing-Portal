import { supabaseConfig } from '@/lib/config'
import { accountApproval, database } from '@/lib/supabase'
import { profileAvatarFormat, profileAvatarRevision } from '@/modules/workspace/profile-avatar'
import { profilePhotoResponse, unavailableProfilePhoto } from '@/modules/workspace/profile-photo-response'

export async function GET(request: Request) {
  if (!supabaseConfig()) return unavailableProfilePhoto(503)
  const db = await database()
  const { data, error } = await db.auth.getUser()
  if (error || !data.user) return unavailableProfilePhoto(401)
  if (await accountApproval(db) !== 'approved') return unavailableProfilePhoto(403)
  const revision = profileAvatarRevision(data.user.user_metadata)
  if (!revision || new URL(request.url).searchParams.get('v') !== revision) {
    return unavailableProfilePhoto(404)
  }
  return profilePhotoResponse(request, data.user.id, revision, profileAvatarFormat(data.user.user_metadata), 'standard')
}
