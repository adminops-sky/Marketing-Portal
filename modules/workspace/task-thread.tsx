import { cache, type ReactNode } from 'react'
import { LoadFailure } from '@/components/load-failure'
import { RecordFiles } from '@/modules/crm/record-files'
import { cloudinaryConfig } from '@/modules/integrations/cloudinary'
import type { requireWorkspace } from './session'
import { TaskComments } from './task-comments'
import { addTaskFile, removeTaskFile } from './task-thread-actions'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

const Panel = ({id,title,children}:{id:string;title:string;children:ReactNode}) => <section className="panel" aria-labelledby={id}>
  <header className="panel-header"><h2 id={id}>{title}</h2></header>
  <div className="grid gap-3 px-4 pb-4 text-sm max-sm:[&_label[data-slot=button]]:w-full">{children}</div>
</section>

export const TaskThreadLoading = () => <section className="panel"><p className="p-4 text-sm" role="status">Loading comments and files…</p></section>

/** Needs only the address, so it can be sent before the task is there. */
export const threadRead = cache(async (db:Context['db'],wid:string,task:string) => db.rpc('task_thread',{wid,task}))

/** What people say about one task, and its files. `aboutLead`: the task has a lead, and people who may not open it read this too. */
export async function TaskThread({ctx,task,aboutLead}:{ctx:Context;task:string;aboutLead:boolean}) {
  const wid = ctx.workspace.id
  const {data,error} = await threadRead(ctx.db,wid,task)
  if (error || !data) return <Panel id="task-comments" title="Comments and files"><LoadFailure what="Comments and files" error={error} from="Task thread"/></Panel>
  const {comments,files,writes,manages} = data
  return <>
    <Panel id="task-comments" title="Comments"><TaskComments {...{wid,task,aboutLead,comments,writes,manages}}/></Panel>
    <Panel id="task-files" title="Files"><RecordFiles {...{files,manages}} edit={writes} storage={Boolean(cloudinaryConfig())} href={`/w/${wid}/tasks/files/`}
      add={addTaskFile.bind(null,wid,task)} remove={removeTaskFile.bind(null,wid)} note="Everyone who can open this task can open these files."/></Panel>
  </>
}
