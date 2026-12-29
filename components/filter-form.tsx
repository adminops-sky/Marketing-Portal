'use client'

import { useRouter } from 'next/navigation'
import { useTransition, type ComponentProps } from 'react'
import { PendingLine } from './pending-link'
import { FormTouched } from './ui/form-touched'

// A filter only chooses what is shown, so a drawer around it has nothing to save.
const nothing=()=>{}

/** A form whose answers go into the address. The page stays in place and shows that new results are on their way. */
export function FilterForm({action,scroll=true,children,...form}:Omit<ComponentProps<'form'>,'action'|'method'|'onSubmit'> & {action:string;scroll?:boolean}) {
  const router=useRouter()
  const [pending,start]=useTransition()
  return <form {...form} action={action} aria-busy={pending || undefined} onSubmit={event=>{
    event.preventDefault()
    const url=new URL(action,location.href)
    url.search=new URLSearchParams([...new FormData(event.currentTarget)].map(([name,value])=>[name,String(value)])).toString()
    start(()=>router.push(url.pathname+url.search+url.hash,{scroll}))
  }}><FormTouched value={nothing}>{children}</FormTouched><PendingLine pending={pending}/></form>
}
