'use client'

import { useRouter } from 'next/navigation'
import { useEffect } from 'react'

export function RefreshInvitationsAtExpiry({ nextExpiry }: { nextExpiry: number }) {
  const router = useRouter()
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return
    const timer = window.setTimeout(() => router.refresh(), Math.max(1000,nextExpiry-Date.now()+1000))
    return () => window.clearTimeout(timer)
  }, [nextExpiry,router])
  return null
}
