'use client'

import { useEffect } from 'react'

/** For a section that arrives after the page: goes to it when the address names it. */
export function ScrollToHash({id}:{id:string}) {
  useEffect(()=>{ if (location.hash==='#'+id) document.getElementById(id)?.scrollIntoView({block:'start'}) },[id])
  return null
}
