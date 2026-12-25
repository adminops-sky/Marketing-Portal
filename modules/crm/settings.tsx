'use client'

import { saved, useActionError } from './feedback'
import { useState, useTransition } from 'react'
import { Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { saveAccess } from './actions'
import type { Change, Mode, Role, Settings, Snapshot } from './roles'
import { agentVisibility, crmStaffAccess, modes, scopes, visibilityFor } from './staff-access'
import styles from './settings.module.css'

const permissions = {
  create: 'Create leads', contacts: 'View contact details', history: 'Read activity history', whatsapp: 'Open WhatsApp',
  edit: 'Edit leads', edit_team: 'Edit teammates’ leads', claim: 'Claim from queue',
  assign: 'Assign and release', approve: 'Resolve conflicts', export: 'Export records', delete: 'Delete and restore leads',
  fields_view: 'View field values', fields_edit: 'Edit field values', fields_manage: 'Manage field builder',
  reports: 'View aggregate reports', revenue: 'View revenue totals', ai: 'Use AI assistant',
  settings: 'Change settings', integrations: 'Manage integrations', ai_budget: 'Manage AI budgets',
}
type Permission = keyof typeof permissions
const requires: Partial<Record<Permission, Permission>> = { create:'contacts', whatsapp:'contacts', fields_edit:'fields_view', edit_team:'edit' }
const groups: [string, Permission[]][] = [
  ['Lead access', ['create','contacts','history','whatsapp','edit','edit_team','claim','assign','approve','export','delete']],
  ['Profile fields', ['fields_view','fields_edit','fields_manage']],
  ['Insights & administration', ['reports','revenue','ai','settings','integrations','ai_budget']],
]
const recordPermissions = new Set<string>([...groups[0][1], 'fields_view', 'fields_edit'])
type EditorProps = { data: Settings; save: (change: Change) => void }

function Members({ data, save, user, singleMember }: EditorProps & { user: string; singleMember?:boolean }) {
  const others = singleMember ? data.members : [...crmStaffAccess(data,user).values()].map(entry => entry.member)
  const [id, setId] = useState(others[0]?.id)
  const member = others.find(m => m.id === id)
  const [code, setCode] = useState(member?.code ?? '')
  const [teams, setTeams] = useState(member?.teams.join(', ') ?? '')
  if (!member) return <p>There are no other workspace members. Your own access is protected.</p>
  const emptyRole = member.administrator ? 'No operational role' : 'No CRM access'
  const role = data.roles.find(r => r.code === code)
  const teamList = teams.split(',').map(t => t.trim()).filter(Boolean)
  const needsTeam = role?.scope === 'team'
  const invalid = (needsTeam && !teamList.length) || (code === 'team_leader' && teamList.length !== 1)
  return <div className={styles.split}>
    <div>
      <h2>{singleMember ? 'CRM role and visibility' : 'Member access'}</h2>
      {singleMember ? <p>Changes apply only to this member’s CRM access. Portal permissions stay in place.</p> : <>
        <p>{data.members.filter(m => m.code || m.administrator).length} of {data.members.length} members have CRM access. Administrative access stays in place when work assignments change.</p>
        <label className="field">Workspace member
          <select value={id} onChange={e => {
            const next = others.find(m => m.id === e.target.value)!
            setId(next.id)
            setCode(next.code ?? '')
            setTeams(next.teams.join(', '))
          }}>{others.map(m => <option key={m.id} value={m.id}>{m.name}{m.administrator ? ' (administrator)' : ''}</option>)}</select>
        </label>
      </>}
      <label className="field">CRM role
        <select value={code} onChange={e => setCode(e.target.value)}>
          <option value="">{member.administrator ? 'No operational role' : 'No CRM access'}</option>
          {data.roles.map(r => <option key={r.code} value={r.code}>{r.name}</option>)}
        </select>
      </label>
      {(member.administrator || (role && role.scope !== 'none')) && <label className="field">CRM groups / teams
        <input placeholder="East, Central" value={teams} onChange={e => setTeams(e.target.value)} />
        <small>{code === 'team_leader' ? 'Enter one team.' : 'Separate team names with commas. Use the same spelling and case.'}</small>
      </label>}
    </div>
    <div className={styles.preview}>
      <h3>Review change</h3>
      <strong>{member.name}</strong>
      <p>{data.roles.find(r => r.code === member.code)?.name ?? emptyRole} → {role?.name ?? emptyRole}</p>
      <p>{member.administrator ? 'Administrator · All CRM features and records' : role ? visibilityFor(role,data.mode,teamList) : 'This removes CRM access in this workspace only.'}</p>
      {!member.administrator && role?.scope === 'assigned' && <p>
        {agentVisibility(role,data.mode,teamList)[1]}
      </p>}
      {invalid && <p>Check the required team assignment.</p>}
      <Button disabled={invalid || (!member.administrator && !role && !member.code)} onClick={() => save({
        kind:'member', id, code:code || null, teams: !member.administrator && role?.scope === 'none' ? [] : teamList,
      })}>{role || member.administrator ? 'Save access' : 'Revoke CRM access'}</Button>
    </div>
  </div>
}

function RoleEditor({ data, save, initial }: EditorProps & { initial?: Role }) {
  const editing = initial && !initial.builtin
  const [name, setName] = useState(editing ? initial.name : '')
  const [scope, setScope] = useState<Role['scope']>(initial?.scope ?? 'none')
  const [selected, setSelected] = useState(initial?.permissions.filter(p => p !== 'roles') ?? [])
  const affected = editing ? data.members.filter(m => m.code === initial.code) : []
  function toggle(permission: Permission) {
    setSelected(selected.includes(permission)
      ? selected.filter(p => p !== permission && requires[p as Permission] !== permission)
      : [...selected, permission])
  }
  return <>
    <div className={styles.pair}>
      <label className="field">Role name<input maxLength={60} placeholder="Campaign analyst" value={name} onChange={e => setName(e.target.value)} /></label>
      <label className="field">Lead visibility<select value={scope} onChange={e => {
        setScope(e.target.value as Role['scope'])
        if (e.target.value === 'none') setSelected(selected.filter(p => !recordPermissions.has(p)))
      }}>{Object.entries(scopes).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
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
    <label className="field">Start from
      <select value={code} onChange={e => setCode(e.target.value)}>
        <option value="">Blank role</option>
        {data.roles.map(r => <option key={r.code} value={r.code}>{r.builtin ? 'Copy ' : 'Edit '}{r.name}</option>)}
      </select>
    </label>
    <RoleEditor key={code} data={data} save={save} initial={data.roles.find(r => r.code === code)} />
  </>
}

function Visibility({ data, save }: EditorProps) {
  const [mode, setMode] = useState(data.mode)
  return <>
    <h2>Visibility mode</h2>
    <p>Applies to Sales, Telesales and custom roles with assigned lead visibility.</p>
    <div className={styles.modes}>{(Object.keys(modes) as Mode[]).map(key =>
      <button key={key} aria-pressed={mode === key} onClick={() => setMode(key)}>
        <strong>{modes[key][0]} {mode === key && <Check size={16} aria-hidden />}</strong>
        <span>{modes[key][1]}</span>
      </button>)}</div>
    <Button disabled={mode === data.mode} onClick={() => save({kind:'visibility', mode})}>Save visibility</Button>
  </>
}

function Changes({ data }: { data: Settings }) {
  function person(id: string) { return data.members.find(m => m.id === id)?.name ?? id }
  function describe(value: Snapshot) {
    if (!value) return 'None'
    if (typeof value === 'string') return modes[value as Mode]?.[0] ?? value
    if (value.teams && !value.role_code) return ['No operational role', ...value.teams].join(' · ')
    if (value.role_code) {
      const role = data.roles.find(r => r.code === (value.custom_role_id ?? value.role_code))
      return [role?.name, ...value.teams ?? []].join(' · ')
    }
    return [value.name, scopes[value.scope as Role['scope']], ...value.permissions?.map(p => permissions[p as Permission]) ?? []].join(' · ')
  }
  return <>
    {!data.history.length && <p>No changes recorded yet.</p>}
    {data.history.map((entry,i) => <article key={i}>
      {entry.kind === 'Report export' ? <strong>Report export · {entry.subject}</strong> : <>
      <strong>{entry.kind === 'member' ? person(entry.subject) : entry.kind === 'role' ? 'Custom role' : entry.kind === 'workflow' ? 'Workflow' : 'Agent visibility'}</strong>
      <p>{describe(entry.before_value)} → {describe(entry.after_value)}</p></>}
      <small>{entry.actor ? person(entry.actor) : 'Database operator'} · {new Date(entry.changed_at).toISOString().slice(0,16).replace('T',' ')}</small>
    </article>)}
  </>
}

export function CrmSettings({ wid, user, data, page, singleMember }: {
  singleMember?:boolean
  wid: string; user: string; data: Settings; page: 'crmAccess' | 'crmRoles' | 'crmVisibility' | 'crmHistory'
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
  return <div className={styles.panel}>
    {pending && <div role="status">Saving…</div>}
    {message && <p role="alert" className="p-4">{message}</p>}
    <fieldset disabled={pending} key={data.revision} className={styles.body}>
      {page === 'crmAccess' && <Members singleMember={singleMember} data={data} save={save} user={user} />}
      {page === 'crmRoles' && <Roles data={data} save={save} />}
      {page === 'crmVisibility' && <Visibility data={data} save={save} />}
      {page === 'crmHistory' && <Changes data={data} />}
    </fieldset>
  </div>
}
