'use client'

import { useEffect } from 'react'
import { toast } from 'sonner'

/** Shows a one-time result after a redirect and removes it from the address, so a reload stays quiet. */
export function NoticeToast({ message, success = false }: { message: string; success?: boolean }) {
  useEffect(() => {
    toast[success ? 'success' : 'info'](message, { id: message })
    const url = new URL(location.href)
    url.searchParams.delete('notice')
    history.replaceState(history.state, '', url)
  }, [message, success])
  return null
}
