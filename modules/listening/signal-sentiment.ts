import { z } from 'zod'
import { sentiments } from '@/modules/workspace/contracts'

export const signalSentiment = z.union([z.enum(sentiments),z.string().regex(
  /^custom_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
)])

export function signalSentimentLabel(code:string,names?:ReadonlyMap<string,string>) {
  return names?.get(code) ?? (code.startsWith('custom_') ? 'Custom sentiment' : code.replaceAll('_',' '))
}
