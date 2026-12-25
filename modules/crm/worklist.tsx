'use client'

import { useState } from 'react'
import { CalendarDays, ChevronRight, Clock3, GitPullRequest, Phone, UserPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import styles from './worklist.module.css'

// Isolated design review. These examples never initiate calls, assignments or messages.
const agentWork = [
  { category: 'Overdue', icon: Phone, name: 'Ahmed Mostafa', action: 'Call back', time: '15 min late', source: 'Referral', detail: 'Qualified lead. The last call went unanswered. Call back at the agreed time.' },
  { category: 'New leads', icon: UserPlus, name: 'منى خالد', action: 'First contact', time: 'Due in 8 min', source: 'Instagram form', detail: 'Requested a WhatsApp follow-up. Confirm the preferred area and budget before qualification.' },
  { category: 'Follow-ups', icon: Clock3, name: 'Nour Farid', action: 'Confirm budget', time: '11:30 am', source: 'Website', detail: 'The customer requested a second consultation. Record the budget range and agree on a time.' },
  { category: 'Meetings', icon: CalendarDays, name: 'Karim Hassan', action: 'Online meeting', time: '2 pm', source: 'Facebook form', detail: 'Review the proposal together. Record attendance and the next action after the meeting.' },
]
const teamWork = [
  { category: 'Approvals', icon: GitPullRequest, name: 'Assignment conflict', action: 'Review two matches', time: 'Backup in 3 min', source: 'Summer Sale', detail: 'The campaign and Arabic language rules both matched. The inquiry is unassigned until a manager selects one eligible agent.' },
  { category: 'Unassigned', icon: UserPlus, name: 'طلب استشارة', action: 'Choose an owner', time: 'Waiting 9 min', source: 'Website', detail: 'No eligible team members are available. Review team capacity before assigning this inquiry.' },
  { category: 'Overdue', icon: Phone, name: 'Ahmed Mostafa', action: 'Check callback', time: '15 min late', source: 'Sara Ali', detail: 'The callback is overdue. Sara remains responsible for the next attempt.' },
  { category: 'Approvals', icon: GitPullRequest, name: 'Transfer request', action: 'Review location', time: 'Waiting 4 min', source: 'Sara Ali', detail: 'The preferred area now matches the East team. Sara owns the 3 pm callback until a manager approves the transfer.' },
]

export function Worklist({ team }: { team: boolean }) {
  const [filter, setFilter] = useState('All')
  const [sample, setSample] = useState(true)
  const examples = team ? teamWork : agentWork
  const items = sample ? examples : []
  const visible = items.filter(item => filter === 'All' || item.category === filter)
  const filters = ['All', ...new Set(examples.map(item => item.category))]

  return (
    <div className={styles.list}>
      <div className={styles.heading}>
        <h2>{team ? 'Needs attention' : 'Next actions'}</h2>
        <Button variant="outline" onClick={() => {setSample(!sample); setFilter('All')}}>
          {sample ? 'Hide sample data' : 'Show sample data'}
        </Button>
      </div>
      <div className={styles.filters} role="group" aria-label="Filter work">
        {filters.map(label => (
          <button key={label} aria-pressed={label === filter} onClick={() => setFilter(label)}>
            {label} <strong>{label === 'All' ? items.length : items.filter(row => row.category === label).length}</strong>
          </button>
        ))}
      </div>
      <p className={styles.caption} role="status">
        {sample ? 'Sample data · Read-only preview' : 'No live data connected'}
        <span>{visible.length} {visible.length === 1 ? 'item' : 'items'}</span>
      </p>
      {visible.length === 0 ? (
        <p className="p-6 text-sm">{team ? 'No items need review.' : 'No actions due.'} Assigned work will appear here.</p>
      ) : visible.map(({category, icon: Icon, name, action, time, source, detail}) => (
        <Sheet key={name}>
          <SheetTrigger className={styles.row}>
            <Icon size={18} aria-hidden="true" />
            <span><bdi>{name}</bdi><small>{source}</small></span>
            <span>{action}<small>{category}</small></span>
            <strong data-urgent={category === 'Overdue'}>{time}</strong>
            <ChevronRight size={16} aria-hidden="true" />
          </SheetTrigger>
          <SheetContent>
            <SheetHeader>
              <SheetTitle><bdi>{name}</bdi></SheetTitle>
              <SheetDescription>Sample data · {category}</SheetDescription>
            </SheetHeader>
            <div className="mx-4 grid gap-3 border-t pt-4 text-sm">
              <h3 className="font-semibold">{action}</h3>
              <p>{detail}</p>
              <p className="text-muted-foreground">{source} · {time}</p>
            </div>
          </SheetContent>
        </Sheet>
      ))}
    </div>
  )
}
