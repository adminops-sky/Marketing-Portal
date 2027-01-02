import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { supabaseConfig } from '@/lib/config'
import { browserContentPolicy } from '@/lib/browser-security'

export async function proxy(request: NextRequest) {
  const env = supabaseConfig()
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64')
  const policy = browserContentPolicy(nonce, env?.url, process.env.NODE_ENV === 'development')
  const forward = () => {
    const headers = new Headers(request.headers)
    headers.set('Content-Security-Policy', policy)
    headers.set('x-nonce', nonce)
    return NextResponse.next({ request: { headers } })
  }
  let response = forward()
  if (env) {
    const db = createServerClient(env.url, env.key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (updates) => {
        for (const { name, value } of updates) request.cookies.set(name, value)
        response = forward()
        for (const { name, value, options } of updates) response.cookies.set(name, value, options)
      },
    },
    })
    await db.auth.getClaims()
  }
  response.headers.set('Content-Security-Policy', policy)
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}

export const config = { matcher: ['/', '/crm', '/login', '/register', '/platform/:path*', '/workspace-access', '/notifications', '/join', '/pending-approval', '/oauth/consent', '/auth/confirm-email', '/auth/staff-invitation', '/auth/forgot-password', '/auth/reset-password', '/settings/account/delete', '/settings/account/password', '/settings/demo', '/w/:path*'] }
