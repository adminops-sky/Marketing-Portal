export function connectorResource() {
  const configured = process.env.APP_URL
  if (!configured) return null
  try {
    const url = new URL(configured)
    if (url.username || url.password || url.pathname!=='/' || url.search || url.hash) return null
    if (url.protocol==='https:' || (url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname))) {
      return url.origin+'/api/mcp'
    }
  } catch {
    return null
  }
  return null
}

export function authIssuer(projectUrl: string) {
  return new URL('/auth/v1',projectUrl).href
}

export function matchesConnectorAudience(audience: unknown, resource: string) {
  if (audience === resource || (Array.isArray(audience) && audience.includes(resource))) return true
  const url = new URL(resource)
  return audience === 'authenticated' && url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)
}

function protectedMetadataUrl(resource: string) {
  const url = new URL(resource)
  return url.origin+'/.well-known/oauth-protected-resource'+url.pathname
}

export function authChallenge(resource: string) {
  return 'Bearer resource_metadata="'+protectedMetadataUrl(resource)+'"'
}
