import 'server-only'

import { safelyEqual } from '@/modules/google/oauth'

export function checkJobAuthorization(request: Request, secret: string | null, headers: HeadersInit) {
  if (!secret) return new Response(null, { status: 404, headers })
  if (!safelyEqual(request.headers.get('authorization') ?? '', 'Bearer '+secret)) {
    return new Response(null, { status: 401, headers })
  }
  return null
}
