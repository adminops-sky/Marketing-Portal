import { Person } from '@/modules/workspace/person'
import type { Desk } from './journey'
import type { View } from './filters'
import { Count } from './report-parts'
import s from './sales.module.css'

const columns=[['contact','Without contact'],['late','Late'],['high','High risk']] as const

/** What waits for each person. The numbers come from the same leads as the list beside it. */
export function PeoplePanel({people,names,href}:{people:NonNullable<Desk['listing']['people']>;names:Map<string,string>;href:(view:View,owner:string)=>string}) {
  return <section className="panel" aria-label="By person">
    <header className="panel-header"><div><h2>By person</h2><p>Who needs help first. Open a number to see the leads.</p></div></header>
    {people.length ? <table className={s.people}>
      <thead><tr><th scope="col">Person</th>{columns.map(([key,label])=><th key={key} scope="col">{label}</th>)}</tr></thead>
      <tbody>{people.map(person=><tr key={person.id}><th scope="row"><Person id={person.id} name={names.get(person.id) ?? 'Former member'}/></th>
        {columns.map(([key])=><td key={key}><Count value={person[key]} href={href(key,person.id)}/></td>)}</tr>)}</tbody>
    </table> : <p className="border-t p-4 text-sm text-muted-foreground">Nobody has a late, risky or untouched lead.</p>}
  </section>
}
