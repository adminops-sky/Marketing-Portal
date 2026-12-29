'use client'

import { useScrollMenu } from '@/hooks/use-scroll-menu'
import { groupBy } from '@/lib/group-by'
import { useEffect, useRef } from 'react'
import { ChevronDown } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuLink, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { dashboardGroups, dashboardSections, type DashboardSection } from './dashboard-range'
import styles from './command-center.module.css'

// A fragment can land before preceding reports have streamed into the page.
function revealSection(section:HTMLElement) {
  const align=()=>section.scrollIntoView({block:'start',inline:'nearest'})
  section.focus({preventScroll:true})
  align()
  const content=section.closest('.workspace-content')
  if (!content?.querySelector('[data-dashboard-loading]')) return

  const controller=new AbortController()
  const stop=()=>controller.abort()
  const observer=new ResizeObserver(()=>{
    if (document.activeElement!==section) return stop()
    align()
    if (!content.querySelector('[data-dashboard-loading]')) stop()
  })
  controller.signal.addEventListener('abort',()=>observer.disconnect())
  for (const event of ['wheel','touchstart','pointerdown','keydown','popstate']) {
    window.addEventListener(event,stop,{signal:controller.signal,passive:true})
  }
  observer.observe(content)
  return stop
}

export function SectionLinks({sections}:{sections:DashboardSection[]}) {
  const target=useRef<HTMLElement|null>(null)
  const stopAlignment=useRef<(()=>void)|undefined>(undefined)
  const {open,setOpen,popup,scrolled}=useScrollMenu()
  useEffect(()=>()=>stopAlignment.current?.(),[])
  if (sections.length<2) return null
  return <nav aria-label="Jump to dashboard section">
    <DropdownMenu modal={false} open={open} onOpenChange={next=>{ if (next) target.current=null;setOpen(next) }}
      onOpenChangeComplete={open=>{
        if (!open && target.current?.isConnected) {
          stopAlignment.current?.()
          stopAlignment.current=revealSection(target.current)
        }
      }}>
      <DropdownMenuTrigger className={buttonVariants({variant:'outline',size:'lg'})}>
        Sections <ChevronDown aria-hidden="true"/>
      </DropdownMenuTrigger>
      <DropdownMenuContent ref={popup} finalFocus={()=>!target.current && !scrolled.current} align="start" className={styles.sectionMenu}>
        {[...groupBy(sections,section=>dashboardGroups[section])].map(([title,items])=>
          <DropdownMenuGroup key={title}>
            <DropdownMenuLabel className="menu-caption">{title}</DropdownMenuLabel>
            {items.map(section=><DropdownMenuLink key={section} className="menu-item" closeOnClick
              href={'#dashboard-'+section} onClick={event=>{
                if (event.button===0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
                  target.current=document.getElementById('dashboard-'+section)
                }
              }}>
              {dashboardSections[section][0]}
            </DropdownMenuLink>)}
          </DropdownMenuGroup>)}
      </DropdownMenuContent>
    </DropdownMenu>
  </nav>
}
