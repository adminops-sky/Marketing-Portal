'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireWorkspace } from '@/modules/workspace/session'
import { tooMany } from './access'
import { rankReports, options, filterKeys, leadFilter, featureKeys, needsLead, parseFilters, suggest, type Feature, type Filters, type Policy, type Run, type Settings } from './assistant'
import { providerConfig, selectFocus } from './assistant-provider'

export async function savePolicy(wid:string,revision:string,policy:Policy) {
  const {db}=await requireWorkspace(wid)
  const config=providerConfig()
  if (policy.mode==='openai' && (!config || policy.reserve<config.minimum)) return 'Configure the model and meet the minimum reservation before enabling OpenAI.'
  const {error}=await db.rpc('crm_ai',{wid,cmd:{kind:'save',revision,policy}})
  if (error?.code==='PT429') return tooMany
  if (error) return error.code==='PT409'?'Settings have changed. Refresh before saving.':'Check your access, request limit and budget.'
  revalidatePath('/w/'+wid,'layout')
  return null
}

export type Review={run:string;feature:Feature;lead?:string;external:boolean;text:string;evidence:string[];filters?:Filters;matches?:{id:string;interest:string}[];confirm:boolean}
const expired='The record or access changed. Refresh and review the latest details.'
export async function requestReview(wid:string,feature:Feature,id:string,query:string,ar:boolean):Promise<Review|string> {
  if (!featureKeys.includes(feature) || typeof query!=='string' || typeof ar!=='boolean') return expired
  const lead=needsLead(feature)?id:undefined
  if (needsLead(feature) && !z.uuid().safeParse(lead).success) return 'Choose an available inquiry.'
  const filters=feature==='search'?parseFilters(query):undefined
  if (filters===null) return 'Use one date, source or status per filter. Try “open leads today” or “عملاء اليوم”.'
  const {db}=await requireWorkspace(wid)
  const rpc=(kind:string,run?:string)=>db.rpc('crm_ai',{wid,cmd:{kind,feature,lead,run}})
  const config=providerConfig()
  const settings=(await db.rpc('crm_ai',{wid,cmd:{kind:'read'}})).data as Settings|null
  const unavailable='OpenAI is unavailable. Continue in the CRM or ask a manager for manual review.'
  if (!settings) return expired
  if (settings.policy.mode==='openai' && !['search','duplicates'].includes(feature) &&
    (!config || settings.policy.reserve<config.minimum)) return unavailable
  const {data,error}=await rpc('start')
  if (!data || error) return error?.code==='PT429'?'Monthly allowance reached. Manual CRM work is still available.':
    error?.code==='PT409'?'This request is already running.':'Check assistant access, ownership, consent and lead status.'
  const {run,external,reserve,data:projection}=data as Run
  const facts=rankReports(projection)
  try {
    const {choices,evidence}=filters?{choices:{search:'Review filters'},evidence:[]}:suggest(feature,facts,ar)
    const keys=Object.keys(choices)
    let focus=keys[0]
    const useModel=external && keys.length>1
    if (useModel) {
      if (!config || reserve<config.minimum) throw Error()
      focus=await selectFocus(feature,facts,keys,config)
    }
    if ((await rpc('finish',run)).error) return expired
    revalidatePath('/w/'+wid+'/crm/assistant')
    return {run,feature,lead,external:useModel,text:choices[focus],evidence,filters,matches:facts.matches,
      confirm:feature==='qualification' && facts.method==='ai' && !!facts.eligible}
  } catch {
    await rpc('failed',run)
    return unavailable
  }
}

export async function decideReview(wid:string,run:string,feature:Feature,lead:string|undefined,kind:'dismiss'|'accept'|'edited') {
  if (!['dismiss','accept','edited'].includes(kind) || !featureKeys.includes(feature) || !z.uuid().safeParse(run).success) return expired
  const {db}=await requireWorkspace(wid)
  const {error}=await db.rpc('crm_ai',{wid,cmd:{kind,feature,lead,run}})
  return error?expired:null
}

export async function searchResults(wid:string,filters:Filters) {
  const {db}=await requireWorkspace(wid)
  const {data:settings}=await db.rpc('crm_ai',{wid,cmd:{kind:'read'}})
  if (!settings || !('policy' in settings) || settings.policy.mode==='off' || !settings.policy.features.includes('search')
    || !filters || !Object.keys(filters).length || Object.entries(filters).some(([key,value])=>
      !filterKeys.includes(key as keyof Filters) || !options(key as keyof Filters).includes(value))) return null
  const [{data:viewer},{data:desk}]=await Promise.all([db.rpc('crm_context',{wid}),
    db.rpc('crm_find',{wid,section:'crmLeads',filter:leadFilter(filters),page_index:0})])
  if (!viewer?.permissions.includes('ai') || !desk) return null
  return {count:desk.listing.total,rows:desk.leads.map(l=>({id:l.id,label:[l.contact?.name,l.interest,l.source].filter(Boolean).join(' · ')}))}
}
