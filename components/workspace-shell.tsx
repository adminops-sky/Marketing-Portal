'use client'

import { directoryOptions } from '@/modules/workspace/directory-actions'
import { SearchPalette } from '@/modules/search/search-palette'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState, useTransition } from 'react'
import {
  Sparkles, Inbox, MessagesSquare, Radio, Settings, Share2, Target, Telescope, Workflow,
  FileUp, GitBranch, ListFilterPlus, ListRestart, UserCheck, Webhook, AudioLines, Box, BriefcaseBusiness, CalendarDays, ChartNoAxesCombined, ChartLine, Check, ChevronDown, ChevronRight, ClipboardList,
  Clock3, Database, DoorOpen, Files, FolderKanban, LayoutDashboard, LogOut, PanelsTopLeft, Plug, Plus, Radar, Settings2, ShieldAlert, ShieldCheck,
  ClipboardCheck, Handshake, FileChartColumn, Shield, Network, History, ListFilter, PhoneCall, SlidersHorizontal, Sun, Goal, ContactRound, Trash2, UserRound, Users, Menu, Store, type LucideIcon,
} from 'lucide-react'
import { toast } from 'sonner'
import { signOut } from '@/app/auth/actions'
import { Brand } from '@/components/brand'
import { LinkPending, PendingLink } from '@/components/pending-link'
import { ThemePreference } from '@/components/theme-preference'
import { NotificationCenter } from '@/modules/notifications/notification-center'
import { buttonVariants } from '@/components/ui/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuLink, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader, SidebarInset,
  SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger, useSidebar,
} from '@/components/ui/sidebar'
import { useScrollMenu } from '@/hooks/use-scroll-menu'
import { connectionLost } from '@/lib/connection-lost'
import { roleLabels, type Role } from '@/modules/workspace/contracts'
import { PresenceChoice, PresenceNote, PresenceProvider } from '@/modules/workspace/presence'
import { ProfileAvatar } from '@/modules/workspace/profile-avatar-image'
import type { WorkspaceFeature } from '@/modules/workspace/features'
import { canOpenWorkspaceView, workspaceView, workspaceSections, workspaceViewName, workspaceViewPath, type CrmDestination, type WorkspaceView } from '@/modules/workspace/navigation'

const icons: Record<Exclude<WorkspaceView, 'profile' | 'departments'>, LucideIcon> = {
  crmSocial: Share2, crmWhatsapp: MessagesSquare,
  crmNeedsReview: UserCheck, crmImports: FileUp, crmBatches: ListRestart,
  crmAssistant: Sparkles, crmAiSettings: SlidersHorizontal, crmAutomation: Workflow, crmRouting: GitBranch, crmSources: Webhook, crmMatching: ListFilterPlus,
  crm: ContactRound, crmToday: Sun, crmOverview: ChartNoAxesCombined, crmLeads: ContactRound, crmCustomers: Users,
  crmCalendar: CalendarDays, crmDeals: Handshake, crmTargets: Goal, crmReports: FileChartColumn,
  crmAccess: Shield, crmRoles: ShieldCheck, crmTeams: Network, crmHistory: History, crmFields: ListFilter,
  crmPipelines: SlidersHorizontal, crmCalls: PhoneCall, crmFeedback: ClipboardCheck,
  overview: LayoutDashboard, team: Users, staff: Settings2, roles: ShieldCheck, assets: Files, integrations: Plug,
  portfolio: PanelsTopLeft, listening: Radar, signals: AudioLines, sources: Database, businesses: Store, competitors: Radar, watch: ShieldAlert, reports: ChartNoAxesCombined,
  googleReports: ChartLine,
  operations: BriefcaseBusiness, accounts: Users, tasks: ClipboardList, projects: FolderKanban, campaigns: CalendarDays, time: Clock3,
}

type Section = typeof workspaceSections[number]['label']
const sectionIcons: Record<Section, LucideIcon> = {
  Overview: LayoutDashboard, 'Brand Hub': PanelsTopLeft, 'Market Intelligence': Telescope,
  'Mission Control': Target, 'Workspace settings': Settings,
  Sales: BriefcaseBusiness, 'Lead intake': Inbox, Channels: Radio, Workflow, 'CRM settings': SlidersHorizontal,
}

type Workspace = { id: string; name: string }

