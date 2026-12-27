'use client'

import Link from 'next/link'
import { Box, Building2, ChevronDown, KeyRound, List, LogOut, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { signOut } from '@/app/auth/actions'
import { Brand } from '@/components/brand'
import { PendingLink } from '@/components/pending-link'
import { ThemePreference } from '@/components/theme-preference'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLink, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Toaster } from '@/components/ui/sonner'
import { connectionLost } from '@/lib/connection-lost'
import { NotificationCenter } from '@/modules/notifications/notification-center'
import { SearchPalette } from '@/modules/search/search-palette'
import { ProfileAvatar } from '@/modules/workspace/profile-avatar-image'
import styles from './platform.module.css'

const pages=[
  {id:'workspaces',href:'/platform',label:'Workspaces',icon:Building2},
  {id:'users',href:'/platform/users',label:'Super Admins',icon:ShieldCheck},
  {id:'logs',href:'/platform/logs',label:'User logs',icon:List},
] as const

export function PlatformHeader({viewer,email,name,photo,superAdmin,current,workspace}:{
  viewer:string;email:string;name:string;photo:string|null;superAdmin:boolean;current?:typeof pages[number]['id'];workspace?:string
}) {
  return <header className={styles.header}>
    <Toaster/>
    <div className={styles.bar}>
      <Link href="/platform" aria-label="Marketing Portal, platform home"><Brand/></Link>
      <div className={styles.barActions}>
        <SearchPalette key={'search:'+viewer+':'+(workspace??'platform')} workspace={workspace}/>
        <NotificationCenter key={'notifications:'+viewer} viewerId={viewer}/>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger className={styles.accountTrigger} aria-label="Account menu">
            <ProfileAvatar revision={photo} initial={name||email} size={32}/>
            <ChevronDown size={15} aria-hidden="true"/>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="account-popup">
            <div className="menu-identity"><strong><bdi>{name||email}</bdi></strong>{name && <span><bdi>{email}</bdi></span>}<span>{superAdmin?'Super Admin':'Workspace Admin'}</span></div>
            <DropdownMenuSeparator className="menu-divider"/>
            <DropdownMenuLink className="menu-item" render={<Link href="/settings/account/password?from=platform"/>}>
              <KeyRound size={17} aria-hidden="true"/>Change password</DropdownMenuLink>
            <DropdownMenuLink className="menu-item" render={<Link href="/settings/demo?from=platform"/>}>
              <Box size={17} aria-hidden="true"/>Demo workspace</DropdownMenuLink>
            <DropdownMenuSeparator className="menu-divider"/>
            <ThemePreference/>
            <DropdownMenuSeparator className="menu-divider"/>
            <DropdownMenuItem className="menu-item menu-signout" onClick={()=>void signOut().catch(error=>toast.error(connectionLost(error)))}>
              <LogOut size={17} aria-hidden="true"/>Sign out</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
    <nav className={styles.pageTabs} aria-label="Platform pages">
      {pages.filter(page=>superAdmin || page.id!=='users').map(({id,href,label,icon:Icon})=>
        <PendingLink key={id} href={href} aria-current={id===current?'page':undefined}><Icon size={16} aria-hidden="true"/>{label}</PendingLink>)}
    </nav>
  </header>
}
