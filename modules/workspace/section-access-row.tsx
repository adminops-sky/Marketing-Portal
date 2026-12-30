'use client'

import { LockKeyhole } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { FormSelect } from '@/components/ui/filter-select'
import { workspaceFeatures, type WorkspaceFeature } from './features'
import styles from './staff.module.css'

type Control = Pick<ComponentProps<typeof FormSelect>, 'value' | 'name' | 'options' | 'onValueChange' | 'disabled'>

export function SectionAccessRow({feature,visibility,level,readout,blocked,blockedLabel='Blocked',children}:{
  feature:WorkspaceFeature
  visibility:Control
  level?:Control
  readout?:string
  blocked?:boolean
  blockedLabel?:string
  children?:ReactNode
}) {
  const {label,description}=workspaceFeatures[feature]
  const id='permission-'+feature
  return <section className={styles.permissionSection} aria-labelledby={id+'-heading'}>
    <div className={styles.permissionRow}>
      <div className={styles.permissionSectionTitle}>
        <h3 id={id+'-heading'}>{label}</h3>
        <p id={id+'-description'}>{description}</p>
      </div>
      <FormSelect {...visibility} label="Visibility" aria-label={label+' visibility'} aria-describedby={id+'-description'}/>
      {level && !blocked
        ? <FormSelect {...level} label="Access level" aria-label={label+' access level'}/>
        : <div className="field">
          <span>Access level</span>
          <span className={styles.permissionReadout}>{blocked && <LockKeyhole size={14} aria-hidden="true"/>}
            {blocked ? blockedLabel : readout}
          </span>
          {level?.name && <input type="hidden" name={level.name} value={level.value}/>}
        </div>}
    </div>
    {children}
  </section>
}
