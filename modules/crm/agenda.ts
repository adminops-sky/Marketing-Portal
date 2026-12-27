import { stateLabels } from './filters.ts'
import type { RoutingReview } from './routing-types'
import type { Lead, Reminder } from './journey'

export type AgendaItem = {
  lead:Lead
  task?:Reminder
  review?:string
  label:string
  at:number
  day:string
  late:boolean
}

export const deadlineLabels={attempt:'First attempt',contact:'Successful contact'}

type Due = {attempt:number|null;contact:number|null}
type ScheduleRow = {lead:Lead; due:Due}

// The label and the time always describe the same thing. A lead waiting for a decision has no time of its own.
export function nextAction(lead:Lead,due:Due,now:number,stage?:string):{label?:string;dueAt:number|null} {
  if (lead.review==='pending') return {label:'Qualification review',dueAt:null}
  const inactive=lead.closed || lead.contact?.optOut
  const tasks=(lead.tasks ?? []).toSorted((a,b)=>Date.parse(a.due)-Date.parse(b.due))
  const held=tasks.find(t=>t.state==='held')
  if (held) return {label:'Feedback due',dueAt:Date.parse(held.due)}
  const scheduled=tasks.filter(t=>t.state==='scheduled' && (t.kind==='meeting' || !inactive))
  const ended=scheduled.find(t=>t.kind==='meeting' && Date.parse(t.ends ?? t.due)<=now)
  if (ended) return {label:'Confirm attendance',dueAt:Date.parse(ended.due)}
  const deadline=inactive ? null : due.attempt ?? due.contact
  const next=scheduled[0]
  if (next && (deadline==null || Date.parse(next.due)<=deadline)) {
    return {label:next.kind==='meeting' ? 'Meeting' : 'Follow-up',dueAt:Date.parse(next.due)}
  }
  if (deadline!=null) return {label:due.attempt!=null ? deadlineLabels.attempt : deadlineLabels.contact,dueAt:deadline}
  return {dueAt:null,label:lead.closed ? stateLabels[lead.closed] : lead.pending ? 'Needs approval' : lead.historical ? 'Historical'
    : lead.review==='returned' ? 'Review returned' : stage}
}

// One entry per task, even when several appointments belong to the same inquiry.
// Calendar keys are workspace dates, independent of the browser's time zone.
export function schedule(rows:ScheduleRow[],now:number,timeZone:string,reviews:RoutingReview[]=[]) {
  const date = new Intl.DateTimeFormat('sv-SE',{timeZone})
  const events:AgendaItem[] = []
  const byLead=new Map(reviews.map(review=>[review.lead,review]))
  for (const {lead,due} of rows) {
    const review=byLead.get(lead.id)
    if (review?.due) {
      const at=Date.parse(review.due)
      events.push({lead,review:review.id,label:review.current?'Transfer review':'Assignment review',at,day:date.format(at),late:at<now})
    }
    if (!lead.closed && !lead.contact?.optOut) {
      for (const [label,at] of [[deadlineLabels.attempt,due.attempt],[deadlineLabels.contact,due.contact]] as const) {
        if (at != null) events.push({lead,label,at,day:date.format(at),late:at<now})
      }
    }
    for (const task of lead.tasks ?? []) {
      if (task.state!=='scheduled' && task.state!=='held') continue
      if (task.kind==='followup' && (lead.closed || lead.contact?.optOut)) continue
      const at = Date.parse(task.due)
      const ended = Date.parse(task.ends ?? task.due)<=now
      const label = task.kind==='followup' ? 'Follow-up' : task.state==='held' ? 'Feedback due'
        : ended ? 'Confirm attendance' : 'Meeting'
      events.push({lead,task,label,at,day:date.format(at),late:ended})
    }
  }
  return events.sort((a,b)=>a.at-b.at)
}
