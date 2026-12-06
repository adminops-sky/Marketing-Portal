'use client'

import { useState } from 'react'
import { FormSelect } from '@/components/ui/filter-select'
import type { AccountOptions, TimeEntry } from './time-management'

export type TimeTaskOption = { id:string; title:string; destination:string }

export function TimeDestinationFields({ tasks, entry, accounts }: {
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
    {showAccount && <FormSelect label="Client account" name="account" defaultValue={entry?.accountId ?? ''}
      required={accounts.required && !entry} placeholder="Select account"
      options={[
        ...(entry && !entry.accountId ? [{value:'',label:'Keep without an account'}] : []),
        ...(entry?.accountId && !accounts.accounts.some(item=>item.id===entry.accountId)
          ? [{value:entry.accountId,label:entry.accountName ?? 'Existing account'}] : []),
        ...accounts.accounts.map(item=>({value:item.id,label:item.name})),
      ]}/>}
  </>
}
