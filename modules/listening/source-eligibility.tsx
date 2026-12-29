'use client'

import { useActionState, useId, useState } from 'react'
import { Field } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Textarea } from '@/components/ui/textarea'
import { connectionLost } from '@/lib/connection-lost'
import type { saveSourceEligibility } from './source-eligibility-action'

const options = [
  { value:'review_required', label:'Review required' },
  { value:'approved', label:'Approved' },
  { value:'disabled', label:'Disabled', detail:'Pauses collection and its schedule' },
]

type Result = Awaited<ReturnType<typeof saveSourceEligibility>>
export function SourceEligibility({ eligibility, rights, word, action }: {
  eligibility: string
  rights: string
  word: boolean
  action: (result: Result | null, data: FormData) => Promise<Result>
}) {
  const [result, submit, pending] = useActionState<Result | null,FormData>((previous,data)=>action(previous,data)
    .catch(error=>({ok:false,message:connectionLost(error)})),null)
  const [decision, setDecision] = useState<string>()
  const [note, setNote] = useState<string>()
  const help = useId()
  return <form action={submit} className="form-grid single" aria-busy={pending}>
    <FormSelect label="Eligibility" name="decision" options={options} value={decision??eligibility} disabled={pending}
      aria-describedby={help} onValueChange={setDecision}/>
    <small id={help}>{word && <strong>Do not approve a word that is the name of a private person. </strong>}Saving a new approval starts collection when the provider is ready and credits are left.</small>
    <Field label="Rights and approved purpose (optional)">
      <Textarea name="rights" rows={2} maxLength={500} value={note??rights}
        onChange={event=>setNote(event.target.value)} disabled={pending}/>
    </Field>
    <div className="form-actions">
      <Button type="submit" variant="outline" disabled={pending}>{pending ? 'Saving…' : 'Save'}</Button>
    </div>
    {result && !result.ok ? <small role="alert" className="text-destructive">{result.message}</small>
      : <small role="status">{pending ? 'Saving source review…' : result?.message}</small>}
  </form>
}