function WorkspacePicker({ workspace, workspaces, canDelete, demo, canCreate }: { canCreate:boolean; workspace: Workspace; workspaces: Workspace[]; canDelete:boolean; demo: boolean }) {
  const { isMobile, state, setOpenMobile } = useSidebar()
  const compact = !isMobile && state === 'collapsed'
  const [pending,start]=useTransition()
  const [failed,setFailed]=useState(false)
  const [loaded,setLoaded]=useState<{rows:Workspace[];number:number;more:boolean;initial:Workspace[]}>()
  const page=loaded?.initial===workspaces ? loaded : {rows:workspaces.slice(0,100),number:1,more:workspaces.length>100}
  const list=useRef<HTMLDivElement>(null)
  const {open,setOpen,popup} = useScrollMenu()
  function show(number:number) {
    start(async()=>{
      const result=await directoryOptions(workspace.id,'workspaces','',number).catch(()=>null)
      setFailed(!result)
      if (result) {
        setLoaded({...result,number,initial:workspaces})
        if (list.current) list.current.scrollTop=0
      }
    })
  }

  return <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
    <DropdownMenuTrigger className="workspace-switch" aria-label={'Switch workspace, current workspace '+workspace.name}>
      <span className="workspace-initial" aria-hidden="true" data-initial={workspace.name.slice(0,1).toUpperCase()}/>
      <span className="workspace-name rail-label">{workspace.name}</span>
      <ChevronDown className="rail-label switch-chevron" size={15} aria-hidden="true"/>
    </DropdownMenuTrigger>
    <DropdownMenuContent ref={popup} className="workspace-menu" positionMethod="fixed" side={compact?'right':'bottom'} align="start">
      <div className="menu-caption">Switch workspace</div>
      <div ref={list} className="workspace-menu-list">
        {page.rows.map(item => <DropdownMenuLink key={item.id} className="menu-item" render={
          <Link prefetch={false} href={'/w/'+item.id} aria-current={item.id===workspace.id?'page':undefined} onClick={()=>setOpenMobile(false)}/>
        }>
          <span className="workspace-initial" aria-hidden="true" data-initial={item.name.slice(0,1).toUpperCase()}/>
          <span className="menu-item-label">{item.name}</span>
          {item.id===workspace.id && <Check size={16} className="menu-selected" aria-hidden="true"/>}
          <LinkPending/>
        </DropdownMenuLink>)}
      </div>
      {workspaces.length>100 && <>
        <div role="status" className="menu-caption">{pending?'Loading…':failed?'Unable to load. Try again.':
          page.rows.length?'Page '+page.number:'No more workspaces'}</div>
        <DropdownMenuItem className="menu-item" closeOnClick={false} disabled={pending || page.number===1}
          onClick={()=>show(page.number-1)}>Previous workspaces</DropdownMenuItem>
        <DropdownMenuItem className="menu-item" closeOnClick={false} disabled={pending || !page.more}
          onClick={()=>show(page.number+1)}>Next workspaces</DropdownMenuItem>
      </>}
      <DropdownMenuSeparator className="menu-divider"/>
      {canCreate && <DropdownMenuLink className="menu-item" render={<Link href="/?new=1" onClick={()=>setOpenMobile(false)}/> }>
        <Plus size={17} aria-hidden="true"/> New workspace
      </DropdownMenuLink>}
      <DropdownMenuLink className="menu-item" render={<Link href="/settings/demo" onClick={()=>setOpenMobile(false)}/>}>
        <Box size={17} aria-hidden="true"/> Demo workspace
      </DropdownMenuLink>
      {canDelete && <>
        <DropdownMenuSeparator className="menu-divider"/>
        <DropdownMenuLink className="menu-item menu-signout" render={
          <Link href={demo ? '/settings/demo#delete-demo' : '/w/'+workspace.id+'/settings/delete'} onClick={()=>setOpenMobile(false)}/>
        }><Trash2 size={17} aria-hidden="true"/>{demo?'Delete demo workspace':'Delete workspace'}</DropdownMenuLink>
      </>}
    </DropdownMenuContent>
  </DropdownMenu>
}

/** The last known number. A new one comes with every refresh, and no page, save or menu waits for it. */
function useSettled(count:Promise<number>|undefined) {
  const [number,setNumber] = useState(0)
  useEffect(()=>{
    let live = true
    count?.then(next=>{ if (live) setNumber(next) },()=>{})
    return ()=>{ live = false }
  },[count])
  return number
}

