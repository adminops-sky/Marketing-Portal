'use client'
import { useFormStatus } from 'react-dom'
import { Button } from '@/components/ui/button'
import type { ReactNode } from 'react'

export function Submit({ children, secondary = false, disabled, name, value, formNoValidate }: {
  children: ReactNode; secondary?: boolean; disabled?: boolean; name?: string; value?: string; formNoValidate?: boolean
}) {
  const { pending } = useFormStatus()
  return <Button type="submit" size="lg" variant={secondary?'outline':'default'}
    data-pending={pending || undefined} disabled={pending || disabled} name={name} value={value} formNoValidate={formNoValidate}>{pending ? 'Working…' : children}</Button>
}
