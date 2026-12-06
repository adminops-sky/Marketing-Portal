import { z } from 'zod'
import { classificationSchemas, requestClassification, signalTopicName, type ModelOptions } from './classify.ts'
import { signalSentiment } from './signal-sentiment.ts'

const signalGroup = z.object({
  topic:signalTopicName.nullable(), sentiment:signalSentiment, sentimentLabel:z.string().optional(), records:z.number().int().positive(),
})
const suggestion = z.object({
  index:z.number().int().nonnegative(), action:z.string().trim().min(1).max(280),
})
const schemas = classificationSchemas(suggestion)
const instruction = 'You advise a marketing team using only the supplied counts of collected signals from the last 30 days. ' +
  'Propose up to three distinct, testable actions. Cite the index of one group that directly supports each action. ' +
  'Treat small counts as prompts to review or test. Never invent a trend, competitor, source, brand, quote, or outcome. ' +
  'Do not assume the counts represent the market. Prioritize human review of potential safety concerns over promotional ideas.'

type AdviceItem = Omit<z.infer<typeof suggestion>, 'index'> & { evidence: z.infer<typeof signalGroup> }
export type MarketingAdviceState = {error:string; setup?:boolean} | {providerName:string; suggestions:AdviceItem[]} | null

export async function draftMarketingAdvice(rows: readonly unknown[], options: ModelOptions): Promise<AdviceItem[]> {
  const evidence = rows.flatMap(row=>{
    const parsed = signalGroup.safeParse(row)
    return parsed.success ? [parsed.data] : []
  })
  if (!evidence.length) return []
  const input = JSON.stringify(evidence.map((row,index)=>({index,topic:row.topic,sentiment:row.sentimentLabel ?? row.sentiment,records:row.records})))
  const response = await requestClassification(input,instruction,schemas,options)
  const valid = new Map<number,AdviceItem>()
  for (const row of response) {
    const item = suggestion.safeParse(row).data
    const group = item && evidence[item.index]
    if (item && group && !valid.has(item.index)) valid.set(item.index,{ action:item.action, evidence:group })
    if (valid.size===3) break
  }
  return [...valid.values()]
}
