import 'server-only'
import { signedProfilePhoto } from '@/modules/integrations/cloudinary-avatar'
import { avatarInputFormat, type ProfileAvatarFormat } from './profile-avatar'

const privateHeaders = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }

export function unavailableProfilePhoto(status: number) {
  return new Response(null, { status, headers: privateHeaders })
}

export async function profilePhotoResponse(request: Request, owner: string, revision: string,
  format: ProfileAvatarFormat, variant: 'standard' | 'thumbnail') {
  const etag = `"${owner}:${revision}:${format}:${variant}"`
  // A new photo gets a new address, so this one never changes.
  const headers = { ...privateHeaders, 'Cache-Control': 'private, max-age=86400', ETag: etag }
  if (request.headers.get('If-None-Match') === etag) return new Response(null, { status: 304, headers })
  try {
    const upstream = await fetch(signedProfilePhoto(owner, revision, format, variant), {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000),
    })
    if (upstream.status === 404) return unavailableProfilePhoto(404)
    if (!upstream.ok) return unavailableProfilePhoto(503)
    const bytes = await upstream.arrayBuffer()
    const mime = format === 'webp' ? 'image/webp' : 'image/jpeg'
    if (avatarInputFormat(new Uint8Array(bytes), mime) !== format) return unavailableProfilePhoto(503)
    return new Response(bytes, { headers: { ...headers, 'Content-Type': mime, 'X-Content-Type-Options': 'nosniff' } })
  } catch {
    return unavailableProfilePhoto(503)
  }
}
