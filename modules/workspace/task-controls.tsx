'use client'

import { ArrowRightLeft } from 'lucide-react'
import { toast } from 'sonner'
import { useRouter } from 'next/navigation'
import { useId, useState, useTransition, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/fields'
import { DatePickerField } from '@/components/ui/date-picker'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { DirectorySelect } from './directory-select'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import type { moveWorkspaceTask } from './actions'
import { taskStates, type TaskState } from './contracts'
import { TaskMutationForm } from './task-mutation-form'
import { TaskStatus } from './task-status'
import styles from './task-review.module.css'

export type MoveResult = Awaited<ReturnType<typeof moveWorkspaceTask>>
export const moveErrors: Record<Exclude<MoveResult, 'saved'>, string> = {
  invalid: 'Choose an available status and try again.',
  permission: 'You do not have permission to move this task.',
  rate: 'Too many requests. Wait a minute, then try again.',
  reference: 'This task is no longer available.',
  state: 'This task can no longer move to that status.',
  server: 'The task could not be moved. Try again.',
}

const nextStep: Partial<Record<TaskState,TaskState>> = {
  backlog:'todo', todo:'doing', doing:'review', review:'approved', changes:'doing', approved:'done',
}

export function TaskCreationForm({ action, goTo, signal, children }: {
  action:(form:FormData)=>Promise<string>; children:ReactNode
  /** Where a task that starts from a post or a lead leads afterwards: a form that is filled in again would add it twice. */
  goTo?:string
  /** The page of the post, for when its status is still to be chosen. */
  signal?:string
}) {
  const [revision, setRevision] = useState(0)
  const [leaving, leave] = useTransition()
  const router = useRouter()
  async function save(form:FormData) {
    const result = await action(form), waits = result==='postWaits'
    if (goTo && (waits || result==='saved')) {
      if (waits) toast.warning('Task added, but the post is still marked as pending. Choose its status here.')
      else toast.success('Task added.')
      leave(()=>router.replace(waits && signal ? signal : goTo))
    }
    return waits ? 'saved' : result
  }
  return <TaskMutationForm action={save} savedNotice="saved" successText="Task added" resetOnSave
    onSaved={()=>setRevision(previous=>previous+1)} className={'form-grid '+styles.creationForm}>
    {pending => <>
      <fieldset key={revision} disabled={pending || leaving} className={styles.creationFields}>{children}</fieldset>
      <div className="form-actions"><Button type="submit" size="lg" disabled={pending || leaving}>{pending ? 'Adding task…' : 'Add task'}</Button></div>
    </>}
  </TaskMutationForm>
}

export function TaskEditForm({task,action,children}:{task:object;action:(was:object,form:FormData)=>Promise<string>;children:ReactNode}) {
  // What the form started with, and its fields as they were. Somebody else can change the task while it is open, and then old answers would look like changes.
  const [was,setWas] = useState(task), [fields] = useState(children)
  async function save(form:FormData) {
    const result = await action(was,form)
    if (result==='saved') setWas(Object.fromEntries(form))
    return result
  }
  return <TaskMutationForm action={save} savedNotice="saved" successText="Task saved" className={'form-grid '+styles.creationForm}>
    {pending => <>
      <fieldset disabled={pending} className={styles.creationFields}>{fields}</fieldset>
      <div className="form-actions"><Button type="submit" size="lg" disabled={pending}>{pending ? 'Saving task…' : 'Save task'}</Button></div>
    </>}
  </TaskMutationForm>
}

/** The database keeps a time only with a date. */
export function TaskDue({date='',time}:{date?:string;time?:string}) {
  const [day,setDay] = useState(date)
  return <div className={styles.creationPair}>
    <DatePickerField label="Due date" name="due_on" value={day} onValueChange={setDay}/>
    <Field label="Due time (optional)"><Input type="time" name="due_time" defaultValue={time} disabled={!day}/></Field>
  </div>
}

type Choices = { id:string; name:string }[]

/** Offers only what this person has. A campaign brings its project along, so nobody chooses both. */
export function TaskDestination({ wid, projects, campaigns, clients }: { wid:string; projects:Choices; campaigns:Choices; clients:Choices }) {
  const [destination, setDestination] = useState('')
  const kinds = [...(clients.length ? [{value:'client',label:'Client'}] : []), ...(projects.length ? [{value:'projects',label:'Project'}] : []),
    ...(campaigns.length ? [{value:'campaigns',label:'Campaign'}] : [])]
  if (!kinds.length) return null
  const directory = (scope:'projects'|'campaigns', name:string, rows:Choices, placeholder:string) => <DirectorySelect wid={wid} scope={scope}
    name={name} placeholder={placeholder} items={rows.slice(0,100)} more={rows.length>100}/>
  return <>
    <FormSelect label="Link task to" value={destination} onValueChange={setDestination} options={[{value:'',label:'Nothing'},...kinds]}/>
    {destination==='client' && <FormSelect label="Client" name="client_account_id" placeholder="Select a client" required
      options={clients.map(option=>({value:option.id,label:option.name}))}/>}
    {destination==='projects' && directory('projects','project_id',projects,'Select a project')}
    {destination==='campaigns' && directory('campaigns','campaign_id',campaigns,'Select a campaign')}
  </>
}

export function TaskMoveMenu({title,status,moves,onMove,pending=false,iconOnly=false}: {
  title:string; status:TaskState; moves:TaskState[]; onMove:(status:TaskState)=>void; pending?:boolean; iconOnly?:boolean
}) {
  const nextStepId = useId()
  const moveLabel = pending ? 'Moving…' : 'Move task'
  return <DropdownMenu>
    <DropdownMenuTrigger render={<Button type="button" variant={iconOnly?'ghost':'outline'} size={iconOnly?'icon':'default'}
      disabled={pending} aria-label={moveLabel+' '+title} title={iconOnly?moveLabel:undefined}/>}>
      <ArrowRightLeft aria-hidden="true"/>{!iconOnly && moveLabel}
    </DropdownMenuTrigger>
    <DropdownMenuContent className={styles.moveMenu}>
      <div className={styles.moveCaption}>Move from {taskStates[status].toLowerCase()}</div>
      {moves.map(next=><DropdownMenuItem className="menu-item" key={next} aria-label={taskStates[next]}
        aria-describedby={nextStep[status]===next ? nextStepId : undefined} onClick={()=>onMove(next)}>
        <TaskStatus status={next} variant="label"/>
        {nextStep[status]===next && <small id={nextStepId} className={styles.nextStep}>Next step</small>}
      </DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>
}

export function TaskStatusControl({task,title,status,moves,action,iconOnly}: {
  task:string; title:string; status:TaskState; moves:TaskState[]; action:(form:FormData)=>Promise<MoveResult>; iconOnly?:boolean
}) {
  const [pending,startMove] = useTransition()
  if (!moves.length) return null

  function move(next: TaskState) {
    const data = new FormData()
    data.set('task',task)
    data.set('status',next)
    startMove(async ()=>{
      const result = await action(data).catch(()=>'server' as const)
      if (result==='saved') toast.success(title+' moved to '+taskStates[next].toLowerCase()+'.')
      else toast.error(moveErrors[result])
    })
  }

  return <TaskMoveMenu title={title} status={status} moves={moves} onMove={move} pending={pending} iconOnly={iconOnly}/>
}
