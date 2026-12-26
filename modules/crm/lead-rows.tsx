'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { CalendarPlus, Check, Copy, ExternalLink, Handshake, Heart, History, Megaphone, Pencil, Phone, PhoneOff, Plus, SlidersHorizontal, UserRound } from 'lucide-react'
import { toast } from 'sonner'
import { Button, buttonVariants } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuCheckboxItemIndicator, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import type { Config, Field, Lead } from './journey'
import { StagePicker } from './stage-picker'
import { OpenWhatsApp } from './whatsapp'
import s from './sales.module.css'

export type LeadRowData = {lead:Lead;dueAt:number|null;label?:string;incomplete:boolean}
const countries:Record<string,string>={'20':'EG','966':'SA','971':'AE','965':'KW','974':'QA','973':'BH','968':'OM','962':'JO','961':'LB'}
const storage='crm-lead-details-v1'

function detailFields(config:Config):Field[] {
  return config.fields.filter(field=>field.type==='select' && !field.archived)
}

// Each person chooses which details their lead rows show. The choice stays in this browser.
export function useLeadDetails() {
  const [hidden,setHidden]=useState<string[]>([])
  useEffect(()=>{
    try {
      const stored:unknown=JSON.parse(localStorage.getItem(storage) ?? '[]')
      // eslint-disable-next-line react-hooks/set-state-in-effect -- The server cannot read this browser's choice.
      if (Array.isArray(stored)) setHidden(stored.filter(id=>typeof id==='string'))
    } catch { /* Private browsing: show every detail. */ }
  },[])
  function toggle(id:string) {
    const next=hidden.includes(id) ? hidden.filter(item=>item!==id) : [...hidden,id]
    setHidden(next)
    try { localStorage.setItem(storage,JSON.stringify(next)) } catch { /* The choice lasts for this visit. */ }
  }
  return {hidden,toggle}
}

export function DetailsMenu({config,hidden,toggle}:{config:Config;hidden:string[];toggle:(id:string)=>void}) {
  const items=[['id','Lead ID'],['interest','Interest'],['source','Source'],['created','Created'],['owner','Owner'],
    ...detailFields(config).map(field=>[field.id,field.label])]
  return <DropdownMenu>
    <DropdownMenuTrigger className={buttonVariants({variant:'outline'})}><SlidersHorizontal aria-hidden/>Details</DropdownMenuTrigger>
    <DropdownMenuContent>{items.map(([id,label])=>
      <DropdownMenuCheckboxItem key={id} className="menu-item" checked={!hidden.includes(id)} closeOnClick={false} onCheckedChange={()=>toggle(id)}>
        <span className="menu-item-label">{label}</span><DropdownMenuCheckboxItemIndicator><Check size={15} aria-hidden/></DropdownMenuCheckboxItemIndicator>
      </DropdownMenuCheckboxItem>)}</DropdownMenuContent>
  </DropdownMenu>
}

