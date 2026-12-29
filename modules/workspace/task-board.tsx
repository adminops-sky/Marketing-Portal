'use client'

import Link from 'next/link'
import { CalendarDays, GripVertical } from 'lucide-react'
import { Fragment, useId, useOptimistic, useRef, useState, useTransition, type DragEvent, type ReactNode } from 'react'
import { FormSelect } from '@/components/ui/filter-select'
import { moveErrors, TaskMoveMenu, type MoveResult } from './task-controls'
import { TaskStatus } from './task-status'
import { taskStates, type TaskState } from './contracts'
import styles from './task-board.module.css'

type BoardTask = {
  id: string
  title: string
  status: TaskState
  href: string
  links: ReactNode
  assignee: ReactNode
  review: ReactNode
  removal: ReactNode
  source: ReactNode
  due: ReactNode
  risk: ReactNode
  loggedTime?:ReactNode
  priority: string
  moves: TaskState[]
}

const columns = Object.entries(taskStates) as [TaskState, string][]

export function TaskBoard({ tasks, moveAction }: {
  tasks: BoardTask[]
  moveAction: (form: FormData) => Promise<MoveResult>
}) {
  const boardId = useId()
  const board = useRef<HTMLDivElement>(null)
  const jumpTarget = useRef<HTMLElement | null>(null)
  const [dragged, setDragged] = useState<BoardTask | null>(null)
  const [destination, setDestination] = useState<TaskState | null>(null)
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean } | null>(null)
  const [moving, startMove] = useTransition()
  const [shownTasks, showMove] = useOptimistic(tasks, (current, change: { id: string; status: TaskState }) =>
    current.map(task => task.id === change.id ? { ...task, status: change.status } : task))
  const byStatus = new Map(columns.map(([key]) => [key, [] as BoardTask[]]))
  for (const task of shownTasks) byStatus.get(task.status)?.push(task)

  function move(task: BoardTask, status: TaskState) {
    if (moving) return
    const form = new FormData()
    form.set('task', task.id)
    form.set('status', status)
    setFeedback({ message: 'Moving ' + task.title + '…' })
    startMove(async () => {
      showMove({ id: task.id, status })
      let result: MoveResult
      try {
        result = await moveAction(form)
      } catch {
        result = 'server'
      }
      setFeedback(result === 'saved'
        ? { message: task.title + ' moved to ' + taskStates[status] + '.' }
        : { message: moveErrors[result], error: true })
      if (document.activeElement === document.body) {
        document.getElementById(boardId + '-' + task.id)?.focus({ preventScroll: true })
      }
    })
  }

  function startDrag(event: DragEvent<HTMLElement>, task: BoardTask) {
    if (event.target !== event.currentTarget) return
    if (moving || !task.moves.length) {
      event.preventDefault()
      return
    }
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('application/x-marketing-portal-task', task.id)
    setDragged(task)
  }

  function endDrag() {
    setDragged(null)
    setDestination(null)
  }

  function drop(event: DragEvent<HTMLElement>, status: TaskState) {
    if (!dragged?.moves.includes(status)) return
    event.preventDefault()
    endDrag()
    move(dragged, status)
  }

  function jump(status: string) {
    const lane = document.getElementById(boardId+'-'+status)
    if (!board.current || !lane) return
    const viewport = board.current.getBoundingClientRect()
    const target = lane.getBoundingClientRect()
    const rtl = getComputedStyle(board.current).direction==='rtl'
    board.current.scrollBy({left:rtl ? target.right-viewport.right : target.left-viewport.left})
    jumpTarget.current = lane
  }

  return <div>
    <div className={styles.boardBar}>
      <p className={styles.total}>{tasks.length} {tasks.length === 1 ? 'task' : 'tasks'}</p>
      <FormSelect className={styles.jump} label="Jump to task status" hideLabel value="" placeholder="Jump to status"
        options={columns.map(([value,label])=>({value,label:label+' ('+(byStatus.get(value)?.length ?? 0)+')'}))}
        onValueChange={jump} finalFocus={()=>{
          const lane = jumpTarget.current
          jumpTarget.current = null
          return lane ?? true
        }}/>
      <p className={`${styles.feedback} ${feedback?.error ? styles.error : ''}`} role="status">
        {feedback?.message ?? <span className={styles.dragHint}>{tasks.some(task=>task.moves.length) ? 'Drag a card or use its move menu.' : 'Use the status menu to jump to a column.'}</span>}
      </p>
    </div>
    <div ref={board} className={styles.board} role="region" tabIndex={0} aria-label="Task board">
      {columns.map(([status]) => {
        const heading = boardId + '-' + status
        const canDrop = Boolean(dragged?.moves.includes(status))
        const cards = byStatus.get(status) ?? []
        return <section key={status} className={styles.column} aria-labelledby={heading} data-status={status}
          data-drop-target={canDrop || undefined} data-drop-active={(canDrop && destination === status) || undefined}
          onDragOver={event => {
            if (!canDrop) return
            event.preventDefault()
            event.dataTransfer.dropEffect = 'move'
            setDestination(status)
          }}
          onDragLeave={event => {
            if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
            setDestination(current => current === status ? null : current)
          }}
          onDrop={event => drop(event, status)}>
          <div className={styles.columnHeading}>
            <h2 id={heading} tabIndex={-1}><TaskStatus status={status} variant="label"/></h2><span className={styles.columnCount} aria-label={cards.length + (cards.length===1 ? ' task' : ' tasks')}>{cards.length}</span>
          </div>
          {!cards.length && <p className={styles.empty}>{canDrop ? 'Drop task here' : 'No tasks'}</p>}
          {cards.map(task =>
            <article key={task.id} id={boardId + '-' + task.id} tabIndex={-1} className={styles.card}
              draggable={task.moves.length > 0 && !moving} data-dragging={dragged?.id === task.id || undefined}
              onDragStart={event => startDrag(event, task)} onDragEnd={endDrag}>
              <div className={styles.title}>
                {/* A link would drag its address instead of the card. */}
                <strong dir="auto"><Link prefetch={false} draggable={false} href={task.href}>{task.title}</Link></strong>
                {task.moves.length > 0 && <div className={styles.cardActions}>
                  <GripVertical size={16} aria-hidden="true"/>
                  <TaskMoveMenu title={task.title} status={task.status} moves={task.moves} pending={moving}
                    onMove={next=>move(task,next)} iconOnly/>
                </div>}
              </div>
              {task.links && <div className={styles.cardLinks}><Fragment key={'links-'+task.id}>{task.links}</Fragment></div>}
              <div className={styles.cardMeta}>
                {task.priority !== 'normal' && <span className={styles.priority} data-priority={task.priority}>{task.priority}</span>}
                {task.loggedTime && <span>Logged time · <Fragment key={'time-'+task.id}>{task.loggedTime}</Fragment></span>}
                <span><CalendarDays size={13} aria-hidden="true"/><Fragment key={'due-'+task.id}>{task.due}</Fragment></span>
                <Fragment key={'risk-'+task.id}>{task.risk}</Fragment>
                <Fragment key={'source-'+task.id}>{task.source}</Fragment>
              </div>
              <div className={styles.cardFooter}>{task.assignee}</div>
              <Fragment key={'review-'+task.id}>{task.review}</Fragment>
              {task.removal && <div className={styles.cardFooter}>{task.removal}</div>}
            </article>,
          )}
        </section>
      })}
    </div>
  </div>
}
