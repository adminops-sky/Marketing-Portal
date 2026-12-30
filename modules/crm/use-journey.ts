'use client'

import { saved, useActionError } from './feedback'
import { useOptimistic, useRef, useTransition } from 'react'
import { saveJourney } from './actions'
import type { Save } from './journey'

export function useJourney(wid:string) {
  const [notice,setNotice]=useActionError()
  const [pending,start]=useTransition()
  // Each lead saves by itself, so a change on one row never holds back another row.
  const saving=useRef(new Set<string>())
  const [busy,mark]=useOptimistic<readonly string[],string>([],(old,lead)=>[...old,lead])
  const retry=useRef(new Map<string,{body:string;token:string}>())
  const save:Save=(cmd,done)=>{
    const lead='id' in cmd ? String(cmd.id) : ''
    if (saving.current.has(lead)) return setNotice('The last change is still being saved. Try again in a moment.')
    saving.current.add(lead)
    setNotice('')
    const body=JSON.stringify(cmd)
    const last=retry.current.get(lead)
    const token=last?.body===body ? last.token : crypto.randomUUID()
    retry.current.set(lead,{body,token})
    start(async ()=>{
      mark(lead)
      try {
        const result=await saveJourney(wid,token,cmd)
        if (result.error) { setNotice(result.error);return }
        retry.current.delete(lead)
        saved(cmd.kind==='configure' ? 'Workflow published.' :
          result.joined ? 'This contact already has an open lead for that interest. The inquiry joined it and its owner was told. The lead keeps its details, pipeline and owner, and what you typed is in its history.' :
          cmd.kind==='create' && !result.id ? 'Inquiry sent. The assignment rules or a manager decide who gets it. An owner or pipeline you chose may not be kept.' : 'Saved.')
        done?.(result.id)
      } catch { setNotice('Could not confirm the save. Retry without changing the entry.') }
      finally { saving.current.delete(lead) }
    })
  }
  return {notice,setNotice,pending,busy,start,save}
}
