'use client'

import { useState } from 'react'
import { CornerDownRight, Plus } from 'lucide-react'
import { Field } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { RecordRemovalDialog } from '@/modules/workspace/record-controls'
import type { Change, Member, Settings, Team } from './roles'
import { teamTree, withBelow } from './staff-access'
import styles from './settings.module.css'

const above = (teams: readonly Team[]) => [{value:'',label:'Top level'},...teams.map(team => ({value:team.id,label:'Under '+team.name}))]

function people(members: Member[]) {
  const names = members.slice(0,3).map(member => member.name)
  if (members.length > 3) names.push((members.length-3)+' more')
  return names.length ? new Intl.ListFormat('en-GB').format(names) : 'No people yet'
}

function AddTeam({ teams, save }: { teams: Team[]; save: (change: Change) => void }) {
  const [name, setName] = useState('')
  const [parent, setParent] = useState('')
  return <form className={styles.addTeam} onSubmit={event => { event.preventDefault(); save({kind:'team',name:name.trim(),parent:parent || null}) }}>
    <Field label="Team name"><Input value={name} onChange={event => setName(event.target.value)} required maxLength={50}/></Field>
    <FormSelect label="Place" value={parent} onValueChange={setParent} options={above(teams)}/>
    <Button type="submit" size="lg" disabled={!name.trim()}><Plus aria-hidden="true"/>Add team</Button>
  </form>
}

function TeamRow({ team, data, save, remove }: { team: Team & {depth:number}; data: Settings; save: (change: Change) => void; remove: (id: string) => Promise<string> }) {
  const [parent, setParent] = useState(team.parent ?? '')
  const fixed = team.name.toLowerCase() === 'general'
  const below = new Set(withBelow(data.teams,[team.id]).map(row => row.id))
  return <li style={{'--depth':team.depth} as React.CSSProperties}>
    <div className={styles.teamName}>
      {team.depth > 0 && <CornerDownRight size={16} aria-hidden="true"/>}
      <div><strong><bdi>{team.name}</bdi></strong>{fixed && <span className="badge ms-2">Default</span>}<p>{people(data.members.filter(member => member.teams.includes(team.name)))}</p></div>
    </div>
    <div className={styles.teamActions}>
      <FormSelect label={'Place of '+team.name} hideLabel value={parent} onValueChange={setParent}
        options={above(teamTree(data.teams).filter(row => !below.has(row.id)))}/>
      {parent !== (team.parent ?? '') && <Button type="button" size="sm" aria-label={'Move '+team.name}
        onClick={() => save({kind:'team',id:team.id,parent:parent || null})}>Move</Button>}
      {fixed ? <span className={styles.noRemoval}/>
        : <RecordRemovalDialog label="Remove team" accessibleLabel={'Remove team '+team.name} size="icon" triggerVariant="ghost"
          action={() => remove(team.id)}
          description={<>Remove <strong className="wrap-anywhere"><bdi>{team.name}</bdi></strong>? A team can go once no people, teams, leads, targets or assignment rules use it.</>}/>}
    </div>
  </li>
}

export function Teams({ data, save, remove }: { data: Settings; save: (change: Change) => void; remove: (id: string) => Promise<string> }) {
  const rows = teamTree(data.teams)
  return <>
    <AddTeam teams={rows} save={save}/>
    <ul className={styles.teamList} aria-label="Teams">
      {rows.map(team => <TeamRow key={team.id} team={team} data={data} save={save} remove={remove}/>)}
    </ul>
  </>
}
