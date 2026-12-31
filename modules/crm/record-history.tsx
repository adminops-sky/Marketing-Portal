import type { ReactNode } from 'react'
import { ArrowRightLeft, Bell, CalendarDays, CircleDot, FileText, Handshake, MessageCircle, Pencil, Phone, StickyNote, Tag, UserRound, type LucideIcon } from 'lucide-react'
import { Timeline, type TimelineItem } from '@/modules/workspace/timeline'
import { ratingLabels } from './filters'
import { FoundPage, isFoundPage } from './found-page'
import { displayTime, written, type Desk, type Lead, type LeadSource } from './journey'
import { clientChange } from './log'
import { whatsappResults } from './whatsapp'
import r from './record.module.css'

type Event=NonNullable<Lead['timeline']>[number]
const kinds:Record<string,[string,LucideIcon]>={
  call:['Call',Phone],whatsapp:['WhatsApp',MessageCircle],note:['Note',StickyNote],
  followup:['Follow-up planned',Bell],'followup done':['Follow-up completed',Bell],'followup cancelled':['Follow-up cancelled',Bell],'followup scheduled':['Follow-up moved',Bell],
  meeting:['Meeting booked',CalendarDays],'meeting held':['Meeting attended',CalendarDays],'meeting no-show':['Nobody came to the meeting',CalendarDays],
  'meeting done':['Meeting feedback',CalendarDays],'meeting cancelled':['Meeting cancelled',CalendarDays],'meeting rescheduled':['Meeting moved',CalendarDays],
  'meeting followup':['After the meeting',CalendarDays],
  attempt:['First attempt',Phone],connected:['First contact',Phone],
  move:['Stage changed',ArrowRightLeft],pipeline:['Pipeline changed',ArrowRightLeft],'review requested':['Qualification sent for review',CircleDot],
  qualified:['Qualified',CircleDot],return:['Qualification returned',CircleDot],accept:['Handoff accepted',CircleDot],
  deal:['Deal updated',Handshake],won:['Deal won',Handshake],lost:['Closed as lost',Handshake],converted:['Became a customer',Handshake],convert:['Became a customer',Handshake],
  create:['Lead added',UserRound],import:['Lead imported',UserRound],intake:['Lead received',UserRound],'linked inquiry':['Another inquiry arrived',UserRound],
  assigned:['Assigned',UserRound],transfer:['Owner changed',UserRound],'transfer declined':['Transfer declined',UserRound],
  'transfer approved':['Transfer approved',UserRound],'assignment approved':['Assignment approved',UserRound],
  profile:['Details changed',Pencil],interest:['Interest changed',Pencil],rating:['Rating changed',Tag],tags:['Tags changed',Tag],
  'file added':['File added',FileText],'file removed':['File removed',FileText],
}
// Changes to the record itself. Everything else is work with the customer and shows under Activity.
const changes=new Set(['pipeline','create','import','intake','linked inquiry','assigned','transfer','transfer declined','transfer approved','assignment approved',
  'profile','interest','rating','tags','file added','file removed'])

const labels:Record<string,string>={reason:'Reason',next:'Next step',ends:'Ends',previousEnd:'Previous end',callback:'Callback',place:'Place',attendees:'Invited',
  attended:'Attended',mode:'Format',organizer:'Organizer',value:'Value',currency:'Currency',expected:'Expected close',actual:'Closed',previous:'Before',owner:'Owner',team:'Team',
  added:'Added',removed:'Removed',pipeline:'Pipeline',source:'Source',campaign:'Campaign',form:'Form',ad:'Ad',interest:'Interest',rating:'Rating',method:'Method',submittedBy:'Sent by',
  decision:'Decision',due:'Next follow-up',verifiedAt:'Verified',followup:'Follow-up'}
const quiet=new Set(['deal','created','automated','verified','task','outcome','note','stage','from','completed','feedback','name','workflow','run','historical','account','reference','channel','client'])
const times=new Set(['due','ends','previousEnd','callback','verifiedAt','actual'])
const people=new Set(['owner','organizer','submittedBy'])

