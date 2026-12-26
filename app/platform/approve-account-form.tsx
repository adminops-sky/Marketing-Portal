'use client'

import { FormSelect } from '@/components/ui/filter-select'
import { Button } from '@/components/ui/button'
import { useFormAction } from '@/hooks/use-form-action'
import { approveAccount } from './approval-actions'

export function ApproveAccountForm({ member, email, workspaces }: {
  member: string
  email: string
  workspaces: { value:string;label:string }[]
}) {
  const [error, action, pending] = useFormAction(approveAccount.bind(null,member),'')

  if (!workspaces.length) return <small>Assign a workspace invitation before approving.</small>
  return <form action={action} className="flex flex-wrap items-center justify-end gap-2">
    {error && <p className="notice warning" role="alert">{error}</p>}
    <FormSelect label="Confirm workspace" aria-label={'Confirm workspace for '+email}
      name="workspace" placeholder="Choose workspace" required options={workspaces} disabled={pending}/>
    <Button type="submit" size="sm" disabled={pending} aria-label={'Approve account for '+email}>
      {pending ? 'Approving…' : 'Approve'}
    </Button>
  </form>
}
