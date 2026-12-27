import Link from 'next/link'
import { revalidatePath } from 'next/cache'
import { LoadFailure } from '@/components/load-failure'
import { requireWorkspace } from '@/modules/workspace/session'
import { tooMany } from './access'
import { AlertForm } from './staff-alerts-form'
import { channelNames, eventNames } from './staff-alerts-types'
import { staffChannels } from './staff-alerts-worker'
import s from './config-editor.module.css'

function destination(event:keyof typeof eventNames) {
  switch (event) {
    case 'approval': case 'backup': return ['approvals','Review requests']
    case 'meeting': case 'feedback': case 'attendance': return ['meetings','Open meetings']
    case 'followup': return ['follow-ups','Open follow-ups']
    default: return ['today','Open Today']
  }
}

export async function StaffAlerts({wid}:{wid:string}) {
  const {db,user} = await requireWorkspace(wid)
  const {data,error} = await db.rpc('crm_staff_alerts',{wid,cmd:{kind:'read'}})
  if (error || !data) return <LoadFailure what="Staff alerts" from="CRM staff alerts" error={error}/>
  const ready = await staffChannels(wid,user)
  const channels = Object.keys(channelNames) as (keyof typeof channelNames)[]
  const active = (Object.keys(eventNames) as (keyof typeof eventNames)[]).filter(event=>data.active[event])

  async function save(cmd:Record<string,unknown>) {
    'use server'
    const {db} = await requireWorkspace(wid)
    const {error} = await db.rpc('crm_staff_alerts',{wid,cmd})
    if (error?.code==='PT429') return tooMany
    if (error) return error.code==='PT409' ? 'Settings changed. Refresh before saving again.' :
      'Could not save. Check your workspace access and try again.'
    revalidatePath('/w/'+wid+'/crm/alerts')
    return null
  }

  return <div className={s.stack}>
    <section className={s.editor+' '+s.stack}>
      <div>
        <h3>In-app reminders</h3>
        <p>Reminders stay here even when external delivery fails.</p>
      </div>
      {active.length ? <ul className={s.group}>{active.map(event=>
        <li key={event} className={s.item}>
          <Link className={s.row} href={'/w/'+wid+'/crm/'+destination(event)[0]}>
            <span>{eventNames[event]} · {data.active[event]}</span>
            <span className="underline">{destination(event)[1]}</span>
          </Link>
        </li>)}</ul> : <p>No reminders due.</p>}
      {data.accepted && <p>Last accepted by a provider at {new Date(data.accepted).toISOString().slice(11,16)} UTC.</p>}
      {data.sending>0 && <p>Sending {data.sending} alerts.</p>}
      {data.failed>0 && <AlertForm mode="retry" data={data} save={save}/>}
    </section>
    <section className={s.editor+' '+s.stack}>
      <div>
        <h3>My delivery preferences</h3>
        <p>Choose the channels allowed by this workspace. Enable email and register a browser in{' '}
          <Link className="underline" href="/notifications">Notification preferences</Link>.</p>
      </div>
      <div className={s.row}>{channels.map(channel=><span key={channel}>
        {channelNames[channel]} · <small>{ready[channel]?'Connected':'Not connected'}</small>
      </span>)}</div>
      <AlertForm mode="preferences" data={data} save={save}/>
    </section>
    {data.manage && <section className={s.editor+' '+s.stack}>
      <div>
        <h3>Workspace channels</h3>
        <p>Allow channels by event. Each employee chooses which alerts to receive. Delivery starts only after a server account is connected.</p>
      </div>
      <AlertForm mode="policy" data={data} save={save}/>
    </section>}
  </div>
}
