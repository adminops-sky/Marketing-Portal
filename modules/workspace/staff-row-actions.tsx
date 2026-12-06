'use client'

import { Popover } from '@base-ui/react/popover'
import { Ellipsis } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import styles from './staff.module.css'

export function StaffRowActions({name,children,removalActions}:{name:string;children:ReactNode;removalActions:ReactNode}) {
  const [opened,setOpened] = useState(false)
  return <Popover.Root onOpenChange={open=>{ if (open) setOpened(true) }}>
    <Popover.Trigger render={<Button type="button" size="icon-sm" variant="outline" aria-label={'More actions for '+name}/>}>
      <Ellipsis aria-hidden="true"/>
    </Popover.Trigger>
    <Popover.Portal keepMounted={opened}>
      <Popover.Positioner sideOffset={6} align="end" collisionPadding={12} className={styles.actionPositioner}>
        <Popover.Popup className={'overlay-surface '+styles.actionMenu} initialFocus={type=>type==='mouse' ? false : true}>
          <Popover.Title className={styles.actionTitle}>
            <span className="sr-only">Actions for </span><bdi>{name}</bdi>
          </Popover.Title>
          <div className={styles.actionGroup}>{children}</div>
          {removalActions && <div className={styles.actionGroup}>{removalActions}</div>}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>
}
