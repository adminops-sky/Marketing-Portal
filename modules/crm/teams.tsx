'use client'

import { useState } from 'react'
import { CornerDownRight, Pencil, Plus } from 'lucide-react'
import { Field } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { useFormAction } from '@/hooks/use-form-action'
import { RecordRemovalDialog } from '@/modules/workspace/record-controls'
import type { Change, Member, Settings, Team } from './roles'
import { teamTree, withBelow } from './staff-access'
import styles from './settings.module.css'

/** Saves one change of a team. Answers what went wrong, or nothing. */
type Act = (change: Change, done: string) => Promise<string>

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

function RenameTeam({ team, act }: { team: Team; act: Act }) {
  const [name, setName] = useState(team.name)
  const [error, submit, pending] = useFormAction(() => act({kind:'team',id:team.id,name:name.trim()},'Team renamed.'), '')
  return <Popover>
    <PopoverTrigger render={<Button type="button" size="icon" variant="ghost" className="text-muted-foreground" title="Rename team" aria-label={'Rename team '+team.name}/>}>
      <Pencil aria-hidden="true"/>
    </PopoverTrigger>
    <PopoverContent align="end" className="p-4 text-sm">
      <PopoverTitle>Rename team</PopoverTitle>
      <PopoverDescription>Its people, leads, targets and assignment rules follow.</PopoverDescription>
      <form action={submit} className="grid gap-3">
        <Field label="New name"><Input value={name} onChange={event => setName(event.target.value)} required maxLength={50}/></Field>
        {error && <p className="notice warning m-0" role="alert">{error}</p>}
        <Button type="submit" size="lg" disabled={pending || !name.trim() || name.trim() === team.name}>{pending ? 'Saving…' : 'Save name'}</Button>
      </form>
    </PopoverContent>
  </Popover>
}

function TeamRow({ team, data, save, act }: { team: Team & {depth:number}; data: Settings; save: (change: Change) => void; act: Act }) {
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
        : <><RenameTeam team={team} act={act}/><RecordRemovalDialog label="Remove team" accessibleLabel={'Remove team '+team.name} size="icon" triggerVariant="ghost"
          action={() => act({kind:'team',id:team.id,remove:true},'Team removed.')}
          description={<>Remove <strong className="wrap-anywhere"><bdi>{team.name}</bdi></strong>? A team can go once no people, teams, clients, leads, targets or assignment rules use it. Leads under Deleted leads count too.</>}/></>}
    </div>
  </li>
}

export function Teams({ data, save, act }: { data: Settings; save: (change: Change) => void; act: Act }) {
  const rows = teamTree(data.teams)
  return <>
    <AddTeam teams={rows} save={save}/>
    <ul className={styles.teamList} aria-label="Teams">
      {rows.map(team => <TeamRow key={team.id} team={team} data={data} save={save} act={act}/>)}
    </ul>
  </>
}
