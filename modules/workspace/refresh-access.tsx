'use client'

import { useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { refreshPage } from './page-refresh'

// Another administrator may have changed this account's access while the tab was hidden.
export function RefreshAccess({ waitingForApproval = false }: { waitingForApproval?:boolean } = {}) {
  const router = useRouter()
  useEffect(() => {
    const refresh = () => { if (!document.hidden) refreshPage(router,waitingForApproval ? 0 : 60_000) }
    document.addEventListener('visibilitychange', refresh)
    const interval = waitingForApproval ? window.setInterval(refresh,30_000) : undefined
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      window.clearInterval(interval)
    }
  }, [router,waitingForApproval])
  return null
}
