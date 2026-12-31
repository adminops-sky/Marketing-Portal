'use client'

import { startTransition, useState } from 'react'
import { Pencil, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Field } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useFormAction } from '@/hooks/use-form-action'
import { sentiments } from '@/modules/workspace/contracts'
import { DetailSheet } from '@/modules/workspace/detail-sheet'
import { DeleteRecordDialog } from '@/modules/workspace/record-controls'
import { changeCompetitorCategory, changeSignalSentiment } from './classification-actions'
import { signalTopicLabel as capital } from './signal-labels'
import styles from './signals.module.css'

type Kind = 'category'|'sentiment'
type LabelAction = (state:string,form:FormData)=>Promise<string>

function LabelForm({name,description,kind,action,saved}:{name?:string;description?:string;kind:Kind;action:LabelAction;saved:()=>void}) {
  const [error,submit,pending] = useFormAction<string>(async(state,form)=>{
    const refused = await action(state,form)
    if (!refused) saved()
    return refused
  },'')
  // Not as the form's action: that would empty the fields when the change is refused.
  return <form className="form-grid single" aria-busy={pending} onSubmit={event=>{
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    startTransition(()=>submit(form))
  }}>
    <Field label={kind==='category'?'Category name':'Sentiment name'}>
      <Input name="name" dir="auto" required maxLength={60} defaultValue={name}/>
    </Field>
    {kind==='category' && <Field label="When to use this category">
      <Textarea name="description" dir="auto" required maxLength={500} rows={4} defaultValue={description}/>
    </Field>}
    {error && <p role="alert" className="action-error">{error}</p>}
    <div className="form-actions"><Button type="submit" size="lg" disabled={pending}>{pending ? 'Saving…' : (name?'Save ':'Add ')+kind}</Button></div>
  </form>
}

function LabelEditor({name,description,kind,action}:{name?:string;description?:string;kind:Kind;action:LabelAction}) {
  const [open,setOpen] = useState(false)
  const title = (name?'Edit ':'Add ')+kind
  const Icon = name ? Pencil : Plus
  return <DetailSheet title={title} description={kind==='category' ? 'Set a label and its classification criteria.' : 'Set the label reviewers see in Signals.'}
    label={<><Icon aria-hidden="true"/>{name ? 'Edit' : title}</>} accessibleLabel={name?title+' '+name:title}
    triggerVariant={name?'ghost':'outline'} triggerSize="sm" open={open} away={()=>setOpen(false)} onOpenChange={setOpen}>
    <LabelForm {...{name,description,kind,action}} saved={()=>{ setOpen(false);toast.success(capital(kind)+' saved.') }}/>
  </DetailSheet>
}

/** The built-in labels, then the ones this workspace added. */
function Labels({kind,intro,builtIn,custom,change,kept}:{
  kind:Kind;intro:string;builtIn:string[];custom:{id:string;name:string;description:string}[];kept:string
  change:(operation:'add'|'edit'|'delete',id:string,expected:string)=>LabelAction
}) {
  const plural = kind==='category' ? 'categories' : 'sentiments'
  return <section className={styles.rulesSection}>
    <header><p>{intro}</p>{custom.length<50 && <LabelEditor kind={kind} action={change('add','','')}/>}</header>
    <ul className={styles.ruleLabels} aria-label={'Built-in '+plural}>{builtIn.map(name=><li key={name} className="badge">{name}</li>)}</ul>
    {custom.length ? <ul className={styles.customRules}>{custom.map(({id,name,description})=><li key={id}>
      <div><strong dir="auto">{name}</strong>{description && <p dir="auto">{description}</p>}</div>
      <div className={styles.ruleActions}>
        <LabelEditor {...{kind,name,description}} action={change('edit',id,description || name)}/>
        <DeleteRecordDialog kind={kind} name={name} size="sm" action={change('delete',id,description || name)} description={kept}/>
      </div></li>)}</ul> : <p>No custom {plural} yet.</p>}
  </section>
}

export function CategorySettings({wid,catalog}:{wid:string;catalog?:{name:string;description:string;built_in:boolean}[]}) {
  if (!catalog) return <section className={styles.rulesSection}><p role="status">Post categories could not be loaded.</p></section>
  return <Labels kind="category" intro="Newly collected competitor posts get one of these." kept="Previously classified posts keep this label."
    builtIn={catalog.filter(category=>category.built_in).map(({name})=>name)} custom={catalog.filter(category=>!category.built_in).map(category=>({...category,id:category.name}))}
    change={(...change)=>changeCompetitorCategory.bind(null,wid,...change)}/>
}

export function SentimentSettings({wid,catalog}:{wid:string;catalog?:{code:string;name:string;archived:boolean}[]}) {
  if (!catalog) return <section className={styles.rulesSection}><p role="status">Sentiments could not be loaded.</p></section>
  return <Labels kind="sentiment" intro="Reviewers choose one of these for a signal." kept="Existing signals keep this label. It will be removed from new reviews."
    builtIn={sentiments.map(capital)} custom={catalog.filter(option=>!option.archived).map(({code,name})=>({id:code,name,description:''}))}
    change={(...change)=>changeSignalSentiment.bind(null,wid,...change)}/>
}
