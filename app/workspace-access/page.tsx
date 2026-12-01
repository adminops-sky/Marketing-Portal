import { Button, buttonVariants } from '@/components/ui/button'
import Link from 'next/link'
import { z } from 'zod'
import { Brand } from '@/components/brand'
import { signOut } from '@/app/auth/actions'

export const metadata = { title: 'Workspace access' }

export default async function AccessStatus({ searchParams }: {
  searchParams: Promise<{ workspace?: string; reason?: string }>
}) {
  const query = await searchParams
  const id = z.uuid().safeParse(query.workspace)
  return <main className="entry"><div className="entry-inner"><Brand/>
    <section className="entry-card exception-card">
      <h1>Workspace permissions couldn’t load</h1>
      <p>{query.reason === 'schema'
        ? 'Workspace access needs a database update. Ask your administrator to apply the latest update.'
        : 'We couldn’t check your workspace access. Try again in a moment.'}</p>
      <div className="exception-actions">
        <Link prefetch={false} className={buttonVariants({size:'lg'})} href={id.success ? '/w/'+id.data : '/'}>Try again</Link>
        <form action={signOut}><Button type="submit" size="lg" variant="outline">Sign out</Button></form>
      </div>
    </section>
  </div></main>
}
