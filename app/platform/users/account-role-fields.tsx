'use client'

import { useState } from 'react'
import { FormSelect } from '@/components/ui/filter-select'
import { roleHasNoDepartment } from '@/modules/workspace/contracts'

export function AccountRoleFields({ options, departments, initialRole, initialDepartment }: {
  options: { value: string; label: string }[]
  departments: { code: string; name: string }[]
  initialRole: string
  initialDepartment: string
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
  </>
}
