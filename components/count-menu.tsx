import Link from 'next/link'
import type { ComponentType, ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuLink, DropdownMenuTrigger } from './ui/dropdown-menu'
import s from './count-menu.module.css'

const count=new Intl.NumberFormat('en-GB')
export type CountChoice={id:string;label:ReactNode;count:number;href:string;color?:string}

/** One filter with the number of records behind every choice. */
export function CountMenu({label,value,groups,linkComponent:ChoiceLink=Link}:{
  label:string;value?:string;groups:{label?:string;choices:CountChoice[]}[]
  /** Replaces the plain link where a page has to keep the choices of its other sections. */
  linkComponent?:ComponentType<{href:string;prefetch?:false;scroll?:boolean}>
}) {
  const all=groups.flatMap(group=>group.choices)
  const current=all.find(choice=>choice.id===value) ?? all[0]
  return <DropdownMenu>
    <DropdownMenuTrigger className={'filter-trigger '+s.trigger} data-active={current!==all[0] || undefined}>
      <span>{label}</span><bdi className="filter-value">{current.label}</bdi><strong>{count.format(current.count)}</strong><ChevronDown size={16} aria-hidden/>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" className={s.menu}>
      {groups.map((group,index)=><DropdownMenuGroup key={group.label ?? index}>
        {group.label && <DropdownMenuLabel className="menu-caption">{group.label}</DropdownMenuLabel>}
        {group.choices.map(choice=><DropdownMenuLink key={choice.id} className="menu-item" closeOnClick aria-current={choice===current ? 'page' : undefined}
          data-empty={!choice.count || undefined} render={<ChoiceLink prefetch={false} scroll={false} href={choice.href}/>}>
          {choice.color && <span aria-hidden className="chart-key" style={{background:choice.color}}/>}
          <bdi className="menu-item-label">{choice.label}</bdi><strong>{count.format(choice.count)}</strong>
        </DropdownMenuLink>)}
      </DropdownMenuGroup>)}
    </DropdownMenuContent>
  </DropdownMenu>
}
