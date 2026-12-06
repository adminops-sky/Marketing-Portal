import { canonicalAppOrigin } from '@/lib/config'

const localConnectorHosts = ['localhost', '127.0.0.1', '[::1]']

export function connectorResource() {
  const origin = canonicalAppOrigin()
  if (!origin) return null
  const url = new URL(origin)
  const hostname = url.hostname.replace(/\.$/, '')
  const local = localConnectorHosts.includes(hostname) || hostname.endsWith('.localhost')
    || /^127\.(?:\d+\.){2}\d+$/.test(hostname) || hostname === '0.0.0.0'
  if (process.env.NODE_ENV === 'production' && (url.protocol !== 'https:' || local)) return null
  return origin + '/api/mcp'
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
