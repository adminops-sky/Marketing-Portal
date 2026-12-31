'use client'

import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useFormAction } from '@/hooks/use-form-action'
import type { ApplicationDatabase } from '@/lib/database'
import { formatPortalTime } from '@/lib/portal-time'
import { RecordRemovalDialog } from '@/modules/workspace/record-controls'
import { cancelPendingInvitations, managePendingInvitation } from '@/modules/workspace/staff-actions'
import styles from './platform.module.css'

type Invitation=ApplicationDatabase['public']['Functions']['platform_pending_invitations']['Returns'][number]
const deliveryLabels:Record<string,string>={
  accepted:'Email accepted by mail service',link:'Private link only',failed:'Delivery failed',
  rate_limited:'Email rate limited',queued:'Email queued',sending:'Sending email',cancelled:'Email cancelled',
}

function PendingActions({row,report}:{row:Invitation;report:(notice:string)=>void}) {
  const act=managePendingInvitation.bind(null,row.workspace_id,row.invitation_id,row.expires_at)
  const [notice,submit,pending]=useFormAction(async ()=>{
    report('')
    return act('resend')
  },'')
  return <div className={styles.rowActions}>
    {row.can_resend && <form action={submit}>
      <Button type="submit" variant="outline" size="sm" disabled={pending} aria-label={'Resend invitation to '+row.email}>
        {pending?'Sending…':'Resend'}
      </Button>
    </form>}
    {!pending && <RecordRemovalDialog label="Delete invitation" accessibleLabel={'Delete invitation for '+row.email}
      size="icon" triggerVariant="ghost" pendingLabel="Deleting…" action={async ()=>{
        const result=await act('cancel')
        if (result!=='cancelled') return result
        report('Invitation deleted. The setup link is no longer valid.')
        return ''
      }}
      description={<>Revoke the setup link for <bdi className="wrap-anywhere">{row.email}</bdi>? Their account and memberships will stay intact.</>}/>}
    {notice && !pending && <p className="basis-full text-sm" role="status">{notice}</p>}
  </div>
}

function version(row:Invitation) {
  return row.invitation_id+'/'+row.expires_at
}

export function PendingList({rows,filtered,now}:{rows:Invitation[];filtered:boolean;now:number}) {
  const [notice,report]=useState('')
  const [checked,setChecked]=useState<string[]>([])
  const selected=rows.filter(row=>checked.includes(version(row)))

  async function cancelSelection() {
    const result=await cancelPendingInvitations(selected.map(row=>({
      wid:row.workspace_id,target:row.invitation_id,expiry:row.expires_at,
    })))
    if (result!=='cancelled') return result
    report(selected.length===1?'Invitation deleted. The setup link is no longer valid.':
      selected.length+' invitations deleted. The setup links are no longer valid.')
    setChecked([])
    return ''
  }

  return <>
    {notice && <p className={styles.logNotice} role="status">{notice}</p>}
    {rows.length>1 && <div className={styles.selection}>
      <label><input type="checkbox" checked={selected.length===rows.length} onChange={event=>{
        report('')
        setChecked(event.target.checked ? rows.map(version) : [])
      }}/>Select all on this page</label>
      <span role="status">{selected.length} selected</span>
      {!!selected.length && <RecordRemovalDialog key={selected.map(version).join(',')}
        label="Delete selected invitations" accessibleLabel="Delete selected invitations"
        size="sm" pendingLabel="Deleting…" action={cancelSelection}
        description={<>Revoke these setup links? Accounts and memberships will stay intact.
          {selected.map(row=><span key={row.invitation_id} className="mt-2 block wrap-anywhere">
            <bdi>{row.email}</bdi> · <bdi>{row.workspace_name}</bdi>
          </span>)}
        </>}/>}
    </div>}
    {rows.length ? <ul className={styles.list}>{rows.map(row=>
      <li key={row.invitation_id} className={styles.invitationRow}>
        <div className="flex min-w-0 items-start gap-3">
          {rows.length>1 && <input type="checkbox" aria-label={'Select '+row.email+' in '+row.workspace_name}
            checked={checked.includes(version(row))} onChange={event=>{
              report('')
              const key=version(row)
              setChecked(event.target.checked ? [...checked,key] : checked.filter(id=>id!==key))
            }}/>}
          <div className="min-w-0 wrap-anywhere">
            <strong><bdi>{row.email}</bdi></strong>
            <small><bdi>{row.workspace_name}</bdi>, {row.member_role==='super_admin'?'Super Admin':row.member_role.replaceAll('_',' ')}</small>
            <small>
              {row.invited_at && <>Invited <time dateTime={row.invited_at}>{formatPortalTime(row.invited_at)}</time>. </>}
              {/* It can end before its time, when the person who sent it may not invite any more. */}
              {row.onboarding==='expired' && Date.parse(row.expires_at)>now ? 'The sender can no longer invite.' : <>
                {row.onboarding==='expired'?'Expired':'Expires'} <time dateTime={row.expires_at}>{formatPortalTime(row.expires_at)}</time></>}
            </small>
          </div>
        </div>
        <div>
          <Badge variant={row.onboarding==='expired'?'destructive':'outline'}>{row.onboarding==='expired'?'Link expired':'Awaiting acceptance'}</Badge>
          <small>{deliveryLabels[row.delivery]??'Delivery unknown'}</small>
        </div>
        <PendingActions row={row} report={report}/>
      </li>)}</ul> : <p className={styles.empty}>{filtered?'No invitations match these filters.':'No pending invitations.'}</p>}
  </>
}
