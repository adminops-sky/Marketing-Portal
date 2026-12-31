'use client'

import Link from 'next/link'
import { useId, useState } from 'react'
import { Field } from '@/components/fields'
import { Submit } from '@/components/submit'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { useFormAction } from '@/hooks/use-form-action'
import { listeningPurposes } from '@/modules/workspace/contracts'

type Named = {id:string;name:string}
const choices = (items:Named[]) => items.map(({id,name})=>({value:id,label:name}))
const purposes = Object.entries(listeningPurposes).map(([value,label])=>({value,label}))

/** `projectsPath` is only there for someone who may add a project. */
export function SourceForm({action,clients,platforms,projectsPath}:{
  action:(state:string,data:FormData)=>Promise<string>; clients:(Named & {projects:Named[]})[]; platforms:{value:string;label:string}[]; projectsPath?:string
}) {
  const [error,submit] = useFormAction(action,'')
  const [picked,setPicked] = useState(clients.length===1 ? clients[0].id : '')
  const [purpose,setPurpose] = useState(purposes[0].value)
  const [platform,setPlatform] = useState(platforms[0].value)
  const hint = useId()
  const client = clients.find(({id})=>id===picked)
  const word = platform==='tiktok_search'
  // React empties a form after its action. A refused one keeps what was typed.
  return <form action={submit} className="form-grid" onReset={event=>{ if (error) event.preventDefault() }}>
    <FormSelect label="Client" placeholder="Choose a client" required value={picked} onValueChange={setPicked} options={choices(clients)}/>
    {client?.projects.length===0 ? <p className="col-span-full text-sm" role="status"><bdi>{client.name}</bdi> has no project yet. {projectsPath
      ? <Link className="quiet-link" href={projectsPath}>Add one first</Link> : 'Ask an Owner or Admin to add one first'}.</p> : <>
      {client && (client.projects.length>1
        ? <FormSelect key={picked} label="Project" name="project_id" placeholder="Choose a project" required options={choices(client.projects)}/>
        : <input type="hidden" name="project_id" value={client.projects[0].id}/>)}
      <div className="min-w-0">
        <FormSelect label="Purpose" name="listening_purpose" value={purpose} onValueChange={setPurpose} options={purposes} aria-describedby={hint+'-purpose'}/>
        <small id={hint+'-purpose'} className="mt-1.5 block text-xs text-muted-foreground">Complaints on the client’s own page, or about its name, alert the team.</small>
      </div>
      {purpose!=='community' && <Field label="Brand name"><Input required maxLength={100} name="brand_name" dir="auto"/></Field>}
      <FormSelect label="Platform" name="platform" value={platform} onValueChange={setPlatform} options={platforms}/>
      {!platform.startsWith('tiktok') && <FormSelect label="Collection provider" name="provider"
        options={[{value:'creatorcrawl',label:'CreatorCrawl'},{value:'scrapecreators',label:'ScrapeCreators'}]}/>}
      <div className="min-w-0">
        <Field label={word ? 'Search word' : 'Public handle, Page reference or numeric group ID'}><Input required name="reference" dir="auto"
          pattern={word ? '[^@]{2,80}' : undefined} maxLength={word ? 80 : 100} aria-describedby={word ? hint+'-word' : undefined}/></Field>
        {word && <small id={hint+'-word'} className="mt-1.5 block text-xs text-muted-foreground">2 to 80 letters, without @. Name a place too, because posts from other countries come in. Never the name of a private person.</small>}
      </div>
      <Field label="Source name"><Input required maxLength={100} name="name" dir="auto"/></Field>
      {error && <p className="notice warning col-span-full" role="alert">{error}</p>}
      <div className="form-actions"><Submit>Add source</Submit></div>
    </>}
  </form>
}
