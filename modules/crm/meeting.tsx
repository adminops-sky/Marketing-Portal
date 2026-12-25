'use client'

import { CrmSummary } from './disclosure'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { displayTime, feedbackFields, type Desk, type Lead, type Reminder, type Save } from './journey'
import s from './sales.module.css'

function Times({ zone, reschedule }: { zone?: string; reschedule?: boolean }) {
  const [start, setStart] = useState('')
  return <fieldset>
    <legend>{zone || 'Africa/Cairo'} · Workspace time</legend>
    <div className={s.pair}>
      <label>{reschedule ? 'New start' : 'Meeting time'} *
        <input type="datetime-local" name="due" required value={start} onChange={e => setStart(e.target.value)} />
      </label>
      <label>{reschedule ? 'New end' : 'End time'} *
        <input type="datetime-local" name="ends" required min={start || undefined} />
      </label>
    </div>
  </fieldset>
}

export function MeetingFields({ desk, lead, user }: { desk: Desk; lead: Lead; user: string }) {
  const [online, setOnline] = useState(false)
  const organizer = desk.staff.some(m => m.id === lead.owner_id) ? lead.owner_id : user
  return <>
    <Times zone={desk.zone} />
    <div className={s.pair}>
      <label>Organizer<select name="organizer" required defaultValue={organizer ?? user}>
        {!desk.staff.some(m => m.id === user) && <option value={user}>You</option>}
        {desk.staff.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select></label>
      <label>Attendees *<input name="attendees" maxLength={500} required defaultValue={lead.contact?.name} /></label>
      <label>Format<select name="mode" value={online ? 'online' : 'in-person'} onChange={e => setOnline(e.target.value === 'online')}>
        <option value="in-person">In person</option><option value="online">Online</option>
      </select></label>
      <label>{online ? 'Meeting link' : 'Location'} *
        <input key={String(online)} type={online ? 'url' : 'text'} name="place" required maxLength={2048}
          placeholder={online ? 'https://…' : 'Address or room'} />
      </label>
    </div>
  </>
}

type Change = (state: string, data?: object) => void

function Feedback({ desk, task, change }: { desk: Desk; task: Reminder; change: Change }) {
  const [missing, setMissing] = useState<string[]>([])
  const fields = feedbackFields(desk.config)
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const draft = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'draft'
    const values = new FormData(e.currentTarget)
    const feedback = Object.fromEntries(fields.map((field, i) => [field.id, String(values.get(String(i)) ?? '').trim()]))
    const blank = draft ? [] : fields.filter(f => f.required && !feedback[f.id]).map(f => f.id)
    setMissing(blank)
    if (!blank.length) change(draft ? 'draft' : 'done', { feedback })
  }
  return <form className={s.form} onSubmit={submit} noValidate>
    <strong>Feedback due{task.appointment?.draft && ' · Draft saved'}</strong>
    {fields.map((f, i) => {
      const value = task.appointment?.draft?.[f.id] ?? ''
      const invalid = missing.includes(f.id)
      const props = { name: String(i), defaultValue: value, required: f.required, 'aria-invalid': invalid }
      return <label key={f.id}>{f.label}{f.required && ' *'}
        {f.choices ? <select {...props}>
          <option value="">Select an answer</option>
          {f.choices.map(choice => <option key={choice}>{choice}</option>)}
        </select> : <textarea {...props} rows={2} maxLength={3000} />}
        {invalid && <span role="alert" className="text-destructive">Answer this question before submitting.</span>}
      </label>
    })}
    <div className={s.actions}>
      <Button type="submit" value="done">Save feedback</Button>
      <Button type="submit" variant="outline" value="draft">Save draft</Button>
    </div>
  </form>
}

function values(e: FormEvent<HTMLFormElement>) {
  e.preventDefault()
  return Object.fromEntries(new FormData(e.currentTarget))
}

function Attendance({ task, change, zone }: { task: Reminder; change: Change; zone?: string }) {
  return <>
    <form className={s.form} onSubmit={e => change('held', values(e))}>
      <label>Who attended *<input name="attended" required maxLength={500} placeholder={task.appointment?.attendees} /></label>
      <div className={s.actions}>
        <Button type="submit">Attended</Button>
        <Button type="button" variant="outline" onClick={() => change('no-show')}>No-show</Button>
      </div>
    </form>
    <details><CrmSummary>Reschedule</CrmSummary>
      <form className={s.form} onSubmit={e => change('scheduled', values(e))}>
        <Times reschedule zone={zone} />
        <Button type="submit">Reschedule meeting</Button>
      </form>
    </details>
    <details><CrmSummary>Cancel meeting</CrmSummary>
      <form className={s.form} onSubmit={e => change('cancelled', values(e))}>
        <label>Cancellation reason *<input name="reason" required maxLength={500} /></label>
        <Button type="submit" variant="outline">Confirm cancellation</Button>
      </form>
    </details>
  </>
}

export function Meeting({ desk, lead, task, save, canEdit }: {
  desk: Desk; lead: Lead; task: Reminder; save: Save; canEdit: boolean
}) {
  const change: Change = (state, data) => save({ kind: 'task', id: lead.id, task: task.id, state, ...data })
  const info = task.appointment
  const host = desk.staff.find(m => m.id === info?.organizer)
  const followup = ['held', 'done', 'no-show'].includes(task.state)
  const label = task.state === 'held' ? 'Attended' : task.state === 'done' ? 'Feedback submitted' : task.state
  return <article className={s.task}>
    <strong>Meeting · {displayTime(task.due, desk.zone)}{task.ends && ' – ' + displayTime(task.ends, desk.zone)}</strong>
    <p>{label} · {desk.zone ?? 'Africa/Cairo'}{host && ' · Organized by ' + host.name}</p>
    {info?.place && <p>{info.mode === 'online'
      ? <a className="underline" href={info.place} target="_blank" rel="noopener noreferrer">Join online meeting</a>
      : 'Location · ' + info.place}</p>}
    {info?.attendees && <p>Invited · {info.attendees}</p>}
    {info?.attended && <p>Attended · {info.attended}</p>}
    {info?.reason && <p>Reason · {info.reason}</p>}
    {task.note && <p>{task.note}</p>}
    {task.feedback && <details><CrmSummary>Submitted feedback</CrmSummary>
      {(info?.fields ?? Object.keys(task.feedback).map(id => ({ id, label: id }))).map(f =>
        <p key={f.id}><strong>{f.label}</strong> · {task.feedback?.[f.id] || 'No answer'}</p>)}
    </details>}
    {canEdit && task.state === 'scheduled' && <Attendance key={task.due} task={task} change={change} zone={desk.zone} />}
    {canEdit && task.state === 'held' && <Feedback key={desk.config.revision} desk={desk} task={task} change={change} />}
    {info?.followup && <p>{info.followup === 'none' ? 'No further action' : 'Callback booked'}</p>}
    {canEdit && followup && !info?.followup && <div className={s.actions}>
      {!lead.closed && <details><CrmSummary>Book callback</CrmSummary>
        <form className={s.form} onSubmit={e => change('followup', { action: 'callback', ...values(e) })}>
          <label>Callback time · {desk.zone ?? 'Africa/Cairo'}<input name="due" type="datetime-local" required /></label>
          <label>Callback notes<input name="note" maxLength={500} /></label>
          <Button type="submit">Book callback</Button>
        </form>
      </details>}
      <Button variant="outline" onClick={() => change('followup', { action: 'none' })}>No further action</Button>
    </div>}
  </article>
}
