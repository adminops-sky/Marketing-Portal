'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { BulkPick } from '@/components/bulk-actions'
import type { Signal } from '@/modules/workspace/data'
import type { SignalAbilities } from './signal-access'
import { SignalFlag, SignalTime } from './signal-facts'
import { SignalActions, useReview } from './signal-controls'
import { signalKind, signalName, signalNumbers, signalTopicLabel as capital, textStart, type SignalChoice } from './signal-labels'
import s from './signal-record.module.css'

function Text({text}:{text:string}) {
  const [open,setOpen] = useState(false)
  const [cut,setCut] = useState(false)
  const box = useRef<HTMLParagraphElement>(null)
  useEffect(()=>{
    if (open || !box.current) return
    const watch = new ResizeObserver(([{target}])=>setCut(target.scrollHeight>target.clientHeight+1))
    watch.observe(box.current)
    return ()=>watch.disconnect()
  },[open])
  return <div className={s.text}>
    <p ref={box} dir="auto" data-open={open || undefined}>{text || 'Text unavailable'}</p>
    {(cut || open) && <button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>{open ? 'Show less' : 'Show more'}</button>}
  </div>
}

/** One post or comment in a list. The name opens its page. */
export function SignalRow({wid,signal,href,back,sentiments,can,client,competitors,reply}:{
  wid:string;signal:Signal;href:string;back:string;sentiments:SignalChoice[];can:SignalAbilities;client?:string;competitors?:boolean
  /** A comment under its post, which already says where it was written. */
  reply?:boolean
}) {
  const name = reply ? 'Comment' : signalName(signal,competitors)
  // Many rows share a source, so the spoken names of the buttons start with the text too.
  const about = name+', '+textStart(signal.content,40)
  const review = useReview({wid,signal,name:about,sentiments,can})
  const facts = [['Category',competitors && signal.post_category],['Topic',signal.topic],['Segment',signal.segment!=='unassigned' && signal.segment]]
    .filter((fact):fact is [string,string]=>!!fact[1])
  const numbers = signalNumbers(signal)
  return <article className={'panel '+s.signal} aria-label={name} aria-busy={review.pending || undefined}>
    <header>
      <BulkPick id={signal.id}/>
      <Link href={href} prefetch={false} className={s.name}><strong><bdi>{name}</bdi></strong></Link>
      <small>{client && <><bdi>{client}</bdi> · </>}{!reply && <>{signalKind(signal)} · </>}<SignalTime signal={signal}/></small>
      <span className={s.state}><SignalFlag signal={signal}/>{review.sentiment}</span>
    </header>
    <Text text={signal.content}/>
    {facts.length+numbers.length>0 && <ul className={s.facts}>
      {facts.map(([label,value])=><li key={label}>{label} <strong><bdi>{capital(value)}</bdi></strong></li>)}
      {numbers.map(([label,value])=><li key={label}>{label} <strong>{value.toLocaleString('en')}</strong></li>)}
    </ul>}
    <footer>
      {review.status}
      {signal.evidence_kind==='post' && <Link href={href+'#comments'} prefetch={false} className="quiet-link">Comments</Link>}
      {signal.url && <a href={signal.url} rel="noreferrer" target="_blank" className="quiet-link">Open original <ArrowUpRight size={14} aria-hidden="true"/></a>}
      <SignalActions {...{wid,signal,can,back,competitors}} name={about}/>
    </footer>
    {review.error && <p role="alert" className="action-error">{review.error}</p>}
  </article>
}
