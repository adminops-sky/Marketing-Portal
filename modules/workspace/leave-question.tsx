'use client'

import { useEffect } from 'react'
import { AlertDialog } from '@base-ui/react/alert-dialog'
import { Button } from '@/components/ui/button'

// Not in TypeScript's browser types yet.
type Traverse=Event & {navigationType:string;destination:{key:string}}
type History=EventTarget & {traverseTo:(key:string)=>{committed:Promise<unknown>;finished:Promise<unknown>}}
const nothing=()=>{}
const always=()=>true
/** One for each open drawer with something typed. It runs what it gets, or asks first. */
const drawers=new Set<(go:()=>void)=>void>()

/** For a page change from outside the drawers, such as a search result. They ask one after the other before `go` runs. */
export function askThenGo(go:()=>void,waiting=[...drawers]) {
  const drawer=waiting.pop()
  if (drawer) drawer(()=>askThenGo(go,waiting))
  else go()
}

/** While something typed is `waiting` to be saved, Back, `askThenGo` and closing the page ask first. `ask` gets what to run when the person leaves anyway.
    `still` says at that moment whether there is anything to lose. */
export function useAskOnLeave(waiting:boolean,ask:(leaving:{go:()=>void})=>void,still:()=>boolean=always) {
  useEffect(()=>{
    if (!waiting) return
    const unload=(event:BeforeUnloadEvent)=>{ if (still()) event.preventDefault() }
    window.addEventListener('beforeunload',unload)
    const elsewhere=(go:()=>void)=>{ if (still()) ask({go}); else go() }
    drawers.add(elsewhere)
    // shortcut: a browser without the Navigation API leaves on Back without asking, remove this note once every supported browser has it.
    const history=(window as {navigation?:History}).navigation
    let allowed=false
    const back=(event:Event)=>{
      const {navigationType,cancelable,destination}=event as Traverse
      // One answer counts for one step back. The drawer can still be there after it.
      if (allowed && navigationType==='traverse') { allowed=false;return }
      // Two drawers can be open, and then they ask one after the other.
      if (event.defaultPrevented || navigationType!=='traverse' || !cancelable || !still()) return
      event.preventDefault()
      ask({go:()=>{
        allowed=true
        const step=history?.traverseTo(destination.key)
        // A step that did not happen gives no right to the next one.
        const used=()=>{ allowed=false }
        step?.committed.then(used,used)
        step?.finished.catch(nothing)
      }})
    }
    history?.addEventListener('navigate',back)
    return ()=>{ drawers.delete(elsewhere);window.removeEventListener('beforeunload',unload);history?.removeEventListener('navigate',back) }
  },[waiting,ask,still])
}

/** Asked before a drawer closes over something that was typed and not saved. With `sending`, before another form in it is sent. */
export function LeaveQuestion({open,sending,stay,leave}:{open:boolean;sending?:boolean;stay:()=>void;leave:()=>void}) {
  const action=sending ? 'Go on without saving' : 'Leave without saving'
  return <AlertDialog.Root open={open} onOpenChange={next=>{ if (!next) stay() }}>
    <AlertDialog.Portal>
      {/* Without forceRender there is none over a drawer that opened from another one. */}
      <AlertDialog.Backdrop forceRender className="overlay-backdrop fixed inset-0 z-50"/>
      <AlertDialog.Popup className="panel overlay-surface record-confirmation fixed inset-x-0 top-1/2 z-50 mx-auto w-[calc(100%-2rem)] max-w-lg -translate-y-1/2">
        <div className="record-confirmation-heading"><div>
          <AlertDialog.Title>{action}?</AlertDialog.Title>
          <AlertDialog.Description>{sending ? 'What you typed in another form here is not saved yet. If you go on, it can be lost.'
            : 'What you typed here is not saved yet. If you leave now, it is lost.'}</AlertDialog.Description>
        </div></div>
        <div className="record-confirmation-form"><div className="record-confirmation-actions">
          <AlertDialog.Close render={<Button type="button" size="lg"/>}>Keep editing</AlertDialog.Close>
          <Button type="button" variant="outline" size="lg" onClick={leave}>{action}</Button>
        </div></div>
      </AlertDialog.Popup>
    </AlertDialog.Portal>
  </AlertDialog.Root>
}