function Navigation({ workspace, active, role, features, googleReports, crm, needs }: {
  /** How many integrations wait for this administrator. */
  needs:number
  workspace: string; active: WorkspaceView | undefined; role: Role; features: readonly WorkspaceFeature[]; googleReports: boolean; crm: readonly CrmDestination[]
}) {
  const { isMobile, state, setOpenMobile } = useSidebar()
  const compact = !isMobile && state === 'collapsed'
  const {open:flyoutOpen, setOpen:setFlyoutOpen, popup} = useScrollMenu()
  const [flyout, setFlyout] = useState<Section>()
  const [expanded, setExpanded] = useState<Section | undefined>(() =>
    workspaceSections.find(group => group.items.some(item => item === active))?.label)
  const nav = useRef<HTMLElement>(null)
  useEffect(() => {
    nav.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block:'nearest', inline:'nearest' })
  }, [active])

  const hasStaff = canOpenWorkspaceView('staff', role, features)
  const groups = workspaceSections.map(({area, label, items}) => ({
    area, label, items: items.filter(item =>
      (item !== 'team' || !hasStaff) && canOpenWorkspaceView(item, role, features, googleReports, crm)),
  })).filter(group => group.items.length)

  return <nav ref={nav} aria-label="Workspace navigation">
    {(['Workspace', 'CRM'] as const).map(area => {
      const sections = groups.filter(group => group.area === area)
      if (!sections.length) return null
      return <SidebarGroup key={area} className="workspace-nav-group" role="group" aria-label={area}>
        <SidebarGroupLabel className="workspace-group-label">{area}</SidebarGroupLabel>
        {sections.map(({label, items}) => {
          const GroupIcon = sectionIcons[label]
          const foldable = items.length > 1
          const open = !foldable || expanded === label
          const menuId = 'workspace-nav-' + items[0]
          const waits = needs>0 && items.some(item => item === 'integrations')
          const mark = (place:string) => <span className="nav-count" id={'needs-input-'+place}>{needs}<span className="sr-only"> {needs===1 ? 'integration needs' : 'integrations need'} your input</span></span>
          // The closed sidebar has no room for page names, so each section opens a labelled menu beside its icon.
          if (compact && foldable) return <DropdownMenu key={label} modal={false} open={flyoutOpen && flyout === label}
            onOpenChange={next => { setFlyout(label); setFlyoutOpen(next) }}>
            <DropdownMenuTrigger openOnHover delay={80} aria-label={label} aria-describedby={waits ? 'needs-input-rail' : undefined} className="workspace-rail-button"
              data-active={items.some(item => item === active) || undefined}><GroupIcon aria-hidden="true"/>{waits && mark('rail')}</DropdownMenuTrigger>
            <DropdownMenuContent ref={popup} side="right" align="start" positionMethod="fixed" className="workspace-flyout">
              <DropdownMenuGroup>
                <DropdownMenuLabel className="menu-caption">{label}</DropdownMenuLabel>
                {items.map(id => {
                  const Icon = icons[id]
                  return <DropdownMenuLink key={id} className="menu-item" render={
                    <Link href={workspaceViewPath(workspace,id)} prefetch={false} scroll={false} aria-current={id===active?'page':undefined}/>
                  }><Icon size={16} aria-hidden="true"/><span className="menu-item-label">{workspaceViewName(id,role,features)}</span><LinkPending/></DropdownMenuLink>
                })}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          return <div key={label} className="workspace-nav-section">
            {foldable && <SidebarMenuButton type="button" className="workspace-nav-button workspace-nav-toggle"
              aria-label={label} aria-describedby={waits && !open ? 'needs-input-group' : undefined} aria-expanded={open} aria-controls={menuId}
              onClick={event => {
                const trigger = event.currentTarget
                setExpanded(open ? undefined : label)
                // Closing a taller group above this one can move the new trigger out of view.
                if (!open) requestAnimationFrame(() => trigger.scrollIntoView({block:'nearest'}))
              }}>
              <GroupIcon aria-hidden="true"/>
              <span className="rail-label">{label}</span>
              {waits && !open && mark('group')}
              <ChevronRight className="workspace-nav-chevron" aria-hidden="true"/>
            </SidebarMenuButton>}
            <SidebarMenu id={menuId} hidden={!open} className={foldable ? 'workspace-nav-children' : undefined}>
              {items.map(id => {
                const Icon = icons[id]
                const name = workspaceViewName(id,role,features)
                return <SidebarMenuItem key={id}>
                  <SidebarMenuButton isActive={id===active} className="workspace-nav-button" tooltip={compact ? name : undefined} render={
                    <Link href={workspaceViewPath(workspace,id)} prefetch={false} scroll={false} aria-label={name} aria-describedby={waits && id==='integrations' ? 'needs-input-page' : undefined}
                      aria-current={id===active?'page':undefined} onClick={()=>{ if (id===active) setOpenMobile(false) }}/>
                  }><LinkPending/><Icon aria-hidden="true"/><span className="rail-label">{name}</span>{waits && id==='integrations' && mark('page')}</SidebarMenuButton>
                </SidebarMenuItem>
              })}
            </SidebarMenu>
          </div>
        })}
      </SidebarGroup>
    })}
  </nav>
}

