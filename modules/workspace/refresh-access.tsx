'use client'

import { useRouter } from 'next/navigation'
import { useEffect } from 'react'

// Another administrator may have changed this account's access while the tab was hidden.
export function RefreshAccess() {
  const router = useRouter()
  useEffect(() => {
    const refresh = () => { if (!document.hidden) router.refresh() }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [router])
  return null
}
