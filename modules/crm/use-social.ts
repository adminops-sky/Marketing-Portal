'use client'

import { useTransition, type SubmitEvent } from 'react'
import { saved, useActionError } from './feedback'
import { changeSocial } from './social-actions'

export function useSocialAction(wid:string) {
  const [notice,setNotice]=useActionError()
  const [pending,start]=useTransition()
  function submit(cmd:Record<string,string>) {
    setNotice('')
    start(async()=>{
      try {
        const result=await changeSocial(wid,cmd)
        if (typeof result==='string') setNotice(result)
        else saved(result.message)
      } catch {setNotice('Could not confirm this change. Refresh before retrying.')}
    })
  }
  return {notice,pending,submit}
}

export function useConnectionForm({update,onSuccess,failure}:{
  update:(input:FormData)=>Promise<string|null>
  onSuccess:(removed:boolean)=>void
  failure:string
}) {
  const [error,setError]=useActionError()
  const [pending,start]=useTransition()
  function submit(event:SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const form=event.currentTarget
    const input=new FormData(form)
    const remove=event.nativeEvent.submitter?.getAttribute('value')==='remove'
    if (remove) input.set('operation','remove')
    setError('')
    start(async()=>{
      try {
        const message=await update(input)
        if (message) return setError(message)
        form.reset()
        const details=form.closest('details')
        if (details) details.open=false
        onSuccess(remove)
      } catch {setError(failure)}
    })
  }
  return {error,pending,submit}
}
