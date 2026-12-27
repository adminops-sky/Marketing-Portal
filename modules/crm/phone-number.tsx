'use client'

import { useState, useTransition } from 'react'
import { Eye, Phone } from 'lucide-react'
import { toast } from 'sonner'
import { showPhone } from './actions'
import s from './sales.module.css'

const focus=(node:HTMLElement|null)=>node?.focus()

/** A phone number, or its hidden form as a button that shows it. Each click is logged in the database. */
export function PhoneNumber({wid,id,kind='lead',contact,name,call}:{
  wid:string;id:string;kind?:'lead'|'review'|'form';contact:{phone?:string|null;hidden?:string|null};name:string;call?:boolean
}) {
  const [opened,setOpened]=useState<{contact:object;phone:string}>()
  const [pending,start]=useTransition()
  // New data from the server hides the number again, because it may have been corrected.
  const shown=opened?.contact===contact ? opened.phone : undefined
  const phone=contact.phone || shown
  if (!phone && !contact.hidden) return null
  return <span className={s.number}>
    {phone ? <bdi dir="ltr" {...(shown && {tabIndex:-1,ref:focus})}>{phone}</bdi>
      : <button type="button" title="Show the phone number" aria-label={contact.hidden+'. Show the phone number of '+name} disabled={pending} onClick={()=>start(async()=>{
        const result=await showPhone(wid,kind,id).catch(()=>({error:'Could not show the number. Check your connection and try again.'}))
        if ('phone' in result) setOpened({contact,phone:result.phone})
        else toast.error(result.error)
      })}><bdi dir="ltr">{contact.hidden}</bdi><Eye size={15} aria-hidden/></button>}
    {phone && call && <a href={'tel:'+phone} aria-label={'Call '+name}><Phone size={15} aria-hidden/></a>}
  </span>
}
