'use server'

import { revalidatePath } from 'next/cache'
import { notFound } from 'next/navigation'
import { after } from 'next/server'
import { z } from 'zod'
import { eachRecord, type BulkResult, type BulkRow } from '@/lib/bulk'
import { removeObsoleteObjects } from '@/modules/integrations/asset-files'
import { cloudinaryConfig } from '@/modules/integrations/cloudinary'
import { signalSentiment } from '@/modules/listening/signal-sentiment'
import { managers, readOnlyRoles, reviews, sourceAdmins, taskOperators, type Role } from './contracts'
import { clientStatuses, type ClientStatus } from './clients'
import { taskStatusInput } from './inputs'
import type { WorkspaceFeature } from './features'
import { requireWorkspaceFeature, type WorkspaceAccessLevel } from './session'
import { canManageAccounts } from './time-management'

type Database=Awaited<ReturnType<typeof requireWorkspaceFeature>>['db']
type Change={
  feature:WorkspaceFeature; level:WorkspaceAccessLevel; allowed?:(role:Role)=>boolean; value?:z.ZodType<string>
  // The same database functions as the buttons on a single record, so every record gets the same checks.
  run:(db:Database,wid:string,row:BulkRow,value:string)=>PromiseLike<{data:unknown;error:{code:string}|null}>
  why?:Record<string,string>
}

// These two functions do not count the change themselves, so it is counted here, as the single-record actions do.
async function counted(db:Database,wid:string,run:()=>ReturnType<Change['run']>) {
  const budget=await db.rpc('take_workspace_budget',{wid,operation_name:'mutation'})
  return budget.data ? run() : {data:null,error:budget.error ?? {code:'PT429'}}
}
const isAdmin=(role:Role)=>sourceAdmins.includes(role)
const renamed='The name changed. Refresh the list and review it first.'
const optionalId=z.union([z.uuid(),z.literal('')])
const campaign=(operation:'start'|'stop'):Change=>({feature:'campaigns',level:'editor',allowed:role=>managers.includes(role),
  run:async(db,wid,{id:cid})=>{
    const result=await db.rpc('change_campaign',{wid,cid,operation,label:'',goal:'',first_day:null,last_day:null})
    return result.data===false ? {data:null,error:{code:'state'}} : result
  },
  why:{state:operation==='start' ? 'Only planned campaigns can start.' : 'Only planned and active campaigns can stop.'}})

