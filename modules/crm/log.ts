import type { Command, Lead } from './journey'

const steps={'15 min':{minutes:15},'1 hour':{minutes:60},'3 hours':{minutes:180},Tomorrow:{days:1},'In 3 days':{days:3},'Next week':{days:7}}
type Quick=keyof typeof steps
export const quickTimes=Object.keys(steps) as Quick[]

/** Date and time on the workspace clock, in the form a date field uses. */
export const wallTime=(at:number,timeZone:string)=>new Intl.DateTimeFormat('sv-SE',{timeZone,dateStyle:'short',timeStyle:'short'}).format(at).replace(' ','T')

/** The workspace time of a quick choice. A choice in days starts at 10:00. */
export function quickTime(name:Quick,now:number,timeZone:string) {
  const step:{minutes?:number;days?:number}=steps[name]
  if (step.minutes) return wallTime(now+step.minutes*60000,timeZone)
  const day=new Date(wallTime(now,timeZone).slice(0,10)+'T00:00Z')
  day.setUTCDate(day.getUTCDate()+step.days!)
  return day.toISOString().slice(0,10)+'T10:00'
}

/** What a change says about the client of the lead. It comes with a name, or with an empty one when the client was taken away. */
export const clientChange=(name:unknown)=>name ? 'Client: '+name : 'Client removed'

/** The activity form as one command, so everything in it is saved together or not at all. */
export function logCommand({kind,stage,due,next,finish,...data}:Record<string,string>,lead:Pick<Lead,'id'|'contact'>):Command {
  const step=kind==='whatsapp' && due ? 'Follow-up' : next
  return {...data,id:lead.id,kind:kind!=='note' ? kind : due ? 'followup' : stage ? 'move' : 'note',
    ...(stage && {stage}),...(due && {due}),...(step && {next:step}),...(finish && {finish:true}),...(kind==='whatsapp' && {phone:lead.contact?.phone})}
}
