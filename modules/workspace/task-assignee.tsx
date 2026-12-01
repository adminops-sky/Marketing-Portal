'use client'

import { Popover } from '@base-ui/react/popover'
import { Check, ChevronDown, UserRoundPlus } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { AssigneePicker, type AssigneeOption } from './assignee-picker'
import { ProfileAvatar } from './profile-avatar-image'
import { TaskMutationForm } from './task-mutation-form'
import styles from './task-review.module.css'

export function TaskAssignee({ title, assignee, label, photoUrl, options, action }: {
  title:string; assignee:string|null; label:string; photoUrl?:string;
  options:AssigneeOption[]; action:(form:FormData)=>Promise<string>
}) {
  const popover = useRef<Popover.Root.Actions>(null)
  const currentId = useId()
  const [saved,setSaved] = useState(false)

  function finishAssignment() {
    setSaved(true)
    popover.current?.close()
  }

  return <div className={styles.assignment}>
    <span id={currentId} className="sr-only">Current assignee {label}</span>
    <Popover.Root actionsRef={popover} onOpenChange={open=>{if (open) setSaved(false)}}>
      <Popover.Trigger render={<Button type="button" variant="ghost" className={styles.assignmentTrigger}
        aria-label={'Assign '+title} aria-describedby={currentId}/>}>
        <span className={styles.member}>
          {assignee ? <ProfileAvatar photoUrl={photoUrl} initial={label} size={24}/>
            : <UserRoundPlus size={16} aria-hidden="true"/>}
          <span><small>Assignee</small><bdi>{label}</bdi></span>
        </span>
        {saved ? <Check className={styles.assignmentCheck} size={16} aria-hidden="true"/>
          : <ChevronDown size={16} aria-hidden="true"/>}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="menu-positioner" align="start" sideOffset={8} collisionPadding={12}>
          <Popover.Popup className={'menu-popup '+styles.assignmentPopup}>
            <div className={styles.assignmentHeading}>
              <Popover.Title>Assign task</Popover.Title>
              <Popover.Description><bdi>{title}</bdi></Popover.Description>
            </div>
            <TaskMutationForm action={action} savedNotice="assigned" onSaved={finishAssignment} className={styles.assignmentForm}>
              {pending => <>
                <AssigneePicker name="assignee_id" label="Assignee" defaultValue={assignee ?? ''} options={options} disabled={pending}/>
                <div className={styles.popupActions}>
                  <Popover.Close render={<Button type="button" variant="ghost" disabled={pending}/>}>Cancel</Popover.Close>
                  <Button type="submit" disabled={pending}>{pending ? 'Saving assignment…' : 'Save assignment'}</Button>
                </div>
              </>}
            </TaskMutationForm>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
    <span className="sr-only" role="status">{saved ? 'Task assignment updated.' : ''}</span>
  </div>
}
