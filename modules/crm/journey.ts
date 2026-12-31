import { dayText } from '../../lib/portal-time.ts'
import type { ClientChoice } from '../workspace/client-data'
import type { TaskState } from '../workspace/contracts'
import type { Deal, DealRow, DealTotal } from './deal-stages'
import type { Filter, View } from './filters'
import type { Risk, RiskLimits } from './risk'
import { phaseOf, type Phase } from './stages.ts'

export type Field = {
  id:string; section:string; label:string; type:'text'|'number'|'date'|'checkbox'|'select'|'multi'
  target:'contact'|'lead'; required?:boolean; choices?:string[]; archived?:boolean; readonly?:boolean
  when?:{field:string; equals:string}; read?:string[]; write?:string[]
}
export type Method = 'manual'|'criteria'|'review'|'ai'
export type Stage = {id:string; name:string; color:string; phase?:Phase; required?:string[]}
export type Pipeline = {
  id:string; name:string; goal:'sale'|'handoff'|'both'; stages:Stage[]
  method?:Method; matches?:string[]
  criteria?:{field:string; op:'eq'|'gte'|'lte'; value:string}[]
}
export type FeedbackField = {id:string;label:string;required:boolean;choices?:string[]}
export type Config = {
  revision:string; fields:Field[]; pipelines:Pipeline[]
  selection:'automatic'|'manual'|'default'; method:Method
  conversion:'won'|'manual'|'stage'; conversionPipeline?:string; conversionStage?:string
  outcomes:Record<string, ('note'|'reason'|'due'|'next')[]>
  feedback:string[]; feedbackFields?:FeedbackField[]; attemptMinutes:number; contactMinutes:number; risk:RiskLimits
}
export function feedbackFields(config:Config):FeedbackField[] {
  return config.feedbackFields ?? config.feedback.map(label=>({id:label,label,required:true}))
}
export type Answers = Record<string,string | number | boolean | string[] | null>
export const written=(value:Answers[string]|undefined)=>value===true ? 'Yes' : value===false ? 'No' : Array.isArray(value) ? value.join(', ') : value
export type Reminder = {
  id:string;kind:'meeting'|'followup';due:string;ends?:string;note?:string;state:string;feedback?:Record<string,string>
  appointment?:{
    organizer?:string;attendees?:string;mode?:'online'|'in-person';place?:string;attended?:string;reason?:string
    draft?:Record<string,string>;fields?:FeedbackField[];followup?:string
  }
}
/** Only the open record has these. */
export type LeadFile = {id:string;name:string;bytes:number;at:string;by:string;mine:boolean|null}
type LeadOwner = {name:string;from:string;until:string|null;by:string|null;reason:string|null}
export type LeadSource = {source:string;campaign:string|null;form:string|null;page:string|null;ad:string|null;ad_group:string|null;at:string;by:string|null}
/** A task about the lead. Not one of `tasks`, which are its follow-ups and meetings. */
export type LinkedTask = {id:string;title:string;status:TaskState;due_on:string|null;due_time:string|null;person:string}
export type Lead = {
  /** The tasks about this lead that this person may open, open ones first. Null when they did not load, and missing without the section Tasks. */
  linked?:LinkedTask[]|null
  version?:number; files?:LeadFile[]; owners?:LeadOwner[]; sources?:LeadSource[]; client?:{id:string;name:string}|null
  id:string; number?:number; rating?:string|null; tags?:string[]; source:string; interest:string; legacy?:boolean; owner_id:string|null; team:string; pending:boolean; released:boolean
  pipeline:string; stage:string; person?:string; customerSince?:string; convertedBy?:string
  /** `hidden` stands in for `phone` when someone else owns the lead. */
  contact?:{name:string;phone?:string;hidden?:string;optOut:boolean}; fields?:Answers
  whatsapp_pending_at?:string|null
  /** Null for a low risk, and for leads nobody has to follow. */
  risk?:Risk|null
  attempt_due?:string; contact_due?:string; historical?:boolean; assigned_at:string|null; received_at:string; attempt?:string; connected?:string; review?:string; submitted_by?:string
  qualified_at?:string; handoff_at?:string; closed?:string; lost_reason?:string|null
  /** Null for someone who may not see money on this lead. */
  deals?:Deal[]|null
  tasks:Reminder[]; timeline?:{at:string;author:string;kind:string;related:boolean;event:Record<string,unknown>;fields?:Answers}[]
}
export type Desk = {
  listing:{
    total:number;page:number;size:number;order:string[];teams:string[];sources:string[];interests?:string[];tags?:string[];asOf:string
    risks:Record<string,Risk>
    /** Today of a role that sees a team: what waits for each person. */
    people:{id:string;contact:number;late:number;high:number}[]|null
    views:Record<View,number>;stages:{pipeline:string;stage:string;count:number}[]
    /** Only on the deals page. The totals leave out the chosen stage and status, and hold no amounts for someone who may not see the money of several people together. */
    deals:{rows:DealRow[];totals:DealTotal[]}|null
    filter:Filter;saved:{id:string;name:string;filter:Filter}[]
  }
  zone?:string
  whatsapp?:{mode:'manual'|'required'|'automatic';sent:boolean;reply:boolean}
  config:Config; staff:{id:string;name:string;teams:string[]}[];roles:{code:string;name:string}[]
  leads:Lead[]
  /** The clients this person can open, ended ones too. */
  clients?:ClientChoice[]
  /** May create a client, also from a won deal. */
  addClient?:boolean
  /** May add a task, at least for themselves. */
  addTask?:boolean
}
// The database says this when someone saved the lead after this person opened it.
export const leadChanged='This lead changed after you opened it, so nothing was saved. Load the latest version and save again. What you typed stays here.'

