'use client'

import { useState } from 'react'
import { toast } from 'sonner'

// Update repeated confirmations in place. Keep actionable errors with their form.
export function saved(message:string) {
  toast.success(message,{id:message})
}

export function useActionError() {
  const [error,setError]=useState('')
  function report(message?:string|null) {
    setError(message??'')
    if (message) toast.error(message,{id:message,duration:6500})
  }
  return [error,report] as const
}
