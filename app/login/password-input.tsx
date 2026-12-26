'use client'

import { Eye, EyeOff } from 'lucide-react'
import { useState, type ComponentProps } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export function PasswordInput({ id, newPassword = false, label = 'password', ...input }: ComponentProps<typeof Input> & { newPassword?: boolean; label?: string }) {
  const [visible, setVisible] = useState(false)
  const Icon = visible ? EyeOff : Eye

  return <div className="relative">
    <Input id={id} type={visible ? 'text' : 'password'} maxLength={128} className="h-11 pe-12 text-base md:text-sm"
      autoComplete={newPassword ? 'new-password' : 'current-password'} spellCheck={false} autoCapitalize="none" autoCorrect="off" {...input}/>
    <Button type="button" size="icon" variant="ghost" className="absolute inset-y-1 end-1 h-auto w-9 text-muted-foreground"
      aria-label={`${visible ? 'Hide' : 'Show'} ${label}`} aria-controls={id} onClick={() => setVisible(!visible)}>
      <Icon aria-hidden="true"/>
    </Button>
  </div>
}
