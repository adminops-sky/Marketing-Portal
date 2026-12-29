'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { serviceDatabase } from '@/lib/supabase'
import { requireWorkspace } from '@/modules/workspace/session'
import { crmMetaApp } from './meta-app'
import { mergeChannels, verifier } from './channel-accounts'
import { connections } from './social-connections'
import { configured, seal, inspectMeta, needsToken, subscribePage, tokenProblem } from './meta-events'

const id=/^[1-9][0-9]{0,29}$/
const token=/^[!-~]{20,4096}$/

function formIds(value:string) {
  const ids=[...new Set(value.split(/[\s,]+/).filter(Boolean))]
  return ids.length>100 || ids.some(f=>!id.test(f)) ? null : ids
}

export async function updateMetaPage(wid:string,form:FormData) {
  const {db,user}=await requireWorkspace(wid)
  const {data}=await db.rpc('crm_meta_status',{wid})
  if (!data || data.demo) return 'Only workspace administrators can connect a live Page.'
  const worker=serviceDatabase()
  if (!worker) return 'Configure the server connection before editing Pages.'
  const value=(field:string)=>String(form.get(field)??'').trim()
  const account=value('account')
  const revision=value('revision') || undefined
  const current=data.pages.find(p=>p.account===account)
  if (!id.test(account)) return 'Enter the numeric Facebook Page ID.'
  if ((revision && !z.uuid().safeParse(revision).success) || current?.revision!==revision)
    return 'This Page has changed. Refresh and use the existing Page to edit settings.'
  const remove=value('operation')==='remove'
  const cmd:Record<string,unknown>={kind:remove?'remove':'save',account,revision}
  let events=''
  try {
    if (!remove) {
      if (!configured()) return 'Configure CRM_META_CREDENTIAL_KEY on the server before saving.'
      const forms=formIds(value('forms'))
      const igForms=form.has('igForms')?formIds(value('igForms')):current?.igForms??[]
      const instagram=form.has('instagram')?value('instagram'):current?.instagram??''
      if (!forms || !igForms) return 'Use up to 100 numeric form IDs per platform.'
      if ((instagram || igForms.length) && !id.test(instagram)) return 'Add the linked Instagram professional account ID.'
      if (forms.some(f=>igForms.includes(f))) return 'Assign each lead form to one platform only.'
      if (instagram && data.pages.some(p=>p.account!==account && p.instagram===instagram)) return 'Instagram already belongs to another Page.'
      try {mergeChannels(connections(),[{provider:'page',wid,account,forms,igForms,instagram}])}
      catch {return 'Check for a duplicate Page or Instagram connection in the server settings.'}
      Object.assign(cmd,{forms,igForms,instagram:instagram||null,label:current?.label})
      if (form.has('conversions') && !forms.length) return 'Add a Facebook form for conversion sharing.'
      if (form.has('conversions')) {
        const dataset=value('dataset')
        if (!id.test(dataset)) return 'Enter the numeric dataset ID from Events Manager.'
        cmd.dataset=dataset
        const secret=value('secret')
        if (secret || !current?.dataset || current.dataset!==dataset) {
          if (!token.test(secret)) return 'Enter a Conversions API token for this dataset.'
          cmd.secret=seal(wid,account,'dataset',secret)
        }
      }
      const page=value('page')
      const leads=!!(forms.length||igForms.length)
      if (page || needsToken(current,leads,instagram)) {
        if (current && !page) return 'Enter the Page access token again. The first lead form and a new Instagram account need it.'
        if (!token.test(page)) return 'Enter a fresh Page access token to verify this connection.'
        const app=await crmMetaApp()
        const info=await inspectMeta(account,page,'page',instagram,fetch,app.secret)
        const problem=await tokenProblem(page,app,leads)
        if (problem) return problem
        if (!info) return 'Check the Page ID, linked Instagram account and Page access token.'
        // A Page that Facebook sends nothing for would look connected and stay silent.
        events=await subscribePage(account,page,fetch,app.secret,leads)
        if (!events) return 'Not saved, because Facebook will not send the events of this Page. Create the token with pages_manage_metadata, '+(leads ? 'leads_retrieval, ' : 'pages_messaging, ')+'pages_show_list and pages_read_engagement, then try again.'
        cmd.label=info.label
        cmd.page=seal(wid,account,'page',page)
      }
    }
    const result=await worker.rpc('crm_meta_manage',{wid,actor:user,cmd})
    if (result.error || !result.data) return 'Could not save. Check Page ownership and refresh before retrying.'
    revalidatePath('/w/'+wid+'/crm/social')
    revalidatePath('/w/'+wid+'/crm/whatsapp')
    if (!events || events.includes('messages')) return null
    const sent=[events.includes('leadgen') && 'lead forms',events.includes('feed') && 'comments'].filter(Boolean).join(' and ')
    return 'Page saved. Facebook sends its '+sent+'. For messages'+(events.includes('feed') ? '' : ' and comments')+', save it again with a token that also has pages_messaging.'
  } catch {return 'Could not confirm the Page settings. Check the server configuration and try again.'}
}

