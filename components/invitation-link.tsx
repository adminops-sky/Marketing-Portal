'use client'

import { useRef, useState } from 'react'
import { Field } from './fields'
import { Button } from './ui/button'
import { Input } from './ui/input'

/** A new invitation to pass on by hand. The portal keeps only a hash, so this is the one time it can be read. */
export function InvitationLink({link,code,hours,to}:{link:string;code?:string;hours:number;to?:string}) {
  const input = useRef<HTMLInputElement>(null)
  const [result,setResult] = useState<{link:string;copied:boolean}>()
  return <div className="col-span-full grid gap-3">
    <Field label={'Private setup link'+(to ? ' for '+to : '')}><Input ref={input} readOnly value={link} onFocus={event=>event.currentTarget.select()}/></Field>
    {code && <Field label="Invitation code"><Input readOnly value={code} onFocus={event=>event.currentTarget.select()}/></Field>}
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" size="lg" variant="outline" onClick={async()=>{
        try { await navigator.clipboard.writeText(link); setResult({link,copied:true}) }
        catch { input.current?.focus(); setResult({link,copied:false}) }
      }}>Copy link</Button>
      <p role="status" className="text-sm text-muted-foreground">{result?.link!==link ? `Share it privately. It works once, for ${hours===1 ? 'one hour' : hours+' hours'}.`
        : result.copied ? 'Link copied.' : 'Copy the selected link.'}</p>
    </div>
  </div>
}
