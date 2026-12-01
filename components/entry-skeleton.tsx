import { Brand } from './brand'
import { Skeleton } from './ui/skeleton'

export function EntrySkeleton() {
  return <main className="entry" role="status" aria-label="Loading account details" aria-busy="true">
    <div className="entry-inner" aria-hidden="true"><Brand/>
      <section className="entry-card space-y-4">
        <Skeleton className="h-8 w-3/4"/><Skeleton className="h-4 w-full"/>
        <Skeleton className="h-11 w-full"/><Skeleton className="h-10 w-1/2"/>
      </section>
    </div>
  </main>
}
