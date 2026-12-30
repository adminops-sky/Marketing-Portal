'use server'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { canonicalAppOrigin } from '@/lib/config'
import { emailLinkCredentials } from '@/lib/email-link'
import { afterAuthPath, authContinuation, authContinuationCookiePath, authPagePath, authorizationCallbackCookie, inviteCallbackCookie, invitePath, signupConfirmationPath } from '@/lib/invite-continuation'
import { authenticated, database } from '@/lib/supabase'
import { passwordBudget } from '@/lib/password-budget'
import { checkAuthForm, type AuthState } from '@/lib/auth-forms'
import { authLimited, authUnavailable, signInErrorState, signUpErrorState } from '@/lib/signup'
import { workspaceName } from '@/modules/workspace/inputs'

async function prepareAuthForm<Name extends 'signIn' | 'signUp'>(name: Name, form: FormData) {
  const { data, state } = checkAuthForm(name, form)
  if (state) return { state }
  const continuation = authContinuation(form.get('invite'), form.get('authorization_id'))
  const { email } = data
  const budget = await passwordBudget(email)
  if (budget!=='allowed') return { state: { ...(budget==='limited' ? authLimited : authUnavailable), email } }
  return { data, continuation }
}

export async function signIn(_state: AuthState, form: FormData): Promise<AuthState> {
  const { data, state, continuation } = await prepareAuthForm('signIn', form)
  if (state) return state
  const db = await database()
  const { error } = await db.auth.signInWithPassword(data)
  if (error) return { ...signInErrorState(error), email: data.email }
  redirect(afterAuthPath(continuation))
}

export async function signUp(_state: AuthState, form: FormData): Promise<AuthState> {
  const { data, state, continuation } = await prepareAuthForm('signUp', form)
  if (state) return state
  const { email } = data
  const app = canonicalAppOrigin()
  if (!app) return { ...authUnavailable, email }
  const db = await database()
  // The password comes after the email is confirmed, so that only the owner of the address can choose it.
  const { error } = await db.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: new URL(signupConfirmationPath, app).href },
  })
  if (error) {
    console.error('Account registration was refused', { code: error.code, status: error.status })
    const problem = signUpErrorState(error)
    if (problem) return { ...problem, email }
  }

  const jar = await cookies()
  for (const [name, value] of [[inviteCallbackCookie, continuation.invite], [authorizationCallbackCookie, continuation.authorizationId]] as const) {
    jar.set(name, value ?? '', {
      httpOnly: true, sameSite: 'lax', path: authContinuationCookiePath,
      secure: app.startsWith('https://'),
      ...(value ? { maxAge: 48 * 60 * 60 } : { expires: new Date(0) }),
    })
  }
  redirect(authPagePath('/login', continuation, 'check-email'))
}

export async function openInvitation(_state: AuthState, form: FormData): Promise<AuthState> {
  const { data, state } = checkAuthForm('invitation', form)
  return state ?? redirect(invitePath('/join', data.invite))
}

export async function signOut() {
  const db = await database()
  // Only this device. Its session is gone from the browser even when the service does not answer.
  const { error } = await db.auth.signOut({ scope: 'local' })
  if (error) console.error('The session could not be ended on the server', { code: error.code })
  redirect('/login?notice=signed-out')
}

export async function confirmEmail(form:FormData) {
  const credentials = emailLinkCredentials(Object.fromEntries(form))
  if (!credentials) redirect(signupConfirmationPath)
  const db = await database()
  const {data,error} = await db.auth.verifyOtp(credentials)
  if (error || !data.session) redirect(signupConfirmationPath)
  const jar = await cookies()
  const continuation = authContinuation(jar.get(inviteCallbackCookie)?.value, jar.get(authorizationCallbackCookie)?.value)
  for (const name of [inviteCallbackCookie, authorizationCallbackCookie]) {
    if (jar.has(name)) jar.set(name, '', { path:authContinuationCookiePath, expires:new Date(0), httpOnly:true, sameSite:'lax' })
  }
  redirect(afterAuthPath(continuation))
}

export async function switchInviteAccount(form: FormData) {
  const db = await database()
  const invite=form.get('invite')
  const {error}=await db.auth.signOut({scope:'local'})
  if (error && error.name!=='AuthSessionMissingError') redirect(invitePath('/join',invite,'sign-out-failed'))
  redirect(invitePath('/login',invite))
}

export async function createWorkspace(
  _previous: { fieldError?: string; error?: string },
  form: FormData,
): Promise<{ fieldError?: string; error?: string }> {
  const { db } = await authenticated()
  const { data: allowed } = await db.rpc('can_administer_accounts')
  if (!allowed) return { error:'Only a Super Admin, Owner, Admin or Managing director can create a workspace.' }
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
