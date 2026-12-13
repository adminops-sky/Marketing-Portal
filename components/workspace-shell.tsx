'use client'

import { SearchPalette } from '@/modules/search/search-palette'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import {
  AudioLines, Box, BriefcaseBusiness, CalendarDays, ChartNoAxesCombined, ChartLine, Check, ChevronDown, ClipboardList,
  Clock3, Database, DoorOpen, Files, FolderKanban, LayoutDashboard, LogOut, PanelsTopLeft, Plug, Plus, Radar, Settings2, ShieldAlert, ShieldCheck,
  Trash2, UserRound, Users, type LucideIcon,
} from 'lucide-react'
import { signOut } from '@/app/auth/actions'
import { Brand } from '@/components/brand'
import { ThemePreference } from '@/components/theme-preference'
import { NotificationCenter } from '@/modules/notifications/notification-center'
import { buttonVariants } from '@/components/ui/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLink, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader, SidebarInset,
  SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger, useSidebar,
} from '@/components/ui/sidebar'
import { roleLabels, type Role } from '@/modules/workspace/contracts'
import { ProfileAvatar } from '@/modules/workspace/profile-avatar-image'
import type { WorkspaceFeature } from '@/modules/workspace/features'
import { canOpenWorkspaceView, workspaceView, workspaceSections, workspaceViewName, workspaceViewPath, type WorkspaceView } from '@/modules/workspace/navigation'

const icons: Record<Exclude<WorkspaceView, 'profile' | 'departments'>, LucideIcon> = {
  overview: LayoutDashboard, team: Users, staff: Settings2, roles: ShieldCheck, assets: Files, integrations: Plug,
  portfolio: PanelsTopLeft, listening: Radar, signals: AudioLines, sources: Database, competitors: Radar, watch: ShieldAlert, reports: ChartNoAxesCombined,
  googleReports: ChartLine,
  operations: BriefcaseBusiness, accounts: Users, tasks: ClipboardList, projects: FolderKanban, campaigns: CalendarDays, time: Clock3,
}

type Workspace = { id: string; name: string }

function WorkspacePicker({ workspace, workspaces, role, demo, canCreate }: { canCreate:boolean; workspace: Workspace; workspaces: Workspace[]; role: Role; demo: boolean }) {
  const { isMobile, state, setOpenMobile } = useSidebar()
  const compact = !isMobile && state === 'collapsed'

  return <DropdownMenu modal={false}>
    <DropdownMenuTrigger className="workspace-switch" aria-label={'Switch workspace, current workspace '+workspace.name}>
      <span className="workspace-initial" aria-hidden="true">{workspace.name.slice(0,1).toUpperCase()}</span>
      <span className="workspace-name rail-label">{workspace.name}</span>
      <ChevronDown className="rail-label switch-chevron" size={15} aria-hidden="true"/>
    </DropdownMenuTrigger>
    <DropdownMenuContent className="workspace-menu" side={compact?'right':'bottom'} align="start">
      <div className="menu-caption">Switch workspace</div>
      <div className="workspace-menu-list">
        {workspaces.map(item => <DropdownMenuLink key={item.id} className="menu-item" render={
          <Link href={'/w/'+item.id} aria-current={item.id===workspace.id?'page':undefined} onClick={()=>setOpenMobile(false)}/>
        }>
          <span className="workspace-initial" aria-hidden="true">{item.name.slice(0,1).toUpperCase()}</span>
          <span className="menu-item-label">{item.name}</span>
          {item.id===workspace.id && <Check size={16} className="menu-selected" aria-hidden="true"/>}
        </DropdownMenuLink>)}
      </div>
      <DropdownMenuSeparator className="menu-divider"/>
      {canCreate && <DropdownMenuLink className="menu-item" render={<Link href="/?new=1" onClick={()=>setOpenMobile(false)}/> }>
        <Plus size={17} aria-hidden="true"/> New workspace
      </DropdownMenuLink>}
      <DropdownMenuLink className="menu-item" render={<Link href="/settings/demo" onClick={()=>setOpenMobile(false)}/>}>
        <Box size={17} aria-hidden="true"/> Demo workspace
      </DropdownMenuLink>
      {role === 'owner' && !demo && <DropdownMenuLink className="menu-item menu-signout" render={
        <Link href={'/w/'+workspace.id+'/settings/delete'} onClick={()=>setOpenMobile(false)}/>
      }><Trash2 size={17} aria-hidden="true"/> Delete workspace</DropdownMenuLink>}
    </DropdownMenuContent>
  </DropdownMenu>
}

