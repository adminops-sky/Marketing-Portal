'use client'

import { Check } from 'lucide-react'
import { createContext, useContext, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuRadioItemIndicator, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { browserDatabase } from '@/lib/browser-database'
import type { ApplicationDatabase } from '@/lib/database'
import { portalWallTime } from '@/lib/portal-time'
import styles from './presence.module.css'

type Database = NonNullable<Awaited<ReturnType<typeof browserDatabase>>>
type Now = NonNullable<ApplicationDatabase['public']['Functions']['presence_beat']['Returns']>
type Choice = 'busy' | 'meeting' | 'offline' | null

const words = { active:'Online', away:'Away', busy:'Busy', meeting:'In a meeting', offline:'Offline' }
const minute = 60_000
// The database calls somebody offline after the same time without a beat.
const lost = 150_000
const inputs = ['pointermove','pointerdown','keydown','wheel'] as const

const Presence = createContext<{ now:Now; viewer:string; choose:(choice:Choice)=>Promise<boolean> } | null>(null)

/** Tells the database once a minute that this person has the portal open, and keeps the answer: the status of everyone here. */
export function PresenceProvider({ workspace, viewer, on, children }: { workspace:string; viewer:string; on:boolean; children:ReactNode }) {
  const [now,setNow] = useState<Now | null>(null)
  const order = useRef({asked:0,shown:0,at:0})
  /** An answer that arrives late never replaces a newer one. */
  async function ask(question:(db:Database)=>PromiseLike<{data:Now | null;error:unknown}>) {
    const turn = ++order.current.asked
    const db = await browserDatabase()
    const {data,error} = db ? await question(db) : {data:null,error:true}
    if (turn<order.current.shown) return !error
    // Without an answer the last one stays true only as long as a status does.
    if (error && Date.now()-order.current.at<lost) return false
    if (!error) order.current = {...order.current,shown:turn,at:Date.now()}
    setNow(old=>JSON.stringify(old)===JSON.stringify(data) ? old : data)
    return !error
  }
  const send = useEffectEvent((idle:number)=>ask(db=>db.rpc('presence_beat',{wid:workspace,idle})))
  useEffect(()=>{
    if (!on) return
    let input = Date.now(), sent = 0, left = false
    const touched = ()=>{ input = Date.now() }
    const beat = ()=>{
      if (left) return
      sent = Date.now()
      send(Math.min(86400,Math.max(0,Math.round((sent-input)/1000)))).catch(()=>{})
    }
    // After sleep, a hidden tab or a lost network the next beat should not wait for its minute.
    const back = ()=>{ if (document.visibilityState==='visible' && Date.now()-sent>minute/2) beat() }
    beat()
    const timer = window.setInterval(beat,minute)
    for (const name of inputs) window.addEventListener(name,touched,{passive:true,capture:true})
    document.addEventListener('visibilitychange',back)
    window.addEventListener('online',beat)
    return ()=>{
      left = true
      window.clearInterval(timer)
      for (const name of inputs) window.removeEventListener(name,touched,{capture:true})
      document.removeEventListener('visibilitychange',back)
      window.removeEventListener('online',beat)
    }
  },[on,workspace])
  const choose = (choice:Choice)=>ask(db=>db.rpc('choose_presence',{wid:workspace,choice})).catch(()=>false)
  return <Presence value={on && now ? {now,viewer,choose} : null}>{children}</Presence>
}

const never = ()=>()=>{}
/** Parts of a page that arrive late start with what the server sent, and the server never knows who is online. */
function usePresence() {
  const known = useContext(Presence)
  return useSyncExternalStore(never,()=>true,()=>false) ? known : null
}

/** The status in words. Since when somebody is online is there only for those who may see it. */
export function PresenceStatus({ member }: { member:string }) {
  const known = usePresence()
  if (!known) return null
  const status = known.now.people[member] ?? 'offline', since = known.now.since[member]
  return <span className={styles.status} data-status={status}>
    <span className={styles.dot} aria-hidden="true"/>{words[status]}
    {since && <span>{status==='active' ? 'since ' : '· online since '}<time dateTime={since}>{portalWallTime(since).time}</time></span>}
  </span>
}

/** Beside a name in a list: only for people who are there, with the word as a tooltip and for screen readers. */
export function PresenceDot({ member }: { member:string }) {
  const status = usePresence()?.now.people[member]
  return status ? <span className={styles.status} data-status={status} title={words[status]}>
    <span className={styles.dot} aria-hidden="true"/><span className="sr-only">{words[status]}</span>
  </span> : null
}

const choices = [
  { value:'online', status:'active', label:'Online', about:'Away by itself after 5 quiet minutes' },
  { value:'busy', status:'busy', label:'Busy' },
  { value:'meeting', status:'meeting', label:'In a meeting for 1 hour' },
  { value:'offline', status:'offline', label:'Offline', about:'Nobody sees that you are here' },
] as const

/** The own status, chosen in the account menu. */
export function PresenceChoice() {
  const known = usePresence()
  const [pending,start] = useTransition()
  if (!known?.now.mine) return null
  const {chosen,until} = known.now.mine
  return <><DropdownMenuRadioGroup<NonNullable<Choice> | 'online'> aria-label="Your status" value={chosen ?? 'online'} disabled={pending} onValueChange={value=>start(async()=>{
    if (!await known.choose(value==='online' ? null : value)) toast.error('Your status was not saved. Try again.')
  })}>
    <div className="menu-caption">Your status: {words[known.now.people[known.viewer] ?? 'offline']}{chosen && until ? ' until '+portalWallTime(until).time : ''}</div>
    {choices.map(({value,status,label,...more})=><DropdownMenuRadioItem className="menu-item" key={value} value={value} closeOnClick={false}>
      <span className={styles.choice} data-status={status}><span className={styles.dot} aria-hidden="true"/></span>
      <span className="menu-item-label">{label}{'about' in more && <small className={styles.about}>{more.about}</small>}</span>
      <DropdownMenuRadioItemIndicator><Check size={15} className="menu-selected" aria-hidden="true"/></DropdownMenuRadioItemIndicator>
    </DropdownMenuRadioItem>)}
  </DropdownMenuRadioGroup><DropdownMenuSeparator className="menu-divider"/></>
}

const noteEvent = 'jupiter-presence-note'
function subscribe(change:()=>void) {
  window.addEventListener(noteEvent,change)
  return ()=>window.removeEventListener(noteEvent,change)
}

/** What is recorded, for everyone, until they have read it on this device. */
export function PresenceNote({ workspace }: { workspace:string }) {
  const known = usePresence()
  const key = noteEvent+':'+workspace+':'+known?.viewer
  const [closed,setClosed] = useState(false)
  const read = useSyncExternalStore(subscribe,()=>{ try { return localStorage.getItem(key)!==null } catch { return false } },()=>true)
  if (!known?.now.mine || read || closed) return null
  return <aside className={styles.note} aria-label="About presence">
    <p><strong>Colleagues see whether you are online.</strong> Owners, admins and your managers also see since when. Only your latest
      visit is kept. Choose your status in the account menu. With Offline nobody sees that you are here.</p>
    <Button type="button" variant="outline" onClick={()=>{
      setClosed(true)
      try { localStorage.setItem(key,'1') } catch { /* It comes back with the next page load. */ }
      window.dispatchEvent(new Event(noteEvent))
    }}>OK</Button>
  </aside>
}
