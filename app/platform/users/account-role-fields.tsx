'use client'

import { useState } from 'react'
import { FormSelect } from '@/components/ui/filter-select'
import { digitalSections, exceptionsStay, reportingChange, roleChangeWarning, roleHasNoDepartment, viewerTasks } from '@/modules/workspace/contracts'
import styles from '../platform.module.css'

export function AccountRoleFields({ options, departments, initialRole, initialDepartment }: {
  options: { value: string; label: string }[]
  departments: { code: string; name: string }[]
  initialRole: string
  initialDepartment: string
}) {
  const [role, setRole] = useState(initialRole)
  const savedDepartment = roleHasNoDepartment(initialRole) ? '' : initialDepartment
  const [department, setDepartment] = useState(savedDepartment)
  return <>
    <FormSelect label="Workspace role" name="role" required value={role} options={options} onValueChange={value => {
      if (roleHasNoDepartment(value)) setDepartment('')
      setRole(value)
    }}/>
    {!roleHasNoDepartment(role) && <FormSelect label="Department" name="department" value={department}
      onValueChange={setDepartment} required={role==='head'} options={[
        { value:'', label:'Unassigned', disabled:role==='head' },
        ...departments.map(item => ({ value:item.code, label:item.name })),
      ]}/>}
    {role==='viewer' && <small className={styles.wide}>{viewerTasks}</small>}
    {digitalSections(role,departments) && <small className={styles.wide}>{digitalSections(role,departments)}</small>}
    {roleChangeWarning(role,initialRole) && <p className={'notice warning '+styles.wide}>{roleChangeWarning(role,initialRole)}</p>}
    {(role!==initialRole || department!==savedDepartment) && <small className={styles.wide}>{reportingChange}</small>}
    {exceptionsStay(role,initialRole) && <small className={styles.wide}>{exceptionsStay(role,initialRole)}</small>}
  </>
}
