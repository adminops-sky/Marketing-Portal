'use client'

import { Combobox } from '@base-ui/react/combobox'
import { Check, ChevronDown } from 'lucide-react'
import { useContext, useId, useRef } from 'react'
import { FormTouched } from '@/components/ui/form-touched'
import { ProfileAvatar } from './profile-avatar-image'
import styles from './profile-photo.module.css'

export type AssigneeOption = { id: string; name: string; photoUrl?: string; searchText?: string; detail?: string }

export function AssigneePicker({
  label,
  name,
  options,
  defaultValue = '',
  disabled = false,
  emptyLabel = 'Unassigned',
  placeholder = 'Search teammates',
  triggerLabel = 'Show assignees',
  noResults = 'No matching teammates',
  description,
  required = false,
}: {
  label: string
  name: string
  options: AssigneeOption[]
  defaultValue?: string
  disabled?: boolean
  emptyLabel?: string
  placeholder?: string
  triggerLabel?: string
  noResults?: string
  description?: string
  /** Somebody has to be chosen, so nobody is not offered. */
  required?: boolean
}) {
  const inputId = useId()
  const input = useRef<HTMLInputElement>(null)
  const touched = useContext(FormTouched)
  const { contains } = Combobox.useFilter()
  const unassigned: AssigneeOption = { id: '', name: emptyLabel }
  const selected = options.find(option => option.id === defaultValue) ?? (required ? null : unassigned)

  return <div className={'field ' + styles.picker}>
    <Combobox.Root<AssigneeOption> key={defaultValue} name={name} items={required ? options : [unassigned, ...options]} defaultValue={selected} autoHighlight disabled={disabled} required={required}
      isItemEqualToValue={(item, value) => item.id === value.id}
      itemToStringLabel={item => item.name} itemToStringValue={item => item.id}
      onValueChange={(item, event) => { if (item === null) event.cancel(); else touched(input.current?.form) }}
      filter={(item, query) => {
        const searchable = [item.name, item.detail, item.searchText].filter(Boolean).join(' ')
        return query.trim().split(/\s+/).every(term => contains(searchable, term))
      }}>
      <label htmlFor={inputId}>{label}</label>
      <Combobox.InputGroup className={styles.pickerInput}>
        <Combobox.Value>{(value: AssigneeOption | null) => value?.id
          ? <ProfileAvatar photoUrl={value.photoUrl} initial={value.name} size={23}/>
          : null}</Combobox.Value>
        <Combobox.Input ref={input} id={inputId} placeholder={placeholder} className={styles.pickerText}
          aria-describedby={description ? inputId+'-description' : undefined}
          onFocus={event => event.currentTarget.select()}/>
        <Combobox.Trigger className={styles.pickerTrigger} aria-label={triggerLabel}><ChevronDown size={16} aria-hidden="true"/></Combobox.Trigger>
      </Combobox.InputGroup>
      <Combobox.Portal><Combobox.Positioner className="menu-positioner" sideOffset={6} collisionPadding={10}>
        <Combobox.Popup className={'menu-popup ' + styles.pickerPopup}>
          <Combobox.Empty className={styles.pickerEmpty}>{noResults}</Combobox.Empty>
          <Combobox.List className="filter-options">{(option: AssigneeOption) =>
            <Combobox.Item key={option.id} value={option} className="menu-item"
              aria-label={option.detail ? `${option.name}, ${option.detail}` : option.name}>
              {option.id ? <ProfileAvatar photoUrl={option.photoUrl} initial={option.name} size={26}/> : <span className={styles.unassigned} aria-hidden="true"/>}
              <span className="menu-item-label">{option.name}{option.detail && <small className={styles.pickerDetail}>{option.detail}</small>}</span>
              <Combobox.ItemIndicator><Check size={15} aria-hidden="true"/></Combobox.ItemIndicator>
            </Combobox.Item>}
          </Combobox.List>
        </Combobox.Popup>
      </Combobox.Positioner></Combobox.Portal>
    </Combobox.Root>
    {description && <p className={styles.pickerDescription} id={inputId+'-description'}>{description}</p>}
  </div>
}
