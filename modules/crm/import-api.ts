import 'server-only'
import { z } from 'zod'

const account = z.object({ source:z.string().trim().min(1).max(80), account:z.string().trim().min(1).max(80) })
const endpoint = account.extend({
  wid:z.string().min(1),
  url:z.url({ protocol:/^https$/ }).refine(value => {
    const url = new URL(value)
    return !url.username && !url.password && !url.hash
  }),
  token:z.string().min(1),
})
const filters = account.extend({
  recordType:z.enum(['all','lead','customer']),
  from:z.union([z.iso.date(),z.literal('')]),
  to:z.union([z.iso.date(),z.literal('')]),
  form:z.string().trim().max(150),
}).refine(f => !f.from || !f.to || f.from <= f.to)
export type ImportFilters = z.infer<typeof filters>
const sample = {source:'Sample CRM', account:'Simulated account'}
const fixture = [
  {ref:'L-01',recordType:'lead',name:'Example lead',phone:'+12025550101',interest:'Test drive',campaign:'Spring',platform:'Facebook',platformAccount:'Sample ads',form:'Vehicles',submission:'F-01',received:'2026-03-10T10:00:00Z'},
  {ref:'C-02',recordType:'customer',name:'Example customer',phone:'+12025550102',optOut:'true',form:'Service',received:'2026-03-19T10:00:00Z'},
]

function endpoints(wid:string) {
  const raw = process.env.CRM_IMPORT_CONNECTIONS
  if (!raw) return []
  return z.array(endpoint).parse(JSON.parse(raw)).filter(item => item.wid === wid)
}
export function accounts(wid:string) {
  const list = [sample,...endpoints(wid).map(({source, account}) => ({source,account}))]
  if (new Set(list.map(item => JSON.stringify(item))).size !== list.length) throw Error('Duplicate connection')
  return list
}

// Scope each endpoint and bearer credential to one workspace/account. No user-supplied URLs.
export async function readAccount(wid:string, input:ImportFilters) {
  const {source,account,recordType,from,to,form} = filters.parse(input)
  if (source === sample.source && account === sample.account) {
    return fixture.filter(item => (recordType === 'all' || recordType === item.recordType)
      && (!form || item.form === form) && (!from || item.received >= from) && (!to || item.received.slice(0,10) <= to))
  }
  const matches = endpoints(wid).filter(item => item.source === source && item.account === account)
  if (matches.length !== 1) throw Error('Unknown or ambiguous account')
  const [target] = matches
  const url = new URL(target.url)
  for (const [key,value] of Object.entries({recordType,from,to,form,limit:'101'})) {
    if (value) url.searchParams.set(key,value)
  }
  const response = await fetch(url,{
    method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000),
    headers:{Accept:'application/json',Authorization:'Bearer '+target.token},
  })
  if (!response.ok || !response.body || response.headers.has('link')) throw Error('Incomplete response')
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8',{fatal:true})
  let size = 0, body = ''
  for (;;) {
    const {done,value} = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 1_000_000) {
      await reader.cancel()
      throw Error('Response too large')
    }
    body += decoder.decode(value,{stream:true})
  }
  const rows = z.array(z.record(z.string(),z.union([z.string(),z.number(),z.boolean(),z.null()])))
  const parsed = z.union([rows,z.strictObject({rows})]).parse(JSON.parse(body+decoder.decode()))
  return Array.isArray(parsed) ? parsed : parsed.rows
}
