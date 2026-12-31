'use client'

import { useContext, useId, useRef, useState, useTransition, type FormEvent } from 'react'
import { Pencil, Plus } from 'lucide-react'
import { ConfirmAction } from '@/modules/workspace/record-controls'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { FormTouched } from '@/components/ui/form-touched'
import { Input } from '@/components/ui/input'
import { addSignalTopic, changeSignalTopicKeyword, deleteSignalTopic, type KeywordChange } from './classification-actions'
import { signalTopicLabel as label } from './signal-labels'
import { DetailSheet } from '@/modules/workspace/detail-sheet'
import { Field } from '@/components/fields'
import styles from './signals.module.css'

type TopicRules = Partial<Record<string,string[]>>
const emptyPhrases:string[] = []

export function KeywordSettings({workspace,rules,topics}:{workspace:string;rules:TopicRules;topics:readonly string[]}) {
  const [values,setValues] = useState(rules)
  const [topic,setTopic] = useState(()=>topics.find(item=>rules[item]?.length)??topics[0])
  const [adding,setAdding] = useState(false)
  const [topicName,setTopicName] = useState('')
  const [topicError,setTopicError] = useState('')
  const [input,setInput] = useState('')
  const [editing,setEditing] = useState<number|null>(null)
  const [error,setError] = useState('')
  const [notice,setNotice] = useState('')
  const [latest,setLatest] = useState<string[]|undefined>()
  const [pending,startTransition] = useTransition()
  const inputId = useId()
  const feedbackId = useId()
  const listId = useId()
  const entry = useRef<HTMLInputElement>(null)
  const touched = useContext(FormTouched)
  const phrases = values[topic]??emptyPhrases
  const full = phrases.length>=24 && editing===null

  function resetEditor() {
    touched(entry.current?.form,false)
    setInput('')
    setEditing(null)
    setError('')
    setNotice('')
  }

  function chooseTopic(next:string) {
    setTopic(next)
    setLatest(undefined)
    // An edit belongs to its topic. A new phrase stays, because a wrong topic is often noticed after typing.
    if (editing!==null) return resetEditor()
    setError('')
    setNotice('')
  }

  function persist(change:KeywordChange) {
    if (pending || latest) return
    setError('')
    setNotice('')
    startTransition(async()=>{
      const result = await changeSignalTopicKeyword(workspace,topic,phrases,change)
        .catch(()=>({error:'The phrases could not be saved. Try again.',latest:undefined}))
      if ('error' in result) {
        setError(result.error)
        setLatest(result.latest)
        return
      }
      setValues(previous=>({...previous,[topic]:result.saved}))
      if (change.operation!=='delete' || editing===change.index) resetEditor()
      else if (editing!==null && editing>change.index) setEditing(editing-1)
      setNotice(change.operation==='add' ? 'Phrase added' : change.operation==='edit' ? 'Phrase updated' : 'Phrase deleted')
    })
  }

  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (full) return
    const phrase = input.trim()
    if (!phrase || /[,،\r\n]/.test(phrase)) {
      setError('Enter one phrase without commas or line breaks.')
      return
    }
    if (phrases.some((value,index)=>index!==editing && value.trim().toLowerCase()===phrase.toLowerCase())) {
      setError('This phrase is already on the list.')
      return
    }
    persist(editing===null ? {operation:'add',phrase} : {operation:'edit',index:editing,phrase})
  }

  function loadLatest() {
    if (!latest) return
    if (editing!==null) {
      const index = latest.indexOf(phrases[editing])
      setEditing(index>=0 ? index : null)
    }
    setValues(previous=>({...previous,[topic]:latest}))
    setLatest(undefined)
    setError('')
    setNotice('Latest phrases loaded')
  }

  function createTopic(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTopicError('')
    startTransition(async()=>{
      const result = await addSignalTopic(workspace,topicName).catch(()=>({error:'The topic could not be saved. Try again.'}))
      if (!('topic' in result) || !result.topic) {
        setTopicError(result.error ?? 'The topic could not be saved. Try again.')
        return
      }
      const added = result.topic
      setValues(current=>({...current,[added]:[]}))
      chooseTopic(added)
      setTopicName('')
      setNotice('Topic added. Add a phrase to start classifying new signals.')
      setAdding(false)
    })
  }

  function deleteTopic() {
    setError('')
    setNotice('')
    startTransition(async()=>{
      const result = await deleteSignalTopic(workspace,topic,phrases)
        .catch(()=>({error:'The topic could not be deleted. Try again.',latest:undefined}))
      if ('error' in result) {
        setError(result.error)
        setLatest(result.latest)
        return
      }
      setValues(previous=>Object.fromEntries(Object.entries(previous).filter(([name])=>name!==topic)))
      setTopic(topics[0])
      resetEditor()
      setNotice('Topic deleted')
    })
  }

  return <div className={styles.keywordEditor}>
    <div className={styles.keywordHeader}>
      <FormSelect label="Topic" value={topic} disabled={pending} onValueChange={chooseTopic} options={[...new Set([...topics,...Object.keys(values)])].map(value=>({value,label:label(value),detail:(values[value]?.length??0)+' / 24 phrases'}))}/>
      <DetailSheet title="Add topic type" description="Create a workspace topic, then add phrases that should match it."
        label={<><Plus data-icon="inline-start" aria-hidden="true"/>Add topic type</>} open={adding} away={()=>setAdding(false)}
        onOpenChange={open=>{setAdding(open);if(open) {setTopicError('');setTopicName('')}}}>
        <form onSubmit={createTopic} className="form-grid single" aria-busy={pending}>
          <Field label="Topic name"><Input value={topicName} dir="auto" maxLength={60} required
            onChange={event=>setTopicName(event.target.value)}/></Field>
          {topicError && <p role="alert" className="notice warning">{topicError}</p>}
          <div className="form-actions"><Button type="submit" disabled={pending}>{pending?'Saving…':'Create topic'}</Button></div>
        </form>
      </DetailSheet>
      {!topics.includes(topic) && <ConfirmAction label="Delete topic" accessibleLabel={'Delete topic '+label(topic)} variant="ghost"
        disabled={pending || Boolean(latest)} onConfirm={deleteTopic}
        description={<>Delete <strong><bdi>{label(topic)}</bdi></strong> and its phrases? New signals no longer get this topic. Signals that have it keep it.</>}/>}
    </div>
    <form onSubmit={submit} className={styles.keywordCard} aria-busy={pending}>
      <fieldset className={styles.keywordFields} disabled={pending || Boolean(latest)}>
        <label htmlFor={inputId}>{editing===null ? 'New phrase' : 'Edit phrase'}</label>
        <div className={styles.keywordEntry}>
          <Input ref={entry} id={inputId} dir="auto" name="phrase" value={input}
            maxLength={80} aria-invalid={!!error && !latest} aria-describedby={feedbackId}
            placeholder={full?'Phrase limit reached':'Enter a phrase'} disabled={full}
            onChange={event=>{setInput(event.target.value);setError('');setNotice('')}}
            onKeyDown={event=>{if (event.key==='Enter' && event.nativeEvent.isComposing) event.preventDefault()}}/>
          <Button type="submit" size="lg" disabled={full || !input.trim() || (editing!==null && input.trim()===phrases[editing])}>
            {editing===null ? <><Plus data-icon="inline-start" aria-hidden="true"/>Add phrase</> : 'Save edit'}
          </Button>
          {editing!==null && <Button type="button" variant="ghost" size="lg" onClick={resetEditor}>Cancel</Button>}
        </div>
      </fieldset>
      <div id={feedbackId} className={styles.keywordFeedback}>
        {error ? <small className="text-destructive" role="alert">{error}</small>
          : <small role="status">{pending?'Saving…':notice || (full && input ? 'Phrase limit reached' : '')}</small>}
        {latest && <Button type="button" variant="outline" size="sm" onClick={loadLatest}>Load latest phrases</Button>}
      </div>
    </form>
    <section className={styles.keywordSaved} aria-labelledby={listId}>
      <div className={styles.keywordListHeading}>
        <h4 id={listId}>Saved phrases</h4>
        <small>{phrases.length} / 24 phrases</small>
      </div>
      {phrases.length ? <ul className={styles.keywordList} aria-label={label(topic)+' phrases'}>
      {phrases.map((phrase,index)=><li key={index} data-editing={editing===index || undefined}>
        <bdi>{phrase}</bdi>
        <div className={styles.keywordRowActions}>
          <Button type="button" variant="ghost" size="sm" aria-label={'Edit phrase '+phrase} disabled={pending || Boolean(latest)}
            onClick={()=>{
              setInput(phrase)
              setEditing(index)
              setError('')
              setNotice('')
              requestAnimationFrame(()=>entry.current?.focus())
            }}><Pencil aria-hidden="true"/>Edit</Button>
          <ConfirmAction label="Delete" accessibleLabel={'Delete phrase '+phrase} variant="ghost" size="sm"
            disabled={pending || Boolean(latest)} description={<>Delete <strong><bdi>{phrase}</bdi></strong> from <bdi>{label(topic)}</bdi>?</>}
            onConfirm={()=>persist({operation:'delete',index})}/>
        </div>
      </li>)}
      </ul> : <p className={styles.keywordEmpty}>No phrases for <bdi>{label(topic)}</bdi> yet.</p>}
    </section>
  </div>
}
