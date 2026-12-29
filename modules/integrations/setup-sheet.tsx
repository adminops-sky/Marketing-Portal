'use client'

import { useSearchParams } from 'next/navigation'
import type { ReactNode } from 'react'
import { DetailSheet } from '@/modules/workspace/detail-sheet'

// What a form leaves in the address with its answer. Closing the drawer clears it, so neither comes back later.
const answers=['notice','classificationNotice','social','google','googleIssue']
const left=['setup','googleSource',...answers]

// The address changes when the drawer closes, and that would drop the answer of a form that is being sent.
const sending=()=>!!document.querySelector('form [data-pending]')

/** The forms of one integration in a drawer. The address alone says which one is open: a link, a reload, or a form that came back with its answer. */
export function SetupSheet({name,title,description,label,primary,answer,children}:{
  name:string;title:string;description:string;label:string;primary?:boolean;answer?:ReactNode;children:ReactNode
}) {
  const query=useSearchParams()
  const open=query.get('setup')===name || query.get('googleSource')===name || (name==='ai' && query.has('classificationNotice'))
  function show(next:boolean) {
    const url=new URL(window.location.href)
    for (const key of left) url.searchParams.delete(key)
    if (next) url.searchParams.set('setup',name)
    // The forms are already on the page, so the address changes without asking the server.
    window.history.replaceState(null,'',url)
  }
  return <DetailSheet {...{title,description,label,primary,open}} accessibleLabel={label+' '+title} onOpenChange={show} hold={sending}>
    {answers.some(key=>query.has(key)) && answer}
    <div>{children}</div>
  </DetailSheet>
}
