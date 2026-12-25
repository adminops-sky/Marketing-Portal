import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { canonicalAppOrigin } from '../../lib/config.ts'

export const metaCallbackPath = '/api/auth/meta/callback'
export const metaStateSeconds = 600

export function metaCallbackUrl(origin:string) {
  return new URL(metaCallbackPath,origin).href
}

const permissions = [
  'read_insights', 'pages_show_list', 'pages_read_engagement', 'pages_read_user_content',
  'instagram_basic', 'instagram_manage_insights', 'instagram_manage_comments',
]
const graphVersion = z.string().regex(/^v\d{2}\.0$/)
export function metaGraphVersion(value: string | undefined) {
  return graphVersion.safeParse(value).data ?? 'v26.0'
}

export function metaPageGraphConfig(env: Record<string,string | undefined>) {
  return { version:metaGraphVersion(env.META_GRAPH_VERSION), appSecret:env.META_APP_SECRET, proofOnDemand:true }
}

export function getMetaConfig(env: Record<string,string | undefined>) {
  const input = z.object({
    META_APP_ID: z.string().regex(/^\d{5,32}$/),
    META_APP_SECRET: z.string().min(8),
    META_GRAPH_VERSION: z.preprocess(value=>value===''?undefined:value,graphVersion.default('v26.0')),
  }).safeParse(env)
  const origin = canonicalAppOrigin(env)
  if (!input.success || !origin) return null
  const values = input.data
  const app = new URL(origin)
  const secure = app.protocol === 'https:'
  return {
    appId: values.META_APP_ID,
    appSecret: values.META_APP_SECRET,
    version: values.META_GRAPH_VERSION,
    origin: app.origin,
    callback: metaCallbackUrl(app.origin),
    cookieName: secure ? '__Secure-jupiter-meta-oauth' : 'jupiter-meta-oauth',
    secure,
  }
}

export type MetaConfig = NonNullable<ReturnType<typeof getMetaConfig>>

export function metaLoginUrl(config: MetaConfig, state: string, retry = false, ads = false, business = false) {
  const url = new URL(`https://www.facebook.com/${config.version}/dialog/oauth`)
  url.search = new URLSearchParams({
    client_id: config.appId,
    redirect_uri: config.callback,
    response_type: 'code',
    scope: [...permissions, ...(ads ? ['ads_read'] : []), ...(business ? ['business_management'] : [])].join(','),
    state,
  }).toString()
  if (retry) url.searchParams.set('auth_type', 'rerequest')
  return url
}

export function metaPortfolioPath(workspace: string, status?: string) {
  return `/w/${workspace}/portfolio${status ? `?meta=${encodeURIComponent(status)}` : ''}`
}

const identitySchema = z.object({ workspace: z.uuid(), user: z.uuid(), session: z.uuid() })
type Identity = z.infer<typeof identitySchema>
const stateSchema = identitySchema.extend({
  nonce: z.string().regex(/^[a-zA-Z0-9_-]{43}$/),
  expires: z.number().int(),
})

function sign(secret: string, value: string) {
  return createHmac('sha256', secret).update('jupiter-meta-oauth:', 'utf8').update(value).digest('base64url')
}

export function sameSecret(left: string, right: string) {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function sealMetaState(secret: string, identity: Identity, now = Date.now()) {
  const nonce = randomBytes(32).toString('base64url')
  const payload = Buffer.from(JSON.stringify({
    ...identity, nonce, expires: now + metaStateSeconds * 1000,
  })).toString('base64url')
  return { state: nonce, cookie: `${payload}.${sign(secret, payload)}` }
}

export function openMetaState(secret: string, cookie: string, nonce: string, now = Date.now()): Identity | null {
  if (cookie.length > 1000 || nonce.length !== 43) return null
  const [payload, signature, extra] = cookie.split('.')
  if (!payload || !signature || extra !== undefined || !sameSecret(signature, sign(secret, payload))) return null
  try {
    const state = stateSchema.parse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')))
    if (state.expires <= now || !sameSecret(state.nonce, nonce)) return null
    return { workspace: state.workspace, user: state.user, session: state.session }
  } catch {
    return null
  }
}
