'use client'

import { useActionState } from 'react'
import { Button } from '@/components/ui/button'
import { approveAccount } from './approval-actions'

export function ApproveAccountForm({ member, email }: { member: string; email: string }) {
  const [error, action, pending] = useActionState(approveAccount.bind(null,member),'')

  return <form action={action} className="flex flex-wrap items-center justify-end gap-2">
    {error && <p className="notice warning" role="alert">{error}</p>}
    <Button type="submit" size="sm" disabled={pending} aria-label={'Approve account for '+email}>
      {pending ? 'Approving…' : 'Approve'}
    </Button>
  </form>
}
