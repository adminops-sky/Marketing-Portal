import { Skeleton } from '@/components/ui/skeleton'
import { AuthShell } from './auth-layout'

export default function AuthLoading() {
  return <AuthShell role="status" aria-label="Loading account form" aria-busy>
    <section aria-hidden="true">
      <Skeleton className="mb-8 h-9 w-3/4"/>
      <div className="grid gap-5">{[1,2,3].map(row=><Skeleton key={row} className="h-11 w-full"/>)}</div>
    </section>
  </AuthShell>
}
