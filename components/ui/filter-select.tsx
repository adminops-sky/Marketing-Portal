'use client'

import { Select } from '@base-ui/react/select'
import { Check, ChevronDown } from 'lucide-react'
import { useContext, useEffect, useId, useRef, useState } from 'react'
import { FormTouched } from './form-touched'
import styles from './filter-select.module.css'

type SelectOption = { value: string; label: string; detail?: string; disabled?: boolean }

type FormSelectProps = {
  label: string
  name?: string
  options: readonly SelectOption[]
  defaultValue?: string
  value?: string
  onValueChange?: (value: string) => void
  placeholder?: string
  required?: boolean
  disabled?: boolean
  hideLabel?: boolean
  finalFocus?: () => HTMLElement | true
  className?: string
  id?: string
  'aria-label'?: string
  'aria-describedby'?: string
}

export function FormSelect(props: FormSelectProps) {
  const initial = props.defaultValue ?? (props.placeholder ? '' : props.options.find(option => !option.disabled)?.value ?? '')
  return <ThemedSelect key={initial} {...props} initial={initial}/>
}

function ThemedSelect({
  label, name, options, value, onValueChange, placeholder, required, disabled, hideLabel, className, id, initial, finalFocus,
  'aria-label': accessibleLabel, 'aria-describedby': descriptionId,
}: FormSelectProps & { initial: string }) {
  const generatedId = useId()
  const triggerId = id ?? generatedId
  const labelId = triggerId + '-label'
  const errorId = triggerId + '-error'
  const trigger = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [selected, setSelected] = useState(initial)
  const [invalid, setInvalid] = useState(false)
  const touched = useContext(FormTouched)
  const current = value ?? selected
  const controlled = value !== undefined
  const selectedOption = options.find(option => option.value === current)
  const showError = invalid && required && !disabled && !current

  useEffect(() => {
    const form = trigger.current?.form
    if (!form) return
    const reset = (event: Event) => queueMicrotask(() => {
      if (event.defaultPrevented) return
      if (!controlled) setSelected(initial)
      setInvalid(false)
    })
    form.addEventListener('reset', reset)
    return () => form.removeEventListener('reset', reset)
  }, [initial, controlled])

  useEffect(() => {
    const field = input.current
    if (!field || !required) return
    const markInvalid = () => setInvalid(true)
    field.addEventListener('invalid', markInvalid)
    return () => field.removeEventListener('invalid', markInvalid)
  }, [required])

  return <div className={['field', styles.control, className].filter(Boolean).join(' ')}>
    <label className={hideLabel ? 'sr-only' : undefined} id={labelId} htmlFor={triggerId}>{label}</label>
    <Select.Root<string> items={options} inputRef={input} name={name} value={current} required={required} disabled={disabled}
      onValueChange={next => {
        if (next === null) return
        if (!controlled) setSelected(next)
        setInvalid(false)
        touched(trigger.current?.form)
        onValueChange?.(next)
      }}>
      <Select.Trigger ref={trigger} id={triggerId} type="button"
        aria-label={accessibleLabel} aria-labelledby={accessibleLabel ? undefined : labelId} aria-invalid={showError || undefined}
        aria-describedby={[descriptionId, showError && errorId].filter(Boolean).join(' ') || undefined}
        className={'filter-trigger ' + styles.trigger} data-field-name={name}>
        <Select.Value dir="auto" className="filter-value" data-placeholder={selectedOption ? undefined : ''}>
          {selectedOption?.label ?? placeholder ?? 'Select an option'}
        </Select.Value>
        <Select.Icon className={styles.chevron}><ChevronDown size={16} aria-hidden="true"/></Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner className="menu-positioner" alignItemWithTrigger={false} sideOffset={6} collisionPadding={12}>
          <Select.Popup finalFocus={finalFocus} className={'menu-popup filter-popup ' + styles.popup}>
            <Select.List className="filter-options">
              {options.map(option => <Select.Item key={option.value} value={option.value} label={option.label}
                disabled={option.disabled} className={'menu-item ' + styles.item}>
                <div className={styles.option}>
                  <Select.ItemText dir="auto">{option.label}</Select.ItemText>
                  {option.detail && <small className={styles.detail}><bdi>{option.detail}</bdi></small>}
                </div>
                <Select.ItemIndicator className={styles.indicator}><Check size={15} aria-hidden="true"/></Select.ItemIndicator>
              </Select.Item>)}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
    {showError && <small className={styles.error} id={errorId} role="alert">{placeholder ?? 'Choose an option'}</small>}
  </div>
}

export function FilterSelect({ value, ...props }: Omit<FormSelectProps, 'defaultValue' | 'onValueChange'> & { value: string }) {
  return <FormSelect {...props} defaultValue={value}/>
}
