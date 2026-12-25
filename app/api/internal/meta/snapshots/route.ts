import { sameSecret } from '@/modules/meta/oauth'
import { snapshotSecret, socialApps } from '@/modules/meta/app-config'
import { metaDatabase, refreshMetaPortfolio, runSocialJobs } from '@/modules/meta/server'

export const maxDuration = 60

const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }

export async function POST(request: Request) {
  const secret = snapshotSecret()
  if (!secret) return new Response(null, { status: 404, headers })
  if (!sameSecret(request.headers.get('Authorization') ?? '', `Bearer ${secret}`)) {
    return new Response(null, { status: 401, headers })
  }
  const db = metaDatabase()
  if (!db) return new Response(null, { status: 503, headers })
  const { data, error } = await db.rpc('pending_meta_snapshots', { batch_size: 8 })
  if (error) return new Response(null, { status: 503, headers })
  // A route handler has no React render cache. Load credentials only if a job claims work.
  let apps:ReturnType<typeof socialApps> | undefined
  const loadApps=()=>apps ??= socialApps()
  const [results,social] = await Promise.all([
    Promise.allSettled((data ?? []).map(({ workspace_id }) => refreshMetaPortfolio(db, workspace_id,loadApps))),
    runSocialJobs(db,loadApps).catch(()=>null),
  ])
  if (!social) return new Response(null,{status:503,headers})
  const captured = results.filter(result => result.status === 'fulfilled' && result.value).length
  return Response.json({ attempted: results.length+social.attempted, captured:captured+social.captured }, { headers })
}
