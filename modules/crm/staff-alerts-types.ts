export const eventNames = {
  assignment: 'New assignment',
  approval: 'Approval request',
  backup: 'Backup approval due',
  attempt: 'Missed first attempt',
  contact: 'Missed contact deadline',
  meeting: 'Meeting starting soon',
  attendance: 'Attendance due',
  feedback: 'Feedback due',
  followup: 'Follow-up due',
  summary: 'Daily work summary',
}
export const channelNames = { push:'Browser push', email:'Email', whatsapp:'WhatsApp' }
export type StaffJob = {
  id:string
  wid:string
  actor:string
  channel:keyof typeof channelNames
  event:keyof typeof eventNames
  address:string
}
export type AlertSettings = {
  manage:boolean
  policy:string[]
  revision:string
  preferences:string[]
  personalRevision:string
  consent:boolean
  active:Partial<Record<keyof typeof eventNames,number>>
  failed:number
  failure:'rejected'|'unavailable'|'unconfirmed'|null
  accepted:string|null
  sending:number
}
