'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { FormSelect } from '@/components/ui/filter-select'
import { loggedUnit, loggedUnits } from './logged-time'
import styles from './operations.module.css'

export function LoggedTimeControl() {
  const pathname=usePathname()
  const router=useRouter()
  const query=useSearchParams()
  return <FormSelect className={styles.unitField} label="Display time in" value={loggedUnit(query.get('display'))}
    options={Object.entries(loggedUnits).map(([value,label])=>({value,label}))}
    onValueChange={unit=>{
      const next=new URLSearchParams(query)
      if (unit==='auto') next.delete('display')
      else next.set('display',unit)
      router.replace(pathname+(next.size ? '?'+next : '')+window.location.hash,{scroll:false})
    }}/>
}
