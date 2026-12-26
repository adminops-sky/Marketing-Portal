'use client'

import { Pencil, Plus } from 'lucide-react'
import { startTransition, useState } from 'react'
import { Field } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useFormAction } from '@/hooks/use-form-action'
import { formatPortalTime } from '@/lib/portal-time'
import { DetailSheet } from '@/modules/workspace/detail-sheet'
import type { NotificationTopic, NotificationTopicCatalog, TopicActionState } from './topic-data'
import styles from './topics.module.css'

export function TopicEditor({topic,catalog,action}:{
  topic?:NotificationTopic
  catalog:NotificationTopicCatalog
  action:(state:TopicActionState,form:FormData)=>Promise<TopicActionState>
}) {
  const [open,setOpen] = useState(false)
  const [state,submit,pending] = useFormAction(async(previous:TopicActionState,form:FormData)=>{
    const result = await action(previous,form)
    if (result.saved) setOpen(false)
    return result
  },{})
  const [name,setName] = useState(topic?.name ?? '')
  const [enabled,setEnabled] = useState(topic?.enabled ?? true)
  const [mappings,setMappings] = useState<ReadonlySet<string>>(new Set(topic?.mappings))
  const title = topic ? 'Edit topic' : 'Add topic'
  const Icon = topic ? Pencil : Plus
  const labels = new Map(catalog.map(area=>[area.area,area.label]))

  return <><DetailSheet title={title} description="Choose the workspace events this topic delivers to the inbox."
    label={<><Icon size={16} aria-hidden="true"/>{title}</>} accessibleLabel={topic?title+' '+topic.name:title}
    primary={!topic} triggerVariant="outline" triggerSize="sm" open={open} onOpenChange={next=>{
      if (next && state.saved) {
        setName(topic?.name ?? '')
        setEnabled(topic?.enabled ?? true)
        setMappings(new Set(topic?.mappings))
      }
      setOpen(next)
    }}>
      <form className={styles.editor} aria-busy={pending} onSubmit={event=>{
        event.preventDefault()
        // Preview and validation failures keep the selected checkboxes in the editor.
        const form = new FormData(event.currentTarget,(event.nativeEvent as SubmitEvent).submitter)
        startTransition(()=>submit(form))
      }}>
        <Field label="Topic name"><Input name="name" value={name} onChange={event=>setName(event.target.value)} maxLength={80} required dir="auto"/></Field>
        <label className={styles.checkbox}><input type="checkbox" name="enabled" checked={enabled}
          onChange={event=>setEnabled(event.target.checked)}/> Deliver matching notifications</label>
        <fieldset className={styles.eventGroups}>
          <legend>Events to match</legend>
          {catalog.map(area=>{
            const count = area.actions.filter(action=>mappings.has(area.area+':'+action)).length
            return <details key={area.area}>
              <summary>{area.label} <span>{count ? count+' selected' : ''}</span></summary>
              <div>{area.actions.map(action=>{
                const mapping = area.area+':'+action
                return <label key={mapping} className={styles.checkbox}>
                  <input type="checkbox" name="mapping" value={mapping} checked={mappings.has(mapping)}
                    onChange={event=>{
                      const checked = event.target.checked
                      setMappings(current=>{
                        const updated = new Set(current)
                        if (checked) updated.add(mapping)
                        else updated.delete(mapping)
                        return updated
                      })
                    }}/>
                  {action.replaceAll('_',' ')}
                </label>
              })}</div>
            </details>
          })}
        </fieldset>
        <div className={styles.actions}>
          <Button type="submit" size="lg" name="intent" value="save" disabled={pending}>{topic?'Save topic':'Create topic'}</Button>
          <Button type="submit" size="lg" name="intent" value="preview" variant="outline" formNoValidate disabled={pending}>Preview matches</Button>
        </div>
        {state.error && <p role="alert" className="notice warning">{state.error}</p>}
        {state.preview && <section aria-label="Topic preview" role="status" className={styles.preview}>
          <h3>Recent matching events</h3>
          {state.preview.length ? <ul>{state.preview.map(event=><li key={event.id}>
            <span>{labels.get(event.area) ?? event.area} {event.action.replaceAll('_',' ')}</span>
            <time dateTime={event.when}>{formatPortalTime(event.when)}</time>
          </li>)}</ul> : <p>No events you can see matched this selection in the last 30 days.</p>}
        </section>}
      </form>
  </DetailSheet>{state.saved && !open && <span role="status" className="sr-only">Topic saved.</span>}</>
}
