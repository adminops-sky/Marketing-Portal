'use client'

import { useRef } from 'react'
import { Field } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { TaskThread } from '@/lib/database'
import { formatPortalTime } from '@/lib/portal-time'
import { useChange } from '@/modules/crm/record-files'
import r from '@/modules/crm/record.module.css'
import { ConfirmAction } from './record-controls'
import { addTaskComment, removeTaskComment } from './task-thread-actions'

export function TaskComments({wid,task,aboutLead,comments,writes,manages}:{wid:string;task:string;aboutLead:boolean} & Pick<TaskThread,'comments'|'writes'|'manages'>) {
  const {pending,error,run}=useChange()
  const box=useRef<HTMLTextAreaElement>(null)
  function send() {
    const field=box.current!
    // The button is off while the comment is sent, and a field that is off would lose the focus too. So the box is read-only.
    field.focus()
    run(()=>addTaskComment(wid,task,field.value),'Comment added.',()=>{ field.value='' })
  }
  return <>
    {comments.length ? <ol className={r.files}>{comments.map(comment=><li key={comment.id} className="items-start!">
      <div><small><strong><bdi>{comment.by}</bdi></strong>, <time dateTime={comment.at}>{formatPortalTime(comment.at)}</time></small>
        <p dir="auto" className="max-w-[75ch] whitespace-pre-wrap wrap-anywhere">{comment.text}</p></div>
      {writes && (comment.mine || manages) && <ConfirmAction label="Remove" title="Remove comment" accessibleLabel={`Remove the comment of ${comment.by}, ${formatPortalTime(comment.at)}`}
        disabled={pending} size="sm" variant="ghost" description="Permanently remove this comment? Nobody can read it afterwards."
        onConfirm={()=>run(()=>removeTaskComment(wid,task,comment.id),'Comment removed.',()=>box.current?.focus())}/>}
    </li>)}</ol> : <p className={r.quietText}>No comments yet.</p>}
    {error && <p role="alert" className="action-error">{error}</p>}
    {writes && <form className="grid gap-3" onSubmit={event=>{ event.preventDefault();send() }}>
      <Field label="Add a comment"><Textarea ref={box} rows={3} required maxLength={1000} dir="auto" readOnly={pending} aria-describedby={aboutLead ? 'comment-reminder' : undefined}/></Field>
      {aboutLead && <small id="comment-reminder">Everyone who can open this task reads this. Leave out the name and the number of the lead.</small>}
      <Button type="submit" size="lg" className="justify-self-start max-sm:w-full" disabled={pending}>{pending ? 'Working…' : 'Add comment'}</Button>
    </form>}
  </>
}
