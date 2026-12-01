import type { Metadata } from 'next'
import { z } from 'zod'
import { Brand } from '@/components/brand'
import { authenticated } from '@/lib/supabase'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { ChangePasswordForm } from './password-form'

export const metadata: Metadata = { title: 'Change password' }

export default async function ChangePasswordPage({ searchParams }: { searchParams: Promise<{ workspace?: string | string[]; from?: string }> }) {
  await authenticated()
  const query=await searchParams
  const workspace = z.uuid().safeParse(query.workspace)
  const back = workspace.success ? workspaceViewPath(workspace.data, 'profile') : query.from==='platform' ? '/platform' : '/'

  return <main className="entry">
    <div className="entry-inner">
      <Brand/>
      <section className="entry-card" aria-labelledby="change-password-heading">
        <h1 id="change-password-heading">Change password</h1>
        <ChangePasswordForm back={back}/>
      </section>
    </div>
  </main>
}
