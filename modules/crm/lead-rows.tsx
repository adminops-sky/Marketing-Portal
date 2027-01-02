'use client'

import { Person } from '@/modules/workspace/person'
import { Fragment, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import Link from 'next/link'
import { CalendarPlus, Check, Copy, Handshake, Heart, History, Megaphone, MessageCircleOff, Pencil, Phone, PhoneOff, Plus, SlidersHorizontal, Tag } from 'lucide-react'
import { toast } from 'sonner'
import { BulkPick } from '@/components/bulk-actions'
import { Button, buttonVariants } from '@/components/ui/button'
import { PreviewCard, PreviewCardContent, PreviewCardTrigger, type PreviewCardActions } from '@/components/ui/preview-card'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuCheckboxItemIndicator, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { written, type Command, type Config, type Field, type Lead } from './journey'
import { dealStage, sells, sumDeals } from './deal-stages'
import { money } from './report-data'
import { Rating, RatingPicker, TagMenu, TagNames } from './labels'
import { DeleteLead } from './recycle'
import { StagePicker } from './stage-picker'
import { PhoneNumber } from './phone-number'
import { duration } from './risk'
import { RiskBadge } from './risk-badge'
import { OpenWhatsApp, reachable } from './whatsapp'
import s from './sales.module.css'

type LeadRowData = {lead:Lead;dueAt:number|null;label?:string;incomplete:boolean}
const countries:Record<string,string>={'20':'EG','966':'SA','971':'AE','965':'KW','974':'QA','973':'BH','968':'OM','962':'JO','961':'LB'}
const storage='crm-lead-details-v1'

/** A real link to a lead, so it also opens in a new tab. On this page it opens the record over the list. */
export type LeadLink=(id:string,tab?:string)=>ComponentProps<typeof Link>

/** The choice fields a row shows. The Rating field is the lead's own rating, which the row already has. */
function detailFields(config:Config):Field[] {
  return config.fields.filter(field=>field.type==='select' && !field.archived && field.id!=='rating')
}

/** What the lead's open and won deals are worth. */
export const dealValue=({deals}:Lead)=>money(sumDeals(deals?.filter(deal=>deal.stage!=='lost') ?? []))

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
  const items=[['id','ID'],['rating','Rating'],['tags','Tags'],['interest','Interests'],['source','Source'],['created','Created At'],['owner','Assignees'],['deal','Deal value'],
    ...detailFields(config).map(field=>[field.id,field.label])]
  return <DropdownMenu>
    <DropdownMenuTrigger className={buttonVariants({variant:'outline'})}><SlidersHorizontal aria-hidden/>Details</DropdownMenuTrigger>
    <DropdownMenuContent>{items.map(([id,label])=>
      <DropdownMenuCheckboxItem key={id} className="menu-item" checked={!hidden.includes(id)} closeOnClick={false} onCheckedChange={()=>toggle(id)}>
        <span className="menu-item-label">{label}</span><DropdownMenuCheckboxItemIndicator><Check size={15} aria-hidden/></DropdownMenuCheckboxItemIndicator>
      </DropdownMenuCheckboxItem>)}</DropdownMenuContent>
  </DropdownMenu>
}

