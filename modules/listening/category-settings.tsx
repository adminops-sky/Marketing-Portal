import { Pencil, Plus } from 'lucide-react'
import { Field } from '@/components/fields'
import { Input } from '@/components/ui/input'
import { Submit } from '@/components/submit'
import { changeCompetitorCategory, changeSignalSentiment } from './classification-actions'
import { competitorClassificationCatalog } from './work-classification'
import { DetailSheet } from '@/modules/workspace/detail-sheet'
import { DeleteRecordDialog } from '@/modules/workspace/record-controls'
import styles from './signals.module.css'

type LabelAction = (form:FormData)=>Promise<void>

function LabelEditor({name,description,kind,action}:{
  name?:string; description?:string; kind:'category'|'sentiment'; action:LabelAction
}) {
  const title = (name?'Edit ':'Add ')+kind
  const Icon = name ? Pencil : Plus
  return <DetailSheet title={title} description={kind==='category' ? 'Set a label and its classification criteria.' : 'Set the label reviewers see in Signals.'} label={<><Icon aria-hidden="true"/>{title}</>} accessibleLabel={name?title+' '+name:title}
    triggerVariant={name?'ghost':'outline'} triggerSize="sm">
    <form className="form-grid single" action={action}>
      <Field label={kind==='category'?'Category name':'Sentiment name'}>
        <Input name="name" dir="auto" required maxLength={60} defaultValue={name}/>
      </Field>
      {kind==='category' && <Field label="When to use this category">
        <textarea name="description" dir="auto" required maxLength={500} rows={4} defaultValue={description}/>
      </Field>}
      <div className="form-actions"><Submit>{name?'Save '+kind:title}</Submit></div>
    </form>
  </DetailSheet>
}

export function CategorySettings({wid,catalog}: {wid:string;catalog:unknown}) {
  const categories = competitorClassificationCatalog.safeParse(catalog).data
  if (!categories) return <section className={styles.rulesSection}><h3>Competitor post categories</h3>
    <p role="status">Competitor categories could not be loaded.</p></section>
  const custom = categories.filter(category=>!category.built_in)
  return <section className={styles.rulesSection} aria-labelledby="competitor-categories">
    <header><div><h3 id="competitor-categories">Competitor post categories</h3>
      <p>Classification criteria apply to newly classified posts.</p></div>
      {custom.length<50 && <LabelEditor kind="category" action={changeCompetitorCategory.bind(null,wid,'add','','')}/>}
    </header>
    <ul className={styles.ruleLabels} aria-label="Built-in competitor categories">{categories.filter(category=>category.built_in)
      .map(category=><li key={category.name} className="badge">{category.name}</li>)}</ul>
    {custom.length ? <ul className={styles.customRules}>{custom.map(({name,description})=>{
      async function remove(_state:string, form:FormData):Promise<string> {
        'use server'
        await changeCompetitorCategory(wid,'delete',name,description,form)
        return ''
      }
      return <li key={name}><div><strong dir="auto">{name}</strong><p dir="auto">{description}</p></div>
        <div className={styles.ruleActions}>
          <LabelEditor name={name} description={description} kind="category"
            action={changeCompetitorCategory.bind(null,wid,'edit',name,description)}/>
          <DeleteRecordDialog kind="category" name={name} size="sm" action={remove} description="Previously classified posts keep this label."/>
        </div></li>
    })}</ul> : <p>No custom categories yet.</p>}
  </section>
}

type SentimentOption = {code:string;name:string;archived:boolean}

export function SentimentSettings({wid,builtIns,catalog}:{
  wid:string;builtIns:{label:string}[];catalog?:SentimentOption[]
}) {
  const active = catalog?.filter(option=>!option.archived)
  return <section className={styles.rulesSection} aria-labelledby="signal-sentiments">
    <header><div><h3 id="signal-sentiments">Signal sentiments</h3>
      <p>Custom labels are available when reviewing signals.</p></div>
      {active && active.length<50 && <LabelEditor kind="sentiment" action={changeSignalSentiment.bind(null,wid,'add','','')}/>}
    </header>
    <ul className={styles.ruleLabels} aria-label="Built-in sentiments">{builtIns.map(option=><li className="badge" key={option.label}>{option.label}</li>)}</ul>
    {!active ? <p role="status">The sentiment catalog could not be loaded.</p>
      : active.length ? <ul className={styles.customRules}>{active.map(({code,name})=>{
        async function remove(_state:string, form:FormData):Promise<string> {
          'use server'
          await changeSignalSentiment(wid,'delete',code,name,form)
          return ''
        }
        return <li key={code}><strong dir="auto">{name}</strong>
          <div className={styles.ruleActions}>
            <LabelEditor kind="sentiment" name={name} action={changeSignalSentiment.bind(null,wid,'edit',code,name)}/>
            <DeleteRecordDialog kind="sentiment" name={name} size="sm" action={remove}
              description="Existing signals keep this label. It will be removed from new reviews."/>
          </div></li>
      })}</ul> : <p>No custom sentiments yet.</p>}
  </section>
}
