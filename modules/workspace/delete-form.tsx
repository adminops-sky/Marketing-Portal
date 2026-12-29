'use client'

import Link from 'next/link'
import { useState } from 'react'
import { Field } from '@/components/fields'
import { ConfirmAction } from './record-controls'
import { buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useFormAction } from '@/hooks/use-form-action'
import { deleteWorkspace } from './delete-action'

export function DeleteWorkspaceForm({ workspace }: { workspace: { id: string; name: string } }) {
  const [confirmation, setConfirmation] = useState('')
  const [error, action, pending] = useFormAction(deleteWorkspace.bind(null, workspace.id), '')
  return <form action={action} className="form-grid single">
    <Field label="Workspace name">
      <Input name="confirmation" required autoComplete="off" spellCheck={false} aria-describedby="delete-instruction"
        value={confirmation} onChange={event => setConfirmation(event.target.value)}/>
    </Field>
    <small id="delete-instruction">Type <strong>{workspace.name}</strong> to confirm.</small>
    {error && <p role="alert" className="notice warning">{error}</p>}
    <div className="form-actions">
      <Link className={buttonVariants({ variant:'outline', size:'lg' })} href={'/w/'+workspace.id}>Cancel</Link>
      <ConfirmAction label="Delete workspace" disabled={pending || confirmation!==workspace.name}
        description={<>Permanently delete <strong><bdi>{workspace.name}</bdi></strong> and its records? Everyone will lose access. This cannot be undone.</>}/>
    </div>
  </form>
}
