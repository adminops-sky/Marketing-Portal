'use client'

import { useState } from 'react'
import { Field } from '@/components/fields'
import { Submit } from '@/components/submit'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useFormAction } from '@/hooks/use-form-action'
import { googleHistoryDays, googlePrioritiesLimit, googleRefreshHours, googleResourceFields, type GoogleMapping, type GoogleSource } from './contracts'
import type { GoogleMappingFormState } from './settings-actions'
import styles from './google.module.css'

type MappingField = keyof NonNullable<GoogleMappingFormState['fields']>

export function GoogleMappingForm({ action, source, mapping, canDiscover }: {
  action: (previous: GoogleMappingFormState, form: FormData) => Promise<GoogleMappingFormState>
  source: GoogleSource
  mapping: GoogleMapping | undefined
  canDiscover: boolean
}) {
  const [state, formAction] = useFormAction(action, {})
  const [resource, setResource] = useState(mapping?.resourceId ?? '')
  const [manager, setManager] = useState(mapping?.managerId ?? '')
  const [history, setHistory] = useState(String(mapping?.historyDays ?? googleHistoryDays.default))
  const [refresh, setRefresh] = useState(String(mapping?.refreshHours ?? googleRefreshHours.default))
  const [priorities, setPriorities] = useState(mapping?.priorities ?? '')
  const discovered = state.discoveries?.managerId === manager.trim() ? state.discoveries.resources : null
  const descriptor = googleResourceFields[source]
  const fieldError = (name: MappingField) => {
    const error = state.fields?.[name]
    return error ? <small id={`google-${source}-${name}-error`} className={styles.warning} role="alert">{error}</small> : null
  }
  const invalidField = (name: MappingField, hint?: string) => ({
    'aria-invalid': state.fields?.[name] ? true : undefined,
    'aria-describedby': [hint, state.fields?.[name] ? `google-${source}-${name}-error` : undefined].filter(Boolean).join(' ') || undefined,
  })

  return <form action={formAction} className={styles.mappingForm} onReset={event => { if (!state.saved) event.preventDefault() }}>
    <div className={styles.mappingFields}>
      <div>
        <Field label={descriptor.label}>
          <Input name="resource" value={resource} onChange={event => setResource(event.target.value)}
            maxLength={2048} required inputMode={source === 'ga4' ? 'numeric' : undefined} autoComplete="off"
            {...invalidField('resource', state.fields?.resource ? undefined : 'google-resource-hint-' + source)}/>
        </Field>
        {fieldError('resource') || <small id={'google-resource-hint-' + source}>{descriptor.hint}</small>}
      </div>
      {source === 'ads' && <div>
        <Field label="Ads manager ID (optional)">
          <Input name="manager" value={manager} onChange={event => setManager(event.target.value)} maxLength={12}
            inputMode="numeric" autoComplete="off" {...invalidField('manager', 'google-ads-manager-hint')}/>
        </Field>
        <small id="google-ads-manager-hint">Find accessible resources checks the first eight direct logins for managed accounts. Enter a manager ID to search that account directly.</small>
        {fieldError('manager')}
      </div>}
    </div>
    <fieldset className={styles.mappingSchedule}>
      <legend>Sync schedule</legend>
      <div>
        <Field label="History (days)">
          <Input name="history" type="number" inputMode="numeric" value={history} onChange={event => setHistory(event.target.value)}
            min={googleHistoryDays.min} max={googleHistoryDays.max} required {...invalidField('history')}/>
        </Field>
        {fieldError('history')}
      </div>
      <div>
        <Field label="Refresh interval (hours)">
          <Input name="refresh" type="number" inputMode="numeric" value={refresh} onChange={event => setRefresh(event.target.value)}
            min={googleRefreshHours.min} max={googleRefreshHours.max} required {...invalidField('refresh')}/>
        </Field>
        {fieldError('refresh')}
      </div>
    </fieldset>
    <div>
      <Field label="Reporting priorities (optional)">
        <Textarea name="priorities" rows={2} maxLength={googlePrioritiesLimit} value={priorities}
          onChange={event => setPriorities(event.target.value)} {...invalidField('priorities', 'google-priorities-hint-' + source)}/>
      </Field>
      <small id={'google-priorities-hint-' + source}>Metrics and questions agreed with this client</small>
      {fieldError('priorities')}
    </div>
    <div className={styles.actions}>
      {/* True until 20261215110001_google_reporting.sql is applied. After that the saved resource stays beside the new one. */}
      {mapping && (resource.trim() !== mapping.resourceId || manager.trim() !== (mapping.managerId ?? ''))
        && <p>Saving another {source === 'ads' ? 'customer or manager ID' : 'resource'} replaces this one and deletes its saved reports.</p>}
      <Submit name="intent" value="save">Save {mapping ? 'mapping' : 'client resource'}</Submit>
      {state.error && <p className={styles.warning} role="alert">{state.error}</p>}
      {state.saved && <p role="status">{state.saved === 'verified'
        ? 'Client resource verified and saved.'
        : 'Client resource saved. Verification and sync start when this source is authorized and workspace reporting is enabled.'}</p>}
    </div>
    {canDiscover && <div className={styles.discovery}>
      <Submit secondary name="intent" value="discover" formNoValidate>Find accessible resources</Submit>
      {discovered && (discovered.length ? <FormSelect label="Accessible resources" placeholder="Choose a resource"
        value={discovered.some(item => item.id === resource) ? resource : ''}
        options={discovered.map(item => ({ value: item.id, label: item.name, detail: item.name !== item.id ? item.id : undefined }))}
        onValueChange={id => {
          setResource(id)
          if (source === 'ads') setManager(discovered.find(item => item.id === id)?.managerId ?? '')
        }}/> : <p role="status">Google returned no accessible resources for this connection.</p>)}
    </div>}
  </form>
}
