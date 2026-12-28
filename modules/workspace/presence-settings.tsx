'use client'

import { CircleDot } from 'lucide-react'
import { toast } from 'sonner'
import { Submit } from '@/components/submit'
import { useFormAction } from '@/hooks/use-form-action'
import { DetailSheet } from './detail-sheet'
import { setWorkspacePresence } from './presence-actions'
import styles from './presence.module.css'

/** The switch of the Owner. Nothing is recorded in a workspace before it is on. */
export function PresenceSettings({ workspace, on }: { workspace:string; on:boolean }) {
  const [error,change] = useFormAction(async()=>{
    const problem = await setWorkspacePresence(workspace,!on)
    if (!problem) toast.success(on ? 'Presence is off.' : 'Presence is on.')
    return problem
  },'')
  return <DetailSheet title="Presence" label={<><CircleDot aria-hidden="true"/>Presence: {on ? 'on' : 'off'}</>}
    description="Shows who is online in the portal right now.">
    <ul className={styles.facts}>
      <li>Everyone in this workspace sees whether a person is online, away, busy, in a meeting or offline.</li>
      <li>Owners and admins also see since when somebody is online. Managers and team leads see it for the people who report to them.</li>
      <li>Away means five minutes without input in the portal. It does not mean that somebody is not working.</li>
      <li>Nothing about earlier days is kept. Turning presence off deletes what is stored.</li>
      <li>Tell your team before you turn it on. Everyone then sees a short note about it in the portal.</li>
    </ul>
    <form action={change}>
      {error && <p role="alert" className="action-error">{error}</p>}
      <Submit secondary={on}>{on ? 'Turn presence off' : 'Turn presence on'}</Submit>
    </form>
  </DetailSheet>
}
