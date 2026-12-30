'use client'

import { useRouter } from 'next/navigation'
import { CircleAlert, Clock3, Pause, Play, Square } from 'lucide-react'
import { Fragment, useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react'
import { LiveTime } from '@/components/live-time'
import { Button } from '@/components/ui/button'
import { changeLiveTimer } from './time-actions'
import styles from './operations.module.css'

type Timer = {
  id: string
  task_id: string | null
  state: 'running' | 'paused'
  title?: string | null
  note: string
  elapsed_seconds: number
  resumed_at: string | null
}
type Command = Parameters<typeof changeLiveTimer>[1]
const pendingLabels: Record<Command, string> = {
  start: 'Starting timer',
  pause: 'Pausing timer',
  resume: 'Resuming timer',
  stop: 'Saving time entry',
}

export function WorkTimer({ wid, current, children }: {
  wid: string
  current: Timer[]
  children: ReactNode
}) {
  const router = useRouter()
  const [,startRefresh] = useTransition()
  const refresh = () => startRefresh(()=>router.refresh())
  const [snapshot,setSnapshot] = useState({source:current,timers:current})
  if (snapshot.source!==current) setSnapshot({source:current,timers:current})
  const timers = snapshot.source===current ? snapshot.timers : current
  const [pending, setPending] = useState<{command:Command; id:string|null} | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [formVersion,setFormVersion] = useState(0)
  const locked = useRef(false)
  const setupForm = useRef<HTMLFormElement>(null)

  async function command(operation: Command, id: string | null, form = new FormData()) {
    if (locked.current) return
    locked.current = true
    setPending({command:operation,id})
    setError('')
    setNotice('')
    try {
      const result = await changeLiveTimer(wid,operation,id,form)
      if (result.error || result.timer === undefined) {
        setError(result.error ?? 'The timer change could not be confirmed.')
        if (result.refresh) refresh()
        return
      }
      const timer = result.timer
      // One task has one active timer. On a new day, or with another note, it comes back as another entry.
      const renewed = !!timer && timers.some(item=>item.task_id===timer.task_id && item.id!==timer.id)
      setSnapshot(previous=>{
        if (!timer) return {...previous,timers:previous.timers.filter(item=>item.id!==id)}
        const existing = previous.timers.some(item=>item.task_id===timer.task_id)
        const changed = existing ? previous.timers.map(item=>item.task_id===timer.task_id ? {...timer,title:timer.title??item.title} : item)
          : [...previous.timers,timer]
        return {...previous,timers:changed}
      })
      if (operation === 'start') {
        setupForm.current?.reset()
        setFormVersion(version=>version+1)
      }
      setNotice(renewed ? 'Your earlier time is saved. The timer goes on in another entry.'
        : {start:timer?.continued ? 'Saved timer resumed.' : 'Timer started.',pause:'Timer paused.',resume:'Timer resumed.',stop:'Time entry saved.'}[operation])
      if (operation==='stop' || renewed) refresh()
    } catch {
      setError('The connection was interrupted. Check your timers before trying again.')
      refresh()
    } finally {
      locked.current = false
      setPending(null)
    }
  }

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    if (!form.get('task')) {
      setError('Choose a task before starting the timer.')
      return
    }
    void command('start',null,form)
  }

  return <section className="panel" aria-label="Task timers">
    <header className="panel-header"><div><h2>Task timers</h2>
      {timers.length>0 && <p>{timers.length} active {timers.length===1 ? 'timer' : 'timers'}</p>}
    </div></header>
    {timers.length > 0 && <ul className={styles.activeTimers}>
      {timers.map(timer => <li key={timer.id} aria-busy={pending?.id === timer.id}>
        <div className="min-w-0"><strong className="block wrap-anywhere"><bdi>{timer.title || 'Task timer'}</bdi></strong>
          {timer.note && <small dir="auto" className="block text-muted-foreground wrap-anywhere">{timer.note}</small>}
          <span className={styles.timerStatus} data-state={timer.state}><Clock3 size={15} aria-hidden="true"/>
            {timer.state === 'running' ? 'Running' : 'Paused'}</span></div>
        <strong className="tabular-nums" aria-label="Elapsed time"><LiveTime elapsed={timer.elapsed_seconds} resumed={timer.resumed_at}/></strong>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={!!pending} aria-label={(timer.state === 'running' ? 'Pause ' : 'Resume ') + (timer.title || 'task timer')}
            onClick={() => void command(timer.state === 'running' ? 'pause' : 'resume',timer.id)}>
            {timer.state === 'running' ? <><Pause aria-hidden="true"/>Pause</> : <><Play aria-hidden="true"/>Resume</>}
          </Button>
          <Button type="button" disabled={!!pending} aria-label={'Stop and save ' + (timer.title || 'task timer')}
            onClick={() => void command('stop',timer.id)}><Square aria-hidden="true"/>Stop and save</Button>
        </div>
      </li>)}
    </ul>}
    {children && <form ref={setupForm} className={styles.timerForm} method="post" onSubmit={start} aria-label="Start a task timer">
        <Fragment key={formVersion}>{children}</Fragment>
        <div><Button type="submit" size="lg" disabled={!!pending}><Play aria-hidden="true"/>Start or resume timer</Button></div>
    </form>}
    {error && <p className={styles.timerFeedback + ' px-4 pb-3'} role="alert"><CircleAlert size={16} aria-hidden="true"/>{error}</p>}
    <p className={notice ? styles.timerFeedback + ' px-4 pb-3' : 'sr-only'} role="status">{pending ? pendingLabels[pending.command] : notice}</p>
  </section>
}
