import { AuthScreen, type AuthPageProps } from '../login/auth-screen'

export const metadata = { title: 'Create account', referrer: 'strict-origin' as const }

export default function Page(props: AuthPageProps) {
  return <AuthScreen {...props} register/>
}
