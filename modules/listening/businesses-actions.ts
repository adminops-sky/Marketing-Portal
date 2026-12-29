'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { portalWallTime } from '@/lib/portal-time'
import { serviceDatabase } from '@/lib/supabase'
import { crmAccess, tooMany } from '@/modules/crm/access'
import { providerConfig } from '@/modules/crm/assistant-provider'
import { sourceAdmins } from '@/modules/workspace/contracts'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { requireWorkspaceFeature } from '@/modules/workspace/session'
import { searchBusinesses, searchCountries, type SearchCountry } from './business-search'
import { businessesText, marketWord, suggestWords } from './market-words'

const searchInput = z.object({
  word:marketWord,
  country:z.enum(Object.keys(searchCountries) as [SearchCountry, ...SearchCountry[]]),
  cursor:z.string().min(1).max(8000).nullable(),
})
const problems = {
  restricted:'ScrapeCreators refused the key. Ask an Owner or Admin to check it.',
  credits_exhausted:'ScrapeCreators has no credits left. An Owner or Admin must buy more.',
  paused:'ScrapeCreators asked for a pause. Try again in a minute.',
  failed:'ScrapeCreators did not answer. The search may have used a credit.',
}

function notSent(code: string | undefined) {
  if (code === 'P1005') return problems.paused
  if (code === 'PT429') return 'Too many searches. Wait a minute and try again.'
  if (code === '42501') return 'You can no longer search for businesses. Refresh the page.'
  if (code === 'P1004') return 'The search was not sent. This month’s credits are used up. An Owner or Admin can change the limit in Integrations.'
  // The day of the credits ends at midnight UTC, which is 02:00 or 03:00 in Cairo.
  if (code === 'P1001') return 'The search was not sent. Today’s credits are used up. They start again at '+portalWallTime(Math.ceil(Date.now()/864e5)*864e5).time+'.'
  console.error('Business search did not start', { code })
  return 'The search was not sent. Try again.'
}

/** Market words for the businesses a person looks for, from the AI provider of the workspace. Nothing is stored, and no search credit is used. */
export async function suggestMarketWords(wid: string, input: { about: string; country: SearchCountry }) {
  const ctx = await requireWorkspaceFeature(wid,'listening','editor')
  const ask = z.object({ about:businessesText, country:searchInput.shape.country }).safeParse(input).data
  if (!ask) return { error:'Describe the businesses in 10 to 500 letters, without contact details.' }
  if (!(await crmAccess(ctx)).pages.includes('businesses')) return { error:notSent('42501') }
  const provider = await providerConfig(serviceDatabase(),wid)
  if (!provider) return sourceAdmins.includes(ctx.role) && ctx.sectionLevels.integrations === 'full'
    ? { error:'Save an AI key and choose the provider in Integrations first.', link:workspaceViewPath(wid,'integrations')+'?setup=ai' }
    : { error:'Ask an Owner or Admin to save an AI key.' }
  const budget = await ctx.db.rpc('take_workspace_budget',{ wid, operation_name:'mutation' })
  if (budget.error || !budget.data) return { error:budget.error ? 'The words could not be asked for. Try again.' : tooMany }
  const words = await suggestWords(ask,provider)
  return words.length ? { words } : { error:'The AI provider returned no usable words. Try again. If it keeps happening, an Owner or Admin can check the AI key in Integrations.' }
}

/** One page of businesses for a market word. The word and the results are not stored. */
export async function findBusinesses(wid: string, input: z.input<typeof searchInput>) {
  const ctx = await requireWorkspaceFeature(wid,'listening','editor')
  const search = searchInput.safeParse(input).data
  if (!search) return { error:'Type a market word of 2 to 80 letters.' }
  const server = serviceDatabase()
  if (!server) return { error:'Searching is unavailable on this server. Contact your administrator.' }
  const { data:run, error } = await ctx.db.rpc('begin_business_search',{ wid })
  if (error?.code === '55000') return sourceAdmins.includes(ctx.role) && ctx.sectionLevels.integrations === 'full'
    ? { error:'Save a ScrapeCreators key and a daily limit in Integrations first.', link:workspaceViewPath(wid,'integrations')+'?setup=scrapecreators' }
    : { error:'Ask an Owner or Admin to save a ScrapeCreators key and a daily limit.' }
  if (error || !run) return { error:notSent(error?.code) }

  const { data:key, error:unread } = await server.rpc('worker_collection_provider_key',{ wid, provider_name:'scrapecreators' })
  if (unread) console.error('Provider key could not be read', { operation:run, code:unread.code })
  const found = key ? await searchBusinesses(search,key) : { state:'restricted' as const, credits:0 }
  const [saved,known] = await Promise.all([
    server.rpc('finish_business_search',{ rid:run, result:found.state === 'paused' ? 'failed' : found.state, charged:found.credits }),
    found.state === 'complete' ? ctx.db.rpc('known_businesses',{ wid, pages:found.businesses.map(item=>item.page) }) : null,
  ])
  if (saved.error) console.error('Business search was not recorded', { operation:run, code:saved.error.code })
  if (known?.error) console.error('Known businesses could not be read', { operation:run, code:known.error.code })
  if (found.state !== 'complete') return { error:problems[found.state] }
  return { businesses:found.businesses, cursor:found.cursor, leads:known?.data ?? {} }
}

export async function addBusiness(wid: string, { page, name, word }: { page: string; name: string; word: string }) {
  const { db } = await requireWorkspaceFeature(wid,'listening','editor')
  const { data, error } = await db.rpc('add_found_business',{ wid, page, business:name, word })
  if (error) {
    if (error.code === 'PT429') return { error:tooMany }
    if (error.code === '42501') return { error:'You can no longer add leads. Refresh the page.' }
    // The assignment and pipeline rules of the CRM say in their own words why a lead cannot be made.
    const reason = error.code === '23514' && !error.message.includes('constraint') && error.message !== 'check_violation' && error.message
    return { error:'Could not add '+name+'. '+(reason ? reason.replace(/\.?$/,'.') : 'Try again.') }
  }
  revalidatePath('/w/'+wid,'layout')
  return data
}
