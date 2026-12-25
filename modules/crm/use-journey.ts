'use client'

import { saved, useActionError } from './feedback'
import { useRef, useTransition } from 'react'
import { saveJourney } from './actions'
import type { Save } from './journey'

export function useJourney(wid:string) {
  const [notice,setNotice]=useActionError()
  const [pending,start]=useTransition()
  const retry=useRef<{body:string;token:string}|null>(null)
  const save:Save=(cmd,done)=>{
    if (pending) return
    setNotice('')
    const body=JSON.stringify(cmd)
    const token=retry.current?.body===body ? retry.current.token : crypto.randomUUID()
    retry.current={body,token}
    start(async ()=>{
      try {
        const result=await saveJourney(wid,token,cmd)
        if (result.error) { setNotice(result.error);return }
        retry.current=null
        saved(cmd.kind==='configure' ? 'Workflow published.' :
          cmd.kind==='create' && !result.id ? 'Inquiry submitted for routing or identity review.' : 'Saved.')
        done?.(result.id)
      } catch { setNotice('Could not confirm the save. Retry without changing the entry.') }
    })
  }
  return {notice,setNotice,pending,start,save}
}
