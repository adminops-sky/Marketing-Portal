import 'server-only'
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { canonicalAppOrigin } from '../../lib/config.ts'
import { googleSources, type GoogleSource } from './contracts.ts'

const randomToken = () => randomBytes(32).toString('base64url')
const tokenPattern = /^[a-zA-Z0-9_-]{43}$/
const tokenResponse = z.object({
  access_token: z.string().min(1).max(8192),
  refresh_token: z.string().min(1).max(8192).optional(),
  scope: z.string().max(4096).optional(),
})
const oauthState = z.object({
  workspace: z.uuid(), user: z.uuid(), session: z.uuid(), source: z.enum(googleSources),
  client: z.uuid().optional(),
  nonce: z.string().regex(tokenPattern), verifier: z.string().regex(tokenPattern), expires: z.number().int(),
})

type Identity = Pick<z.infer<typeof oauthState>, 'workspace' | 'user' | 'session' | 'source' | 'client'>

const googleScopes: Record<GoogleSource, string> = {
  ads: 'https://www.googleapis.com/auth/adwords',
  ga4: 'https://www.googleapis.com/auth/analytics.readonly',
  search_console: 'https://www.googleapis.com/auth/webmasters.readonly',
}

export const googleCallbackPath = '/api/auth/google/callback'
export const googleStateSeconds = 600

function googleOAuthValues(env: NodeJS.ProcessEnv) {
  const origin = canonicalAppOrigin(env)
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim()
  const secret = env.GOOGLE_OAUTH_CLIENT_SECRET?.trim()
  const credentialKey = env.GOOGLE_CREDENTIAL_KEY?.trim()
  const decoded = credentialKey && tokenPattern.test(credentialKey) ? Buffer.from(credentialKey, 'base64url') : null
  const key = decoded?.length === 32 && decoded.toString('base64url') === credentialKey ? decoded : null
  return { origin, clientId, secret, key }
}

export function googleOAuthSetup(env = process.env) {
  const { origin, clientId, secret, key } = googleOAuthValues(env)
  const missing: string[] = []
  if (!origin) missing.push('APP_URL')
  if (!clientId) missing.push('GOOGLE_OAUTH_CLIENT_ID')
  if (!secret) missing.push('GOOGLE_OAUTH_CLIENT_SECRET')
  if (!key) missing.push('GOOGLE_CREDENTIAL_KEY')
  return { missing, callbackUrl: origin ? new URL(googleCallbackPath, origin).href : null }
}

export function googleSyncSecret() {
  const value = process.env.GOOGLE_SYNC_CRON_SECRET?.trim()
  return value && value.length >= 32 ? value : null
}

export function getGoogleConfig(env = process.env) {
  const { origin, clientId, secret, key } = googleOAuthValues(env)
  if (!origin || !clientId || !secret || !key) return null
  const secure = origin.startsWith('https:')
  return {
    origin, clientId, secret, key, secure, callback: new URL(googleCallbackPath, origin).href,
    cookieName: secure ? '__Secure-jupiter-google-oauth' : 'jupiter-google-oauth',
    adsVersion: /^v\d{2}$/.test(env.GOOGLE_ADS_API_VERSION ?? '') ? env.GOOGLE_ADS_API_VERSION! : 'v26',
  }
}

export type GoogleConfig = NonNullable<ReturnType<typeof getGoogleConfig>>

type GoogleErrorCode = 'invalid' | 'forbidden' | 'permission' | 'rate' | 'disconnected'
  | 'incompatible' | 'adsProduction' | 'adsManager' | 'adsCustomer' | 'apiDisabled' | 'resourceMissing' | 'scope' | 'authExpired'
  | 'unavailable' | 'failed' | 'changed' | 'setup' | 'migration'

const messages: Record<GoogleErrorCode, string> = {
  incompatible: 'Google rejected this report combination. Check API version, metrics and dimension compatibility before retrying.',
  invalid: 'Check the Google resource and reporting settings.',
  forbidden: 'You do not have access to this workspace or client.',
  permission: 'Google denied access. Use Find accessible resources to check the connected account, or reconnect with an account that has read access.',
  adsProduction: 'The OAuth client’s Google Cloud project needs Google Ads production access. Request Explorer access or higher in the Google Ads API overview.',
  adsManager: 'This ID belongs to a manager account. Enter it in Ads manager ID and select a client account under Find accessible resources.',
  adsCustomer: 'Verify the Ads customer ID. For access through a manager, enter the manager ID and use Find accessible resources. Check that the connected user can open the client in Google Ads.',
  apiDisabled: 'Enable the API for this source in the OAuth client’s Google Cloud project. Analytics requires both Analytics Admin and Analytics Data.',
  resourceMissing: 'Google could not find this resource. Choose an exact match from Find accessible resources or check the ID and account access.',
  authExpired: 'The Google authorization expired or was revoked. Reconnect this source.',
  scope: 'Reconnect this source and grant the requested Google access.',
  rate: 'Google reporting reached a request limit. Try again later.',
  disconnected: 'Connect this Google source to continue.',
  unavailable: 'Google reporting is unavailable.',
  failed: 'The Google request could not be completed.',
  changed: 'The Google connection changed. Refresh the page and try again.',
  setup: 'Google reporting server setup is incomplete.',
  migration: 'Google reporting needs a database update.',
}

