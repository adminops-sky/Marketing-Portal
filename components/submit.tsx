'use client'
import { useFormStatus } from 'react-dom'
import { Button } from '@/components/ui/button'
import type { ReactNode } from 'react'

export function Submit({ children, secondary = false, name, value, formNoValidate }: {
  children: ReactNode; secondary?: boolean; name?: string; value?: string; formNoValidate?: boolean
}) {
  const { pending } = useFormStatus()
  return <Button type="submit" size="lg" variant={secondary?'outline':'default'}
    disabled={pending} name={name} value={value} formNoValidate={formNoValidate}>{pending ? 'Working…' : children}</Button>
}
