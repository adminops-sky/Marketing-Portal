'use client'

import { useState, type ReactNode } from 'react'
import { Field } from '@/components/fields'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import type { AccountOptions, TimeEntry } from './time-management'

export type TimeTaskOption = { id:string; title:string; destination:string }

/** The task, the client and the note. `children` stand before the note. */
export function TimeDestinationFields({ tasks, entry, accounts, children }: {
  children:ReactNode
  tasks:TimeTaskOption[]
  entry?:TimeEntry
  accounts?:AccountOptions
}) {
  const [task,setTask] = useState(entry?.taskId ?? '')
  const options = tasks.map(row=>({value:row.id,label:row.title,detail:row.destination}))
  if (entry?.taskId && !tasks.some(row=>row.id===entry.taskId)) {
    options.unshift({value:entry.taskId,label:entry.taskTitle ?? 'Linked task',detail:entry.accountName ?? ''})
  }
  const destination = options.find(item=>item.value===task)?.detail
  const showAccount = !task && accounts && (accounts.required || entry?.accountId)
  return <>
    <div className={showAccount ? 'min-w-0' : 'col-span-full min-w-0'}>
      <FormSelect label="Task" name="task" required={!accounts} placeholder="Select a task" value={task}
        onValueChange={setTask} options={accounts ? [{value:'',label:'Workspace time'},...options] : options}/>
      {destination && <p className="mt-1.5 text-xs text-muted-foreground wrap-anywhere" role="status" dir="auto">{destination}</p>}
    </div>
    {showAccount && <FormSelect label="Client" name="account" defaultValue={entry?.accountId ?? ''}
      required={accounts.required && !entry} placeholder="Select a client"
      options={[
        ...(entry && !entry.accountId ? [{value:'',label:'Keep without a client'}] : []),
        ...(entry?.accountId && !accounts.accounts.some(item=>item.id===entry.accountId)
          ? [{value:entry.accountId,label:entry.accountName ?? 'Current client'}] : []),
        ...accounts.accounts.map(item=>({value:item.id,label:item.name})),
      ]}/>}
    {children}
    {/* The database refuses an entry with neither a task nor a note. */}
    <Field label="Work note"><Input name="note" maxLength={300} defaultValue={entry?.note} required={!!accounts && !task}/></Field>
  </>
}
