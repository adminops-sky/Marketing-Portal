'use server'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { canonicalAppOrigin } from '@/lib/config'
import { emailLinkCredentials } from '@/lib/email-link'
import { afterAuthPath, authContinuation, authPagePath, authorizationCallbackCookie, inviteCallbackCookie, inviteCallbackPath, invitePath } from '@/lib/invite-continuation'
import { authenticated, database } from '@/lib/supabase'
import { passwordBudget } from '@/lib/password-budget'
import { signInErrorNotice, signupErrorNotice } from '@/lib/signup'
import { loginInput, workspaceName } from '@/modules/workspace/contracts'

export async function signIn(form: FormData) {
  const input = loginInput.safeParse(Object.fromEntries(form))
  const continuation = authContinuation(form.get('invite'), form.get('authorization_id'))
  if (!input.success) redirect(authPagePath('/login', continuation, 'invalid'))
  const budget = await passwordBudget(input.data.email)
  if (budget!=='allowed') redirect(authPagePath('/login',continuation,budget==='limited' ? 'rate' : 'auth-unavailable'))
  const db = await database()
  const { error } = await db.auth.signInWithPassword(input.data)
  if (error) redirect(authPagePath('/login', continuation, signInErrorNotice(error)))
  redirect(afterAuthPath(continuation))
}

export async function signUp(form: FormData) {
  const input = loginInput.safeParse(Object.fromEntries(form))
  const continuation = authContinuation(form.get('invite'), form.get('authorization_id'))
  if (!input.success) redirect(authPagePath('/register', continuation, 'invalid'))
  const budget = await passwordBudget(input.data.email)
  if (budget!=='allowed') redirect(authPagePath('/register',continuation,budget==='limited' ? 'rate' : 'auth-unavailable'))
  const db = await database()
  const app = canonicalAppOrigin()
  const { data, error } = await db.auth.signUp({
    ...input.data,
    options: app ? { emailRedirectTo: new URL(inviteCallbackPath, app).href } : undefined,
  })
  if (error) redirect(authPagePath('/register', continuation, signupErrorNotice(error)))
  if (data.session) redirect(afterAuthPath(continuation))

  const jar = await cookies()
  for (const [name, value] of [[inviteCallbackCookie, continuation.invite], [authorizationCallbackCookie, continuation.authorizationId]] as const) {
    jar.set(name, value ?? '', {
      httpOnly: true, sameSite: 'lax', path: inviteCallbackPath,
      secure: app?.startsWith('https://') ?? process.env.NODE_ENV === 'production',
      ...(value ? { maxAge: 48 * 60 * 60 } : { expires: new Date(0) }),
    })
  }
  redirect(authPagePath('/login', continuation, 'check-email'))
}

export async function signOut() {
  const db = await database()
  const { error } = await db.auth.signOut()
  if (error) redirect('/?notice=signOutFailed')
  redirect('/login?notice=signed-out')
}

export async function confirmEmail(form:FormData) {
  const credentials = emailLinkCredentials(Object.fromEntries(form))
  if (!credentials) redirect('/auth/confirm-email')
  const db = await database()
  const {data,error} = await db.auth.verifyOtp(credentials)
  if (error || !data.session) redirect('/auth/confirm-email')
  redirect('/')
}

export async function switchInviteAccount(form: FormData) {
  const db = await database()
  await db.auth.signOut({scope:'local'})
  redirect(invitePath('/login',form.get('invite')))
}

export async function createWorkspace(
  _previous: { fieldError?: string; error?: string },
  form: FormData,
): Promise<{ fieldError?: string; error?: string }> {
  const { db } = await authenticated()
  const { data: allowed } = await db.rpc('can_administer_accounts')
  if (!allowed) return { error:'Only a Super Admin, Admin or MD can create a workspace.' }
  const name = workspaceName.safeParse(form.get('name'))
  if (!name.success) return { fieldError:'Enter a workspace name of up to 100 characters.' }
  const { data, error } = await db.rpc('create_workspace', { workspace_name: name.data })
  if (error || typeof data !== 'string') {
    if (error?.code === 'PT429') return { error:'Too many workspace creation attempts. Wait a minute and try again.' }
    if (error) console.error('Workspace creation failed', { code:error.code })
    return { error:'We couldn’t create the workspace. Try again in a moment.' }
  }
  redirect('/w/' + data)
}
