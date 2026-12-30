'use client'

import { LogOut } from 'lucide-react'
import { toast } from 'sonner'
import { signOut } from '@/app/auth/actions'
import { connectionLost } from '@/lib/connection-lost'
import { ThemePreference } from './theme-preference'
import { DropdownMenuItem, DropdownMenuSeparator } from './ui/dropdown-menu'

export function AccountMenuActions() {
  return <>
    <ThemePreference/>
    <DropdownMenuSeparator className="menu-divider"/>
    <DropdownMenuItem className="menu-item menu-signout" onClick={()=>void signOut().catch(error=>toast.error(connectionLost(error)))}>
      <LogOut size={17} aria-hidden="true"/>Sign out
    </DropdownMenuItem>
  </>
}
