import { useEffect, useRef, useState } from 'react'

/** A menu that closes when the page behind it scrolls, so it never floats away from its button. */
export function useScrollMenu() {
  const [open,setOpen] = useState(false)
  const popup = useRef<HTMLDivElement>(null)
  /** True after a close by scrolling: the button may have left the screen, and focusing it would scroll the page back. */
  const scrolled = useRef(false)
  useEffect(()=>{
    if (!open) return
    scrolled.current = false
    function dismissOnScroll(event:Event) {
      if (event.target instanceof Node && popup.current?.contains(event.target)) return
      scrolled.current = true
      setOpen(false)
    }
    window.addEventListener('scroll',dismissOnScroll,{capture:true,passive:true})
    return ()=>window.removeEventListener('scroll',dismissOnScroll,true)
  },[open])
  return {open,setOpen,popup,scrolled}
}
