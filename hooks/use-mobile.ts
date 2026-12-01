import { useSyncExternalStore } from 'react'

const breakpoint = '(max-width: 767px)'

function subscribe(listener: () => void) {
  const query = window.matchMedia(breakpoint)
  query.addEventListener('change',listener)
  return () => query.removeEventListener('change',listener)
}

export function useIsMobile() {
  return useSyncExternalStore(subscribe,()=>window.matchMedia(breakpoint).matches,()=>false)
}