function Detail({event:{kind,event,fields},desk}:{event:Event;desk:Desk}) {
  const {note,stage,from,completed,feedback,name,client}=event
  const person=(id:unknown)=>desk.staff.find(member=>member.id===id)?.name ?? 'Staff member'
  const owners=kind==='transfer' || kind.startsWith('transfer ') || kind==='assignment approved'
  const shown=(key:string,value:unknown):ReactNode=>times.has(key) || (key==='previous' && kind==='meeting rescheduled') ? displayTime(String(value),desk.zone)
    : people.has(key) || (key==='previous' && owners) ? person(value)
    : key==='pipeline' || (key==='previous' && kind==='pipeline') ? desk.config.pipelines.find(({id})=>id===value)?.name ?? 'Removed pipeline'
    : kind==='rating' ? ratingLabels[String(value)] ?? String(value)
    : key==='value' ? Number(value).toLocaleString('en-GB')
    : typeof value==='object' ? JSON.stringify(value) : String(value)
  const lines=Object.entries(event).filter(([key,value])=>!quiet.has(key) && value!=null && value!=='' && !(key==='followup' && value!=='No further action'))
  return <>
    {!!note && <p className={r.note} dir="auto">{String(note)}</p>}
    {!!name && <p><bdi>{String(name)}</bdi></p>}
    {client!=null && <p><bdi>{clientChange(client)}</bdi></p>}
    {!!stage && <p>{from ? <><bdi>{String(from)}</bdi> to </> : 'Stage: '}<strong><bdi>{String(stage)}</bdi></strong></p>}
    {lines.map(([key,value])=><p key={key}>{kind==='meeting' && key==='due' ? 'Starts' : kind.startsWith('followup ') && key==='due' ? 'Due' : labels[key] ?? key}: <bdi>{shown(key,value)}</bdi></p>)}
    {!!completed && <p>{completed===1 ? 'Completed 1 follow-up' : `Completed ${completed} follow-ups`}</p>}
    {!!feedback && typeof feedback==='object' && Object.entries(feedback).map(([question,answer])=><p key={question}>{question}: <bdi>{String(answer || 'No answer')}</bdi></p>)}
    {Object.entries(fields ?? {}).map(([key,value])=><p key={key}>{desk.config.fields.find(field=>field.id===key)?.label ?? 'Field'}: <bdi>{String(written(value) ?? 'Empty')}</bdi></p>)}
  </>
}

/** The lead's events, either the work with the customer or the changes to the record. */
export function LeadTimeline({lead,desk,wid,only}:{lead:Lead;desk:Desk;wid:string;only:'activity'|'changes'}) {
  if (!lead.timeline) return <p className={r.quietText}>Your role does not show the history of a lead.</p>
  const items=lead.timeline.flatMap((entry,index):TimelineItem[]=>{
    // What the customer wrote in the form belongs in front of whoever calls, so it is under Activity too.
    const answers=only==='activity' && (entry.kind==='intake' || entry.kind==='linked inquiry') && (entry.event?.note || Object.keys(entry.fields ?? {}).length>0)
    if (changes.has(entry.kind)!==(only==='changes') && !answers) return []
    const [title,icon]=entry.kind==='deal' && entry.event?.created ? ['Deal added',Handshake] as const : kinds[entry.kind] ?? [entry.kind[0].toUpperCase()+entry.kind.slice(1),CircleDot]
    const {outcome,verified,automated}=entry.event ?? {}
    const result=outcome && (entry.kind==='whatsapp' && whatsappResults.find(option=>option.value===outcome)?.label || String(outcome))
    return [{id:String(index),at:entry.at,icon,title:result ? title+': '+result : title,
      by:[entry.author===wid ? 'CRM' : entry.author,verified ? 'verified by WhatsApp' : automated && 'automatic',entry.related && 'from another inquiry'].filter(Boolean).join(', '),
      children:<Detail event={{...entry,event:entry.event ?? {}}} desk={desk}/>}]
  })
  return <Timeline items={items} zone={desk.zone} empty={only==='changes' ? 'No changes yet.' : 'Nothing logged yet. The first call, message or note appears here.'}/>
}

export function LeadHistory({lead,desk,wid}:{lead:Lead;desk:Desk;wid:string}) {
  const time=(value:string)=>displayTime(value,desk.zone)
  // Leads from before sources were recorded know only the first one.
  const sources:LeadSource[]=lead.sources?.length ? lead.sources : [{source:lead.source,campaign:null,form:null,page:null,ad:null,ad_group:null,at:lead.received_at,by:null}]
  return <>
    {lead.owners && <section className={r.section}><h3>Owners</h3>
      {lead.owners.length ? <ol className={r.rows}>{lead.owners.map(owner=><li key={owner.from}>
        <p><strong><bdi>{owner.name}</bdi></strong>{!owner.until && <span className="badge badge-green normal-case!">Owner now</span>}</p>
        <p>{time(owner.from)} to {owner.until ? time(owner.until) : 'now'}</p>
        <small>Given by <bdi>{owner.by ?? 'the CRM'}</bdi>{owner.reason && <>: <bdi>{owner.reason}</bdi></>}</small>
      </li>)}</ol> : <p className={r.quietText}>This lead never had an owner.</p>}</section>}
    <section className={r.section}><h3>Where it came from</h3>
      <ol className={r.rows}>{sources.map((source,index)=><li key={index}>
        <p><strong><bdi>{source.source}</bdi></strong></p>
        <dl>{([['Campaign',source.campaign],['Form',source.form],['Ad set',source.ad_group],['Ad',source.ad],['Page',source.page]] as const).map(([label,value])=>value &&
          <div key={label}><dt>{label}</dt><dd>{label==='Page' && isFoundPage(source) ? <FoundPage page={value}/> : <bdi>{value}</bdi>}</dd></div>)}</dl>
        <small>{time(source.at)}{source.by && <>, added by <bdi>{source.by}</bdi></>}</small>
      </li>)}</ol></section>
    <section className={r.section}><h3>Changes</h3><LeadTimeline {...{lead,desk,wid}} only="changes"/></section>
  </>
}