export async function updateChannel(wid:string,form:FormData) {
  const {db,user}=await requireWorkspace(wid)
  const {data}=await db.rpc('crm_meta_status',{wid})
  if (!data || data.demo) return 'Only administrators in company workspaces can manage connections.'
  const worker=serviceDatabase()
  if (!worker) return 'Configure the Supabase service key before connecting accounts.'
  const value=(name:string)=>String(form.get(name)??'').trim()
  const provider=value('provider'),account=value('account'),revision=value('revision')||undefined
  if (!['google','tiktok','whatsapp'].includes(provider) || !id.test(account)) return 'Enter a numeric account or phone number ID.'
  const current=data.accounts?.find(a=>a.provider===provider && a.account===account)
  if (current?.revision!==revision) return 'Connection changed. Refresh and open the saved connection.'
  const remove=value('operation')==='remove'
  const cmd:Record<string,unknown>={kind:remove?'remove':'save',provider,account,revision}
  try {
    if (!remove) {
      const key=value('token')
      if ((!current || key) && !token.test(key)) return 'Use a token or key with 20–4096 characters and no spaces.'
      const existing=connections()
      if (provider==='whatsapp') {
        const pageId=value('pageId')
        if (pageId && !data.pages.some(p=>p.account===pageId)) return 'Choose a connected Facebook Page.'
        try {mergeChannels(existing,[{wid,account,provider,forms:[]}])}
        catch {return 'Choose a business number that no server connection uses.'}
        const info=key ? await inspectMeta(account,key,'whatsapp','',fetch,(await crmMetaApp()).secret) : current
        if (!info) return 'Meta could not verify the phone number ID. Check token permissions in WhatsApp Manager.'
        Object.assign(cmd,{label:info.label,pageId:pageId||null})
      } else {
        const forms=formIds(value('forms'))
        if (!forms?.length) return 'Enter 1 to 100 numeric lead form IDs.'
        if (existing.some(b=>(b.channel===provider && b.account===account) || (key && b.token===key)))
          return 'This account or key is already registered on the server.'
        Object.assign(cmd,{forms,label:value('label').slice(0,120)||account})
        if (key) cmd.digest=verifier(provider,key)
      }
    }
    const result=await worker.rpc('crm_meta_manage',{wid,actor:user,cmd})
    if (result.error || !result.data) return 'Could not save. Check for duplicate accounts or keys and refresh.'
    revalidatePath('/w/'+wid+'/crm/social')
    revalidatePath('/w/'+wid+'/crm/whatsapp')
    return null
  } catch {return 'Unable to verify the connection. Check the server settings and try again.'}
}

export async function getCallbackToken(wid:string) {
  const ctx=await requireWorkspace(wid)
  if (!ctx.platformAdmin) return null
  const {data}=await ctx.db.rpc('crm_meta_status',{wid})
  if (!data || data.demo) return null
  const app=await crmMetaApp()
  return app.managed ? null : app.verification??null
}
