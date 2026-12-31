'use client'

import { saved, useActionError } from './feedback'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { FixedTable } from '@/components/data-table'
import { dayText } from '@/lib/portal-time'
import { saveAccess } from './actions'
import type { Change, ChangeLog, Member, PhoneLog, Role, Settings, Snapshot } from './roles'
import { closedText, crmStaffAccess, leadsSeen, scopes, teamTree } from './staff-access'
import { Teams } from './teams'
import styles from './settings.module.css'

const permissions = {
  create: 'Create leads', contacts: 'View contact details', history: 'Read activity history', whatsapp: 'Open WhatsApp',
  edit: 'Edit leads', edit_team: 'Edit teammates’ leads',
  assign: 'Assign leads', approve: 'Resolve conflicts', delete: 'Delete and restore leads',
  fields_view: 'View field values', fields_edit: 'Edit field values', fields_manage: 'Manage field builder',
  reports: 'View aggregate reports', revenue: 'View revenue totals', ai: 'Use AI assistant',
  settings: 'Change settings', ai_budget: 'Manage AI budgets',
}
type Permission = keyof typeof permissions
const requires: Partial<Record<Permission, Permission>> = { create:'contacts', whatsapp:'contacts', fields_edit:'fields_view', edit_team:'edit' }
const groups: [string, Permission[]][] = [
  ['Lead access', ['create','contacts','history','whatsapp','edit','edit_team','assign','approve','delete']],
  ['Profile fields', ['fields_view','fields_edit','fields_manage']],
  ['Insights & administration', ['reports','revenue','ai','settings','ai_budget']],
]
const recordPermissions = new Set<string>([...groups[0][1], 'fields_view', 'fields_edit'])
type EditorProps = { data: Settings; save: (change: Change) => void }

function MemberForm({ data, save, member }: EditorProps & { member: Member }) {
  const [code, setCode] = useState(member.code ?? '')
  const [teams, setTeams] = useState(member.teams)
  const [move, setMove] = useState(true)
  const role = data.roles.find(r => r.code === code)
  const problem = member.administrator ? ''
    : code === 'team_leader' && teams.length !== 1 ? 'A Team Leader leads one team. Choose one team.'
    : role?.scope === 'team' && !teams.length ? 'This role needs at least one team.' : ''
  const changed = code !== (member.code ?? '') || [...teams].sort().join() !== [...member.teams].sort().join()
  // The database lists the teams by name and moves the leads to the first one of this person.
  const next = data.teams.find(team => teams.includes(team.name))?.name
  const leaves = member.teams.length ? member.teams.some(team => !teams.includes(team)) : !!member.code
  const asks = !!next && leaves && (member.administrator || (role?.scope ?? 'none') !== 'none')
  function toggle(name: string, checked: boolean) {
    setTeams(!checked ? teams.filter(team => team !== name) : code === 'team_leader' ? [name] : [...teams,name])
  }
  return <form className={styles.member} onSubmit={event => { event.preventDefault(); save({kind:'member',id:member.id,code:code || null,teams,...(asks && {move})}) }}>
    <div>
      <FormSelect label="CRM role" value={code} onValueChange={setCode} options={[
        {value:'',label:member.administrator ? 'No operational role' : 'No CRM access'},
        ...data.roles.map(r => ({value:r.code,label:r.name})),
      ]}/>
      <p>{member.administrator ? 'Sees all leads in this workspace as an administrator. The role only describes their daily work.'
        : role ? (member.closed && code === member.code ? closedText : leadsSeen(role,teams,data.teams))+'.' : 'Cannot open the CRM.'}</p>
    </div>
    <fieldset>
      <legend>Teams</legend>
      <div className={styles.teamChoices}>{teamTree(data.teams).map(team =>
        <label key={team.id} style={{'--depth':team.depth} as React.CSSProperties}>
          <Checkbox checked={teams.includes(team.name)} onCheckedChange={checked => toggle(team.name,checked)}/><bdi>{team.name}</bdi>
        </label>)}</div>
    </fieldset>
    {asks && <label className={styles.move}><Checkbox checked={move} onCheckedChange={setMove}/>
      <span>Move their open leads to <bdi>{next}</bdi> too<small>If not, the leads stay with the team they have now, and this person still sees them.</small></span></label>}
    <div className={styles.footer}>
      <Button type="submit" size="lg" disabled={!changed || !!problem}>Save CRM access</Button>
      <p>{problem}</p>
    </div>
  </form>
}

