import { sentiments } from '../workspace/contracts.ts'
import type { Signal } from '@/modules/workspace/data'
import type { Platform } from './scrapecreators'

export const platformNames: Record<Platform,string> = {
  instagram:'Instagram', facebook_page:'Facebook Page', facebook_group:'Facebook group', tiktok:'TikTok', tiktok_search:'TikTok search',
}

const capital = (text:string) => text.charAt(0).toUpperCase()+text.slice(1)
export const signalTopicLabel = capital

/** One color for each sentiment, the same in charts and beside the word. */
export const sentimentColors:Record<typeof sentiments[number],string> = {
  positive:'#43836d', negative:'#b65f59', neutral:'#708297', inquiry:'#527fb0',
  sarcasm:'#926c99', noise:'#8f7a55', unclear:'#688f97', unclassified:'#94918d',
}

export type SignalChoice = {value:string;label:string;color?:string;retired?:boolean}
/** The built-in sentiments, then the ones this workspace added. A retired one stays readable but cannot be chosen again. */
export const sentimentChoices = (custom:readonly {code:string;name:string;archived:boolean}[]|null):SignalChoice[] => [
  ...sentiments.map(value=>({value,label:capital(value),color:sentimentColors[value]})),
  ...(custom ?? []).map(({code,name,archived})=>({value:code,label:name,retired:archived})),
]

// The choices a list keeps in its address. Opening a signal carries them along, so the way back returns to the same rows.
const listKeys = new Set(['q','sentiment','source','client','topic','evidence','segment','flag','period','parent','order','project','days','category','from','size','page','id'])
/** Reads them back from an address or a form. Everything else is dropped. */
export function listQuery(value:unknown) {
  return new URLSearchParams([...new URLSearchParams(typeof value==='string' ? value.slice(0,2000) : '')].filter(([key])=>listKeys.has(key)))
}

/** The start of a text for a spoken name. Counts whole characters: half an emoji differs between server and browser. */
export const textStart = (text:string,length:number) => [...text.trim()].slice(0,length).join('').trim()

export const signalKind = (signal:Signal) => platformNames[signal.sources.platform as keyof typeof platformNames]+' '+signal.evidence_kind
export const signalName = ({sources:{name,brand_name}}:Signal,brand?:boolean) => brand && !name.includes(brand_name) ? brand_name+' · '+name : name

/** Only what the platform reported. A number that was not reported is left out, never shown as 0. */
export const signalNumbers = (signal:Signal) => Object.entries({Reactions:signal.reactions,Comments:signal.comment_count,Shares:signal.shares,Views:signal.views})
  .filter((entry):entry is [string,number]=>entry[1]!=null)