function AccountMenu({ path, email, displayName, avatarRevision, roleName, canManageStaff, platformAdmin }: {
  path: string; email: string; displayName: string; avatarRevision: string | null; roleName: string;
  canManageStaff: boolean; platformAdmin: boolean
}) {
  const { setOpenMobile } = useSidebar()
  const {open,setOpen,popup} = useScrollMenu()
  return <div className="account-menu">
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger className="account-trigger">
        <span className="sr-only">Account menu</span>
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
        <PresenceChoice/>
        <ThemePreference/>
        <DropdownMenuSeparator className="menu-divider"/>
        <DropdownMenuItem className="menu-item menu-signout" onClick={()=>void signOut().catch(error=>toast.error(connectionLost(error)))}><LogOut size={17}/> Sign out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>
}

function WorkspaceToggle() {
  const { isMobile, open, openMobile } = useSidebar()
  const expanded = isMobile ? openMobile : open
  return <SidebarTrigger className="workspace-trigger" aria-label={expanded ? 'Close workspace navigation' : 'Open workspace navigation'} aria-expanded={expanded}/>
}

// The first four a person can open sit under the thumb on a phone. The rest stay in the menu.
const phoneTabs = [
  ['overview','Overview'], ['tasks','Tasks'], ['crmLeads','Leads'], ['listening','Listening'], ['portfolio','Portfolio'],
  ['googleReports','Google'], ['time','Time'], ['crmReports','Report'],
] as const

function PhoneTabs({ workspace, active, role, features, googleReports, crm }: {
  workspace: string; active: WorkspaceView | undefined; role: Role; features: readonly WorkspaceFeature[]; googleReports: boolean; crm: readonly CrmDestination[]
}) {
  const { openMobile, setOpenMobile } = useSidebar()
  // The phone menu stays open, with its sign on the chosen page, until that page is there.
  useEffect(() => setOpenMobile(false), [active,setOpenMobile])
  return <nav className="phone-tabs" aria-label="Main pages">
    {phoneTabs.filter(([id]) => canOpenWorkspaceView(id,role,features,googleReports,crm)).slice(0,4).map(([id,label]) => {
      const Icon = icons[id]
      return <PendingLink key={id} href={workspaceViewPath(workspace,id)} prefetch={false} scroll={false} aria-current={id===active?'page':undefined}>
        <Icon size={20} aria-hidden="true"/>{label}
      </PendingLink>
    })}
    <button type="button" aria-label="Open workspace navigation menu" aria-expanded={openMobile} onClick={()=>setOpenMobile(true)}>
      <Menu size={20} aria-hidden="true"/>Menu
    </button>
  </nav>
}

function WorkspaceHome({ path }: { path: string }) {
  const { setOpenMobile } = useSidebar()
  return <Link href={path} className="workspace-brand" aria-label="Marketing Portal overview" onClick={()=>setOpenMobile(false)}><Brand/></Link>
}

