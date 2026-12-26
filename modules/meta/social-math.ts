import { z } from 'zod'
import { portalWallTime } from '../../lib/portal-time.ts'
import type { Provider, SocialSnapshot } from './social-contracts.ts'
import type { Json } from '../../lib/database.types.ts'

function shift(day:string,days:number) {
  return new Date(Date.parse(day)+days*86_400_000).toISOString().slice(0,10)
}
export function observationWindow(days:unknown,asOf:unknown,now=new Date()) {
  const size=days==='7'?7:days==='90'?90:30
  const today=portalWallTime(now).day
  const anchor=z.iso.date().safeParse(asOf).data
  const end=anchor && anchor<=today && anchor>='2010-01-01'?anchor:today
  const start=shift(end,1-size)
  return {size,today,start,end,now:now.getTime(),previous:shift(start,-size),previousEnd:shift(start,-1)}
}

export function field(row:Json|undefined,key:string) {
  return row && typeof row==='object' && !Array.isArray(row)?row[key]:null
}
export function numberAt(row:Json|undefined,key:string) {
  const value=field(row,key)
  return typeof value==='number' && Number.isFinite(value)?value:null
}
export function reportRows(rows:SocialSnapshot[],range:ReturnType<typeof observationWindow>,provider:Provider) {
  const byDay=new Map(rows.map(row=>[row.day,row]))
  const snapshots=[...byDay.values()].sort((a,b)=>b.day.localeCompare(a.day))
  const selected=snapshots.filter(row=>row.day>=range.start && row.day<=range.end)
  const prior=snapshots.filter(row=>row.day>=range.previous && row.day<range.start)
  const current=selected[0]
  const previous=prior[0]
  const totals=current?.metrics
  const currency=field(totals,'currency')
  const primary=provider==='meta_ads'?'spend':'followers'
  const days=Array.from({length:range.size},(_,i)=>shift(range.start,i))
  const readings=(key:string,offset:number)=>days.map(selectedDay=>{
    const day=shift(selectedDay,offset)
    const metrics=byDay.get(day)?.metrics
    const comparable=provider!=='meta_ads' || (typeof currency==='string' && currency!=='' && currency===field(metrics,'currency'))
    return {day,value:comparable?numberAt(metrics,key):null}
  })
  const trendFor=(key:string)=>readings(key,0)
  const previousFor=(key:string)=>readings(key,-range.size)
  const points=trendFor(primary)
  const delta=(key:string)=>{
    const a=numberAt(totals,key)
    const b=numberAt(previous?.metrics,key)
    if (a===null || b===null || (provider==='meta_ads' && (!field(totals,'currency') ||
      field(totals,'currency')!==field(previous?.metrics,'currency')))) return null
    return a-b
  }
  const rank=provider==='meta_ads'?'clicks':provider==='tiktok'?'views':'likes'
  const historical=new Map<string,number>()
  if (provider==='facebook'||provider==='instagram') {
    // Overlapping backfills can revise a period. Prefer its newest measured value.
    for (const row of selected) {
      const series=field(row.metrics,'daily')
      if (!series || typeof series!=='object' || Array.isArray(series)) continue
      for (const [day,value] of Object.entries(series)) {
        if (!historical.has(day) && typeof value==='number' && Number.isFinite(value)) historical.set(day,value)
      }
    }
  }
  const top=Array.isArray(current?.content)?current.content.filter(post=>{
    if (provider==='meta_ads') return true
    const date=field(post,'published')
    if (typeof date!=='string'|| !Number.isFinite(Date.parse(date))) return false
    const day=portalWallTime(date).day
    if (day<range.start || day>range.end) return false
    if (provider==='tiktok') historical.set(day,(historical.get(day)??0)+1)
    return true
  }).sort((a,b)=>(numberAt(b,rank)??-1)-(numberAt(a,rank)??-1)).slice(0,10):[]
  const history=days.some(day=>historical.has(day)) ? {
    label:provider==='tiktok'?'Sampled videos by publication day (Cairo)':
      provider==='facebook'?'Daily views by period end (UTC)':'Daily reach by period end (UTC)',
    points:days.map(day=>({day,value:historical.get(day)??null})),
  } : null
  return {points,trendFor,previousFor,history,current,previous,delta,top,rank,observed:selected.length,previousObserved:prior.length}
}