export function LeadRow({row,wid,config,hidden,owner,time,now,can,open,pick,assign,selected,select,children}:{
  row:LeadRowData;wid:string;config:Config;hidden:string[];owner:string;time:(value:string|number)=>string;now:number
  can:{contact:boolean;whatsapp:boolean;move:boolean;edit:boolean};open:(id:string,tab?:string)=>void;pick:(lead:Lead,stage:string)=>void
  assign?:()=>void;selected?:boolean;select?:(on:boolean)=>void;children?:ReactNode
}) {
  const {lead,dueAt,label,incomplete}=row
  const name=lead.contact?.name || lead.source
  const phone=lead.contact?.phone
  const country=phone?.startsWith('+') && Object.keys(countries).find(code=>phone.startsWith('+'+code))
  const stages=config.pipelines.find(p=>p.id===lead.pipeline)?.stages ?? []
  const stage=stages.find(item=>item.id===lead.stage)
  const late=dueAt!=null && dueAt<now
  const show=(id:string)=>!hidden.includes(id)
  const log=(tab:string)=>()=>open(lead.id,tab)
  const outreach=can.contact && !!phone && !lead.source.startsWith('Demo · ')
  return <article className={s.lead} aria-label={name} data-selected={selected || undefined}>
    <div className={s.leadMain} data-select={select ? '' : undefined}>
      {select && <input type="checkbox" checked={selected} aria-label={'Select '+name} onChange={event=>select(event.target.checked)}/>}
      <button type="button" className={s.leadName} onClick={()=>open(lead.id)}>
        <strong><bdi>{name}</bdi><ExternalLink size={14} aria-hidden/></strong>
        {(!lead.contact || !show('interest')) && <small><bdi>{lead.interest}</bdi></small>}
      </button>
      <div className={s.leadPhone}>{phone ? <>
        {country && <abbr>{countries[country]}</abbr>}<bdi dir="ltr">{phone}</bdi>
        {outreach && <a href={'tel:'+phone} aria-label={'Call '+name}><Phone size={15} aria-hidden/></a>}
      </> : <span>Phone hidden</span>}</div>
      <div className={s.leadDue} data-late={late || undefined}>
        <span>{late ? 'Overdue' : dueAt ? 'Next' : 'Status'} · {label}</span>
        <small>{dueAt ? time(dueAt) : lead.closed ? 'Closed' : lead.review==='pending' || lead.pending ? 'Waiting for a decision' : 'No next action'}{incomplete && !lead.closed && ' · Missing information'}
          {lead.whatsapp_pending_at && !lead.closed && ' · WhatsApp outcome missing'}{lead.pending && label!=='Needs approval' && ' · Needs approval'}</small>
      </div>
      <div className={s.leadActions}>
        {can.contact && <>
          <Button size="icon" variant="outline" title="Log a call" aria-label={'Log a call with '+name} onClick={log('Call')}><Phone aria-hidden/></Button>
          <Button size="icon" variant="outline" title="Log a failed call" aria-label={'Log a failed call to '+name} onClick={log('No answer')}><PhoneOff aria-hidden/></Button>
        </>}
        {can.whatsapp && outreach && <OpenWhatsApp wid={wid} lead={lead} show={log('WhatsApp')} name={name}/>}
        {can.edit && lead.contact && <Button size="icon" variant="outline" title="Schedule a meeting" aria-label={'Schedule a meeting with '+name} onClick={log('Meeting')}><CalendarPlus aria-hidden/></Button>}
        {can.edit && <Button size="icon" variant="outline" title="Deal" aria-label={'Open the deal for '+name} onClick={log('Deal')}><Handshake aria-hidden/></Button>}
        <DropdownMenu>
          <DropdownMenuTrigger className={buttonVariants({size:'icon',variant:'ghost'})} aria-label={'More actions for '+name}><Plus aria-hidden/></DropdownMenuTrigger>
          <DropdownMenuContent>
            {can.edit && <><DropdownMenuItem className="menu-item" onClick={log('Follow-up')}>Schedule a follow-up</DropdownMenuItem>
              <DropdownMenuItem className="menu-item" onClick={log('Note')}>Add a note</DropdownMenuItem></>}
            <DropdownMenuItem className="menu-item" onClick={log('Profile')}>Profile</DropdownMenuItem>
            <DropdownMenuItem className="menu-item" onClick={log('Timeline')}>Timeline</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {can.move ? <StagePicker {...{stages,name}} value={lead.stage} pick={id=>pick(lead,id)}/>
        : <span className={s.stagePicker} data-static style={{'--stage':stage?.color} as React.CSSProperties}><bdi>{stage?.name ?? lead.stage}</bdi></span>}
    </div>
    <ul className={s.leadMeta} aria-label={'Details for '+name}>
      {show('id') && <li><button type="button" title="Copy the link to this lead" aria-label={'Copy the link to '+name} onClick={async()=>{
        const url=new URL('/w/'+wid+'/crm/leads',location.origin)
        url.searchParams.set('lead',lead.id)
        await navigator.clipboard.writeText(url.href).then(()=>toast.success('Lead link copied.'),()=>toast.error('Could not copy the link.'))
      }}>#{lead.id.slice(0,8)}<Copy size={12} aria-hidden/></button></li>}
      {show('interest') && lead.contact && <li><Heart size={13} aria-hidden/><bdi>{lead.interest}</bdi></li>}
      {show('source') && <li><Megaphone size={13} aria-hidden/><bdi>{lead.source}</bdi></li>}
      {show('created') && <li><time dateTime={lead.received_at}>{time(lead.received_at)}</time></li>}
      <li><button type="button" onClick={log('Timeline')}><History size={13} aria-hidden/>Timeline</button></li>
      {show('owner') && <li><UserRound size={13} aria-hidden/><span><bdi>{owner}</bdi>{lead.team && <> · <bdi>{lead.team}</bdi></>}</span>
        {assign && <button type="button" aria-label={'Change the owner of '+name} onClick={assign}><Pencil size={13} aria-hidden/></button>}</li>}
      {detailFields(config).filter(field=>show(field.id) && lead.fields?.[field.id]).map(field=>
        <li key={field.id}><span>{field.label}</span> <strong>{String(lead.fields![field.id])}</strong></li>)}
      {children}
    </ul>
  </article>
}