export function WorkspaceShell({ workspace, workspaces, role, features, email, displayName, avatarRevision, viewerId, initialOpen,
  canDelete, canCreate = false, platformAdmin = false, workspaceRoleName, demo = false, googleReports = false, crm = [], canManageTopics = false, presence = false, needs, children }: {
  needs?: Promise<number>
  workspace: Workspace; workspaces: Workspace[]; role: Role; features: readonly WorkspaceFeature[];
  email: string; displayName: string; avatarRevision: string | null; viewerId:string; initialOpen: boolean; children: React.ReactNode
  canDelete:boolean; canCreate?: boolean; platformAdmin?: boolean; workspaceRoleName?: string; demo?: boolean; googleReports?: boolean; crm?: readonly CrmDestination[]; canManageTopics?: boolean; presence?: boolean
}) {
  const path = '/w/'+workspace.id
  const topicSettingsPath = path+'/settings/notifications'
  const waiting = useSettled(needs)
  const pathname = usePathname()
  const active = workspaceView(pathname.slice(path.length).split('/').filter(Boolean))
  const roleName = platformAdmin ? 'Super Admin' : workspaceRoleName ?? roleLabels[role]
  const RoleIcon = platformAdmin ? ShieldAlert : UserRound
  const content = useRef<HTMLDivElement>(null)
  const previous = useRef(pathname)
  useEffect(() => {
    if (previous.current!==pathname && !window.location.hash) {
      if (active === 'overview') window.scrollTo({top:0})
      else content.current?.scrollTo({top:0})
      content.current?.focus({preventScroll:true})
    }
    previous.current = pathname
  }, [active,pathname])
  return <PresenceProvider workspace={workspace.id} viewer={viewerId} on={presence}><SidebarProvider defaultOpen={initialOpen} className="portal-shell" data-overview={active === 'overview' || undefined}>
    <a className="skip-link" href="#workspace-main">Skip to content</a>
    <Sidebar collapsible="icon">
      <SidebarHeader className="workspace-sidebar-header">
        <WorkspaceHome path={path}/>
        <WorkspacePicker canCreate={canCreate} workspace={workspace} workspaces={workspaces} canDelete={canDelete} demo={demo}/>
      </SidebarHeader>
      <SidebarContent><Navigation key={active} workspace={workspace.id} active={active==='departments'?'staff':active} role={role} features={features} googleReports={googleReports} crm={crm} needs={waiting}/></SidebarContent>
      <SidebarFooter className="workspace-sidebar-footer"><AccountMenu path={path} email={email} displayName={displayName}
          avatarRevision={avatarRevision} roleName={roleName} platformAdmin={platformAdmin}
          canManageStaff={canOpenWorkspaceView('staff',role,features)}/></SidebarFooter>
    </Sidebar>
    <SidebarInset className="shell-main">
      <header className="topbar">
        <WorkspaceToggle/>
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          <Link href={path} dir="auto" title={workspace.name}>{workspace.name}</Link>
          <ChevronRight size={14} aria-hidden="true" className="shrink-0 rtl:rotate-180"/>
          <strong aria-current="page">{pathname===topicSettingsPath?'Notification topics':pathname===path+'/notifications'?'Notifications':active ? workspaceViewName(active,role,features) : 'Workspace'}</strong>
        </nav>
        <span className="workspace-role">
          <RoleIcon size={14} strokeWidth={1.7} aria-hidden="true"/>
          <span className="sr-only">{platformAdmin ? 'Platform role ' : 'Workspace role '}</span>
          <span className="max-w-[min(36vw,13rem)] truncate" title={roleName}>{roleName}</span>
        </span>
        <div className="workspace-actions" role="group" aria-label="Workspace actions">
          <SearchPalette key={viewerId+':'+workspace.id} workspace={workspace.id}/>
          <NotificationCenter key={viewerId+workspace.id} inboxHref={path+'/notifications'} viewerId={viewerId} settingsHref={canManageTopics?topicSettingsPath:undefined}/>
          {(platformAdmin || role === 'admin') && <PendingLink href="/platform" aria-label="Exit workspace"
            className={buttonVariants({variant:'ghost', className:'workspace-exit'})}>
            <DoorOpen aria-hidden="true"/>
            <span>Exit<span className="workspace-exit-detail"> workspace</span></span>
          </PendingLink>}
        </div>
      </header>
      <div ref={content} className="workspace-scroll" id="workspace-main" tabIndex={0} role="region" aria-label="Workspace content"><div className="workspace-content">
        {demo && <aside className="mb-4 flex flex-wrap items-center justify-between gap-2 border border-border bg-muted px-3.5 py-2 text-sm" aria-label="Demo workspace">
          <span className="inline-flex items-center gap-2"><Box size={15} aria-hidden="true"/>Demo workspace</span>
          <Link className="quiet-link" href="/settings/demo">Manage demo data</Link>
        </aside>}
        <PresenceNote workspace={workspace.id}/>
        {children}
      </div></div>
      <PhoneTabs workspace={workspace.id} active={active} role={role} features={features} googleReports={googleReports} crm={crm}/>
    </SidebarInset>
  </SidebarProvider></PresenceProvider>
}