const changes={
  assignTasks:{feature:'tasks',level:'editor',value:optionalId,
    run:(db,wid,{id:tid},person)=>db.rpc('assign_workspace_task',{wid,tid,assignee_id:person || null}),
    why:{'23514':'This person cannot take this task.','23503':'This person is no longer in the workspace.'}},
  moveTasks:{feature:'tasks',level:'editor',value:taskStatusInput,
    run:(db,wid,{id:tid},new_status)=>counted(db,wid,()=>db.rpc('move_task',{wid,tid,new_status})),
    why:{'23514':'A task cannot go straight from its status to this one.'}},
  deleteTasks:{feature:'tasks',level:'full',allowed:role=>taskOperators.includes(role),
    run:(db,wid,{id:tid,name:confirmation})=>db.rpc('delete_workspace_task',{wid,tid,confirmation}),
    why:{'23514':renamed,PT409:'Stop and save the active timer first.'}},
  deleteTime:{feature:'time',level:'editor',allowed:role=>!readOnlyRoles.includes(role),
    run:(db,wid,{id:eid})=>db.rpc('delete_own_time_entry',{wid,eid}),
    why:{'42501':'Only your own entries that are pending or returned can be deleted.'}},
  deleteProjects:{feature:'projects',level:'full',allowed:isAdmin,
    run:(db,wid,{id:pid,name:confirmation})=>db.rpc('delete_workspace_project',{wid,pid,confirmation}),
    why:{'23514':renamed,'23503':'It has tasks or listening sources, or a campaign that has leads or waiting inquiries, or that you may not delete.'}},
  deleteReports:{feature:'reports',level:'full',allowed:isAdmin,
    run:(db,wid,{id:rid,name:confirmation})=>db.rpc('delete_workspace_report',{wid,rid,confirmation}),why:{'23514':renamed}},
  startCampaigns:campaign('start'),
  stopCampaigns:campaign('stop'),
  setClientStatus:{feature:'accounts',level:'editor',value:z.enum(Object.keys(clientStatuses)),
    // The list has no version. It sends the status it showed, so a client that someone else changed to another one stays as it is.
    run:async(db,wid,{id:client,version:shown},status)=>{
      const {data,error}=await db.rpc('client_page',{wid,client})
      return error || data.status!==shown ? {data:null,error:error ?? {code:'PT409'}}
        : db.rpc('save_client',{wid,client,seen:data.version,change:{status:status as ClientStatus}})
    },
    why:{PT409:'Someone else changed it. Refresh the list and review it first.'}},
  assignClients:{feature:'accounts',level:'editor',allowed:canManageAccounts,value:z.uuid(),
    run:(db,wid,{id:account},member)=>db.rpc('set_time_account_assignment',{wid,account,member,is_assigned:true}),
    why:{P0002:'The client has ended or was removed, or this person can no longer work on clients.'}},
  deleteClients:{feature:'accounts',level:'full',allowed:canManageAccounts,
    run:(db,wid,{id:account,name:confirmation})=>db.rpc('delete_time_account',{wid,account,confirmation}),
    why:{'23514':renamed,'23503':'Tasks, projects, files, time, sources or reports still use it. Set its status to Ended to keep that history.'}},
  setSupervisors:{feature:'staff',level:'full',allowed:isAdmin,value:optionalId,
    run:(db,wid,{id:member,version},supervisor)=>db.rpc('set_staff_supervisor',{wid,member,supervisor:supervisor || null,previous:version || null}),
    why:{'23514':'A managing director can report to an owner or admin.',PT409:'The reporting line changed or would go in a circle.',
      '23503':'This person cannot be their manager. Choose somebody with a higher role in the same department, or an Owner, Admin or Managing director.'}},
  removeStaff:{feature:'staff',level:'full',run:(db,wid,{id:member})=>db.rpc('remove_workspace_staff',{wid,member}),
    why:{'42501':'You cannot remove this member.',PT412:'Make somebody else an Owner first.'}},
  reviewSignals:{feature:'listening',level:'editor',value:z.enum(reviews),
    run:(db,wid,{id:sid,version},review)=>counted(db,wid,()=>db.rpc('review_signal',{wid,sid,review,polarity:signalSentiment.parse(version)}))},
  removeSignals:{feature:'listening',level:'full',allowed:isAdmin,
    run:(db,wid,{id:sid})=>db.rpc('dismiss_listening_evidence',{wid,sid,surface:'signals'})},
  removePosts:{feature:'listening',level:'full',allowed:isAdmin,
    run:(db,wid,{id:sid})=>db.rpc('dismiss_listening_evidence',{wid,sid,surface:'competitor'})},
  dismissAlerts:{feature:'listening',level:'full',allowed:isAdmin,run:(db,wid,{id:latest_id})=>db.rpc('dismiss_crisis_alert',{wid,latest_id})},
  removeRuns:{feature:'listening',level:'full',allowed:isAdmin,run:(db,wid,{id:rid})=>db.rpc('remove_collection_history',{wid,rid})},
} satisfies Record<string,Change>

/** Every action on several records of a workspace list. The page shows only what the person may do; this checks it again. */
export async function changeRecords(wid:string,kind:keyof typeof changes,rows:BulkRow[],value:string):Promise<BulkResult> {
  if (!Object.hasOwn(changes,kind)) notFound()
  const {feature,level,allowed,value:input,run,why}:Change=changes[kind]
  const {db,role,listeningWrite}=await requireWorkspaceFeature(wid,feature,level)
  if ((allowed && !allowed(role)) || (feature==='listening' && !listeningWrite)) notFound()
  const choice=input ? input.parse(value) : ''
  const result=await eachRecord(rows,async row=>(await run(db,wid,row,choice)).error,why)
  if (kind==='removeStaff') revalidatePath('/platform/users')
  if (kind==='deleteTasks' && cloudinaryConfig()) after(()=>removeObsoleteObjects(wid))
  revalidatePath('/w/'+wid,'layout')
  return result
}