function Navigation({ workspace, active, role, features, googleReports }: {
  workspace: string; active: WorkspaceView; role: Role; features: readonly WorkspaceFeature[]; googleReports: boolean
}) {
  const { setOpenMobile } = useSidebar()
  return <nav aria-label="Workspace navigation">
    {workspaceSections.map(group => {
      const visible = group.items.filter(item =>
        (item !== 'team' || !canOpenWorkspaceView('staff', role, features)) && canOpenWorkspaceView(item, role, features, googleReports))
      if (!visible.length) return null
      return <SidebarGroup key={group.label} className="workspace-nav-group">
      <SidebarGroupLabel className="workspace-group-label">{group.label}</SidebarGroupLabel>
      <SidebarMenu>
        {visible.map(id => {
          const Icon = icons[id]
          const label = workspaceViewName(id,role,features)
          return <SidebarMenuItem key={id}>
            <SidebarMenuButton isActive={id===active} className="workspace-nav-button" render={
              <Link href={workspaceViewPath(workspace,id)} prefetch={false} scroll={false} title={label} aria-label={label}
                aria-current={id===active?'page':undefined} onClick={()=>setOpenMobile(false)}/>
            }><Icon size={18} aria-hidden="true"/><span className="rail-label">{label}</span></SidebarMenuButton>
          </SidebarMenuItem>
        })}
      </SidebarMenu>
      </SidebarGroup>
    })}
  </nav>
}

function AccountMenu({ path, email, displayName, avatarRevision, roleName, canManageStaff, platformAdmin }: {
  path: string; email: string; displayName: string; avatarRevision: string | null; roleName: string;
  canManageStaff: boolean; platformAdmin: boolean
}) {
  const { setOpenMobile } = useSidebar()
  const [open,setOpen] = useState(false)
  const popup = useRef<HTMLDivElement>(null)
  useEffect(()=>{
    if (!open) return
    function dismissOnScroll(event:Event) {
      if (event.target instanceof Node && popup.current?.contains(event.target)) return
      setOpen(false)
    }
    window.addEventListener('scroll',dismissOnScroll,{capture:true,passive:true})
    return ()=>window.removeEventListener('scroll',dismissOnScroll,true)
  },[open])
  return <div className="account-menu">
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger className="account-trigger" aria-label="Account menu">
        <ProfileAvatar revision={avatarRevision} initial={displayName||email||'J'} size={32}/>
        <span className="rail-label account-name">{displayName || email}<small>{roleName}</small></span>
        <ChevronDown className="account-chevron" size={16} aria-hidden="true"/>
      </DropdownMenuTrigger>
      <DropdownMenuContent ref={popup} className="account-popup" side="top" align="start" positionMethod="fixed">
        <div className="menu-identity menu-identity-with-avatar">
          <ProfileAvatar revision={avatarRevision} initial={displayName||email||'J'} size={36}/>
          <div className="menu-identity-details">
            <strong>{displayName || email}</strong>
            {displayName && <span>{email}</span>}
            <span>{roleName}</span>
          </div>
        </div>
        <DropdownMenuSeparator className="menu-divider"/>
        <DropdownMenuLink className="menu-item" render={<Link href={path+'/profile'} onClick={()=>setOpenMobile(false)}/> }><UserRound size={17}/> My profile</DropdownMenuLink>
        {canManageStaff && <DropdownMenuLink className="menu-item" render={<Link href={path+'/settings/team'} onClick={()=>setOpenMobile(false)}/> }><Settings2 size={17}/> Staff management</DropdownMenuLink>}
        {platformAdmin && <DropdownMenuLink className="menu-item" render={<Link href="/platform" onClick={()=>setOpenMobile(false)}/> }><ShieldAlert size={17}/> Platform administration</DropdownMenuLink>}
        <DropdownMenuSeparator className="menu-divider"/>
        <ThemePreference/>
        <DropdownMenuSeparator className="menu-divider"/>
        <DropdownMenuItem className="menu-item menu-signout" onClick={()=>void signOut()}><LogOut size={17}/> Sign out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>
}

function WorkspaceToggle() {
  const { isMobile, open, openMobile } = useSidebar()
  const expanded = isMobile ? openMobile : open
  return <SidebarTrigger className="workspace-trigger" aria-label={expanded ? 'Close workspace navigation' : 'Open workspace navigation'} aria-expanded={expanded}/>
}

function WorkspaceHome({ path }: { path: string }) {
  const { setOpenMobile } = useSidebar()
  return <Link href={path} className="workspace-brand" aria-label="Marketing Portal overview" onClick={()=>setOpenMobile(false)}><Brand/></Link>
}

