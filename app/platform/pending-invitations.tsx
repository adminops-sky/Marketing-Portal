import { redirect } from 'next/navigation'
import { z } from 'zod'
import { Pagination } from '@/components/pagination'
import { FilterForm } from '@/components/filter-form'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import type { Database } from '@/lib/supabase'
import { PendingList } from './pending-actions'
import styles from './platform.module.css'

export type InvitationFilters={
  size?:string; page?:string; approvalPage?:string; invitationPage?:string; invitationStatus?:string
  invitationWorkspace?:string; invitationQuery?:string
}
const stages=['all','pending','expired','failed']
/** Starts the read, so that it does not wait for the lists above it. */
export async function readInvitations(db:Database,query:InvitationFilters,page:number,size:number) {
  const wid=z.uuid().safeParse(query.invitationWorkspace).data ?? null
  const stage=stages.find(s=>s===query.invitationStatus) ?? 'all'
  const search=typeof query.invitationQuery==='string'?query.invitationQuery.trim().slice(0,120):''
  const {data,error}=await db.rpc('platform_pending_invitations',{wid,stage,search_text:search,page_number:page,page_size:size})
  return {wid,stage,search,data,error,now:Date.now()}
}

export async function PendingInvitations({read,query,page,size,workspaces,href,sizeHref}:{
  read:ReturnType<typeof readInvitations>; query:InvitationFilters; page:number; size:number; workspaces:{id:string;name:string}[]
  href:(change:InvitationFilters)=>string; sizeHref:(size:number)=>string
}) {
  const {wid,stage,search,data,error,now}=await read
  const rows=data ?? []
  // The last invitation of the last page was accepted or cancelled.
  if (page>1 && data && !rows.length) redirect(href({invitationPage:'1'})+'#pending-invitations')
  return <section id="pending-invitations" className={styles.directory} aria-labelledby="invitation-heading">
    <header className={styles.directoryHeader}><h2 id="invitation-heading">Pending invitations</h2></header>
    <FilterForm action="/platform#pending-invitations" className={styles.invitationFilters}>
      {(['size','page','approvalPage'] as const).map(name=>typeof query[name]==='string' && <input type="hidden" key={name} name={name} value={query[name]}/>)}
      <label className="grid min-w-0 flex-1 basis-56 gap-1">Email or workspace
        <Input key={search} name="invitationQuery" type="search" maxLength={120} defaultValue={search}/>
      </label>
      <FormSelect label="Workspace" name="invitationWorkspace" defaultValue={wid??''}
        className="min-w-0 flex-1 basis-44" options={[
          {value:'',label:'All workspaces'},
          ...(wid && !workspaces.some(w=>w.id===wid) ? [{value:wid,label:'Selected workspace'}] : []),
          ...workspaces.map(w=>({value:w.id,label:w.name})),
        ]}/>
      <FormSelect label="Status" name="invitationStatus" defaultValue={stage} className="min-w-0 flex-1 basis-32"
        options={[
          {value:'all',label:'All statuses'},{value:'pending',label:'Pending'},
          {value:'expired',label:'Expired'},{value:'failed',label:'Delivery failed'},
        ]}/>
      <Button size="lg" variant="secondary" type="submit">Filter invitations</Button>
    </FilterForm>
    {error ? <p className={styles.empty} role="alert">{error.code==='PGRST202' ? 'Invitations need the latest database update.' : 'Invitations are temporarily unavailable.'}</p> :
      <PendingList key={[page,size,stage,search,wid].join()} rows={rows.slice(0,size)} now={now} filtered={!!(search || wid || stage!=='all')}/>}
    <Pagination label="Invitation pages" className={styles.pagination} page={page} size={size} total={rows[0]?.total}
      href={n=>href({invitationPage:String(n)})+'#pending-invitations'} sizeHref={n=>sizeHref(n)+'#pending-invitations'}/>
  </section>
}
