export type RoutingRule = {
  name:string
  active:boolean
  field:string // campaign, source, form, ad, interest, or field:<id>
  value:string
  team:string
  owner?:string
}
export type Routing = {
  revision:string
  method:'manual'|'round_robin'|'workload'|'campaign'|'custom'
  missedAttempt?:'remind'|'review'|'automatic'
  fallback:string
  returning:'won'|'latest'|'designated'|'normal'
  primary:string
  backup:string
  minutes:number
  zone:string
  days:number[] // ISO 1 (Monday) through 7 (Sunday)
  opens:string
  closes:string
  holidays:string[]
  rules:RoutingRule[]
}
export type RoutingStaff = {
  id:string
  name:string
  teams:string[]
  workload:number
  manager:boolean
  agent:boolean
  manual?:boolean
}
export type RoutingReview = {
  id:string
  lead:string
  name?:string|null
  interest:string
  reason:string
  rules:string[]
  created:string
  due:string
  current:string|null
  team:string
  proposed:string|null
  pipeline:boolean // manager must choose pipeline
  changed:Record<string,unknown>
  commitments:{kind:string;due:string}[]
}
export type RoutingData = {
  configured?:boolean
  now:string
  staff:RoutingStaff[]
  teams:string[]
  routing:Routing|null
  reviews:RoutingReview[]
  alerts:{lead:string;kind:'assigned'|'review'|'escalated';at:string}[]
  designated:Record<string,string> // person to agent
}
export type RoutingAction =
  | {kind:'routing';routing:Routing}
  | {kind:'resolve';id:string;decision:'approve'|'decline';owner?:string;team?:string;pipeline?:string;reason:string}
  | {kind:'match';id:string;decision:'link'|'new'|'separate';lead?:string;owner?:string;team?:string}
  | {kind:'designate';id:string;owner:string} // lead id, blank owner to clear
