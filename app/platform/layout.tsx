import type { ReactNode } from 'react'
import { RefreshAccess } from '@/modules/workspace/refresh-access'

export default function PlatformLayout({children}: {children:ReactNode}) {
  return <><RefreshAccess/>{children}</>
}
