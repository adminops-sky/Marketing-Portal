'use client'

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ComponentProps, type FormEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { DateControl } from '@/components/ui/date-picker'
import { FormTouched } from '@/components/ui/form-touched'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { LeaveQuestion, useAskOnLeave } from './leave-question'
import styles from './record-sheet.module.css'

type Guard={
  busy:boolean
  touch:(form:string)=>void
  clear:(form:string)=>void
  /** Runs `go`, after asking when something typed in this record, or only in `form`, is not saved. */
  leave:(go:()=>void,form?:string)=>void
}
const RecordGuard=createContext<Guard>({busy:false,touch:()=>{},clear:()=>{},leave:go=>go()})
export const useLeave=()=>useContext(RecordGuard).leave

/** The drawer that holds one record. It asks before anything typed in its forms is lost. */
export function RecordSheet({open,close,away,busy,status,children}:{open:boolean;close:()=>void
  /** Closes a drawer that the address does not know, after the person left without saving. */
  away?:()=>void;busy:boolean;status?:ReactNode;children:ReactNode}) {
  const [unsaved,setUnsaved]=useState<string[]>([])
  const [leaving,setLeaving]=useState<{go:()=>void}>()
  const touch=useCallback((form:string)=>setUnsaved(forms=>forms.includes(form) ? forms : [...forms,form]),[])
  const clear=useCallback((form:string)=>setUnsaved(forms=>forms.includes(form) ? forms.filter(id=>id!==form) : forms),[])
  const waiting=unsaved.length>0
  // While a form is being sent nobody knows whether it is saved, so there is nothing true to ask and the drawer waits.
  const ask=useCallback((next:{go:()=>void})=>{ if (!busy) setLeaving(next) },[busy])
  const leave=(go:()=>void,form?:string)=>{ if (form ? unsaved.includes(form) : waiting) ask({go}); else go() }

  useAskOnLeave(waiting,ask)
  // A save or the address can close the drawer too, and then there is nothing left to ask about.
  if (!open && leaving) setLeaving(undefined)

  return <RecordGuard value={{busy,touch,clear,leave}}>
    <Sheet open={open} onOpenChange={next=>{ if (!next) leave(close) }}>
      <SheetContent className={styles.sheet}>
        {status}
        <fieldset disabled={busy} className={styles.content}>{children}</fieldset>
      </SheetContent>
    </Sheet>
    <LeaveQuestion open={!!leaving} stay={()=>setLeaving(undefined)} leave={()=>{ setUnsaved([]);setLeaving(undefined);leaving?.go();away?.() }}/>
  </RecordGuard>
}

/** A link inside a record. It asks first, like closing the record does. */
export function RecordLink({href,...props}:Omit<ComponentProps<typeof Link>,'href'> & {href:string}) {
  const router=useRouter()
  const leave=useLeave()
  return <Link href={href} {...props} onNavigate={event=>{ event.preventDefault();leave(()=>router.push(href)) }}/>
}

const FormState=createContext({id:'',sent:false})

/** One form in a record. A saved form starts empty again, and a refused one keeps what was typed. */
export function RecordForm({label,save,children}:{
  label:string
  /** `button` is the value of the button that was pressed. Call `done` once the change is stored. */
  save:(data:Record<string,string>,done:()=>void,button?:string)=>void
  children:ReactNode
}) {
  const id=useId()
  const {busy,touch,clear}=useContext(RecordGuard)
  const [round,setRound]=useState(0)
  const [sent,setSent]=useState(false)
  useEffect(()=>()=>clear(id),[clear,id])
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSent(true)
    save(Object.fromEntries(new FormData(event.currentTarget)) as Record<string,string>,()=>{ clear(id);setSent(false);setRound(n=>n+1) },
      (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') ?? undefined)
  }
  return <FormTouched value={()=>touch(id)}><FormState value={{id,sent:sent && busy}}>
    <form key={round} aria-label={label} className={styles.form} onSubmit={submit} onChange={()=>touch(id)}
      // Each field shows its own message, so the browser's bubble stays away and the first field to correct gets the focus.
      onInvalidCapture={event=>{
        event.preventDefault()
        if (event.target===event.currentTarget.querySelector('input:invalid,textarea:invalid,select:invalid')) (event.target as HTMLElement).focus()
      }}>{children}</form>
  </FormState></FormTouched>
}

export function RecordActions({submit,cancel,children}:{submit:ReactNode;cancel?:()=>void;children?:ReactNode}) {
  const {id,sent}=useContext(FormState)
  const {leave}=useContext(RecordGuard)
  return <div className={styles.actions}>
    <Button type="submit">{sent ? 'Saving…' : submit}</Button>
    {children}
    {cancel && <Button type="button" variant="ghost" onClick={()=>leave(cancel,id)}>Cancel</Button>}
  </div>
}

// Fills a field the way typing does, so its form and everything that listens to it hear about the change.
function typeInto(field:HTMLInputElement,value:string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(field,value)
  field.dispatchEvent(new Event('input',{bubbles:true}))
}

/** A labelled text, number, date or phone field that says under itself what is wrong. A date opens the portal's calendar. */
export function RecordField({label,hint,multiline,value,defaultValue,onChange,...input}:Omit<ComponentProps<'input'>,'id'> & {label:string;hint?:ReactNode;multiline?:boolean}) {
  const id=useId()
  const [error,setError]=useState('')
  // Until someone types here, the field follows the saved value, so a newer one is never overwritten with an old one.
  const [typed,setTyped]=useState<string>()
  const field=useRef<HTMLInputElement>(null)
  const date=input.type==='date'
  const props={...input,id,'aria-invalid':error ? true : undefined,'aria-describedby':[hint && id+'-hint',error && id+'-error'].filter(Boolean).join(' ') || undefined}
  const check=(field:HTMLInputElement|HTMLTextAreaElement)=>setError(field.validity.valueMissing ? 'Fill in this field.' : field.validationMessage)
  const single=!multiline && <Input {...props} ref={field} value={value ?? typed ?? defaultValue ?? ''} onInvalid={event=>check(event.currentTarget)}
    onChange={event=>{ setError('');setTyped(event.target.value);onChange?.(event) }}/>
  return <div className="field">
    <label htmlFor={id}>{label}{input.required && <span aria-hidden> *</span>}</label>
    {multiline ? <Textarea rows={3} {...props as ComponentProps<typeof Textarea>} value={typed ?? defaultValue ?? ''} onInvalid={event=>check(event.currentTarget)} onChange={event=>{ setError('');setTyped(event.target.value) }}/>
      // Without limits the calendar covers ten years each way. That is too little for a birthday or the end of a long lease, and a phone cannot type.
      : date || input.type==='datetime-local' ? <DateControl time={!date} clear={date && !input.required} label={label} min={input.min?.toString() ?? (date ? '1901-01-01' : undefined)} max={input.max?.toString() ?? (date ? '2100-12-31' : undefined)} disabled={input.disabled}
        readValue={()=>field.current?.value ?? ''} onSelect={date=>{ if (field.current) typeInto(field.current,date) }}>{single}</DateControl> : single}
    {hint && <small id={id+'-hint'}>{hint}</small>}
    {error && <small id={id+'-error'} role="alert">{error}</small>}
  </div>
}
