export function browserContentPolicy(nonce: string, supabaseUrl?: string, development = false) {
  const connect = new Set(["'self'"])
  if (supabaseUrl) {
    try {
      const url = new URL(supabaseUrl)
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        connect.add(url.origin)
        connect.add((url.protocol === 'https:' ? 'wss://' : 'ws://') + url.host)
      }
    } catch {
      // The setup screen can render while the configured URL is corrected.
    }
  }
  if (development) connect.add('ws:')
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://res.cloudinary.com https://api.cloudinary.com",
    "font-src 'self'",
    'connect-src ' + [...connect].join(' '),
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ')
}
