import { canAdministerAccounts } from '@/modules/workspace/session'
import Link from 'next/link'
import { Box, BriefcaseBusiness, ChartNoAxesCombined, Clock } from 'lucide-react'
import { Brand } from '@/components/brand'
import { Submit } from '@/components/submit'
import { buttonVariants } from '@/components/ui/button'
import { authenticated } from '@/lib/supabase'
import { RecordRemovalDialog } from '@/modules/workspace/record-controls'
import { deleteDemoWorkspace, openDemoWorkspace } from './actions'
import styles from './demo.module.css'

export const metadata = { title:'Demo workspace' }

const areas = [
  { icon:ChartNoAxesCombined, title:'Projects', detail:'Spring launch and brand guidelines' },
  { icon:Clock, title:'Time log', detail:'Task time and a planning meeting' },
  { icon:BriefcaseBusiness, title:'Mission Control', detail:'A campaign with five tasks at different stages' },
]

export default async function DemoPage({ searchParams }: {
  searchParams: Promise<{ notice?: string; from?: string }>
}) {
  const [{data:workspaceId,error},query,canCreate] = await Promise.all([
    authenticated().then(({db})=>db.rpc('my_demo_workspace')),searchParams,canAdministerAccounts(),
  ])
  const fromPlatform = query.from === 'platform'
  const status = error ? (
    ['42883','PGRST202'].includes(error.code)
      ? 'The demo workspace is waiting for a database update.'
      : 'Demo workspace status couldn’t load. Refresh the page to try again.'
  ) : query.notice === 'removed' ? 'Demo workspace deleted.' : query.notice === 'create'
    ? 'The demo workspace couldn’t be created. Try again in a moment.' : null

  return <main className="entry !items-start">
    <div className="w-full max-w-xl pt-5 sm:pt-14">
      <Link href="/" aria-label="Marketing Portal home" className="mb-5 inline-flex"><Brand/></Link>
      <section className="panel p-5 sm:p-7" aria-labelledby="demo-title">
        <header className={styles.header}>
          <div className={styles.title}>
            <Box className="size-5 shrink-0 text-primary" aria-hidden="true"/>
            <h1 id="demo-title" className="text-2xl">Demo workspace</h1>
          </div>
          {workspaceId && <span className="badge badge-green">Ready to explore</span>}
          <p>Explore Northstar with sample marketing data in your own demo workspace.</p>
        </header>
        <ul className={styles.contents} aria-label="Included sample data">
          {areas.map(({ icon:Icon,title,detail }) => <li key={title} className="flex gap-3 py-3">
            <Icon size={16} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true"/>
            <div><strong className="text-sm">{title}</strong><p className="m-0 text-sm text-muted-foreground">{detail}</p></div>
          </li>)}
        </ul>
        <div className={styles.footer}>
          <p>Demo records stay separate from your workspaces. Use a regular workspace to invite staff or connect providers.</p>
          {status && <p role="status" className={'notice '+(query.notice==='removed' && !error ? 'success' : 'warning')}>{status}</p>}
          <div className={styles.actions} id="delete-demo">
          {workspaceId ? <>
            <Link className={buttonVariants({size:'lg'})} href={'/w/'+workspaceId}>Open demo workspace</Link>
            <RecordRemovalDialog label="Delete demo workspace" accessibleLabel="Delete demo workspace" pendingLabel="Deleting…" action={deleteDemoWorkspace.bind(null,fromPlatform)}
              size="lg" description="Delete the demo and any changes you made in it? Your other workspaces will keep their data."/>
          </> : !error && (canCreate ? <form action={openDemoWorkspace.bind(null,fromPlatform)}><Submit>Create demo workspace</Submit></form> : <p>Only a Super Admin, Owner, Admin or Managing director can create a demo workspace.</p>)}
            <Link className="quiet-link px-2 py-2 text-sm" href={fromPlatform ? '/platform' : '/'}>{fromPlatform ? 'Back to platform' : 'Back to portal'}</Link>
          </div>
        </div>
      </section>
    </div>
  </main>
}
