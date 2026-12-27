import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import type { ApplicationDatabase } from '../../lib/database.ts'
import { classificationSchemas, classifierOptions, requestClassification, workspaceClassifierSchema, type ModelOptions } from '../listening/classify.ts'
import { readSignalClassifier } from '../listening/classifier-data.ts'
import type { Facts, Feature } from './assistant'

/** The provider and key a workspace saved in Integrations. It holds the key, so it never leaves the server. */
export async function providerConfig(db:SupabaseClient<ApplicationDatabase>|null,wid:string) {
  if (!db) return null
  const {data,error}=await readSignalClassifier(db,wid)
  if (error) console.error('CRM AI provider lookup failed',{code:error.code})
  const settings=workspaceClassifierSchema.safeParse(data).data
  if (!settings) return null
  const {provider,key,model}=classifierOptions(settings,process.env.GEMINI_MODEL)
  return provider==='off' || !key ? null : {provider,key,model}
}

// Only send bounded, non-identifying facts. All text and links are resolved locally.
export async function selectFocus(feature:Feature,data:Facts,choices:string[],config:ModelOptions,request=fetch) {
  const {attempted,connected,eligible}=data
  const facts={feature,attempted,connected,eligible,closed:!!data.closed,
    missing:data.missing?.length,recentEvents:data.activity?.length,
    campaigns:data.campaigns?.slice(0,5).map(({inquiries,qualified,handoffs,won})=>({inquiries,qualified,handoffs,won})),
    workload:data.agents?.slice(0,5).map(({open,overdue})=>({open,overdue}))}
  const fields=z.object({focus:z.enum(choices)})
  const output=await requestClassification(JSON.stringify(facts),
    'Select one grounded CRM review focus. Prioritize overdue work and contact readiness. For reports primary is the first row, compare is the second. For replies ask means request details and schedule means ask about availability. Never decide eligibility or take an action. Return exactly one item.',
    classificationSchemas(fields),{...config,request})
  const focus=output.length===1 ? fields.safeParse(output[0]).data?.focus : undefined
  if (!focus) throw Error('Provider unavailable')
  return focus
}