function Members({ data, save, user }: EditorProps & { user: string }) {
  const others = [...crmStaffAccess(data,user).values()].map(entry => entry.member)
  const [id, setId] = useState(others[0]?.id)
  const member = others.find(m => m.id === id)
  if (!member) return <p>There are no other people in this workspace. You cannot change your own access.</p>
  return <>
    <FormSelect label="Person" value={id} onValueChange={setId} className={styles.person}
      options={others.map(m => ({value:m.id,label:m.name,detail:m.administrator ? 'Administrator' : data.roles.find(r => r.code === m.code)?.name ?? 'No CRM access'}))}/>
    <MemberForm key={id} data={data} save={save} member={member}/>
  </>
}

function RoleEditor({ data, save, initial }: EditorProps & { initial?: Role }) {
  const editing = initial && !initial.builtin
  const [name, setName] = useState(editing ? initial.name : '')
  const [scope, setScope] = useState<Role['scope']>(initial?.scope ?? 'none')
  const [selected, setSelected] = useState(initial?.permissions.filter(p => Object.hasOwn(permissions, p)) ?? [])
  const affected = editing ? data.members.filter(m => m.code === initial.code) : []
  function toggle(permission: Permission) {
    setSelected(selected.includes(permission)
      ? selected.filter(p => p !== permission && requires[p as Permission] !== permission)
      : [...selected, permission])
  }
  return <>
    <div className={styles.pair}>
      <label className="field">Role name<Input maxLength={60} placeholder="Campaign analyst" value={name} onChange={e => setName(e.target.value)} /></label>
      <FormSelect label="Lead visibility" value={scope} onValueChange={next => {
        setScope(next as Role['scope'])
        if (next === 'none') setSelected(selected.filter(p => !recordPermissions.has(p)))
      }} options={Object.entries(scopes).map(([value,label]) => ({ value,label }))}/>
    </div>
    {groups.map(([title, list]) => <fieldset key={title}>
      <legend>{title}</legend>
      <div className={styles.options}>{list.map(p => {
        const dependency = requires[p]
        const disabled = (scope === 'none' && recordPermissions.has(p)) || (dependency && !selected.includes(dependency))
        return <label key={p}>
          <input type="checkbox" checked={selected.includes(p)} disabled={disabled} onChange={() => toggle(p)} />
          {permissions[p]}
        </label>
      })}</div>
    </fieldset>)}
    <div className={styles.footer}>
      <div><strong>{affected.length} affected {affected.length === 1 ? 'member' : 'members'}</strong>
        <p>{affected.map(m => m.name).join(', ') || 'No current grants will change.'}</p>
      </div>
      <Button disabled={!name.trim()} onClick={() => save({kind:'role', id:editing ? initial.code : null,
        name:name.trim(), scope, permissions:selected})}>{editing ? 'Save role' : 'Create role'}</Button>
    </div>
  </>
}

function Roles({ data, save }: EditorProps) {
  const [code, setCode] = useState('')
  return <>
    <h2>Role builder</h2>
    <p>Copy a default role or edit a custom role. Portal administrators and CRM Admins manage access.</p>
    <FormSelect label="Start from" value={code} onValueChange={setCode} options={[{ value:'',label:'Blank role' },
      ...data.roles.map(r => ({ value:r.code,label:(r.builtin ? 'Copy ' : 'Edit ')+r.name }))]}/>
    <RoleEditor key={code} data={data} save={save} initial={data.roles.find(r => r.code === code)} />
  </>
}

const openedFrom = { lead: 'Deleted lead', review: 'Repeat inquiry', form: 'New inquiry' }

