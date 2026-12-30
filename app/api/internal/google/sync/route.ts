import { getGoogleConfig, googleSyncSecret } from '@/modules/google/oauth'
import { googleRouteHeaders as headers } from '@/modules/google/oauth-route'
import { runGoogleSync } from '@/modules/google/sync'
import { checkJobAuthorization } from '../../job-authorization'

export const maxDuration = 60

export async function POST(request:Request) {
  const rejection = checkJobAuthorization(request, googleSyncSecret(), headers)
  if (rejection) return rejection
  const config = getGoogleConfig()
  if (!config) return new Response(null,{status:503,headers})
  try {
    return Response.json(await runGoogleSync(config),{headers})
  } catch {
    return new Response(null,{status:503,headers})
  }
}
