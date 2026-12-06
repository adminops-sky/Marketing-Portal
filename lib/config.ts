export function supabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  return url && key ? { url, key } : null
}

export function appOrigin(configuredOrigin: string | undefined) {
  if (!configuredOrigin) return null
  try {
    const url = new URL(configuredOrigin)
    const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if ((!local && url.protocol !== 'https:') || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null
    return url.origin
  } catch {
    return null
  }
}

export function canonicalAppOrigin(env: Readonly<Record<string,string|undefined>> = process.env) {
  const configured = appOrigin(env.APP_URL)
  if (!env.VERCEL_ENV || env.VERCEL_ENV === 'development') return configured

  const production = appOrigin(env.VERCEL_PROJECT_PRODUCTION_URL && 'https://' + env.VERCEL_PROJECT_PRODUCTION_URL)
  if (!configured) return production
  const { protocol, hostname } = new URL(configured)
  const host = hostname.replace(/\.$/, '')
  if (protocol !== 'https:' || ['localhost','[::1]','0.0.0.0'].includes(host) || /^127\./.test(host) || host.endsWith('.localhost')) return production
  if (host.endsWith('.vercel.app')) return production ?? (env.VERCEL_ENV==='production' ? configured : null)
  return configured
}
