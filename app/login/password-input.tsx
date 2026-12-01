'use client'

import { Eye, EyeOff } from 'lucide-react'
import { useState, type ComponentProps } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import styles from './login.module.css'

type PasswordInputProps = {
  id: string
  name?: string
  newPassword?: boolean
  label?: string
} & Pick<ComponentProps<typeof Input>, 'minLength' | 'aria-describedby' | 'aria-invalid'>

export function PasswordInput({ id, name = 'password', newPassword = false, label = 'password', minLength = 8, ...accessibility }: PasswordInputProps) {
  const [visible, setVisible] = useState(false)
  const Icon = visible ? EyeOff : Eye

  return <div className={styles.password}>
    <Input id={id} name={name} type={visible ? 'text' : 'password'}
      minLength={minLength} maxLength={128} required autoComplete={newPassword ? 'new-password' : 'current-password'}
      spellCheck={false} autoCapitalize="none" autoCorrect="off" {...accessibility}/>
    <Button type="button" size="icon" variant="ghost" className={styles.passwordToggle}
      aria-label={`${visible ? 'Hide' : 'Show'} ${label}`} aria-controls={id}
      onClick={() => setVisible(!visible)}>
      <Icon aria-hidden="true"/>
    </Button>
  </div>
}
