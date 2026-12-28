import { dayText, daysLate } from '../../lib/portal-time.ts'

export const clientStatuses = {active:'Active',paused:'Paused',ended:'Ended'} as const
export type ClientStatus = keyof typeof clientStatuses
export type HealthRule = {rule:'overdue'|'contract'|'leads'|'late'|'quiet';at?:string}
export type ClientLimits = {lateDays:number;contractDays:number;leadsDrop:number;leadsMin:number;quietDays:number}

/** A client as `client_list` returns it. `people` and `seconds` are only there for who manages all clients. */
export type ClientRow = {
  id:string; name:string; group:string; groupName:string; status:ClientStatus; contractEnd:string|null
  manager:{id:string;name:string}|null; teams:{id:string;name:string;leads:boolean}[]
  /** Null for a client that is paused, ended or internal. Empty when all is well. */
  health:HealthRule[]|null
  /** The details, by its account manager too. `canManage` adds the name, group, manager, teams, people and fee. */
  canEdit:boolean; canManage:boolean; people?:number; seconds?:number
}
export type ClientContact = {name:string;job:string;email:string;phone:string}
export type ClientRecord = ClientRow & {
  version:number; notes:string; contractStart:string|null; contacts:ClientContact[]
  accounts:{id:string;provider:string;name:string}[]
  /** Null for someone who sees no leads at all. */
  leads:{all:number;open:number;won:number}|null
  projects:{id:string;name:string;campaigns:number;open:number}[]
  tasks:{open:number;late:number}
  /** Seconds in the last 30 days that this person may see. */
  logged:number; files:number; google:boolean
  /** Only for who may read money. Null is a client without a fee. */
  fee?:{amount:number;currency:string}|null
  allTeams?:{id:string;name:string}[]|null
}
/** What `save_client` takes. Send only what changed. `deal` is for a new client. */
export type ClientChange = Partial<{
  name:string; group:string; status:ClientStatus; manager:string; contractStart:string; contractEnd:string; notes:string
  contacts:ClientContact[]; teams:{id:string;leads:boolean}[]; fee:{amount:string;currency:string}|null; deal:string
}>

export const healthLabels = {risk:'At risk',watch:'Watch',good:'Good'} as const
export type HealthLevel = keyof typeof healthLabels
export function healthLevel(rules:HealthRule[]|null):HealthLevel|null {
  if (!rules) return null
  return rules.some(({rule})=>rule==='overdue' || rule==='contract' || rule==='leads') ? 'risk' : rules.length ? 'watch' : 'good'
}

/** `today` is the day in Cairo, like "2026-12-28". */
export function healthText({rule,at=''}:HealthRule,today:string) {
  if (rule==='leads') return 'Far fewer new leads than in the 30 days before'
  if (rule==='quiet') return 'No finished work since '+dayText(at,'Africa/Cairo')
  if (rule==='contract') return at===today ? 'The contract ends today' : 'The contract '+(at<today ? 'ended ' : 'ends ')+dayText(at,'UTC')
  return 'A task is '+daysLate(at,today)
}

const editable=['id','version','name','group','groupName','status','manager','contractStart','contractEnd','notes','contacts','teams','fee','canManage','allTeams'] as const
/** The part of a client that its form reads. Someone who may not read the fee gets no key for it either. */
export type ClientDetails=Pick<ClientRecord,typeof editable[number]>
export const clientDetails=(record:ClientRecord)=>
  Object.fromEntries(Object.entries(record).filter(([key])=>(editable as readonly string[]).includes(key))) as ClientDetails

/** A saved client in the form `save_client` takes, to compare with what a person typed. */
export const savedAnswers=({name,group,status,manager,contractStart,contractEnd,notes,contacts,teams,fee}:ClientDetails):ClientChange=>({
  name,group,status,manager:manager?.id ?? '',contractStart:contractStart ?? '',contractEnd:contractEnd ?? '',notes,
  // The database sorts the keys in its own order, and the comparison below reads them in this one.
  contacts:contacts.map(({name,job,email,phone})=>({name,job,email,phone})),teams:teams.map(({id,leads})=>({id,leads})),
  fee:fee ? {amount:String(fee.amount),currency:fee.currency} : null,
})
/** Only what differs, so a newer answer that someone else saved is never sent back. */
export const onlyChanged=(answers:ClientChange,saved:ClientChange):ClientChange=>
  Object.fromEntries(Object.entries(answers).filter(([key,value])=>JSON.stringify(value)!==JSON.stringify(saved[key as keyof ClientChange])))

/** The lowest and highest number `save_client_limits` takes. */
export const limitRange:Record<keyof ClientLimits,readonly [number,number]> = {
  lateDays:[0,90],contractDays:[1,365],leadsDrop:[1,100],leadsMin:[1,10000],quietDays:[1,365],
}