const manualSyncDiagnostics = ['incompatible','adsProduction','adsCustomer','adsManager','apiDisabled','authExpired','scope','resourceMissing','permission'] as const

export function googleSyncDiagnostic(value: unknown) {
  const code = manualSyncDiagnostics.find(code => code === value)
  return code ? messages[code] : undefined
}

export class GoogleError extends Error {
  readonly code: GoogleErrorCode
  readonly retryAfter: number | undefined
  readonly requestId?: string

  get accessDenied() {
    return ['incompatible','permission','authExpired','scope','adsProduction','adsCustomer','adsManager','apiDisabled','resourceMissing'].includes(this.code)
  }

  constructor(code: GoogleErrorCode, retryAfter?: number, requestId?: string) {
    super(messages[code])
    this.name = 'GoogleError'
    this.code = code
    this.retryAfter = retryAfter
    this.requestId = requestId
  }
}

export function safelyEqual(a: string, b: string) {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

function stateSignature(config: GoogleConfig, body: string) {
  return createHmac('sha256', config.key).update('jupiter-google-oauth:').update(body).digest('base64url')
}

export function sealGoogleState(config: GoogleConfig, identity: Identity, now = Date.now()) {
  const nonce = randomToken()
  const verifier = randomToken()
  const body = Buffer.from(JSON.stringify({
    ...identity, nonce, verifier, expires: now + googleStateSeconds * 1000,
  })).toString('base64url')
  return {
    nonce, verifier, cookie: `${body}.${stateSignature(config, body)}`,
  }
}

export function openGoogleState(config: GoogleConfig, cookie: string, nonce: string, now = Date.now()) {
  if (cookie.length > 1300 || !tokenPattern.test(nonce)) return null
  const [body, signature, extra] = cookie.split('.')
  if (!body || !signature || extra !== undefined || !safelyEqual(signature, stateSignature(config, body))) return null
  try {
    const state = oauthState.parse(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')))
    return state.expires > now && safelyEqual(state.nonce, nonce) ? state : null
  } catch {
    return null
  }
}

export function googleConsentUrl(config: GoogleConfig, source: GoogleSource, state: ReturnType<typeof sealGoogleState>) {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  url.search = new URLSearchParams({
    client_id: config.clientId, redirect_uri: config.callback, response_type: 'code',
    scope: googleScopes[source], access_type: 'offline', prompt: 'consent',
    state: state.nonce, code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(state.verifier).digest('base64url'),
  }).toString()
  return url
}

function credentialContext(workspace: string, source: GoogleSource) {
  return Buffer.from(`jupiter-google-grant:v1:${workspace}:${source}`)
}

export function encryptGoogleCredential(config: GoogleConfig, workspace: string, source: GoogleSource, token: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', config.key, iv)
  cipher.setAAD(credentialContext(workspace, source))
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.')
}

export function decryptGoogleCredential(config: GoogleConfig, workspace: string, source: GoogleSource, payload: string) {
  const [version, iv, tag, body, extra] = payload.split('.')
  if (version !== 'v1' || !iv || !tag || !body || extra !== undefined) throw new GoogleError('unavailable')
  try {
    const decipher = createDecipheriv('aes-256-gcm', config.key, Buffer.from(iv, 'base64url'))
    decipher.setAAD(credentialContext(workspace, source))
    decipher.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8')
  } catch {
    throw new GoogleError('unavailable')
  }
}

async function requestToken(config: GoogleConfig, params: Record<string, string>, signal?: AbortSignal) {
  let response: Response
  try {
    response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', cache: 'no-store', redirect: 'error',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000),
      body: new URLSearchParams({ client_id: config.clientId, client_secret: config.secret, ...params }),
    })
  } catch {
    throw new GoogleError('unavailable')
  }
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    if (response.status === 429) throw new GoogleError('rate')
    if (body && typeof body === 'object' && 'error' in body && body.error === 'invalid_grant') throw new GoogleError('authExpired')
    throw new GoogleError('unavailable')
  }
  return tokenResponse.parse(body)
}

export async function exchangeGoogleCode(config: GoogleConfig, source: GoogleSource, code: string, verifier: string) {
  const token = await requestToken(config, {
    grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: config.callback,
  })
  if (!token.refresh_token || !token.scope?.split(/\s+/).includes(googleScopes[source])) throw new GoogleError('scope')
  return token.refresh_token
}

export async function refreshGoogleAccess(config: GoogleConfig, source: GoogleSource, refreshToken: string, signal?: AbortSignal) {
  const token = await requestToken(config, { grant_type: 'refresh_token', refresh_token: refreshToken }, signal)
  if (token.scope && !token.scope.split(/\s+/).includes(googleScopes[source])) throw new GoogleError('scope')
  return token.access_token
}
