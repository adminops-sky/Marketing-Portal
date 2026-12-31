'use client'

import { formatPortalTime } from '@/lib/portal-time'
import { Check, ClipboardCheck, RotateCcw } from 'lucide-react'
import { useId, useState } from 'react'
import { Field } from '@/components/fields'
import { StarRating, StarRatingInput } from '@/components/star-rating'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { TaskMutationForm } from './task-mutation-form'
import { TaskStatus } from './task-status'
import { DetailSheet } from './detail-sheet'
import type { Task } from './data'
import styles from './task-review.module.css'

/** Only these go to the browser. A whole task would carry the id of a private lead. */
export type ReviewedTask = Pick<Task,'title'|'status'|'review_rating'|'review_note'|'reviewed_at'>

/** `icon` is for a table row, where the rating has a place of its own. */
export function TaskReview({ task, rate, returnTask, icon }: {
  task:ReviewedTask
  icon?:boolean
  rate?: (form:FormData)=>Promise<string>
  returnTask?: (form:FormData)=>Promise<string>
}) {
  if (!task.review_note && !task.review_rating && !rate) return null
  const label = rate ? 'Review task' : 'Review feedback'
  return <div className={styles.actions}>
    {!icon && !!task.review_rating && <StarRating rating={task.review_rating}/>}
    {(rate || task.review_note) && <DetailSheet title={label} description={task.title} label={icon ? <ClipboardCheck aria-hidden="true"/> : label}
      triggerSize={icon ? 'icon' : 'default'} triggerVariant={icon ? 'ghost' : undefined} accessibleLabel={label+' for '+task.title}>
      <div className={styles.reviewContent}>
        <div className={styles.reviewState}><span>Current status</span><TaskStatus status={task.status}/></div>
        {task.review_note && <div className={styles.feedback}>
          <div className={styles.feedbackHeading}>
            <strong>Latest feedback</strong>
            {task.reviewed_at && <small><time dateTime={task.reviewed_at}>{formatPortalTime(task.reviewed_at)}</time></small>}
          </div>
          <p dir="auto">{task.review_note}</p>
        </div>}
        {rate && <ReviewDecision task={task} rate={rate} returnTask={returnTask}/>}
      </div>
    </DetailSheet>}
  </div>
}

function ReviewDecision({task,rate,returnTask}: {
  task:ReviewedTask; rate:(form:FormData)=>Promise<string>; returnTask?: (form:FormData)=>Promise<string>
}) {
  const [requestingChanges,setRequestingChanges] = useState(false)
  // Typed text belongs to both choices. The saved feedback belongs only to the rating.
  const [typed,setTyped] = useState<string>()
  const formId = useId()
  const approving = task.status==='review'

  return <div className={styles.reviewDecision}>
    {returnTask && <div className={styles.reviewChoices} role="group" aria-label="Review decision">
      <Button type="button" size="lg" variant="outline" aria-pressed={!requestingChanges} aria-controls={formId}
        onClick={()=>setRequestingChanges(false)}><Check aria-hidden="true"/>{approving ? 'Approve' : 'Rate task'}</Button>
      <Button type="button" size="lg" variant="outline" aria-pressed={requestingChanges} aria-controls={formId}
        onClick={()=>setRequestingChanges(true)}><RotateCcw aria-hidden="true"/>Request changes</Button>
    </div>}
    <div id={formId}>
      {requestingChanges && returnTask ? <TaskMutationForm action={returnTask} savedNotice="taskChanges"
        successText="Changes requested" className={styles.form}>
        {pending=><fieldset disabled={pending} className={styles.reviewFields}>
          <Field label="Changes needed"><Textarea name="feedback" rows={4} required maxLength={1000} value={typed ?? ''} onChange={event=>setTyped(event.target.value)}
            aria-describedby={formId+'-help'}/></Field>
          <p id={formId+'-help'} className={styles.fieldHelp}>Moves the task to Changes requested and shares your feedback with the assignee.</p>
          <div><Button type="submit" size="lg" disabled={pending}>{pending ? 'Sending feedback…' : 'Send back for changes'}</Button></div>
        </fieldset>}
      </TaskMutationForm> : <TaskMutationForm action={rate} savedNotice="taskReviewed" onSaved={()=>setTyped(undefined)}
        successText="Review saved" className={styles.form}>
        {pending=><fieldset disabled={pending} className={styles.reviewFields}>
          <StarRatingInput rating={task.review_rating}/>
          <Field label="Feedback (optional)"><Textarea name="feedback" rows={4} maxLength={1000}
            value={typed ?? (task.review_rating ? task.review_note ?? '' : '')} onChange={event=>setTyped(event.target.value)}/></Field>
          <div><Button type="submit" size="lg" disabled={pending}>
            {pending ? 'Saving review…' : approving ? 'Approve with rating' : 'Save rating'}
          </Button></div>
        </fieldset>}
      </TaskMutationForm>}
    </div>
  </div>
}
