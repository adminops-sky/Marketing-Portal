'use server'

import { notFound } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireWorkspaceFeature } from '@/modules/workspace/session'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { keywordRulesSchema, signalTopicName } from './classify'
import { canSetLabels } from './signal-access'

const phraseSchema = z.string().trim().min(1).max(80).regex(/^[^,،\r\n]+$/)
const keywordChangeSchema = z.discriminatedUnion('operation',[
  z.object({operation:z.literal('add'),phrase:phraseSchema}),
  z.object({operation:z.literal('edit'),index:z.number().int().nonnegative(),phrase:phraseSchema}),
  z.object({operation:z.literal('delete'),index:z.number().int().nonnegative()}),
])
export type KeywordChange = z.infer<typeof keywordChangeSchema>
type KeywordResult = {saved:string[]} | {error:string;latest?:string[]}

async function requireClassificationEditor(wid:string) {
  const ctx = await requireWorkspaceFeature(wid, 'listening', 'full')
  if (!canSetLabels(ctx)) notFound()
  return ctx.db
}

/** Somebody else changed the phrases of the topic first. The editor gets them, so nothing is overwritten unseen. */
async function changedElsewhere(db:Awaited<ReturnType<typeof requireClassificationEditor>>, wid:string, topic:string):Promise<KeywordResult> {
  const current = await db.rpc('signal_keyword_rules',{wid})
  const rules = keywordRulesSchema.safeParse(current.data)
  return rules.success ? {error:'This topic was updated elsewhere. Load the latest phrases before retrying.',latest:rules.data[topic]??[]}
    : {error:'This topic was updated elsewhere. Refresh the page to try again.'}
}

export async function changeSignalTopicKeyword(
  wid:string, topic:string, expected:string[], change:KeywordChange,
):Promise<KeywordResult> {
  const db = await requireClassificationEditor(wid)

  const snapshot = z.array(z.string().min(1).max(80)).max(24).safeParse(expected)
  const command = keywordChangeSchema.safeParse(change)
  if (!snapshot.success || !signalTopicName.safeParse(topic).success || !command.success) {
    return {error:'Enter one phrase of up to 80 characters without commas or line breaks.'}
  }
  const {operation} = command.data
  const phrases = [...snapshot.data]
  if (operation==='add' && phrases.length>=24) return {error:'This topic already has 24 phrases.'}
  const index = operation==='add' ? phrases.length : command.data.index
  if (operation!=='add' && index>=phrases.length) return {error:'This phrase is no longer on the list.'}
  if (operation==='delete') {
    phrases.splice(index,1)
  } else {
    const phrase = command.data.phrase
    if (phrases.some((value,i)=>i!==index && value.trim().toLowerCase()===phrase.toLowerCase())) {
      return {error:'This phrase is already on the list.'}
    }
    phrases[index] = phrase
  }

  const {error} = await db.rpc('save_signal_topic_keywords',{wid,topic,expected_phrases:snapshot.data,new_phrases:phrases})
  if (error) {
    if (error.code==='PT409') return changedElsewhere(db,wid,topic)
    const messages:Record<string,string> = {
      PT429:'Too many updates. Try again in a minute.',
      PGRST202:'Install the latest workspace database migration to save changes.', '42501':'Your workspace role cannot edit keyword rules.',
    }
    return {error:messages[error.code]??'The phrases could not be saved. Try again.'}
  }
  return {saved:phrases}
}

export async function addSignalTopic(wid:string,name:string) {
  const db = await requireClassificationEditor(wid)
  const input = signalTopicName.safeParse(name.trim().replace(/ +/g,' ').toLowerCase())
  if (!input.success) return {error:'Enter a topic name of up to 60 characters without commas or line breaks.'}
  const {data,error} = await db.rpc('add_signal_topic',{wid,topic_name:input.data})
  if (error || !data) {
    const messages:Record<string,string> = {'23505':'This topic already exists.','23514':'Choose a different topic name.',
      PT422:'This workspace has reached its custom topic limit.',PT429:'Too many changes. Try again in a minute.',
      PGRST202:'Update the workspace database to add topic types.'}
    return {error:messages[error?.code ?? ''] ?? 'The topic could not be saved. Try again.'}
  }
  revalidatePath(workspaceViewPath(wid,'signals'))
  return {topic:data}
}

/** The phrases go with the topic. Posts that have it keep it. */
export async function deleteSignalTopic(wid:string,topic:string,expected:string[]):Promise<KeywordResult> {
  const db = await requireClassificationEditor(wid)
  const {error} = await db.rpc('delete_signal_topic',{wid,topic_name:topic,expected_phrases:expected})
  if (error) return error.code==='PT409' ? changedElsewhere(db,wid,topic) : {error:refusal(error.code,{})}
  revalidatePath(workspaceViewPath(wid,'signals'))
  return {saved:[]}
}

// Said beside the form that was refused, so what was typed stays.
const refusals:Record<string,string> = {
  PT429:'Too many changes. Try again in a minute.', '42501':'Your workspace role cannot change labels.',
  PGRST202:'Install the latest workspace database migration to save changes.',
}
const refusal = (code:string,own:Record<string,string>) => own[code] ?? refusals[code] ?? 'The change could not be saved. Try again.'

export async function changeCompetitorCategory(wid:string, operation:'add'|'edit'|'delete',
  originalName:string, expectedDescription:string, _state:string, form:FormData) {
  const db = await requireClassificationEditor(wid)

  const { error } = await db.rpc('change_competitor_category', {
    wid, operation, original_name: originalName, expected_description: expectedDescription,
    category_name: String(form.get('name') ?? '').trim(),
    category_description: String(form.get('description') ?? '').trim(),
  })
  if (error) return refusal(error.code,{
    '23505':'A category with this name already exists.', '23514':'Enter a unique category name and description. Built-in names are reserved.',
    PT409:'This category changed since you opened it. Review the latest version and try again.', PT422:'This workspace has reached its limit of 50 custom categories.',
  })
  revalidatePath('/w/'+wid,'layout')
  return ''
}

export async function changeSignalSentiment(wid:string, operation:'add'|'edit'|'delete',
  code:string, expectedName:string, _state:string, form:FormData) {
  const db = await requireClassificationEditor(wid)
  const {error} = await db.rpc('change_signal_sentiment',{
    wid,operation,sentiment_code:code,expected_name:expectedName,sentiment_name:String(form.get('name')??'').trim(),
  })
  if (error) return refusal(error.code,{
    '23505':'A sentiment with this name already exists.','23514':'Use a unique sentiment name of up to 60 characters.',
    PT409:'This sentiment was changed. Review the latest version and try again.',PT422:'This workspace can have up to 50 custom sentiments.',
  })
  revalidatePath('/w/'+wid,'layout')
  return ''
}
