import { NextResponse, type NextRequest } from 'next/server'
import { canonicalAppOrigin, supabaseConfig } from '@/lib/config'
import { afterAuthPath, authContinuation, authContinuationCookiePath, authPagePath, authorizationCallbackCookie, inviteCallbackCookie, inviteCallbackPath } from '@/lib/invite-continuation'
import { database } from '@/lib/supabase'

export async function GET(request: NextRequest) {
  const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }
  const origin = canonicalAppOrigin()
  if (!origin) return new Response('Email confirmation is unavailable.', { status:503, headers })
  const codes = request.nextUrl.searchParams.getAll('code')
  const code = codes.length === 1 && /^[A-Za-z0-9_-]{1,2048}$/.test(codes[0]) ? codes[0] : null
  const continuation = authContinuation(request.cookies.get(inviteCallbackCookie)?.value,
    request.cookies.get(authorizationCallbackCookie)?.value)
  let destination = authPagePath('/login', continuation, 'confirmation')
  if (code && supabaseConfig()) {
    const db = await database()
    const { error } = await db.auth.exchangeCodeForSession(code)
    if (!error) destination = afterAuthPath(continuation)
  }
  const response = NextResponse.redirect(new URL(destination,origin), { headers })
  for (const name of [inviteCallbackCookie, authorizationCallbackCookie]) {
    if (!request.cookies.has(name)) continue
    for (const path of [authContinuationCookiePath, inviteCallbackPath]) {
      // Append to clear same-name cookies on both the current and legacy paths.
      response.headers.append('Set-Cookie', name + '=; Max-Age=0; Path=' + path + '; HttpOnly; SameSite=Lax')
    }
  }
  return response
}
