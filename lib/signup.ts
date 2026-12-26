import type { AuthError } from '@supabase/supabase-js'
import type { AuthState } from './auth-forms.ts'

export const authUnavailable: AuthState = { toast: 'The sign-in service is temporarily unavailable. Try again in a moment.' }
export const authLimited: AuthState = { toast: 'Too many attempts. Wait a few minutes and try again.' }

const isUnavailable = (error: AuthError) =>
  error.name === 'AuthRetryableFetchError' || error.status === 0 || (error.status ?? 0) >= 500 || error.code === 'request_timeout'

export function signInErrorState(error: AuthError): AuthState {
  if (error.status === 429) return authLimited
  if (isUnavailable(error)) return authUnavailable
  // Supabase reports this only after the password was correct.
  if (error.code === 'email_not_confirmed') return { message: 'Confirm your email first. Open the link we sent you, then sign in.' }
  return { message: 'The email or password is incorrect. Check both, or reset your password.' }
}

/** Null means "show the same page as a successful sign-up", because the code depends on whether the address is registered. */
export function signUpErrorState(error: AuthError): AuthState | null {
  switch (error.code) {
    case 'user_already_exists':
    case 'email_exists':
    case 'over_email_send_rate_limit':
    case 'email_address_not_authorized': return null
    case 'email_address_invalid': return { fields: { email: 'Enter a valid work email address.' } }
    case 'weak_password': return { fields: { password: 'Choose a stronger password. Try a longer phrase or a password manager.' } }
    case 'signup_disabled': return { message: 'Account registration is closed. Ask your administrator for access.' }
  }
  if (error.status === 429) return authLimited
  return isUnavailable(error) ? authUnavailable : { message: 'We couldn’t create your account. Try again or contact your administrator.' }
}
