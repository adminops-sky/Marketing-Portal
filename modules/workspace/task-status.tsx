import { BadgeCheck, CircleCheck, CircleMinus, ClipboardCheck, Inbox, ListTodo, Play, RotateCcw } from 'lucide-react'
import { taskStates, type TaskState } from './contracts'
import styles from './task-review.module.css'

const statusIcons = {
  backlog: Inbox, todo: ListTodo, doing: Play, review: ClipboardCheck,
  changes: RotateCcw, approved: BadgeCheck, done: CircleCheck, cancelled: CircleMinus,
} satisfies Record<TaskState, typeof Inbox>

export function TaskStatus({status, variant = 'badge'}: {status: TaskState; variant?: 'badge' | 'label'}) {
  const Icon = statusIcons[status]
  return <span className={variant==='badge' ? 'badge '+styles.statusBadge : styles.statusLabel} data-task-status={status}>
    <Icon size={14} strokeWidth={1.75} aria-hidden="true"/>{taskStates[status]}
  </span>
}
