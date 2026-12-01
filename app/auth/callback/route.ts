import { NextResponse, type NextRequest } from 'next/server'
import { afterAuthPath, authContinuation, authPagePath, authorizationCallbackCookie, inviteCallbackCookie, inviteCallbackPath } from '@/lib/invite-continuation'
import { database } from '@/lib/supabase'

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code')
  const app = process.env.APP_URL ?? request.nextUrl.origin
  const continuation = authContinuation(request.cookies.get(inviteCallbackCookie)?.value,
    request.cookies.get(authorizationCallbackCookie)?.value)
  let destination = authPagePath('/login', continuation, 'confirmation')
  if (code) {
    const db = await database()
    const { error } = await db.auth.exchangeCodeForSession(code)
    if (!error) destination = afterAuthPath(continuation)
  }
  const response = NextResponse.redirect(new URL(destination,app))
  response.headers.set('Cache-Control','private, no-store')
  response.headers.set('Referrer-Policy','no-referrer')
  for (const name of [inviteCallbackCookie, authorizationCallbackCookie]) {
    if (request.cookies.has(name)) response.cookies.set(name, '', { path: inviteCallbackPath, expires: new Date(0) })
  }
  return response
}
