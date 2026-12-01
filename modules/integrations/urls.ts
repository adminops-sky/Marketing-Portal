import { appOrigin } from '@/lib/config'

const localConnectorHosts = ['localhost', '127.0.0.1', '[::1]']

function connectorOrigin(configured: string | undefined, allowLocal: boolean) {
  const origin = appOrigin(configured)
  if (!origin || allowLocal) return origin
  const url = new URL(origin)
  const hostname = url.hostname.replace(/\.$/, '')
  const local = localConnectorHosts.includes(hostname) || hostname.endsWith('.localhost')
    || /^127\.(?:\d+\.){2}\d+$/.test(hostname) || hostname === '0.0.0.0'
  return url.protocol === 'https:' && !local ? origin : null
}

export function connectorResource() {
  const vercelEnvironment = process.env.VERCEL_ENV
  const local = process.env.NODE_ENV !== 'production' && (!vercelEnvironment || vercelEnvironment === 'development')
  const productionDomain = vercelEnvironment === 'production' ? process.env.VERCEL_PROJECT_PRODUCTION_URL : undefined
  const origin = connectorOrigin(process.env.APP_URL, local)
    ?? (productionDomain ? connectorOrigin('https://' + productionDomain, false) : null)
  return origin ? origin + '/api/mcp' : null
}

export function authIssuer(projectUrl: string) {
  return new URL('/auth/v1',projectUrl).href
}

export function matchesConnectorAudience(audience: unknown, resource: string) {
  if (audience === resource || (Array.isArray(audience) && audience.includes(resource))) return true
  const url = new URL(resource)
  return audience === 'authenticated' && url.protocol === 'http:' && localConnectorHosts.includes(url.hostname)
}

function protectedMetadataUrl(resource: string) {
  const url = new URL(resource)
  return url.origin+'/.well-known/oauth-protected-resource'+url.pathname
}

export function authChallenge(resource: string) {
  return 'Bearer resource_metadata="'+protectedMetadataUrl(resource)+'"'
}
