import type { AuthError } from '@supabase/supabase-js'

function authUnavailable(error: AuthError) {
  return error.name==='AuthRetryableFetchError' || error.status===0 || (error.status??0)>=500 || error.code==='request_timeout'
}

export function signInErrorNotice(error: AuthError) {
  if (error.status===429) return 'rate'
  if (error.code==='email_not_confirmed') return 'check-email'
  return authUnavailable(error) ? 'auth-unavailable' : 'credentials'
}

export function signupErrorNotice(error: AuthError) {
  if (error.code === 'over_email_send_rate_limit') return 'signup-email-rate'
  if (error.code === 'email_address_invalid') return 'signup-email-invalid'
  if (error.code === 'email_address_not_authorized') return 'signup-email-unavailable'
  if (error.code === 'weak_password') return 'weak-password'
  if (error.code === 'signup_disabled') return 'signup-closed'
  if (authUnavailable(error)) return 'auth-unavailable'
  return error.status === 429 ? 'rate' : 'signup'
}