export type Command = {kind:string;id?:string;[key:string]:unknown}
export type Save = (command:Command,done?:(id?:string)=>void)=>void

export function applicable(field:Field, answers:Answers) {
  if (field.archived) return false
  if (!field.when) return true
  const value = answers[field.when.field]
  return Array.isArray(value) ? value.includes(field.when.equals) : String(value ?? '') === field.when.equals
}

export function missing(lead:Lead,config:Config,stage='qualified') {
  const required = config.pipelines.find(p=>p.id===lead.pipeline)?.stages.find(s=>s.id===stage)?.required ?? []
  return config.fields.filter(f=>applicable(f,lead.fields ?? {}) && ((stage==='qualified' && f.required) || required.includes(f.id))
    && !String(lead.fields?.[f.id] ?? '').trim())
}

export function missingByStage(lead:Lead,config:Config) {
  const pipeline=config.pipelines.find(p=>p.id===lead.pipeline)
  return (pipeline?.stages ?? []).flatMap(stage=>{
    const fields=missing(lead,config,stage.id)
    return fields.length ? [{stage,fields}] : []
  })
}

export function editable(lead:Lead,user:string,permissions:readonly string[]) {
  return !lead.legacy && permissions.includes('edit') && (lead.owner_id===user || permissions.includes('edit_team'))
}

// Deals already won or handed off keep their stage. A lost lead can be reopened by moving it.
export function movable(lead:Lead,user:string,permissions:readonly string[]) {
  return (!lead.closed || lead.closed==='lost') && (!lead.pending || !!lead.owner_id) && lead.review!=='pending' &&
    editable(lead,user,permissions)
}

// The record tab that holds what a move still needs, or nothing when the lead can move now.
export function moveBlock(lead:Lead,config:Config,id:string) {
  const pipeline=config.pipelines.find(p=>p.id===lead.pipeline)
  const stage=pipeline?.stages.find(s=>s.id===id)
  if (!pipeline || !stage) return
  if (id==='won') return pipeline.goal==='handoff' ? 'Review' : 'Deals'
  const qualifying=phaseOf(stage)==='qualified' && !lead.qualified_at
  if (missing(lead,config,id).length || (qualifying && missing(lead,config).length)) return 'Details'
  if (qualifying && (pipeline.method ?? config.method)==='ai') return 'Review'
}

export function deadlines(lead:Lead,config:Config) {
  // Without a number nobody can call. Someone who may not see contacts gets none, so that says nothing.
  const unreachable=lead.contact && !lead.contact.phone && !lead.contact.hidden
  if (lead.historical || unreachable || !lead.owner_id || !lead.assigned_at) return {attempt:null,contact:null}
  const start=Date.parse(lead.assigned_at)
  return {
    // An answer of the customer ends the wait for a first call too.
    attempt:lead.attempt || lead.connected ? null : lead.attempt_due ? Date.parse(lead.attempt_due) : start+60000*config.attemptMinutes,
    contact:lead.connected ? null : lead.contact_due ? Date.parse(lead.contact_due) : start+60000*config.contactMinutes,
  }
}
export function displayTime(value:string|number,timeZone='Africa/Cairo') {
  return dayText(value,timeZone,{year:false,time:true})
}
