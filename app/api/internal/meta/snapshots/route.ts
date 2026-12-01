import { sameSecret } from '@/modules/meta/oauth'
import { metaDatabase, refreshMetaPortfolio } from '@/modules/meta/server'

export const maxDuration = 60

const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }

export async function POST(request: Request) {
  const secret = process.env.META_SNAPSHOT_CRON_SECRET
  if (!secret || secret.length < 32) return new Response(null, { status: 404, headers })
  if (!sameSecret(request.headers.get('Authorization') ?? '', `Bearer ${secret}`)) {
    return new Response(null, { status: 401, headers })
  }
  const db = metaDatabase()
  if (!db) return new Response(null, { status: 503, headers })
  const { data, error } = await db.rpc('pending_meta_snapshots', { batch_size: 8 })
  if (error) return new Response(null, { status: 503, headers })
  const results = await Promise.allSettled((data ?? []).map(({ workspace_id }) => refreshMetaPortfolio(db, workspace_id)))
  const captured = results.filter(result => result.status === 'fulfilled' && result.value).length
  return Response.json({ attempted: results.length, captured }, { headers })
}
