'use client'

import { AlertDialog } from '@base-ui/react/alert-dialog'
import { CircleAlert, Trash2 } from 'lucide-react'
import { useActionState, useState, type ReactNode } from 'react'
import { Field } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Submit } from '@/components/submit'

type RecordAction = (state: string, form: FormData) => Promise<string>
type RemovalButtonSize = 'default' | 'sm' | 'lg'

export function RecordEditForm({ action, children, kind = 'project', submitLabel }: {
  action:RecordAction; children:ReactNode; kind?:'project'|'source'|'department'|'account'; submitLabel?:string
}) {
  const [notice, submit] = useActionState(action, '')
  return <form action={submit} className="form-grid single">
    {children}
    {notice === 'saved' ? <p className="notice success" role="status">{kind[0].toUpperCase()+kind.slice(1)} saved.</p>
      : notice && <p className="notice warning" role="alert">{notice}</p>}
    <div className="form-actions"><Submit>{submitLabel ?? 'Save '+kind}</Submit></div>
  </form>
}

const deletionDetails: Record<string, string> = {
  project: 'The project must be empty.',
  source: 'Sources with collection history can be disabled under Collection rights.',
  report: 'This also deletes its saved drafts.',
}
const removalText = { color: 'color-mix(in oklab, var(--destructive) 75%, var(--foreground))' }

export function DeleteRecordDialog({ kind, name, action, description = deletionDetails[kind], accessibleLabel, size }: {
  kind: string; name: string; action: RecordAction; description?: string; accessibleLabel?: string; size?: RemovalButtonSize
}) {
  const label = 'Delete ' + kind
  return <RecordRemovalDialog label={label} accessibleLabel={accessibleLabel??label+' '+name} pendingLabel="Deleting…" confirmation={name} action={action} size={size}
    description={<>Permanently delete <strong className="wrap-anywhere" dir="auto">{name}</strong>? {description}</>}/>
}

export function RecordRemovalDialog({ label, accessibleLabel, pendingLabel = 'Removing…', description, confirmation, confirmationEmail, action, size = 'lg', triggerVariant = 'destructive', triggerIcon }: {
  label: string; accessibleLabel: string; pendingLabel?: string; description: ReactNode; confirmation?: string; confirmationEmail?: string; action: RecordAction; size?: RemovalButtonSize;
  triggerVariant?: 'destructive' | 'ghost'
  triggerIcon?: ReactNode
}) {
  const [error, submit, pending] = useActionState(action, '')
  const [email, setEmail] = useState('')
  const confirmed = !confirmationEmail || email.trim().toLowerCase() === confirmationEmail.toLowerCase()
  return <AlertDialog.Root onOpenChange={open => { if (!open) setEmail('') }}>
    <AlertDialog.Trigger render={<Button type="button" variant={triggerVariant} size={size} aria-label={accessibleLabel} data-removal-variant={triggerVariant}
      style={triggerVariant === 'destructive' ? removalText : undefined} className={triggerVariant === 'ghost' ? 'text-muted-foreground' : undefined}/>}>
      {triggerIcon ?? <Trash2 aria-hidden="true"/>}{label}
    </AlertDialog.Trigger>
    <AlertDialog.Portal>
      <AlertDialog.Backdrop className="overlay-backdrop fixed inset-0 z-50"/>
      <AlertDialog.Popup className="panel overlay-surface record-confirmation fixed inset-x-0 top-1/2 z-50 mx-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-y-1/2 overflow-y-auto">
        <div className="record-confirmation-heading">
          <span className="record-confirmation-icon"><Trash2 size={18} aria-hidden="true"/></span>
          <div>
            <AlertDialog.Title>{label}</AlertDialog.Title>
            <AlertDialog.Description>{description}</AlertDialog.Description>
          </div>
        </div>
        <form action={submit} className="record-confirmation-form" aria-busy={pending}>
          {confirmation !== undefined && <input type="hidden" name="confirmation" value={confirmation}/>}
          {confirmationEmail && <Field label={'Type '+confirmationEmail+' to confirm'}>
            <Input type="email" name="confirmation" value={email} onChange={event=>setEmail(event.target.value)}
              autoComplete="off" spellCheck={false} maxLength={254} required/>
          </Field>}
          {error && <p className="record-confirmation-error" role="alert"><CircleAlert size={16} aria-hidden="true"/>{error}</p>}
          <div className="record-confirmation-actions">
            <AlertDialog.Close render={<Button type="button" variant="outline" size="lg" disabled={pending}/>}>Cancel</AlertDialog.Close>
            <Button type="submit" variant="destructive" size="lg" disabled={pending || !confirmed} style={removalText}>{pending ? pendingLabel : label}</Button>
          </div>
        </form>
      </AlertDialog.Popup>
    </AlertDialog.Portal>
  </AlertDialog.Root>
}