/** More about the lead, only from what the list already holds. The phone number stays out, because every look at a hidden one is logged. */
function LeadFacts({lead,config,owner,stage,waiting,show,time}:{lead:Lead;config:Config;owner:string;stage:string;waiting?:string;show:(id:string)=>boolean;time:(value:string|number)=>string}) {
  const next=(lead.tasks ?? []).filter(task=>task.state==='scheduled').toSorted((a,b)=>Date.parse(a.due)-Date.parse(b.due))[0]
  const at=(value?:string|null)=>value && time(value)
  const rows:[label:string,value:ReactNode][]=[
    ['Owner',<Fragment key="owner"><bdi>{owner}</bdi>{lead.team && <>, <bdi>{lead.team}</bdi></>}</Fragment>],['Stage',stage],['Waiting because',waiting],
    [next?.kind==='meeting' ? 'Meeting' : 'Follow-up',next && <>{time(next.due)}{next.note && <p dir="auto">{next.note}</p>}</>],
    ['First attempt',at(lead.attempt)],['First contact',at(lead.connected)],['Assigned',at(lead.assigned_at)],
    ['Deals',!!lead.deals?.length && lead.deals.map(deal=><p key={deal.id}><bdi>{deal.name}</bdi>, {[dealStage(deal.stage)?.name ?? deal.stage,money(sumDeals([deal]))].filter(Boolean).join(', ')}</p>)],
    ['Tags',lead.tags?.join(', ')],
    ...config.fields.filter(field=>!field.archived && field.id!=='rating').map((field):[string,ReactNode]=>[field.label,String(written(lead.fields?.[field.id]) ?? '')]),
    // What this person hides in the rows.
    ['Number',!show('id') && lead.number && '#'+lead.number],['Rating',!show('rating') && lead.rating && <Rating value={lead.rating}/>],
    ['Interested in',!show('interest') && lead.contact && lead.interest],['Source',!show('source') && lead.source],['Created',!show('created') && at(lead.received_at)],
  ]
  return <>
    {lead.contact?.optOut && <strong>Do not contact</strong>}
    <dl className={s.leadFacts}>{rows.map(([label,value],index)=>!!value && <div key={index}><dt>{label}</dt><dd dir="auto">{value}</dd></div>)}</dl>
  </>
}

