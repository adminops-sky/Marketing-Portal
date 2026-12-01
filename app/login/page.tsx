import { AuthScreen, type AuthPageProps } from '../login/auth-screen'

export const metadata = { title: 'Sign in', referrer: 'no-referrer' as const }

export default function Page(props: AuthPageProps) {
  return <AuthScreen {...props}/>
}
