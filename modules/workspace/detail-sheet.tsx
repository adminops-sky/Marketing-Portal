'use client'

import { useCallback, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { FormTouched } from '@/components/ui/form-touched'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { LeaveQuestion, useAskOnLeave } from './leave-question'
import styles from './operations.module.css'

const fields='input:not([type=hidden]),textarea'
const sending=(form:Element)=>form.matches('[aria-busy=true]') || !!form.querySelector('[data-pending]')

/** A drawer beside the page. It asks before anything typed in its forms is lost: when it closes, when a link in it opens another page,
    and when another form in it is sent, because the answer of the server can build the page again. */
export function DetailSheet({ title, description, label, children, primary = false, accessibleLabel, triggerVariant, triggerSize = 'lg',
  open, defaultOpen = false, onOpenChange, away, hold }: {
  title: string
  description: string
  label: ReactNode
  children: ReactNode
  primary?: boolean
  accessibleLabel?: string
  triggerVariant?: 'outline' | 'ghost' | 'secondary'
  triggerSize?: 'default' | 'sm' | 'lg' | 'icon'
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open:boolean) => void
  /** Closes a drawer whose `open` the address does not know, after the person left without saving. */
  away?: () => void
  /** While this answers true, the drawer stays open. */
  hold?: () => boolean
}) {
  const [own,setOwn] = useState(defaultOpen)
  const body = useRef<HTMLDivElement>(null)
  // The forms with a change, and whether something was chosen from a list or calendar in it. An empty choice counts too, but a text that was removed again does not.
  const forms = useRef(new WeakMap<Element,boolean>())
  const goingOn = useRef(false)
  const [typed,setTyped] = useState(false)
  const [leaving,setLeaving] = useState<{go:()=>void;sending?:boolean;elsewhere?:boolean}>()

  // A form counts as changed until it is reset, says that it is saved, or is gone.
  const changed = useCallback(() => [...body.current?.querySelectorAll('form') ?? []].filter(form => forms.current.has(form)
    && (forms.current.get(form) || [...form.querySelectorAll<HTMLInputElement>(fields)].some(field=>field.value))),[])
  // Nobody knows yet whether a form that is being sent is saved, so there is nothing true to ask.
  const unsaved = useCallback((except?:Element) => changed().some(form=>form!==except && !sending(form)),[changed])
  const touch = useCallback((form?:HTMLFormElement|null,change=true,chosen=true) => {
    if (!form) return
    if (!change) forms.current.delete(form)
    // The forms of a drawer or question that opened from this one are not in the body.
    else if (body.current?.contains(form)) {
      forms.current.set(form,chosen || !!forms.current.get(form))
      setTyped(true)
    }
  },[])
  // The page behind can stay the same after a step back or a search result, so the drawer closes by itself.
  const elsewhere = useCallback(({go}:{go:()=>void}) => setLeaving({go,elsewhere:true}),[])
  useAskOnLeave(typed,elsewhere,unsaved)
  // The address can close the drawer too, and then there is nothing left to ask about.
  if (open===false && leaving) setLeaving(undefined)

  function show(next:boolean) {
    setOwn(next)
    onOpenChange?.(next)
  }
  function send(event:FormEvent) {
    const form = event.target as HTMLFormElement
    if (goingOn.current || !body.current?.contains(form) || !unsaved(form)) return
    event.preventDefault()
    event.stopPropagation()
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
    setLeaving({sending:true,go:()=>{
      // The hidden button of ConfirmAction is off again by now, and a button that is off does not send its value.
      const off = !!submitter?.disabled
      if (submitter) submitter.disabled = false
      goingOn.current = true
      form.requestSubmit(submitter)
      goingOn.current = false
      if (submitter) submitter.disabled = off
    }})
  }
  function follow(event:MouseEvent) {
    const link = (event.target as Element).closest('a')
    if (!link?.href || link.target==='_blank' || event.metaKey || event.ctrlKey || event.shiftKey || !body.current?.contains(link) || !unsaved()) return
    // Another place on this page leaves nothing.
    if (link.hash && link.href.split('#')[0]===location.href.split('#')[0]) return
    event.preventDefault()
    event.stopPropagation()
    setLeaving({go:()=>link.click()})
  }

  return <Sheet open={open ?? own} onOpenChange={next=>{
    // The answer of a form that is being sent says whether it is saved.
    if (!next && (hold?.() || changed().some(sending))) return
    if (!next && unsaved()) setLeaving({go:()=>show(false)})
    else show(next)
  }}>
    <SheetTrigger render={<Button type="button" variant={primary?'default':triggerVariant??'outline'} size={triggerSize} aria-label={accessibleLabel}
      title={triggerSize==='icon' ? title : undefined}/>}>
      {label}
    </SheetTrigger>
    <SheetContent className={styles.sheet}>
      <SheetHeader className={styles.sheetHeader}>
        <SheetTitle className={styles.sheetTitle}>{title}</SheetTitle>
        <SheetDescription className={styles.sheetDescription}>{description}</SheetDescription>
      </SheetHeader>
      <div ref={body} className={styles.sheetBody} onInput={event=>touch((event.target as HTMLInputElement).form,true,false)} onSubmitCapture={send} onClickCapture={follow}
        onReset={event=>{ if (!event.defaultPrevented) touch(event.target as HTMLFormElement,false) }}>
        <FormTouched value={touch}>{children}</FormTouched>
      </div>
    </SheetContent>
    {/* Inside the Sheet, so that a drawer around this one still knows that this one is open. */}
    {leaving && <LeaveQuestion open sending={leaving.sending} stay={()=>setLeaving(undefined)} leave={()=>{
      if (!leaving.sending) forms.current = new WeakMap()
      setLeaving(undefined)
      if (leaving.elsewhere) { setOwn(false);away?.() }
      leaving.go()
    }}/>}
  </Sheet>
}
