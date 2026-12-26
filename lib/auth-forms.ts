import { z } from 'zod'

// The browser and the server check the same rules. The server result is the one that counts.
const email = z.string().trim().toLowerCase().min(1, 'Enter your email address.').max(254, 'This email address is too long.')
  .pipe(z.email('Enter a full email address, such as name@company.com.'))
const currentPassword = z.string().min(1, 'Enter your password.').max(128, 'Passwords have 128 characters or fewer.')
const newPassword = z.string().min(1, 'Choose a password.').min(8, 'Use at least 8 characters.').max(128, 'Use 128 characters or fewer.')
const confirmed = { password: newPassword, confirm_password: z.string().min(1, 'Enter the new password again.') }
const matches = (input: { password: string; confirm_password: string }) => input.password === input.confirm_password
const mismatch = { path: ['confirm_password'], message: 'Both passwords must match.' }

const authForms = {
  signIn: z.object({ email, password: currentPassword }),
  signUp: z.object({ email, password: newPassword }),
  recovery: z.object({ email }),
  invitation: z.object({ invite: z.string().trim().min(1, 'Enter your invitation code.')
    .regex(/^[a-f0-9]{64}$/, 'Enter all 64 characters of the code from your invitation.') }),
  newPassword: z.object(confirmed).refine(matches, mismatch),
  reset: z.object({ email, ...confirmed }).refine(matches, mismatch),
  changePassword: z.object({ current_password: z.string().min(1, 'Enter your current password.').max(128, 'Passwords have 128 characters or fewer.'), ...confirmed })
    .refine(matches, mismatch)
    .refine(input => input.password !== input.current_password, { path: ['password'], message: 'Choose a password different from your current one.' }),
}

export type AuthFormName = keyof typeof authForms
/** `message` stays in the form. `toast` is for a temporary problem that trying again can clear. */
export type AuthState = { fields?: Partial<Record<string, string>>; message?: string; toast?: string; email?: string; done?: true }

export function checkAuthForm<Name extends AuthFormName>(name: Name, form: FormData):
  { data: z.output<(typeof authForms)[Name]>; state?: undefined } | { data?: undefined; state: AuthState } {
  const input = authForms[name].safeParse(Object.fromEntries(form))
  if (input.success) return { data: input.data as z.output<(typeof authForms)[Name]> }
  const fields: AuthState['fields'] = {}
  for (const issue of input.error.issues) fields[String(issue.path[0])] ??= issue.message
  const typed = form.get('email')
  return { state: { fields, email: typeof typed === 'string' ? typed.slice(0, 254) : undefined } }
}
