import { FixedTable } from '@/components/data-table'
import { DatePickerField } from '@/components/ui/date-picker'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { Field } from '@/components/fields'
import { FilterForm } from '@/components/filter-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormSelect } from '@/components/ui/filter-select'
import { formatPortalDate } from '@/lib/portal-time'
import { requireWorkspaceFeature, type requireWorkspace } from './session'
import { workspaceViewPath } from './navigation'
import { DetailSheet } from './detail-sheet'
import { RecordEditForm } from './record-controls'
import type { TimeQuery } from './time-management'
import styles from './operations.module.css'

const weekdays = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
const hourFormat = new Intl.NumberFormat('en',{maximumFractionDigits:2})
const hours = (seconds:number) => hourFormat.format(seconds/3600)+' h'

/** A refusal returns its reason, so the form keeps what was typed. */
async function saveHours(wid:string,member:string,week:string,scheduled:boolean,_:string,form:FormData):Promise<string> {
  'use server'
  const {db} = await requireWorkspaceFeature(wid,'time','editor')
  const days = form.getAll('weekday').map(Number)
  const value = form.get('hours')
  const target = Number(value)
  const invalid = 'Select working days and allow up to 24 hours for each day.'
  if (!value || !Number.isFinite(target) || target<0 || !days.length || target>24*days.length) return invalid
  const {error} = await db.rpc('set_weekly_hours',{wid,member,week_of:week,target,days})
  if (error) return ({'22023':invalid,'42501':'You can no longer set the target of this person.',PT429:'Too many changes. Wait a minute and try again.'} as Record<string,string>)[error.code]
    ?? 'The target could not be saved. Try again.'
  redirect(workspaceViewPath(wid,'time')+'?'+new URLSearchParams({hoursDate:week,days:scheduled?'working':'all',target:'saved'})+'#working-hours')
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
  return <section id="working-hours" tabIndex={-1} aria-labelledby="hours-title" className="panel">
    <header className="panel-header">
      <h2 className="flex flex-wrap items-center gap-x-3 gap-y-1" aria-labelledby="hours-title">
        <span id="hours-title">Working hours</span>
        {period && <small>{formatPortalDate(period.first_day)} – {formatPortalDate(period.last_day)} (Cairo)</small>}
      </h2>
    </header>
      <FilterForm className={styles.timeFilters} action={workspaceViewPath(wid,'time')+'#working-hours'}>
        <FormSelect name="hoursPeriod" label="Report by" defaultValue={unit}
          options={[{value:'week',label:'Week'},{value:'month',label:'Month'},{value:'year',label:'Year'}]}/>
        <DatePickerField key={anchor} label="Date in period" name="hoursDate" defaultValue={anchor} required min="1900-01-01" max="9998-12-31"/>
        <FormSelect name="days" label="Include" defaultValue={scheduled?'working':'all'}
          options={[{value:'all',label:'All days'},{value:'working',label:'Working days only'}]}/>
        <Button type="submit" variant="outline" size="lg">Show hours</Button>
      </FilterForm>
      {query.target==='saved' && <p role="status" className="notice success">Weekly target saved.</p>}
      {error ? <p role="alert" className="p-4">Working hours could not load. Refresh to retry.</p>
        : !data.length ? <p className="p-4">No members in this time report.</p> :
        <FixedTable label="Working hours by member">
            <thead><tr><th scope="col">Member</th><th scope="col">Logged</th><th scope="col">Target</th><th scope="col">Progress</th><th scope="col">Balance</th>
              {unit==='week' && <th scope="col">Schedule</th>}</tr></thead>
            <tbody>{data.map(row=>{
              const target = row.target_hours
              const balance = target===null ? null : row.planned_seconds-Math.round(target*3600)
              const percent = target ? Math.round(row.planned_seconds/(target*36)) : null
              return <tr key={row.member_id}>
                <th scope="row"><bdi>{row.member_name}</bdi></th>
                <td>{hours(row.logged_seconds)}</td>
                <td>{target===null?'Not set':hourFormat.format(target)+' h'}
                  <small>{row.planned_days===1 ? '1 day' : row.planned_days+' days'}</small></td>
                <td>{percent===null?'—':<span className={styles.hoursProgress}>
                    <meter aria-hidden="true" max={100} value={Math.min(percent,100)}/>{percent}%
                  </span>}
                </td>
                <td><span className={styles.balance} data-over={!!balance && balance>0 || undefined} data-met={balance===0 || undefined}>
                  {balance===null?'—':balance===0?'Met':hours(Math.abs(balance))+(balance>0?' overtime':' remaining')}</span>
                </td>
                {unit==='week' && <td><div className={styles.rowActions}>
                  <span>{row.working_days.map(day=>weekdays[day].slice(0,3)).join(', ')}</span>
                  {row.can_plan && <DetailSheet title="Weekly target" label={target===null?'Set target':'Edit target'} triggerSize="sm"
                    accessibleLabel={(target===null?'Set target for ':'Edit target for ')+row.member_name}
                    description={row.member_name+' · '+formatPortalDate(row.first_day)+' – '+formatPortalDate(row.last_day)}>
                    <RecordEditForm action={saveHours.bind(null,wid,row.member_id,row.first_day,scheduled)} submitLabel="Save weekly target">
                      <Field label="Target hours"><Input name="hours" type="number" step="0.01" min="0" max="168" defaultValue={target??''} required/></Field>
                      <fieldset><legend>Working days</legend>{weekdays.map((label,day)=>
                        <label key={label} className="flex items-center gap-2 py-2">
                          <input type="checkbox" name="weekday" value={day} defaultChecked={row.working_days.includes(day)}/>{label}
                        </label>)}</fieldset>
                    </RecordEditForm>
                  </DetailSheet>}
                </div></td>}
              </tr>
            })}</tbody>
          </FixedTable>}
      <p className="panel-footer">Logged hours include stopped entries. Progress compares hours in scheduled weeks with targets prorated by working day. Unscheduled weeks default to Sunday–Thursday.</p>
  </section>
}
