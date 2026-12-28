import type { Config, Lead, Stage } from './journey'

export type Deal = {
  id:string; name:string; stage:string; amount:number|null; currency:string|null; expected:string|null
  closed_at:string|null; reason:string|null; closed_by?:string|null
  /** The client that was made from this won deal. */
  client?:string|null
}
/** A deal on the deals page, with the lead it belongs to. */
export type DealRow = Deal & {lead:string}
export type DealTotal = {stage:string; currency:string|null; count:number; amount:number|null}

// The same list as private.crm_deal_stages. The last two end a deal.
export const dealStages:Stage[] = [
  {id:'new',name:'New',color:'#667085'},{id:'analysis',name:'Needs Analysis',color:'#175cd3'},{id:'proposal',name:'Proposal Creation',color:'#6941c6'},
  {id:'presentation',name:'Proposal Presentation',color:'#b54708'},{id:'negotiation',name:'Negotiation',color:'#c4320a'},
  {id:'won',name:'Closed Won',color:'#067647'},{id:'lost',name:'Closed Lost',color:'#98a2b3'},
]
export const dealStage=(id:string)=>dealStages.find(stage=>stage.id===id)
export const openStages=dealStages.filter(stage=>stage.id!=='won' && stage.id!=='lost')
export const isOpen=(deal:Pick<Deal,'stage'>)=>openStages.some(stage=>stage.id===deal.stage)

export const lossReasons=['Opted our rival','Price is too high','Junk Lead','Not interested','No requirement','Need only in future',
  'Product not satisfying','No proper follow-up','Appointment missed']

/** The currencies a deal or a target can use. Amounts are never converted. */
export const currencies=['EGP','SAR','AED','KWD','QAR','BHD','OMR','JOD','USD','EUR','GBP'].map(value=>({value,label:value}))

/** Amounts added up for each currency, in the order they first appear. */
export function sumDeals(deals:readonly {amount:number|null;currency:string|null}[]) {
  const sums=new Map<string,number>()
  for (const {amount,currency} of deals) if (amount!=null && currency) sums.set(currency,(sums.get(currency) ?? 0)+amount)
  return [...sums].map(([currency,amount])=>({currency,amount}))
}

const handsOff=(lead:Pick<Lead,'pipeline'>,config:Pick<Config,'pipelines'>)=>config.pipelines.find(p=>p.id===lead.pipeline)?.goal==='handoff'

/** Won deals stay as they are. The other deals of a won lead can still change, those of a lost or handed off lead cannot. */
export const dealChanges=(lead:Pick<Lead,'closed'|'pending'|'owner_id'|'pipeline'>,config:Pick<Config,'pipelines'>)=>(!lead.closed || lead.closed==='won')
  && !(lead.pending && !lead.owner_id) && !handsOff(lead,config)

/** Whether the record shows deals. A pipeline that ends with a handoff has none, but a lead may bring some from another pipeline. */
export const sells=(lead:Pick<Lead,'deals'|'legacy'|'pending'|'owner_id'|'pipeline'>,config:Pick<Config,'pipelines'>)=>!lead.legacy && !!lead.deals && (lead.deals.length>0
  || (!(lead.pending && !lead.owner_id) && !handsOff(lead,config)))

/** The deal a lead's "Done deal" stage points to: its only open one, or a new one when there is none. */
export function dealToWin(deals:readonly Deal[]):string|undefined {
  const open=deals.filter(isOpen)
  return open.length===1 ? open[0].id : open.length ? undefined : 'new'
}