export function LeadRow({row,wid,config,hidden,owner,ownerInitial,time,now,can,open,pick,pickable,assign,remove,link,busy,waiting,label:mark}:{
  row:LeadRowData;wid:string;config:Config;hidden:string[];owner:string;ownerInitial?:string;time:(value:string|number)=>string;now:number
  can:{contact:boolean;whatsapp:boolean;move:boolean;edit:boolean};open:(id:string,tab?:string)=>void;link:ReturnType<LeadLink>;busy?:boolean;pick:(lead:Lead,stage:string)=>void
  /** Keeps room for a checkbox, also on a lead this person cannot change, so the columns line up. */
  pickable:boolean;assign?:()=>void;remove?:boolean
  /** Why the lead waits for an owner. */
  waiting?:string
  /** Rating and tags, for people who may edit this lead. Closed leads keep them too. */
  label?:{tags:string[];create:boolean;save:(command:Command)=>void}
}) {
  const {lead,dueAt,label,incomplete}=row
  const name=lead.contact?.name || lead.source
  const phone=lead.contact?.phone || lead.contact?.hidden
  const country=phone?.startsWith('+') && Object.keys(countries).find(code=>phone.startsWith('+'+code))
  const stages=config.pipelines.find(p=>p.id===lead.pipeline)?.stages ?? []
  const stage=stages.find(item=>item.id===lead.stage)
  const late=dueAt!=null && dueAt<now
  const show=(id:string)=>!hidden.includes(id)
  const more=useRef<HTMLButtonElement>(null)
  const card=useRef<PreviewCardActions>(null)
  const article=useRef<HTMLElement>(null)
  const [tagging,setTagging]=useState(false)
  const [failed,setFailed]=useState<string>()
  // Hidden tags show only while they are changed, so the keyboard goes back to the menu's button.
  const tagList=(open:boolean)=>{ setTagging(open);if (!open && !show('tags')) more.current?.focus() }
  const log=(tab:string)=>()=>open(lead.id,tab)
  const outreach=can.contact && !!phone && !lead.source.startsWith('Demo · ')
  const flags=[incomplete && !lead.closed && 'Missing information',lead.whatsapp_pending_at && !lead.closed && 'WhatsApp outcome missing',
    lead.pending && label!=='Needs review' && 'Needs review'].filter(flag=>typeof flag==='string')
  return <article ref={article} className={s.lead} aria-label={name} aria-busy={busy || undefined}>
    <div className={s.leadMain}>
      {pickable && <span data-pick><BulkPick id={lead.id}/></span>}
      <div className={s.leadTitle}>
        <PreviewCard actionsRef={card}>
          {/* The record opens, so the card and one that is about to open go away. */}
          <PreviewCardTrigger render={<Link {...link}/>} className={s.leadName} onClick={()=>card.current?.close()}>
            <strong className="record-number"><bdi>{name}</bdi></strong>
            {(!lead.contact || !show('interest')) && <small><bdi>{lead.interest}</bdi></small>}
          </PreviewCardTrigger>
          {/* Under the whole row, so its own buttons stay free. */}
          <PreviewCardContent anchor={article}><LeadFacts {...{lead,config,owner,waiting,show,time}} stage={stage?.name ?? lead.stage}/></PreviewCardContent>
        </PreviewCard>
        {show('id') && <button type="button" title="Copy the link to this lead" aria-label={'Copy the link to '+name} onClick={async()=>{
          const url=new URL('/w/'+wid+'/crm/leads',location.origin)
          url.searchParams.set('lead',lead.id)
          await navigator.clipboard.writeText(url.href).then(()=>toast.success('Lead link copied.'),()=>toast.error('Could not copy the link.'))
        }}>#{lead.number ?? lead.id.slice(0,8)}<Copy size={12} aria-hidden/></button>}
      </div>
      {show('owner') && <div className={s.leadWho}><Person id={lead.owner_id} name={owner} initial={ownerInitial} size={16}/>{lead.team && <> · <bdi>{lead.team}</bdi></>}
        {/* One button for both, so the keyboard stays on it after the lead got its first owner. */}
        {assign && <button type="button" className={lead.owner_id ? undefined : buttonVariants({variant:'outline',size:'xs',className:'text-foreground'})}
          aria-label={(lead.owner_id ? 'Change the owner of ' : 'Assign ')+name} onClick={assign}>{lead.owner_id ? <Pencil size={13} aria-hidden/> : 'Assign'}</button>}</div>}
      <div className={s.leadPhone}>{lead.contact && phone ? <>
        {country && <abbr>{countries[country]}</abbr>}<PhoneNumber wid={wid} id={lead.id} contact={lead.contact} name={name} call={outreach}/>
      </> : lead.contact && can.edit ? <button type="button" aria-label={'Add a phone number for '+name} onClick={log('Details')}>Add number</button>
        : <small>{lead.contact ? 'No number' : 'Phone hidden'}</small>}</div>
      <div className={s.leadDue} data-late={late || undefined}>
        <strong>{label}</strong>
        <small>{dueAt!=null ? <><time dateTime={new Date(dueAt).toISOString()}>{time(dueAt)}</time> · {late ? duration(now-dueAt)+' late' : 'in '+duration(dueAt-now)}</>
          : lead.closed ? 'Closed' : lead.review==='pending' || lead.pending ? 'Waiting for a decision' : 'No next action'}</small>
      </div>
      <div className={s.leadActions}>
        {can.contact && !!phone && <>
          <Button size="icon" variant="outline" title="Log a call" aria-label={'Log a call with '+name} onClick={log('Call')}><Phone aria-hidden/></Button>
          <Button size="icon" variant="outline" title="Log a failed call" aria-label={'Log a failed call to '+name} onClick={log('No answer')}><PhoneOff aria-hidden/></Button>
        </>}
        {can.whatsapp && outreach && (reachable(phone) ? <OpenWhatsApp wid={wid} lead={lead} show={log('WhatsApp')} name={name} fail={setFailed}/>
          : <Button size="icon" variant="outline" title="Add a country code to use WhatsApp" aria-label={'Add a country code to use WhatsApp with '+name} onClick={log('Details')}><MessageCircleOff aria-hidden/></Button>)}
        {can.edit && lead.contact && <Button size="icon" variant="outline" title="Schedule a meeting" aria-label={'Schedule a meeting with '+name} onClick={log('Meeting')}><CalendarPlus aria-hidden/></Button>}
        {can.edit && sells(lead,config) && <Button size="icon" variant="outline" title="Deals" aria-label={'Open the deals of '+name} onClick={log('Deals')}><Handshake aria-hidden/></Button>}
        <DropdownMenu>
          <DropdownMenuTrigger ref={more} className={buttonVariants({size:'icon',variant:'outline'})} title="More actions" aria-label={'More actions for '+name}><Plus aria-hidden/></DropdownMenuTrigger>
          <DropdownMenuContent>
            {can.edit && <><DropdownMenuItem className="menu-item" onClick={log('Follow-up')}>Schedule a follow-up</DropdownMenuItem>
              <DropdownMenuItem className="menu-item" onClick={log('Note')}>Add a note</DropdownMenuItem></>}
            {assign && <DropdownMenuItem className="menu-item" onClick={assign}>{lead.owner_id ? 'Change the owner' : 'Assign'}</DropdownMenuItem>}
            {mark && <DropdownMenuItem className="menu-item" onClick={()=>setTagging(true)}>Tags</DropdownMenuItem>}
            <DropdownMenuItem className="menu-item" onClick={log('Details')}>Details</DropdownMenuItem>
            <DropdownMenuItem className="menu-item" onClick={log('Activity')}>Activity</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {remove && <DeleteLead wid={wid} id={lead.id} name={name} interest={lead.interest}/>}
      </div>
      {can.move ? <StagePicker {...{stages,name}} value={lead.stage} pick={id=>pick(lead,id)}/>
        : <span className={s.stagePicker} data-static style={{'--stage':stage?.color} as React.CSSProperties}><bdi>{stage?.name ?? lead.stage}</bdi></span>}
    </div>
    {failed && <p role="alert" className="action-error">{failed}</p>}
    <ul className={s.leadMeta} aria-label={'Details for '+name}>
      {lead.risk && <li><RiskBadge risk={lead.risk} now={now}/></li>}
      {flags.map(flag=><li key={flag} className="badge normal-case">{flag}</li>)}
      {show('rating') && (mark || lead.rating) && <li><RatingPicker value={lead.rating} name={name} pick={mark && (rating=>mark.save({kind:'rating',id:lead.id,rating}))}/></li>}
      {(show('tags') || tagging) && (mark || !!lead.tags?.length) && <li>{mark
        ? <TagMenu control={[tagging,tagList]} className={s.tags} tags={mark.tags} create={mark.create} value={lead.tags ?? []} title={'Tags for '+name} label={(lead.tags?.join(', ') || 'No tags')+'. Change the tags of '+name}
          save={change=>mark.save({kind:'tags',id:lead.id,...change})}>{lead.tags?.length ? <TagNames tags={lead.tags}/> : <><Tag size={13} aria-hidden/>Add tags</>}</TagMenu>
        : <span className={s.tags}><TagNames tags={lead.tags!}/></span>}</li>}
      {show('interest') && lead.contact && <li><Heart size={13} aria-hidden/><bdi>{lead.interest}</bdi></li>}
      {show('source') && <li><Megaphone size={13} aria-hidden/><bdi>{lead.source}</bdi></li>}
      {show('created') && <li>Created <time dateTime={lead.received_at}>{time(lead.received_at)}</time></li>}
      {detailFields(config).filter(field=>show(field.id) && lead.fields?.[field.id]).map(field=>
        <li key={field.id}><span>{field.label}</span> <strong>{String(lead.fields![field.id])}</strong></li>)}
      {show('deal') && dealValue(lead) && <li><Handshake size={13} aria-hidden/><strong>{dealValue(lead)}</strong></li>}
      <li><button type="button" title="Activity" aria-label={'Activity of '+name} onClick={log('Activity')}><History size={15} aria-hidden/></button></li>
    </ul>
  </article>
}
