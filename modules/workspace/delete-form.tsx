'use client'

import Link from 'next/link'
import { useActionState, useState } from 'react'
import { Field } from '@/components/fields'
import { Button, buttonVariants } from '@/components/ui/button'
import { deleteWorkspace } from './delete-action'

export function DeleteWorkspaceForm({ workspace }: { workspace: { id: string; name: string } }) {
  const [confirmation, setConfirmation] = useState('')
  const [error, action, pending] = useActionState(deleteWorkspace.bind(null, workspace.id), '')
  return <form action={action} className="form-grid single">
    <Field label="Workspace name">
      <input name="confirmation" required autoComplete="off" spellCheck={false} aria-describedby="delete-instruction"
        value={confirmation} onChange={event => setConfirmation(event.target.value)}/>
    </Field>
    <small id="delete-instruction">Type <strong>{workspace.name}</strong> to confirm.</small>
    {error && <p role="alert" className="notice warning">{error}</p>}
    <div className="form-actions">
      <Link className={buttonVariants({ variant:'outline', size:'lg' })} href={'/w/'+workspace.id}>Cancel</Link>
      <Button type="submit" variant="destructive" size="lg" disabled={pending || confirmation !== workspace.name}>
        {pending ? 'Deleting…' : 'Delete workspace'}
      </Button>
    </div>
  </form>
}
