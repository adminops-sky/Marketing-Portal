'use client'

import { PendingLink } from '@/components/pending-link'
import s from '@/modules/workspace/clients.module.css'
import { crmViews, type CrmPage } from './pages'

// On a phone the row scrolls sideways, and the open page can be one of the last.
const show = (link:HTMLAnchorElement|null)=>link?.scrollIntoView({block:'nearest',inline:'nearest'})

export function PageTabs({wid,label,pages,page}:{wid:string;label:string;pages:readonly CrmPage[];page:CrmPage}) {
  return <nav aria-label={label} className={s.tabs}>{pages.map(id=>
    <PendingLink key={id} ref={id===page ? show : undefined} prefetch={false} scroll={false} href={'/w/'+wid+'/'+crmViews[id].path}
      aria-current={id===page ? 'page' : undefined}>{crmViews[id].label}</PendingLink>)}</nav>
}
