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

type ScheduleRow = {lead:Lead; due:{attempt:number|null;contact:number|null}}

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
      for (const [label,at] of [['First attempt',due.attempt],['Successful contact',due.contact]] as const) {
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
