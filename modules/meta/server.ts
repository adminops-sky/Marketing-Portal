import 'server-only'
import type { ApplicationDatabase } from '@/lib/database'
import { serviceDatabase as metaDatabase } from '@/lib/supabase'
import { fetchMetaPortfolio } from './graph'
import { getMetaConfig, metaPageGraphConfig } from './oauth'

export { metaDatabase }

export async function refreshMetaPortfolio(db: NonNullable<ReturnType<typeof metaDatabase>>, workspace: string) {
  const claimed = await db.rpc('claim_meta_refresh', { wid: workspace })
  if (claimed.error) {
    console.error('Meta refresh claim failed', { code: claimed.error.code })
    return false
  }
  const claim = claimed.data?.[0]
  if (!claim) return false
  const args = {wid:workspace,lease:claim.claim}
  const current = await db.rpc('meta_refresh_credentials', args)
  const stored = current.error?.code==='PGRST202' ? await db.rpc('get_meta_page_tokens',args) : current
  const credentials = stored.data?.[0]
  const write = {
    wid: workspace, lease: claim.claim, outcome: 'unavailable',
    fb: null, ig: null, media: null, fb_comments: null, ig_comments: null,
  } satisfies ApplicationDatabase['public']['Functions']['finish_meta_portfolio_refresh']['Args']
  if (!credentials || stored.error) {
    await db.rpc('finish_meta_portfolio_refresh', write)
    return false
  }
  let snapshot
  try {
    const direct = 'page_only' in credentials && credentials.page_only===true
    const config = (!direct && getMetaConfig(process.env)) || metaPageGraphConfig(process.env)
    snapshot = await fetchMetaPortfolio(config, {
      pageId: claim.page_id, pageToken: credentials.page_token, userToken: credentials.user_token,
      instagramId: credentials.instagram_id, instagramName: credentials.instagram_name,
    })
  } catch {
    await db.rpc('finish_meta_portfolio_refresh', write)
    return false
  }
  const { error } = await db.rpc('finish_meta_portfolio_refresh', {
    ...write, outcome: snapshot.status, fb: snapshot.fbFollowers, ig: snapshot.igFollowers, media: snapshot.igMedia,
    fb_comments: snapshot.facebook, ig_comments: snapshot.instagram,
  })
  if (error) console.error('Meta refresh persistence failed', { code: error.code })
  return !error && (snapshot.fbFollowers !== null || snapshot.igFollowers !== null || snapshot.igMedia !== null)
}
