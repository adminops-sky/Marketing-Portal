'use client'

import { useState } from 'react'
import { Check } from 'lucide-react'
import { FormSelect } from '@/components/ui/filter-select'
import { Button } from '@/components/ui/button'
import { useFormAction } from '@/hooks/use-form-action'

export function StaffSupervisorField({name, current, options, save}: {
  name:string; current:string; options:{value:string;label:string}[]
  save:(state:string,form:FormData)=>Promise<string>
}) {
  const [value,setValue] = useState(current)
  const [message,action,pending] = useFormAction(save,'')
  return <form action={action} className="flex min-w-0 flex-wrap items-center gap-1">
    <FormSelect label={'Reports to for '+name} hideLabel value={value} onValueChange={setValue}
      name="supervisor" className="min-w-36 flex-1"
      options={[{value:'',label:'No manager'}, ...options]}/>
    {value !== current && <Button type="submit" size="icon-sm" disabled={pending} aria-label={'Save reporting line for '+name}>
      <Check aria-hidden="true"/>
    </Button>}
    {message && <small className="basis-full" role={message==='Saved' ? 'status' : 'alert'}>{message}</small>}
  </form>
}
