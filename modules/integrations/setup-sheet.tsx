'use client'

import { useSearchParams } from 'next/navigation'
import { useCallback, useState, type ReactNode } from 'react'
import { FormTouched } from '@/components/ui/form-touched'
import { DetailSheet } from '@/modules/workspace/detail-sheet'
import { LeaveQuestion, useAskOnLeave } from '@/modules/workspace/record-sheet'

// What a form leaves in the address with its answer. Closing the drawer clears it, so neither comes back later.
const answers=['notice','classificationNotice','social','google','googleIssue']
const left=['setup','googleSource',...answers]

/** The forms of one integration in a drawer. The address alone says which one is open: a link, a reload, or a form that came back with its answer. */
export function SetupSheet({name,title,description,label,primary,answer,children}:{
  name:string;title:string;description:string;label:string;primary?:boolean;answer?:ReactNode;children:ReactNode
}) {
  const query=useSearchParams()
  const open=query.get('setup')===name || query.get('googleSource')===name || (name==='ai' && query.has('classificationNotice'))
  const [typed,setTyped]=useState(false)
  const touch=useCallback(()=>setTyped(true),[])
  const [leaving,setLeaving]=useState<{go:()=>void}>()
  // The address can close the drawer too, and then nothing in it is typed any more.
  if (!open && (typed || leaving)) {
    setTyped(false)
    setLeaving(undefined)
  }
  useAskOnLeave(open && typed,setLeaving)
  function show(next:boolean) {
    setTyped(false)
    const url=new URL(window.location.href)
    for (const key of left) url.searchParams.delete(key)
    if (next) url.searchParams.set('setup',name)
    // The forms are already on the page, so the address changes without asking the server.
    window.history.replaceState(null,'',url)
  }
  return <>
    <DetailSheet {...{title,description,label,primary,open}} accessibleLabel={label+' '+title} onOpenChange={next=>{
      // Leaving now would drop the answer of a form that is still being sent.
      if (!next && document.querySelector('form [data-pending]')) return
      if (!next && typed) setLeaving({go:()=>show(false)})
      else show(next)
    }}>
      {answers.some(key=>query.has(key)) && answer}
      {/* Finding resources sends the form of a Google source too, but saves nothing. */}
      <div onInput={touch} onSubmit={event=>{ if ((event.nativeEvent as SubmitEvent).submitter?.getAttribute('value')!=='discover') setTyped(false) }}>
        <FormTouched value={touch}>{children}</FormTouched>
      </div>
    </DetailSheet>
    <LeaveQuestion open={!!leaving} stay={()=>setLeaving(undefined)} leave={()=>{ setTyped(false);setLeaving(undefined);leaving?.go() }}/>
  </>
}
