'use client'

import { useEffect, useRef, type ReactNode } from 'react'

let pressed:string|undefined

/** New rows replace the link that asked for them, so keyboard focus goes back to the same link, or to the rows if it is gone. */
export function KeepFocus({busy,className,children}:{busy:boolean;className?:string;children:ReactNode}) {
  const root=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    if (busy || !pressed) return
    const link=root.current?.querySelector<HTMLElement>(`[data-keep="${pressed}"]`)
    pressed=undefined
    if (document.activeElement===document.body)
      (link ?? root.current?.querySelector<HTMLElement>('[role=region]'))?.focus({preventScroll:true})
  },[busy])
  return <div ref={root} className={className}
    onClickCapture={event=>{ pressed=(event.target as Element).closest<HTMLElement>('a[data-keep]')?.dataset.keep }}>{children}</div>
}
