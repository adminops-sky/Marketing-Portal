import Link from 'next/link'
import { z } from 'zod'
import { Button, buttonVariants } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { authenticated } from '@/lib/supabase'
import { PendingList } from './pending-actions'
import styles from './platform.module.css'

export type InvitationFilters={
  page?:string; approvalPage?:string; invitationPage?:string; invitationStatus?:string
  invitationWorkspace?:string; invitationQuery?:string
}
const stages=['all','pending','expired','failed']
export async function PendingInvitations({query,page,workspaces}:{
  query:InvitationFilters; page:number; workspaces:{id:string;name:string}[]
}) {
  const {db}=await authenticated()
  const wid=z.uuid().safeParse(query.invitationWorkspace).data ?? null
  const stage=stages.find(s=>s===query.invitationStatus) ?? 'all'
  const search=typeof query.invitationQuery==='string'?query.invitationQuery.trim().slice(0,120):''
  const {data,error}=await db.rpc('platform_pending_invitations',{wid,stage,search_text:search,page_number:page})
  const rows=data ?? []
  const pages={page:String(query.page??1),approvalPage:String(query.approvalPage??1)}
  const href=(n:number)=>'/platform?'+new URLSearchParams({...pages,invitationPage:String(n),invitationStatus:stage,
    invitationQuery:search,invitationWorkspace:wid??''})+'#pending-invitations'
  return <section id="pending-invitations" className={styles.directory} aria-labelledby="invitation-heading">
    <header className={styles.directoryHeader}><h2 id="invitation-heading">Pending invitations</h2></header>
    <form action="/platform#pending-invitations" className={styles.invitationFilters}>
      {Object.entries(pages).map(([name,value])=><input type="hidden" key={name} name={name} value={value}/>)}
      <label className="grid min-w-0 flex-1 basis-56 gap-1">Email or workspace
        <Input name="invitationQuery" type="search" maxLength={120} defaultValue={search}/>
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
    </form>
    {error ? <p className={styles.empty} role="alert">Invitations are temporarily unavailable.</p> :
      <PendingList key={href(page)} rows={rows.slice(0,15)} filtered={!!(search || wid || stage!=='all' || page>1)}/>}
    {(page>1 || rows.length>15) && <nav className={styles.pagination} aria-label="Invitation pages">
      {page>1 && <Link href={href(page-1)} className={buttonVariants({variant:'outline'})}>Previous</Link>}
      {rows.length>15 && <Link href={href(page+1)} className={buttonVariants({variant:'outline'})}>Next</Link>}
    </nav>}
  </section>
}
