import Link from 'next/link'
import { Search } from 'lucide-react'
import { buttonVariants, Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import styles from './directory.module.css'

export type DirectoryQuery = Record<string, string | string[] | undefined>

export function directoryFilters(query:DirectoryQuery, statuses:Record<string,string>={}) {
  const q=typeof query.q==='string' ? query.q.trim().slice(0,100) : ''
  const status=typeof query.status==='string' && Object.hasOwn(statuses,query.status) ? query.status : ''
  const params:Record<string,string>={}
  if (q) params.q=q
  if (status) params.status=status
  return {q,status,params}
}

export function DirectoryFilters({path,kind,q,status,statuses}:{
  path:string;kind:'Account'|'Project'|'Campaign';q:string;status:string;statuses?:Record<string,string>
}) {
  return <form role="search" aria-label={kind+' directory'} action={path} className={styles.filters}>
    <label className={styles.search}>
      <Search size={16} aria-hidden="true"/>
      <Input key={q} type="search" name="q" defaultValue={q} maxLength={100}
        aria-label={kind+' name'} placeholder={'Search by '+kind.toLowerCase()+' name'}/>
    </label>
    {statuses && <FormSelect name="status" label={kind+' status'} hideLabel defaultValue={status}
      options={[{value:'',label:'All statuses'},...Object.entries(statuses).map(([value,label])=>({value,label}))]}/>}
    <Button type="submit" size="lg" variant="outline">{statuses?'Apply filters':'Search'}</Button>
    {(q||status) && <Link className={buttonVariants({size:'lg',variant:'ghost'})} href={path}>Clear filters</Link>}
  </form>
}