function Changes({ wid, data, log, changes }: { wid: string; data: Settings; log?: PhoneLog | null; changes?: ChangeLog['rows'] }) {
  const stamp = (at: string) => dayText(at,'Africa/Cairo',{ time:true })
  function person(id: string) { return data.members.find(m => m.id === id)?.name ?? 'Super Admin or former member ('+id.slice(0,8)+')' }
  function describe(value: Snapshot) {
    if (!value) return 'None'
    if (typeof value === 'string') return value
    if (value.parent !== undefined) return value.name + (value.parent ? ' under ' + value.parent : ', top level')
    if (value.permissions) return [value.name, scopes[value.scope as Role['scope']], ...value.permissions.map(p => permissions[p as Permission] ?? (p === 'integrations' ? 'Manage integrations' : 'Export records'))].join(' · ')
    return [
      ...value.role_code === undefined ? [] : [data.roles.find(r => r.code === (value.custom_role_id ?? value.role_code))?.name ?? 'No role'],
      ...value.teams ? [value.teams.join(', ') || 'No team'] : [],
    ].join(' · ')
  }
  if (log) return !log.total ? <p>Nobody has opened a hidden phone number yet.</p> : <>
    <FixedTable label="Opened numbers per person">
      <thead><tr><th scope="col">Person</th><th scope="col">Today in Cairo</th><th scope="col">In total</th></tr></thead>
      <tbody>{log.people.map(row => <tr key={row.actor}><th scope="row"><bdi>{person(row.actor)}</bdi></th><td>{row.today}</td><td>{row.total}</td></tr>)}</tbody>
    </FixedTable>
    {log.rows.map((entry,i) => <article key={i}>
      <strong>{person(entry.actor)} opened <bdi dir="ltr">{entry.phone}</bdi></strong>
      <p>{!entry.lead ? openedFrom[entry.kind] : entry.id ? <Link className="quiet-link" href={'/w/'+wid+'/crm/leads?lead='+entry.id}>Lead {entry.lead}</Link> : 'Lead '+entry.lead}</p>
      <small>{stamp(entry.at)}</small>
    </article>)}
  </>
  return <>
    {!changes?.length && <p>No changes recorded yet.</p>}
    {changes?.map((entry,i) => <article key={i}>
      {entry.kind === 'Report export' ? <strong>Report export · {entry.subject}</strong> : <>
      <strong>{entry.kind === 'member' ? person(entry.subject) : entry.kind === 'role' ? 'Custom role' : entry.kind === 'workflow' ? 'Workflow' : entry.kind === 'team' ? 'Team' : 'Agent visibility'}</strong>
      {/* A workflow entry says in words what happened. Before it there is nothing, or only an internal code. */}
      <p>{entry.kind !== 'workflow' && <>{describe(entry.before_value)} → </>}{describe(entry.after_value)}</p></>}
      <small>{entry.actor ? person(entry.actor) : 'Database operator'} · {stamp(entry.changed_at)}</small>
    </article>)}
  </>
}

export function CrmSettings({ wid, user, data, log, changes, page, member }: {
  /** The page of the log that is open: opened numbers, or changes. */
  log?: PhoneLog | null; changes?: ChangeLog['rows']
  /** Shows the form of this one person instead of the list of people. */
  member?: Member
  wid: string; user: string; data: Settings; page: 'crmTeams' | 'crmAccess' | 'crmRoles' | 'crmHistory'
}) {
  const [pending, start] = useTransition()
  const [message, setMessage] = useActionError()
  function save(change: Change) {
    setMessage('')
    start(async () => {
      try {
        const error = await saveAccess(wid, data.revision, change)
        if (error) setMessage(error)
        else saved('Saved to this workspace.')
      } catch { setMessage('Could not confirm the change. Refresh before trying again.') }
    })
  }
  async function changeTeam(change: Change, done: string) {
    const error = await saveAccess(wid, data.revision, change)
    if (!error) saved(done)
    return error ?? ''
  }
  return <div className={styles.panel+(member ? ' '+styles.inside : '')}>
    {pending && <div role="status">Saving…</div>}
    {message && <p role="alert" className="p-4">{message}</p>}
    <fieldset disabled={pending} key={data.revision} className={styles.body}>
      {member ? <MemberForm data={data} save={save} member={member}/> : page === 'crmAccess' && <Members data={data} save={save} user={user}/>}
      {page === 'crmTeams' && <Teams data={data} save={save} act={changeTeam}/>}
      {page === 'crmRoles' && <Roles data={data} save={save} />}
      {page === 'crmHistory' && <Changes wid={wid} data={data} log={log} changes={changes} />}
    </fieldset>
  </div>
}
