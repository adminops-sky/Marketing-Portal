import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import s from './disclosure.module.css'

// Keep native details semantics, keyboard behavior and form state.
export function CrmSummary({children,icon,meta}:{
  children:ReactNode;icon?:ReactNode;meta?:ReactNode
}) {
  return <summary className={s.trigger}>
    {icon && <span aria-hidden className={s.icon}>{icon}</span>}
    <span className={s.content}>
      <span className={s.title}>{children}</span>
      {meta && <span className={s.meta}>{meta}</span>}
    </span>
    <ChevronDown className={s.chevron} size={17} aria-hidden data-slot="disclosure-chevron"/>
  </summary>
}
