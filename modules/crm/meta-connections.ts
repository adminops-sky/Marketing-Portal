import 'server-only'
import { serviceDatabase } from '@/lib/supabase'
import { connections } from './social-connections'
import { unseal } from './meta-events'
import { accountRows, mergeChannels, verifier } from './channel-accounts'
import { eventAccounts, formPages, senderKey } from './social-events'
import type { MetaStatus } from './meta-types'

export function portalConnections(wid:string,status:MetaStatus) {
  return mergeChannels(connections(),accountRows(wid,status)).filter(b=>b.wid===wid)
}

export function approvedNumbers(wid:string,status:MetaStatus) {
  return portalConnections(wid,status).filter(b=>b.channel==='whatsapp').map(b=>b.account)
}

// Resolve only signed event identifiers, an approved retry or a sender's one-way verifier.
async function resolve(accounts:string[],provider:string,key:string,forms:Set<string>) {
  const list=connections()
  if (!accounts.length && !key) return list
  const db=serviceDatabase()
  if (!db) throw Error('Missing server connection')
  const {data,error}=await db.rpc('crm_channel_bindings',{accounts,verifier:key?verifier(provider,key):null})
  if (error || !data) throw Error('Could not resolve connections')
  if (key && data.length && list.some(b=>b.token===key)) throw Error('Conflicting sender keys')
  const merged=mergeChannels(list,data)
  for (const binding of merged.slice(list.length)) {
    if (key && binding.channel===provider) binding.token=key
    if (forms.has(binding.account) && ['fb_form','ig_form'].includes(binding.channel)) {
      const row=data.find(r=>r.provider==='page' && r.account===binding.account && r.wid===binding.wid)
      // Without its token the lead still arrives, and says that the token is missing.
      try {if (row?.page) binding.token=unseal(row.wid,row.account,'page',row.page)}
      catch {console.error('A stored Page token could not be read. Check CRM_META_CREDENTIAL_KEY.')}
    }
  }
  return merged
}

export function retryConnections(account:string) {
  return resolve([account],'meta','',new Set([account]))
}

export function webhookConnections(provider:string,body:unknown,auth:string) {
  const key=senderKey(provider,body,auth)
  if (provider!=='meta' && (!key || key.length>4096)) return []
  return resolve(provider==='meta'?eventAccounts(body):[],provider,key,new Set(formPages(body)))
}
