'use client'

import Link from 'next/link'
import { useState } from 'react'
import { Field } from '@/components/fields'
import { ConfirmAction } from './record-controls'
import { buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useFormAction } from '@/hooks/use-form-action'
import { deleteOwnAccount } from './delete-account-action'

export function DeleteAccountForm({ email, back }: { email: string; back: string }) {
  const [confirmation, setConfirmation] = useState('')
  const [error, action, pending] = useFormAction(deleteOwnAccount, '')
  const matches = !!email && confirmation.trim().toLowerCase() === email.toLowerCase()

  return <form action={action} className="form-grid single">
    <Field label="Confirm email address">
      <Input name="confirmation" type="email" autoComplete="off" spellCheck={false} required maxLength={254}
        value={confirmation} onChange={event=>setConfirmation(event.target.value)} aria-describedby="delete-account-instruction"/>
    </Field>
    <small id="delete-account-instruction">Type <strong><bdi>{email}</bdi></strong> to confirm.</small>
    {error && <p role="alert" className="notice warning">{error}</p>}
    <div className="form-actions" aria-busy={pending}>
      <Link className={buttonVariants({ variant:'outline', size:'lg' })} href={back}>Cancel</Link>
      <ConfirmAction label="Delete my account" disabled={!matches || pending}
        description={<>Permanently delete <strong><bdi>{email}</bdi></strong> and your personal time entries? You will lose access to every workspace.</>}/>
    </div>
  </form>
}
