import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import styles from './operations.module.css'

export function DetailSheet({ title, description, label, children, primary = false, accessibleLabel, triggerVariant, triggerSize = 'lg',
  open, onOpenChange }: {
  title: string
  description: string
  label: ReactNode
  children: ReactNode
  primary?: boolean
  accessibleLabel?: string
  triggerVariant?: 'outline' | 'ghost' | 'secondary'
  triggerSize?: 'default' | 'sm' | 'lg'
  open?: boolean
  onOpenChange?: (open:boolean) => void
}) {
  return <Sheet open={open} onOpenChange={onOpenChange}>
    <SheetTrigger render={<Button type="button" variant={primary?'default':triggerVariant??'outline'} size={triggerSize} aria-label={accessibleLabel}/>}>
      {label}
    </SheetTrigger>
    <SheetContent className={styles.sheet}>
      <SheetHeader className={styles.sheetHeader}>
        <SheetTitle className={styles.sheetTitle}>{title}</SheetTitle>
        <SheetDescription className={styles.sheetDescription}>{description}</SheetDescription>
      </SheetHeader>
      <div className={styles.sheetBody}>{children}</div>
    </SheetContent>
  </Sheet>
}
