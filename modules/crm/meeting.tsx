'use client'

import { CrmSummary } from './disclosure'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { RecordActions, RecordField, RecordForm } from '@/modules/workspace/record-sheet'
import { displayTime, feedbackFields, type Desk, type Lead, type Reminder, type Save } from './journey'
import s from './sales.module.css'

function Times({ zone = 'Africa/Cairo', reschedule }: { zone?: string; reschedule?: boolean }) {
  const [start, setStart] = useState('')
  return <div className={s.pair}>
    <RecordField label={reschedule ? 'New start' : 'Meeting time'} type="datetime-local" name="due" required value={start}
      onChange={event => setStart(event.target.value)} hint={'Times in ' + zone}/>
    <RecordField label={reschedule ? 'New end' : 'End time'} type="datetime-local" name="ends" required min={start || undefined}/>
  </div>
}

export function MeetingFields({ desk, lead, user }: { desk: Desk; lead: Lead; user: string }) {
  const [mode, setMode] = useState('in-person')
  const online = mode === 'online'
  const known = (id: string | null) => desk.staff.some(member => member.id === id)
  return <>
    <Times zone={desk.zone}/>
    <div className={s.pair}>
      <FormSelect label="Organizer" name="organizer" defaultValue={known(lead.owner_id) ? lead.owner_id! : user}
        options={[...(known(user) ? [] : [{ value: user, label: 'You' }]), ...desk.staff.map(member => ({ value: member.id, label: member.name }))]}/>
      <RecordField label="Attendees" name="attendees" maxLength={500} required defaultValue={lead.contact?.name}/>
      <FormSelect label="Format" name="mode" value={mode} onValueChange={setMode} options={[{ value: 'in-person', label: 'In person' }, { value: 'online', label: 'Online' }]}/>
      <RecordField key={mode} label={online ? 'Meeting link' : 'Location'} type={online ? 'url' : 'text'} name="place" required maxLength={2048}
        placeholder={online ? 'https://…' : 'Address or room'}/>
    </div>
  </>
}

type Change = (state: string, data: object, done?: () => void) => void

function Feedback({ desk, task, change }: { desk: Desk; task: Reminder; change: Change }) {
  const fields = feedbackFields(desk.config)
  return <RecordForm label="Meeting feedback" save={(data, done, button) => change(button === 'draft' ? 'draft' : 'done',
    { feedback: Object.fromEntries(fields.map((field, i) => [field.id, (data[i] ?? '').trim()])) }, done)}>
    <strong>Feedback due{task.appointment?.draft && ' (draft saved)'}</strong>
    {fields.map((field, i) => {
      const props = { label: field.label, name: String(i), required: field.required, defaultValue: task.appointment?.draft?.[field.id] ?? '' }
      return field.choices ? <FormSelect key={field.id} {...props} placeholder="Choose an answer" options={field.choices.map(value => ({ value, label: value }))}/>
        : <RecordField key={field.id} {...props} multiline maxLength={3000}/>
    })}
    <RecordActions submit="Save feedback"><Button type="submit" variant="outline" value="draft" formNoValidate>Save draft</Button></RecordActions>
  </RecordForm>
}

function Attendance({ task, change, zone }: { task: Reminder; change: Change; zone?: string }) {
  return <>
    <RecordForm label="Attendance" save={(data, done) => change('held', data, done)}>
      <RecordField label="Who attended" name="attended" required maxLength={500} placeholder={task.appointment?.attendees}/>
      <RecordActions submit="Attended"><Button type="button" variant="outline" onClick={() => change('no-show', {})}>No-show</Button></RecordActions>
    </RecordForm>
    <details><CrmSummary>Reschedule</CrmSummary>
      <RecordForm label="Reschedule meeting" save={(data, done) => change('scheduled', data, done)}><Times reschedule zone={zone}/><RecordActions submit="Reschedule meeting"/></RecordForm>
    </details>
    <details><CrmSummary>Cancel meeting</CrmSummary>
      <RecordForm label="Cancel meeting" save={(data, done) => change('cancelled', data, done)}>
        <RecordField label="Cancellation reason" name="reason" required maxLength={500}/><RecordActions submit="Confirm cancellation"/></RecordForm>
    </details>
  </>
}

export function Meeting({ desk, lead, task, save, canEdit }: {
  desk: Desk; lead: Lead; task: Reminder; save: Save; canEdit: boolean
}) {
  const change: Change = (state, data, done) => save({ kind: 'task', id: lead.id, task: task.id, state, ...data }, done)
  const info = task.appointment
  const host = desk.staff.find(m => m.id === info?.organizer)
  const followup = ['held', 'done', 'no-show'].includes(task.state)
  const label = { held: 'Attended', done: 'Feedback submitted', scheduled: 'Planned', cancelled: 'Cancelled', 'no-show': 'Nobody came' }[task.state] ?? task.state
  const start = displayTime(task.due, desk.zone), end = task.ends && displayTime(task.ends, desk.zone), day = start.split(', ')[0] + ', '
  return <article className={s.task}>
    <strong>Meeting on {start}{end && ' to ' + (end.startsWith(day) ? end.slice(day.length) : end)}</strong>
    <p>{label}{host && <>, organized by <bdi>{host.name}</bdi></>}</p>
    {info?.place && <p>{info.mode === 'online'
      ? <a className="underline" href={info.place} target="_blank" rel="noopener noreferrer">Join online meeting</a>
      : 'Location: ' + info.place}</p>}
    {info?.attendees && <p>Invited: {info.attendees}</p>}
    {info?.attended && <p>Attended: {info.attended}</p>}
    {info?.reason && <p>Reason: {info.reason}</p>}
    {task.note && <p>{task.note}</p>}
    {task.feedback && <details><CrmSummary>Submitted feedback</CrmSummary>
      {(info?.fields ?? Object.keys(task.feedback).map(id => ({ id, label: id }))).map(f =>
        <p key={f.id}><strong>{f.label}:</strong> {task.feedback?.[f.id] || 'No answer'}</p>)}
    </details>}
    {canEdit && task.state === 'scheduled' && <Attendance key={task.due} task={task} change={change} zone={desk.zone} />}
    {canEdit && task.state === 'held' && <Feedback key={desk.config.revision} desk={desk} task={task} change={change} />}
    {info?.followup && <p>{info.followup === 'none' ? 'No further action' : 'Callback booked'}</p>}
    {canEdit && followup && !info?.followup && <div className={s.actions}>
      {!lead.closed && <details><CrmSummary>Book callback</CrmSummary>
        <RecordForm label="Book callback" save={(data, done) => change('followup', { action: 'callback', ...data }, done)}>
          <RecordField label="Callback time" name="due" type="datetime-local" required hint={'Times in ' + (desk.zone ?? 'Africa/Cairo')}/>
          <RecordField label="Callback notes" name="note" maxLength={500}/>
          <RecordActions submit="Book callback"/>
        </RecordForm>
      </details>}
      <Button variant="outline" onClick={() => change('followup', { action: 'none' })}>No further action</Button>
    </div>}
  </article>
}
