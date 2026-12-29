'use client'

import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import type { ComponentProps, ReactNode } from 'react'
import { dashboardQuery } from './dashboard-range'

export function DashboardLink({href,applyRange,...props}:Omit<ComponentProps<typeof Link>,'href'> & {href:string;applyRange?:string}) {
  const router=useRouter()
  const current=useSearchParams()
  if (!href.startsWith('?')) return <Link {...props} href={href}/>
  const [query,anchor]=href.slice(1).split('#',2)
  function address(search:URLSearchParams) {
    const target=dashboardQuery(Object.fromEntries(search))
    for (const [key,value] of new URLSearchParams(query)) {
      if (key.startsWith('range-') && key!==applyRange) continue
      target.set(key,value)
    }
    return '?'+target+(anchor ? '#'+anchor : '')
  }
  const shown=address(new URLSearchParams(current))
  // A section can change its dates in the address before this link is drawn again.
  return <Link {...props} href={shown} onNavigate={event=>{
    const latest=address(new URLSearchParams(window.location.search))
    if (latest===shown) return
    event.preventDefault()
    router.push(latest,{scroll:props.scroll ?? true})
  }}/>
}

export function DashboardFilterForm({children,className}:{children:ReactNode;className?:string}) {
  const router=useRouter()
  const path=usePathname()
  return <form className={className} onSubmit={event=>{
    event.preventDefault()
    const params=dashboardQuery(Object.fromEntries(new URLSearchParams(window.location.search)))
    for (const [name,value] of new FormData(event.currentTarget)) if (typeof value==='string' && value) params.set(name,value)
    router.push(path+'?'+params+'#task-analytics',{scroll:false})
  }}>{children}</form>
}
