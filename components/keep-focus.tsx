'use client'

import { useEffect, useRef, type ReactNode } from 'react'

let pressed:{keep?:string;href:string;pathname:string}|null=null

/** New rows replace the link that asked for them, so keyboard focus goes back to the same link, or to the rows if it is gone. */
export function KeepFocus({busy,className,children}:{busy:boolean;className?:string;children:ReactNode}) {
  const root=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    if (busy || !pressed) return
    const link=root.current?.querySelector<HTMLElement>(`[data-keep="${pressed.keep}"]`)
    // Rows of an earlier press can arrive after a newer one, so a press lasts until its own address is shown or the page is left.
    if (pressed.href===location.href || pressed.pathname!==location.pathname) pressed=null
    if (document.activeElement===document.body)
      (link ?? root.current?.querySelector<HTMLElement>('[role=region]'))?.focus({preventScroll:true})
  },[busy])
  return <div ref={root} className={className}
    onClickCapture={event=>{
      const link=(event.target as Element).closest<HTMLAnchorElement>('a[data-keep]')
      pressed=link && {keep:link.dataset.keep,href:link.href,pathname:link.pathname}
    }}>{children}</div>
}
