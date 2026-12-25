'use client'

import { ArrowRightLeft, Check, CircleAlert } from 'lucide-react'
import { useId, useState, useTransition, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { DirectorySelect } from './directory-select'
import { FormSelect } from '@/components/ui/filter-select'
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

export function TaskCreationForm({ action, children }: { action:(form:FormData)=>Promise<string>; children:ReactNode }) {
  const [revision, setRevision] = useState(0)
  return <TaskMutationForm action={action} savedNotice="saved" successText="Task added" resetOnSave
    onSaved={()=>setRevision(previous=>previous+1)} className={'form-grid '+styles.creationForm}>
    {pending => <>
      <fieldset key={revision} disabled={pending} className={styles.creationFields}>{children}</fieldset>
      <div className="form-actions"><Button type="submit" size="lg" disabled={pending}>{pending ? 'Adding task…' : 'Add task'}</Button></div>
    </>}
  </TaskMutationForm>
}

type TaskDestinationOption = { id:string; name:string }

export function TaskDestination({ wid,projects, clients }: { wid:string; projects:TaskDestinationOption[]; clients:TaskDestinationOption[] }) {
  const [destination, setDestination] = useState(projects.length ? 'project' : 'client')
  const project = destination==='project'
  return <>
    <FormSelect label="Link task to" value={destination} onValueChange={setDestination}
      options={[
        {value:'project',label:'Project',disabled:!projects.length},
        {value:'client',label:'Client account',disabled:!clients.length},
      ]}/>
    {project ? <DirectorySelect wid={wid} scope="projects" name="project_id" placeholder="Select a project"
      items={projects.slice(0,100)} more={projects.length>100}/>
      : <FormSelect label="Client account" name="client_account_id" placeholder="Select a client account" required
        options={clients.map(option=>({value:option.id,label:option.name}))}/>}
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

export function TaskStatusControl({task,title,status,moves,action}: {
  task:string; title:string; status:TaskState; moves:TaskState[]; action:(form:FormData)=>Promise<MoveResult>
}) {
  const [feedback,setFeedback] = useState<{status:TaskState; message:string; error?:boolean}>()
  const [pending,startMove] = useTransition()
  const currentFeedback = feedback?.status===status ? feedback : undefined

  function move(next: TaskState) {
    if (pending) return
    setFeedback(undefined)
    const data = new FormData()
    data.set('task',task)
    data.set('status',next)
    startMove(async ()=>{
      let result: MoveResult
      try {
        result = await action(data)
      } catch {
        result = 'server'
      }
      setFeedback(result==='saved'
        ? {status:next,message:'Moved to '+taskStates[next].toLowerCase()}
        : {status,message:moveErrors[result],error:true})
    })
  }

  return <>
    {moves.length>0 && <TaskMoveMenu title={title} status={status} moves={moves} onMove={move} pending={pending}/>}
    <span role="status" className={styles.moveFeedback} data-error={currentFeedback?.error || undefined}>
      {currentFeedback && <>{currentFeedback.error ? <CircleAlert size={14} aria-hidden="true"/> : <Check size={14} aria-hidden="true"/>}{currentFeedback.message}</>}
    </span>
  </>
}

export function TaskDepartmentFilter({path,layout,selected,departments,preserved={}}: {
  path:string; layout:'board'|'list'; selected?:string; departments:{code:string;name:string}[]; preserved?:Record<string,string>
}) {
  const router = useRouter()
  return <form method="get" action={path} onSubmit={event=>{
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const department = form.get('department')
    const query = new URLSearchParams({...preserved,layout})
    if (typeof department==='string' && department) query.set('department',department)
    router.push(path+'?'+query)
  }}>
    <input type="hidden" name="layout" value={layout}/>
    {Object.entries(preserved).map(([name,value])=><input key={name} type="hidden" name={name} value={value}/>)}
    <FormSelect label="Department" name="department" hideLabel defaultValue={selected ?? ''}
      options={[{value:'',label:'All departments'},...departments.map(item=>({value:item.code,label:item.name}))]}/>
    <Button type="submit" variant="outline" size="lg">Apply filter</Button>
  </form>
}
