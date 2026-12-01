'use client'

import { useRouter } from 'next/navigation'
import { CircleAlert, Clock3, Pause, Play, Square } from 'lucide-react'
import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { LiveTime } from '@/components/live-time'
import { Button } from '@/components/ui/button'
import { changeLiveTimer } from './time-actions'
import styles from './operations.module.css'

type Timer = {
  id: string
  state: 'running' | 'paused'
  task_id: string | null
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

export function WorkTimer({ wid, current, taskNames, children }: {
  wid: string
  current: Timer | null
  taskNames: Record<string,string>
  children: ReactNode
}) {
  const router = useRouter()
  const snapshot = current ? [current.id,current.state,current.resumed_at,current.elapsed_seconds].join(':') : 'idle'
  const [optimistic, setOptimistic] = useState<{snapshot:string;timer:Timer|null}>()
  const timer = optimistic?.snapshot===snapshot ? optimistic.timer : current
  const [pending, setPending] = useState<Command|null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const locked = useRef(false)
  const setupForm = useRef<HTMLFormElement>(null)
  const setTimer = (timer:Timer|null) => setOptimistic({snapshot,timer})

  async function command(operation: Command, form = new FormData()) {
    if (locked.current) return
    if (operation!=='start' && !timer) return
    locked.current = true
    setPending(operation)
    setError('')
    setNotice('')
    const previous = timer
    const now = Date.now()
    if (operation==='start') {
      setTimer({id:'',state:'running',elapsed_seconds:0,resumed_at:new Date(now).toISOString(),
        task_id:String(form.get('task') || '') || null,note:String(form.get('note') || '')})
    } else if (previous) {
      const elapsed = previous.elapsed_seconds + (previous.resumed_at ? Math.max(0,Math.floor((now-Date.parse(previous.resumed_at))/1000)) : 0)
      setTimer({...previous,elapsed_seconds:elapsed,state:operation==='resume'?'running':'paused',
        resumed_at:operation==='resume'?new Date(now).toISOString():null})
    }
    try {
      const result = await changeLiveTimer(wid,operation,previous?.id??null,form)
      if (result.error || result.timer===undefined) {
        setTimer(previous)
        setError(result.error ?? 'The timer change could not be confirmed.')
        if (result.refresh) router.refresh()
        return
      }
      setTimer(result.timer)
      if (operation==='stop') {
        setupForm.current?.reset()
        setNotice('Time entry saved.')
        router.refresh()
      }
    } catch {
      setTimer(previous)
      setError('The connection was interrupted. Check the current timer before trying again.')
      router.refresh()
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
    void command('start',form)
  }

  const state = timer?.state==='running' ? 'Running' : timer ? 'Paused' : 'Ready to start'
  return <section className={'panel timer '+styles.timerPanel} aria-label="Work timer" data-state={timer?.state ?? 'idle'}>
    <div className="timer-display">
      <span className={styles.timerStatus} data-state={timer?.state}><Clock3 size={16} aria-hidden="true"/>{pending==='stop' ? 'Saving' : state}</span>
      <strong aria-label="Elapsed time"><LiveTime elapsed={timer?.elapsed_seconds??0} resumed={timer?.resumed_at??null}/></strong>
      {timer && <p dir="auto">{timer.note || (timer.task_id && taskNames[timer.task_id]) || 'Workspace time'}</p>}
    </div>
    <div className={styles.timerControls}>
      {children && <form ref={setupForm} className="form-grid" method="post" onSubmit={start} hidden={!!timer}>
        {children}
        <div className="form-actions"><Button type="submit" size="lg" disabled={!!pending}><Play aria-hidden="true"/>Start timer</Button></div>
      </form>}
      {timer && <div className="timer-form" aria-busy={Boolean(pending)}>
        <Button type="button" variant="outline" size="lg" disabled={!!pending}
          onClick={()=>void command(timer.state==='running'?'pause':'resume')}>
          {timer.state==='running'?<><Pause aria-hidden="true"/>Pause</>:<><Play aria-hidden="true"/>Resume</>}
        </Button>
        <Button type="button" size="lg" disabled={!!pending} onClick={()=>void command('stop')}>
          <Square aria-hidden="true"/>{pending==='stop'?'Saving…':'Stop and save'}
        </Button>
      </div>}
      {error && <p className={styles.timerFeedback} role="alert"><CircleAlert size={16} aria-hidden="true"/>{error}</p>}
      <p className={notice ? styles.timerFeedback : 'sr-only'} role="status">{pending ? pendingLabels[pending] : notice || state}</p>
    </div>
  </section>
}
