'use client'

import { useState } from 'react'
import { FormSelect } from '@/components/ui/filter-select'
import { roleChangeWarning, roleHasNoDepartment, viewerTasks } from '@/modules/workspace/contracts'
import styles from '../platform.module.css'

export function AccountRoleFields({ options, departments, initialRole, initialDepartment, editing }: {
  options: { value: string; label: string }[]
  departments: { code: string; name: string }[]
  initialRole: string
  initialDepartment: string
  editing: boolean
}) {
  const [role, setRole] = useState(initialRole)
  const [department, setDepartment] = useState(roleHasNoDepartment(initialRole) ? '' : initialDepartment)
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
    {editing && role!==initialRole && roleChangeWarning(role) && <p className={'notice warning '+styles.wide}>{roleChangeWarning(role)}</p>}
  </>
}
