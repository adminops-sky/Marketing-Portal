'use client'

import { FormSelect } from '@/components/ui/filter-select'
import { useActionState } from 'react'
import { Submit } from '@/components/submit'
import { updateMemberAccessLevel } from './staff-actions'
import type { WorkspaceAccessLevel } from './session'
import styles from './staff.module.css'

export function StaffAccessLevelForm({wid,member,level}: {wid:string;member:string;level:WorkspaceAccessLevel}) {
  const [state,save] = useActionState(updateMemberAccessLevel.bind(null,wid,member),{})
  return <section className={'panel '+styles.accessPanel}>
    <header className="panel-header"><div>
      <h2>Access level</h2>
      <p>Applies to the sections this person can open.</p>
    </div></header>
    <form action={save} className={styles.accessForm}>
      <FormSelect label="Workspace access" name="level" defaultValue={level}
        options={[{value:'view',label:'View'},{value:'editor',label:'Editor'},{value:'full',label:'Full access'}]}/>
      <Submit>Save access level</Submit>
      {state.error && <p className={styles.formStatus} role="alert">{state.error}</p>}
      {state.saved && <p className={styles.formStatus} role="status">Access level saved.</p>}
    </form>
    <dl className={styles.accessLegend}>
      <div><dt>View</dt><dd>Read permitted sections.</dd></div>
      <div><dt>Editor</dt><dd>Create or update records within the role’s permissions.</dd></div>
      <div><dt>Full access</dt><dd>Use all actions granted by the role, including administration or deletion where permitted.</dd></div>
    </dl>
  </section>
}
