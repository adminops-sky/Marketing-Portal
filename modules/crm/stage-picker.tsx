import { ChevronDown } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import type { Stage } from './journey'
import { byPhase, phases } from './stages'
import s from './sales.module.css'

export function StagePicker({stages,value,name,pick,disabled,flat}:{
  stages:Stage[];value?:string;name?:string;pick:(id:string)=>void;disabled?:boolean
  /** One plain list, for stages that have no phases. */
  flat?:boolean
}) {
  const current=stages.find(stage=>stage.id===value)
  const text=current?.name ?? 'Move to stage'
  return <DropdownMenu>
    <DropdownMenuTrigger className={s.stagePicker} disabled={disabled} aria-label={name ? text+'. Change stage for '+name : text}
      style={current && {'--stage':current.color} as React.CSSProperties}>
      <bdi>{text}</bdi><ChevronDown size={15} aria-hidden/>
    </DropdownMenuTrigger>
    <DropdownMenuContent className={s.stageMenu}>
      {(flat ? [{phase:undefined,stages}] : byPhase(stages)).map(group=><DropdownMenuGroup key={group.phase ?? ''}>
        {group.phase && <DropdownMenuLabel className="menu-caption">{phases[group.phase]}</DropdownMenuLabel>}
        {group.stages.map(stage=><DropdownMenuItem key={stage.id} className="menu-item" disabled={stage.id===value}
          data-selected={stage.id===value || undefined} onClick={()=>pick(stage.id)}>
          <span aria-hidden className="chart-key" style={{background:stage.color}}/><bdi>{stage.name}</bdi>
        </DropdownMenuItem>)}
      </DropdownMenuGroup>)}
    </DropdownMenuContent>
  </DropdownMenu>
}
