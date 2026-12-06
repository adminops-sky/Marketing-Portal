import { getGoogleConfig, googleSyncSecret, safelyEqual } from '@/modules/google/oauth'
import { googleRouteHeaders as headers } from '@/modules/google/oauth-route'
import { runGoogleSync } from '@/modules/google/sync'

export const maxDuration = 60

export async function POST(request:Request) {
  const secret = googleSyncSecret()
  if (!secret) return new Response(null,{status:404,headers})
  if (!safelyEqual(request.headers.get('authorization') ?? '', 'Bearer '+secret)) {
    return new Response(null,{status:401,headers})
  }
  const config = getGoogleConfig()
  if (!config) return new Response(null,{status:503,headers})
  try {
    return Response.json(await runGoogleSync(config),{headers})
  } catch {
    return new Response(null,{status:503,headers})
  }
}