export function WorkspaceShell({ workspace, workspaces, role, features, email, displayName, avatarRevision, viewerId, initialOpen,
  canCreate = false, platformAdmin = false, workspaceRoleName, demo = false, googleReports = false, canManageTopics = false, children }: {
  workspace: Workspace; workspaces: Workspace[]; role: Role; features: readonly WorkspaceFeature[];
  email: string; displayName: string; avatarRevision: string | null; viewerId:string; initialOpen: boolean; children: React.ReactNode
  canCreate?: boolean; platformAdmin?: boolean; workspaceRoleName?: string; demo?: boolean; googleReports?: boolean; canManageTopics?: boolean
}) {
  const path = '/w/'+workspace.id
  const topicSettingsPath = path+'/settings/notifications'
  const pathname = usePathname()
  const active = workspaceView(pathname.slice(path.length).split('/').filter(Boolean)) ?? 'overview'
  const roleName = platformAdmin ? 'Super Admin' : workspaceRoleName ?? roleLabels[role]
  const RoleIcon = platformAdmin ? ShieldAlert : UserRound
  const content = useRef<HTMLDivElement>(null)
  const rail = useRef<HTMLDivElement>(null)
  const previous = useRef(pathname)
  useEffect(() => {
    const selected = rail.current?.querySelector('[aria-current="page"]')
    if (selected instanceof HTMLElement && selected.getClientRects().length) {
      selected.scrollIntoView({ block:'nearest', inline:'nearest' })
    }
    if (previous.current!==pathname && !window.location.hash) {
      if (active === 'overview') window.scrollTo({top:0})
      else content.current?.scrollTo({top:0})
      content.current?.focus({preventScroll:true})
    }
    previous.current = pathname
  }, [active,pathname])
  return <SidebarProvider defaultOpen={initialOpen} className="portal-shell" data-overview={active === 'overview' || undefined}>
    <a className="skip-link" href="#workspace-main">Skip to content</a>
    <Sidebar collapsible="icon">
      <SidebarHeader className="workspace-sidebar-header">
        <WorkspaceHome path={path}/>
        <WorkspacePicker canCreate={canCreate} workspace={workspace} workspaces={workspaces} role={role} demo={demo}/>
      </SidebarHeader>
      <SidebarContent ref={rail}><Navigation workspace={workspace.id} active={active==='departments'?'staff':active} role={role} features={features} googleReports={googleReports}/></SidebarContent>
      <SidebarFooter className="workspace-sidebar-footer"><AccountMenu path={path} email={email} displayName={displayName}
          avatarRevision={avatarRevision} roleName={roleName} platformAdmin={platformAdmin}
          canManageStaff={canOpenWorkspaceView('staff',role,features)}/></SidebarFooter>
    </Sidebar>
    <SidebarInset className="shell-main">
      <header className="topbar">
        <WorkspaceToggle/>
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          <Link href={path}>{workspace.name}</Link><span aria-hidden="true">/</span>
          <strong>{pathname===topicSettingsPath?'Notification topics':workspaceViewName(active,role,features)}</strong>
        </nav>
        <span className="workspace-role">
          <RoleIcon size={14} strokeWidth={1.7} aria-hidden="true"/>
          <span className="sr-only">{platformAdmin ? 'Platform role ' : 'Workspace role '}</span>
          <span className="max-w-[min(36vw,13rem)] truncate" title={roleName}>{roleName}</span>
        </span>
        <SearchPalette key={viewerId+':'+workspace.id} workspace={workspace.id}/>
        <NotificationCenter key={viewerId} viewerId={viewerId} settingsHref={canManageTopics?topicSettingsPath:undefined}/>
        {(platformAdmin || role === 'admin') && <Link href="/platform" aria-label="Exit workspace"
          className={buttonVariants({variant:'ghost', className:'workspace-exit'})}>
          <DoorOpen aria-hidden="true"/>
          <span>Exit<span className="workspace-exit-detail"> workspace</span></span>
        </Link>}
      </header>
      <div ref={content} className="workspace-scroll" id="workspace-main" tabIndex={-1}><div className="workspace-content">
        {demo && <aside className="mb-4 flex flex-wrap items-center justify-between gap-2 border border-border bg-muted px-3.5 py-2 text-sm" aria-label="Demo workspace">
          <span className="inline-flex items-center gap-2"><Box size={15} aria-hidden="true"/>Demo workspace</span>
          <Link className="quiet-link" href="/settings/demo">Manage demo data</Link>
        </aside>}
        {children}
      </div></div>
    </SidebarInset>
  </SidebarProvider>
}
