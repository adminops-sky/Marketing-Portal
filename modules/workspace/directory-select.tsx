'use client'

import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormSelect } from '@/components/ui/filter-select'
import { directoryOptions } from './directory-actions'

type Option = {id:string;name:string}

export function DirectorySelect({wid,scope,items,name,placeholder,selected,more}:{
  wid:string;scope:'projects'|'campaigns'|'sources';items:Option[];name:string;placeholder?:string;selected?:string;more:boolean
}) {
  const label={projects:'Project',campaigns:'Campaign',sources:'Source'}[scope]
  const [term,setTerm]=useState('')
  const [pending,start]=useTransition()
  const [failed,setFailed]=useState(false)
  const [page,setPage]=useState({number:1,term:'',rows:items,more})
  const [choice,setChoice]=useState(()=>items.find(item=>item.id===selected))
  const options=page.rows.map(item=>({value:item.id,label:item.name}))
  if (choice && !page.rows.some(row=>row.id===choice.id)) options.unshift({value:choice.id,label:choice.name})
  if (scope==='sources') options.unshift({value:'',label:'All sources'})

  function load(number:number,search:string) {
    start(async()=>{
      const result=await directoryOptions(wid,scope,search,number).catch(()=>null)
      setFailed(!result)
      if (result) setPage({...result,number,term:search})
    })
  }

  const field=<FormSelect label={label} name={name} value={choice?.id??''} placeholder={placeholder}
    required={!!placeholder} options={options}
    onValueChange={id=>setChoice(page.rows.find(row=>row.id===id) ?? (choice?.id===id ? choice : undefined))}/>
  if (!more) return field
  return <div className="grid min-w-0 gap-2">
    {field}
    <div className="flex items-center gap-2">
      <Input type="search" aria-label={'Find '+scope} placeholder={'Find '+scope} value={term} maxLength={100}
        onChange={event=>setTerm(event.target.value)} onKeyDown={event=>{
          if (event.key==='Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            if (!pending) load(1,term)
          }
        }}/>
      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={()=>load(1,term)}>Find</Button>
    </div>
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span role="status">{pending?'Searching…':failed?'Search failed. Try again.':!page.rows.length?
        'No matches. Clear the search and try again.':label+' choices · Page '+page.number}</span>
      {page.number>1 && <Button type="button" variant="outline" size="sm" disabled={pending}
        aria-label={'Previous '+scope} onClick={()=>load(page.number-1,page.term)}>Previous</Button>}
      {page.more && <Button type="button" variant="outline" size="sm" disabled={pending}
        aria-label={'Next '+scope} onClick={()=>load(page.number+1,page.term)}>Next</Button>}
    </div>
  </div>
}
