import type { Stage } from './journey'

// Same list as private.crm_lead_stages, taken from the sales team's 8X setup.
const of=(phase:Phase,color:string)=>(id:string,name:string):Stage=>({id,name,phase,color})
export type Phase = 'new'|'contacted'|'working'|'qualified'|'unqualified'
export const phases:Record<Phase,string> = {
  new:'New', contacted:'Contacted', working:'Working', qualified:'Qualified', unqualified:'Unqualified',
}
const fresh=of('new','#667085'), contacted=of('contacted','#175cd3'), working=of('working','#b54708')
const qualified=of('qualified','#067647'), unqualified=of('unqualified','#98a2b3')
export const leadStages:Stage[] = [
  fresh('new','Fresh Lead'), fresh('cold-call','Cold Call'), working('working','Follow Up'),
  contacted('no-answer','No Answer'), contacted('re-call','Re-Call'), qualified('qualified','Interested'),
  qualified('after-meeting','Follow-up After Meeting'), unqualified('not-interested','Not Interested'),
  qualified('meeting','Scheduled Meeting'), qualified('reservation','Reservation'), qualified('won','Done deal'),
  unqualified('low-budget','Low Budget'), contacted('switched-off','Switched off'), working('re-sale','Re-Sale'),
  unqualified('already-purchased','Already purchased'), unqualified('fake','Fake Leads'),
  qualified('physical-meeting','Physical Meeting Done'), qualified('online-meeting','Online Meeting Done'),
  contacted('old','Old Leads'), unqualified('trash','Trash'), unqualified('qualified-lost','Qualified Lost'),
]
export const phaseColors = Object.fromEntries(leadStages.map(stage=>[stage.phase,stage.color])) as Record<Phase,string>

export function phaseOf(stage:Stage):Phase {
  return stage.phase ?? (stage.id==='new' ? 'new' : ['qualified','won'].includes(stage.id) ? 'qualified' : 'working')
}
export function byPhase<T extends Stage>(stages:T[]) {
  return (Object.keys(phases) as Phase[]).map(phase=>({phase,stages:stages.filter(stage=>phaseOf(stage)===phase)}))
    .filter(group=>group.stages.length>0)
}

// Where a logged call usually takes the lead. The agent can choose another stage before saving.
export const outcomeStages:Record<string,string> = {
  'No answer':'no-answer', Interested:'qualified', 'Not interested':'not-interested', 'Meeting scheduled':'meeting',
}
