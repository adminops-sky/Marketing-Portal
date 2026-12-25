import type { Metadata } from 'next'
import { Brand } from '@/components/brand'
import { DeleteWorkspaceForm } from '@/modules/workspace/delete-form'
import { requireWorkspaceDeletion } from '@/modules/workspace/session'

export const metadata: Metadata = { title: 'Delete workspace' }

export default async function DeleteWorkspacePage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await requireWorkspaceDeletion((await params).workspace)
  return <main className="entry"><div className="entry-inner"><Brand/><section className="entry-card">
    <h1>Delete workspace</h1>
    <p>Deleting <strong>{workspace.name}</strong> permanently removes its records and saved credentials.
      Everyone will lose workspace access. Uploaded files remain in your Cloudinary account.</p>
    <DeleteWorkspaceForm workspace={workspace}/>
  </section></div></main>
}
