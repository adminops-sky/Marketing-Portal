'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { clientStatuses, limitRange, type ClientChange, type ClientLimits } from './clients'
import { actionBlocked } from './contracts'
import { requireWorkspaceFeature } from './session'
import { accountGroupCode } from './time-management'

const tooMany='Too many changes. Wait a minute and try again.'
const text=(max:number,label:string)=>z.string().trim().max(max,label+' is too long.')
const day=z.union([z.iso.date('Check the contract dates.'),z.literal('')])
const change=z.strictObject({
  name:text(100,'The client name').min(1,'Enter a client name.'),
  group:accountGroupCode,
  status:z.enum(Object.keys(clientStatuses) as (keyof typeof clientStatuses)[]),
  manager:z.union([z.uuid(),z.literal('')]),
  contractStart:day,contractEnd:day,
  notes:text(3000,'The text under Notes'),
  market:text(1000,'The text under Market'),
  contacts:z.array(z.strictObject({
    name:text(150,'The name of a contact person').min(1,'Enter a name for each contact person.'),
    job:text(100,'The job of a contact person'),
    email:z.union([z.email('Check the email addresses of the contact people.'),z.literal('')]),
    // The database cleans the number and adds +20 to an Egyptian mobile number. A pasted number can carry invisible direction marks.
    phone:z.string().refine(value=>/^(\+?[0-9٠-٩۰-۹]{6,15})?$/.test(value.replace(/[\s().\-/\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'')),
      'Check the phone numbers of the contact people. Use digits, with + before a country code.'),
  })).max(20,'A client can have up to 20 contact people.'),
  teams:z.array(z.strictObject({id:z.uuid(),leads:z.boolean()})).refine(teams=>teams.filter(team=>team.leads).length<2,'Only one team can get the new leads.'),
  fee:z.strictObject({amount:z.string().regex(/^\d{1,14}([.]\d{1,2})?$/,'Check the monthly fee.'),currency:z.string().regex(/^[A-Z]{3}$/)}).nullable(),
  deal:z.uuid(),
}).partial()

type Refused={code:string;message:string}
const written=({message}:Refused,otherwise:string)=>message.includes('constraint') || message==='check_violation' ? otherwise : message+'.'

function refusal(error:Refused,created:boolean) {
  switch (error.code) {
    case 'PT409': return created ? 'This deal already has a client.' : 'Someone else changed this client. Reload to see it.'
    case 'PT429': return tooMany
    case '42501': return actionBlocked(error) ? 'You are not allowed to do this part of the change. Ask an owner to check your permissions.'
      : 'You can no longer change this client. Reload to check your access.'
    case '23505': return 'Another client already uses this name.'
    case '23503': case 'P0002': return 'The group, a team or the account manager was removed. Reload to see the current ones.'
    case '23514': return written(error,'Check the contract dates and the contact people. The contract cannot end before it starts.')
    case '': return 'Could not confirm the save. Reload to check before you try again.'
    default: return 'Could not save this client. Check the details and try again.'
  }
}

/** `seen` is the version this person changed. `stale` means a newer one exists, or that the deal already has a client. */
export async function saveClient(wid:string,client:string|null,seen:number|null,answers:ClientChange):Promise<{id?:string;error?:string;stale?:boolean}> {
  const {db}=await requireWorkspaceFeature(wid,'accounts','editor')
  const input=z.object({client:z.uuid().nullable(),seen:z.int().nullable(),change}).safeParse({client,seen,change:answers})
  if (!input.success) return {error:input.error.issues[0].message}
  const {data,error}=await db.rpc('save_client',{wid,...input.data})
  if (error) return {error:refusal(error,!client),stale:error.code==='PT409'}
  revalidatePath('/w/'+wid,'layout')
  return {id:data}
}

const limits=z.strictObject(Object.fromEntries(Object.entries(limitRange).map(([key,[min,max]])=>[key,z.int().min(min).max(max)])) as Record<keyof ClientLimits,z.ZodInt>)

export async function saveClientLimits(wid:string,values:ClientLimits) {
  const {db}=await requireWorkspaceFeature(wid,'accounts','editor')
  const input=limits.safeParse(values)
  if (!input.success) return 'Check the numbers. Each one has a lowest and a highest value.'
  const {error}=await db.rpc('save_client_limits',{wid,limits:input.data})
  if (error) return error.code==='42501' ? 'You can no longer change the health limits. Reload to check your access.'
    : error.code==='PT429' ? tooMany : 'Could not save the health limits. Try again.'
  revalidatePath('/w/'+wid,'layout')
  return ''
}
