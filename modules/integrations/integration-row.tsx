import type { ReactNode } from 'react'
import { Check, CircleAlert, CircleDashed, Pause, Wrench } from 'lucide-react'
import type { Standing } from './standing'
import s from './settings.module.css'

const icons={ok:Check,need:CircleAlert,off:CircleDashed,wait:Wrench,paused:Pause}

/** How it stands, as a sign and a word. */
export function StandingMark({standing,children}:{standing?:Standing;children?:ReactNode}) {
  const Icon=standing && icons[standing.tone]
  return <div className={s.standing} data-tone={standing?.tone}>{Icon && <><Icon size={16} aria-hidden/><span>{children ?? standing.label}</span></>}</div>
}

/** One integration: what it is for, how it stands, and the button that opens its forms. */
export function IntegrationRow({name,about,standing,detail,children}:{name:ReactNode;about?:ReactNode;standing?:Standing;detail?:ReactNode;children:ReactNode}) {
  const need=standing?.tone==='need'
  return <li className={s.row}>
    <div><strong>{name}</strong>{about && <p>{about}</p>}</div>
    <StandingMark standing={standing}>{need ? 'Needs your input' : undefined}</StandingMark>
    <div className={s.detail}>{need && <p>{standing.label}</p>}{detail}</div>
    {children}
  </li>
}
