'use client'

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ComponentProps, type FormEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AlertDialog } from '@base-ui/react/alert-dialog'
import { Button } from '@/components/ui/button'
import { DateControl } from '@/components/ui/date-picker'
import { FormTouched } from '@/components/ui/form-touched'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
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

// Not in TypeScript's browser types yet.
type Traverse=Event & {navigationType:string;destination:{key:string}}
type History=EventTarget & {traverseTo:(key:string)=>unknown}

/** While something typed is `waiting` to be saved, Back and closing the page ask first. `ask` gets what to run when the person leaves anyway. */
export function useAskOnLeave(waiting:boolean,ask:(leaving:{go:()=>void})=>void) {
  useEffect(()=>{
    if (!waiting) return
    const unload=(event:BeforeUnloadEvent)=>event.preventDefault()
    window.addEventListener('beforeunload',unload)
    // shortcut: a browser without the Navigation API leaves on Back without asking, remove this note once every supported browser has it.
    const history=(window as {navigation?:History}).navigation
    let allowed=false
    const back=(event:Event)=>{
      const {navigationType,cancelable,destination}=event as Traverse
      if (allowed || navigationType!=='traverse' || !cancelable) return
      event.preventDefault()
      ask({go:()=>{ allowed=true;history?.traverseTo(destination.key) }})
    }
    history?.addEventListener('navigate',back)
    return ()=>{ window.removeEventListener('beforeunload',unload);history?.removeEventListener('navigate',back) }
  },[waiting,ask])
}

/** The drawer that holds one record. It asks before anything typed in its forms is lost. */
export function RecordSheet({open,close,busy,status,children}:{open:boolean;close:()=>void;busy:boolean;status?:ReactNode;children:ReactNode}) {
  const [unsaved,setUnsaved]=useState<string[]>([])
  const [leaving,setLeaving]=useState<{go:()=>void}>()
  const touch=useCallback((form:string)=>setUnsaved(forms=>forms.includes(form) ? forms : [...forms,form]),[])
  const clear=useCallback((form:string)=>setUnsaved(forms=>forms.includes(form) ? forms.filter(id=>id!==form) : forms),[])
  const waiting=unsaved.length>0
  const leave=(go:()=>void,form?:string)=>{ if (form ? unsaved.includes(form) : waiting) setLeaving({go}); else go() }

  useAskOnLeave(waiting,setLeaving)

  return <RecordGuard value={{busy,touch,clear,leave}}>
    <Sheet open={open} onOpenChange={next=>{ if (!next) leave(close) }}>
      <SheetContent className={styles.sheet}>
        {status}
        <fieldset disabled={busy} className={styles.content}>{children}</fieldset>
      </SheetContent>
    </Sheet>
    <LeaveQuestion open={!!leaving} stay={()=>setLeaving(undefined)} leave={()=>{ setUnsaved([]);setLeaving(undefined);leaving?.go() }}/>
  </RecordGuard>
}

/** Asked before a drawer closes over something that was typed and not saved. */
export function LeaveQuestion({open,stay,leave}:{open:boolean;stay:()=>void;leave:()=>void}) {
  return <AlertDialog.Root open={open} onOpenChange={next=>{ if (!next) stay() }}>
    <AlertDialog.Portal>
      <AlertDialog.Backdrop className="overlay-backdrop fixed inset-0 z-50"/>
      <AlertDialog.Popup className="panel overlay-surface record-confirmation fixed inset-x-0 top-1/2 z-50 mx-auto w-[calc(100%-2rem)] max-w-lg -translate-y-1/2">
        <div className="record-confirmation-heading"><div>
          <AlertDialog.Title>Leave without saving?</AlertDialog.Title>
          <AlertDialog.Description>What you typed here is not saved yet. If you leave now, it is lost.</AlertDialog.Description>
        </div></div>
        <div className="record-confirmation-form"><div className="record-confirmation-actions">
          <AlertDialog.Close render={<Button type="button" size="lg"/>}>Keep editing</AlertDialog.Close>
          <Button type="button" variant="outline" size="lg" onClick={leave}>Leave without saving</Button>
        </div></div>
      </AlertDialog.Popup>
    </AlertDialog.Portal>
  </AlertDialog.Root>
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

/** A labelled text, number, date or phone field that says under itself what is wrong. A date with a time opens the portal's calendar. */
export function RecordField({label,hint,multiline,value,defaultValue,onChange,...input}:Omit<ComponentProps<'input'>,'id'> & {label:string;hint?:ReactNode;multiline?:boolean}) {
  const id=useId()
  const [error,setError]=useState('')
  // Until someone types here, the field follows the saved value, so a newer one is never overwritten with an old one.
  const [typed,setTyped]=useState<string>()
  const field=useRef<HTMLInputElement>(null)
  const props={...input,id,'aria-invalid':error ? true : undefined,'aria-describedby':[hint && id+'-hint',error && id+'-error'].filter(Boolean).join(' ') || undefined}
  const check=(field:HTMLInputElement|HTMLTextAreaElement)=>setError(field.validity.valueMissing ? 'Fill in this field.' : field.validationMessage)
  const single=!multiline && <Input {...props} ref={field} value={value ?? typed ?? defaultValue ?? ''} onInvalid={event=>check(event.currentTarget)}
    onChange={event=>{ setError('');setTyped(event.target.value);onChange?.(event) }}/>
  return <div className="field">
    <label htmlFor={id}>{label}{input.required && <span aria-hidden> *</span>}</label>
    {multiline ? <Textarea rows={3} {...props as ComponentProps<typeof Textarea>} value={typed ?? defaultValue ?? ''} onInvalid={event=>check(event.currentTarget)} onChange={event=>{ setError('');setTyped(event.target.value) }}/>
      : input.type==='datetime-local' ? <DateControl time label={label} min={input.min?.toString()} max={input.max?.toString()} disabled={input.disabled}
        readValue={()=>field.current?.value ?? ''} onSelect={date=>{ if (field.current) typeInto(field.current,date) }}>{single}</DateControl> : single}
    {hint && <small id={id+'-hint'}>{hint}</small>}
    {error && <small id={id+'-error'} role="alert">{error}</small>}
  </div>
}
