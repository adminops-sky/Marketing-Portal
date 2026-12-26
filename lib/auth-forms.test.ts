import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkAuthForm } from './auth-forms.ts'
import { signInErrorState, signUpErrorState } from './signup.ts'

const form = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}
const authError = (code: string, status = 400) => ({ name: 'AuthApiError', message: code, code, status }) as never

test('each field reports one readable problem and valid input is normalized', () => {
  assert.deepEqual(checkAuthForm('signIn', form({ email: '', password: '' })).state?.fields,
    { email: 'Enter your email address.', password: 'Enter your password.' })
  assert.deepEqual(checkAuthForm('signUp', form({ email: 'nobody', password: 'short' })).state,
    { fields: { email: 'Enter a full email address, such as name@company.com.', password: 'Use at least 8 characters.' }, email: 'nobody' })
  assert.deepEqual(checkAuthForm('signIn', form({ email: ' Person@Example.test ', password: ' keep spaces ' })).data,
    { email: 'person@example.test', password: ' keep spaces ' })
  assert.deepEqual(checkAuthForm('reset', form({ email: 'a@example.test', password: 'long enough', confirm_password: 'different' })).state?.fields,
    { confirm_password: 'Both passwords must match.' })
  assert.deepEqual(checkAuthForm('changePassword', form({ current_password: 'same-secret', password: 'same-secret', confirm_password: 'same-secret' })).state?.fields,
    { password: 'Choose a password different from your current one.' })
  assert.ok(checkAuthForm('invitation', form({ invite: 'abc' })).state?.fields?.invite)
  assert.ok(checkAuthForm('signIn', new FormData()).state?.fields?.email)
})

test('sign-in and sign-up never say whether an address is registered', () => {
  const unknown = signInErrorState(authError('invalid_credentials'))
  assert.deepEqual(signInErrorState(authError('user_not_found')), unknown)
  assert.deepEqual(signInErrorState(authError('user_banned')), unknown)
  // These codes depend on the address, so they must look exactly like a successful sign-up.
  for (const code of ['user_already_exists', 'email_exists', 'over_email_send_rate_limit', 'email_address_not_authorized']) {
    assert.equal(signUpErrorState(authError(code, 422)), null, code)
  }
  assert.ok(signUpErrorState(authError('weak_password', 422))?.fields?.password)
  assert.ok(signUpErrorState(authError('over_request_rate_limit', 429))?.toast)
})
