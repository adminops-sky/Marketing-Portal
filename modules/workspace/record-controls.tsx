'use client'

import { AlertDialog } from '@base-ui/react/alert-dialog'
import { CircleAlert, Trash2 } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { useFormStatus } from 'react-dom'
import { Field } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Submit } from '@/components/submit'
import { useFormAction } from '@/hooks/use-form-action'

type RecordAction = (state: string, form: FormData) => Promise<string>
type RemovalButtonSize = 'default' | 'sm' | 'lg' | 'icon'

export function RecordEditForm({ action, children, kind = 'project', submitLabel, secondary, className = 'form-grid single', removalWarning }: {
  action:RecordAction; children:ReactNode; kind?:'project'|'source'|'department'|'account'; submitLabel?:string; secondary?:boolean; className?:string; removalWarning?:ReactNode
}) {
  const [notice, submit] = useFormAction(action, '')
  // React empties a form after its action. A refused one keeps what was typed.
  return <form action={submit} className={className} onReset={event=>{ if (notice && notice!=='saved') event.preventDefault() }}>
    {children}
    {notice === 'saved' ? <p className="notice success" role="status">{kind[0].toUpperCase()+kind.slice(1)} saved.</p>
      : notice && <p className="notice warning col-span-full" role="alert">{notice}</p>}
    <div className="form-actions">{removalWarning && submitLabel
      ? <ConfirmAction label={submitLabel} description={removalWarning}/>
      : <Submit secondary={secondary}>{submitLabel ?? 'Save '+kind}</Submit>}</div>
  </form>
}

const deletionDetails: Record<string, string> = {
  project: 'Its campaigns are deleted with it. A project with tasks or listening sources stays.',
  source: 'Sources with collection history can be disabled under Collection rights.',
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
  const [error, submit, pending] = useFormAction(action, '')
  const [email, setEmail] = useState('')
  const confirmed = !confirmationEmail || email.trim().toLowerCase() === confirmationEmail.toLowerCase()
  return <AlertDialog.Root onOpenChange={open => { if (!open) setEmail('') }}>
    <AlertDialog.Trigger render={<Button type="button" variant={triggerVariant} size={size} title={size === 'icon' ? label : undefined} aria-label={accessibleLabel} data-removal-variant={triggerVariant}
      style={triggerVariant === 'destructive' ? removalText : undefined} className={triggerVariant === 'ghost' ? 'text-muted-foreground' : undefined}/>}>
      {triggerIcon ?? <Trash2 aria-hidden="true"/>}{size !== 'icon' && label}
    </AlertDialog.Trigger>
    <RemovalAlert label={label} description={description}>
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
    </RemovalAlert>
  </AlertDialog.Root>
}

function RemovalAlert({label,description,children}:{label:string;description:ReactNode;children:ReactNode}) {
  return (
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
        {children}
      </AlertDialog.Popup>
    </AlertDialog.Portal>
  )
}

// Existing forms keep their server action, validation and submitter values.
// The disabled submitter prevents Enter in a text field from bypassing the alert.
export function ConfirmAction({label,title=label,description,accessibleLabel,disabled,name,value,onConfirm,size='lg',variant='destructive'}:{
  label:string; title?:string; description:ReactNode; accessibleLabel?:string; disabled?:boolean; name?:string; value?:string
  onConfirm?:()=>void; size?:RemovalButtonSize; variant?:'destructive'|'outline'|'ghost'
}) {
  const [open,setOpen]=useState(false)
  const submitter=useRef<HTMLButtonElement>(null)
  const {pending}=useFormStatus()
  const blocked=pending || disabled
  function confirm() {
    if (blocked) return
    if (onConfirm) onConfirm()
    else if (submitter.current) submitter.current.form?.requestSubmit(submitter.current)
  }
  return <AlertDialog.Root open={open} onOpenChange={setOpen}>
    {!onConfirm && <button ref={submitter} type="submit" hidden disabled={!open || blocked} name={name} value={value}/>}
    <AlertDialog.Trigger render={<Button type="button" size={size} variant={variant} disabled={blocked} data-pending={pending || undefined}
      aria-label={accessibleLabel} style={variant==='destructive'?removalText:undefined}/>}>
      {label}
    </AlertDialog.Trigger>
    <RemovalAlert label={title} description={description}>
      <div className="record-confirmation-form">
        <div className="record-confirmation-actions">
          <AlertDialog.Close render={<Button type="button" variant="outline" size="lg"/>}>Cancel</AlertDialog.Close>
          <AlertDialog.Close render={<Button type="button" variant="destructive" size="lg" disabled={blocked}
            onClick={confirm} style={removalText}/>}>{title}</AlertDialog.Close>
        </div>
      </div>
    </RemovalAlert>
  </AlertDialog.Root>
}
