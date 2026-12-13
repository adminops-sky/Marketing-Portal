import { redirect } from 'next/navigation'
import { z } from 'zod'
import { Field } from '@/components/fields'
import { Submit } from '@/components/submit'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormSelect } from '@/components/ui/filter-select'
import { formatPortalDate } from '@/lib/portal-time'
import { requireWorkspaceFeature, type requireWorkspace } from './session'
import { workspaceViewPath } from './navigation'
import { DetailSheet } from './detail-sheet'
import type { TimeQuery } from './time-management'
import styles from './operations.module.css'

const weekdays = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
const hourFormat = new Intl.NumberFormat('en',{maximumFractionDigits:2})
const hours = (seconds:number) => hourFormat.format(seconds/3600)+' h'

async function saveHours(wid:string,member:string,week:string,scheduled:boolean,form:FormData) {
  'use server'
  const {db} = await requireWorkspaceFeature(wid,'time','editor')
  const days = form.getAll('weekday').map(Number)
  const value = form.get('hours')
  const target = Number(value)
  const params = new URLSearchParams({hoursDate:week,days:scheduled?'working':'all'})
  const invalid = !value || !Number.isFinite(target) || target<0 || !days.length || target>24*days.length
  const {error} = invalid ? {error:true} : await db.rpc('set_weekly_hours',{wid,member,week_of:week,target,days})
  params.set('target',error?'failed':'saved')
  redirect(workspaceViewPath(wid,'time')+'?'+params+'#working-hours')
}

export async function WorkingHours({ctx,query,today}:{
  ctx:Awaited<ReturnType<typeof requireWorkspace>>;query:TimeQuery;today:string
}) {
  const wid = ctx.workspace.id
  const unit = z.enum(['week','month','year']).safeParse(query.hoursPeriod).data ?? 'week'
  const date = z.iso.date().min(10).safeParse(query.hoursDate).data
  const anchor = date && date>='1900-01-01' && date<='9998-12-31' ? date : today
  const scheduled = query.days==='working'
  const {data,error} = await ctx.db.rpc('working_hours',{wid,anchor_day:anchor,period_unit:unit,scheduled_only:scheduled})
  const period = data?.[0]
  return <section className={'panel '+styles.directory} id="working-hours" aria-labelledby="hours-title">
    <header className="panel-header">
      <div><h2 id="hours-title">Working hours</h2>
        {period && <p>{formatPortalDate(period.first_day)} – {formatPortalDate(period.last_day)} (Cairo)</p>}
      </div>
    </header>
    <form className={styles.timeFilters} action={workspaceViewPath(wid,'time')+'#working-hours'}>
      <FormSelect name="hoursPeriod" label="Report by" defaultValue={unit}
        options={[{value:'week',label:'Week'},{value:'month',label:'Month'},{value:'year',label:'Year'}]}/>
      <Field label="Date in period"><Input name="hoursDate" type="date" defaultValue={anchor} required min="1900-01-01" max="9998-12-31"/></Field>
      <FormSelect name="days" label="Include" defaultValue={scheduled?'working':'all'}
        options={[{value:'all',label:'All days'},{value:'working',label:'Working days only'}]}/>
      <Button type="submit" variant="outline" size="lg">Show hours</Button>
    </form>
    {query.target==='failed' && <p role="alert" className="notice warning">Couldn’t save the target. Select working days and allow up to 24 hours per day.</p>}
    {query.target==='saved' && <p role="status" className="notice success">Weekly target saved.</p>}
    {error ? <p role="alert" className="p-4">Working hours could not load. Refresh to retry.</p>
      : !data.length ? <p className="p-4">No members in this time report.</p> :
      <div className={styles.scrollTable} role="region" aria-label="Working hours by member" tabIndex={0}>
        <table className="tabular-nums">
          <thead><tr><th>Member</th><th>Logged</th><th>Target days</th><th>Target</th><th>Progress</th><th>Balance</th>
            {unit==='week' && <th>Schedule</th>}</tr></thead>
          <tbody>{data.map(row=>{
            const target = row.target_hours
            const balance = target===null ? null : row.planned_seconds-Math.round(target*3600)
            return <tr key={row.member_id}>
              <th scope="row"><bdi>{row.member_name}</bdi></th>
              <td>{hours(row.logged_seconds)}</td><td>{row.planned_days}</td>
              <td>{target===null?'Unset':hourFormat.format(target)+' h'}</td>
              <td>{target ? Math.round(row.planned_seconds/(target*36))+'%' : '—'}</td>
              <td>{balance===null?'—':balance===0?'Met':hours(Math.abs(balance))+(balance>0?' overtime':' remaining')}</td>
              {unit==='week' && <td>
                <span className="block text-xs">{row.working_days.map(day=>weekdays[day].slice(0,3)).join(', ')}</span>
                {row.can_plan && <DetailSheet title="Weekly target" label={target===null?'Set target':'Edit target'} triggerSize="sm"
                  description={row.member_name+' · '+formatPortalDate(row.first_day)+' – '+formatPortalDate(row.last_day)}>
                  <form className="form-grid single" action={saveHours.bind(null,wid,row.member_id,row.first_day,scheduled)}>
                    <Field label="Target hours"><Input name="hours" type="number" step="0.01" min="0" max="168" defaultValue={target??''} required/></Field>
                    <fieldset><legend>Working days</legend>{weekdays.map((label,day)=>
                      <label key={label} className="flex items-center gap-2 py-2">
                        <input type="checkbox" name="weekday" value={day} defaultChecked={row.working_days.includes(day)}/>{label}
                      </label>)}</fieldset>
                    <Submit>Save weekly target</Submit>
                  </form>
                </DetailSheet>}
              </td>}
            </tr>
          })}</tbody>
        </table>
      </div>}
    <p className="panel-footer">Logged hours include stopped entries. Progress compares hours in scheduled weeks with targets prorated by working day. Unscheduled weeks default to Sunday–Thursday.</p>
  </section>
}
