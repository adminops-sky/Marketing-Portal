import { SearchPalette } from '@/modules/search/search-palette'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft, ArrowRight, Box, KeyRound, LogOut, Ticket } from 'lucide-react'
import { Brand } from '@/components/brand'
import { Notice } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { supabaseConfig } from '@/lib/config'
import { authenticated } from '@/lib/supabase'
import { canAdministerAccounts, platformNavigationRole, workspaceEntry } from '@/modules/workspace/session'
import { NotificationCenter } from '@/modules/notifications/notification-center'
import { signOut } from './auth/actions'
import { WorkspaceCreationForm } from './workspace-creation-form'
import styles from './workspace-creation.module.css'

export default async function Home({ searchParams }: { searchParams: Promise<{ new?: string; notice?: string }> }) {
  if (!supabaseConfig()) return <main className="entry"><div className="entry-inner"><Brand /><section className="entry-card">
    <h1>Connect Supabase</h1>
    <p>This deployment needs a Supabase URL and publishable key before a workspace can be opened.</p>
    <pre className="setup"><code>{'NEXT_PUBLIC_SUPABASE_URL\nNEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'}</code></pre>
  </section></div></main>

  const [{ email, user }, query, platformRole] = await Promise.all([authenticated(), searchParams, platformNavigationRole()])
  if (query.new !== '1' && !query.notice) {
    const { id, error } = await workspaceEntry()
    if (error) {
      console.error('Workspace entry lookup failed', { code:error.code, message:error.message })
      throw new Error('Workspace entry unavailable')
    }
    if (id) redirect('/w/' + id)
    if (platformRole === 'super-admin') redirect('/platform')
  }

  const canCreate = await canAdministerAccounts()
  const showCreation = canCreate && query.new === '1'
  return <main className={styles.page}>
    <div className={styles.shell}>
      <header className={styles.header}>
        <Brand />
        <div className={styles.headerActions}>
          <SearchPalette key={'search:'+user}/>
          <NotificationCenter key={'notifications:'+user} viewerId={user}/>
          {platformRole && <Link className={styles.back} href="/platform"><ArrowLeft aria-hidden="true" /> <span>Back to platform</span></Link>}
        </div>
      </header>
      <section className={styles.card} aria-labelledby="create-workspace-title">
        <div className={styles.content}>
          <h1 id="create-workspace-title">{showCreation ? 'Create a workspace' : 'No workspace access'}</h1>
          <p className={styles.intro}>{showCreation ? 'Give your team one place to manage projects and monitor your market.' : 'Ask a workspace administrator to invite you. If you already have an invitation, use the link in your email or join with its code.'}</p>
          <Notice code={query.notice} />
          {showCreation && <WorkspaceCreationForm />}
        </div>
        <nav className={styles.options} aria-label="Other workspace options">
          {!showCreation && <Link href="/join" className={styles.option}>
            <Ticket aria-hidden="true" /><span><strong>Join with a code</strong><small>Use a workspace invitation</small></span>
            <ArrowRight aria-hidden="true" />
          </Link>}
          {canCreate && <Link href={platformRole ? '/settings/demo?from=platform' : '/settings/demo'} className={styles.option}>
            <Box aria-hidden="true" /><span><strong>Demo workspace</strong><small>Explore with sample data</small></span>
            <ArrowRight aria-hidden="true" />
          </Link>}
        </nav>
      </section>
      <footer className={styles.account}>
        <div className={styles.identity}><small>Signed in as</small><bdi>{email}</bdi></div>
        <div className={styles.accountActions}>
          <Link href={'/settings/account/password' + (platformRole ? '?from=platform' : '')} className={styles.accountAction}>
            <KeyRound aria-hidden="true" /> Change password
          </Link>
          <form action={signOut}>
            <Button type="submit" variant="ghost" className={styles.accountAction}><LogOut aria-hidden="true" /> Sign out</Button>
          </form>
          {canCreate && <Link href="/settings/account/delete" className={styles.accountAction}>Delete account</Link>}
        </div>
      </footer>
    </div>
  </main>
}
