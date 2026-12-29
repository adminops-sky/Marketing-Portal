'use client'

import { saved, useActionError } from './feedback'
import { CrmSummary } from './disclosure'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { SlidersHorizontal, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { updateChannel } from './meta-actions'
import type { ChannelAccount, MetaStatus, Provider } from './meta-types'
import s from './config-editor.module.css'

type Props={wid:string;status:MetaStatus;origin:string}
const names={whatsapp:'WhatsApp number',google:'Google Ads',tiktok:'TikTok'}
function ChannelEditor({wid,status,origin,provider,current,onSaved}:Props & {
  provider:Provider;current?:ChannelAccount;onSaved:(message:string)=>void
}) {
  const [error,setError]=useActionError()
  const [pending,start]=useTransition()
  const [removing,setRemoving]=useState(false)
  const phone=provider==='whatsapp'
  const page=status.pages.find(p=>p.account===current?.pageId)
  const title=names[provider]
  return <details className={s.access+' '+s.item} onToggle={event=>{
    if (!event.currentTarget.open) setRemoving(false)
  }}>
    <CrmSummary icon={current?<SlidersHorizontal/>:<Plus/>}><span>{current ? current.label || current.account : 'Connect '+(phone?'a ':'')+title}
      {current && <small className="block">{title} · {current.account} · {phone ?
        page ? page.label || 'Page '+page.account : 'Independent number' : current.forms.length+' forms'}</small>}
    </span></CrmSummary>
    <form onSubmit={e=>{
      e.preventDefault()
      const form=e.currentTarget
      const input=new FormData(form)
      const remove=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='remove'
      if (remove) input.set('operation','remove')
      setError('')
      start(async()=>{
        try {
          const message=await updateChannel(wid,input)
          if (message) return setError(message)
          form.reset()
          const details=form.closest('details')
          if (details) details.open=false
          onSaved(title+(remove?' disconnected.':phone?' verified. Review tracking settings and capture rules.':' saved. Test the webhook before enabling capture.'))
        } catch {setError('Could not confirm this change. Refresh to check the connection.')}
      })
    }}>
      <input name="provider" type="hidden" value={provider}/>
      {current && <input name="revision" type="hidden" value={current.revision}/>}
      <fieldset disabled={pending} className={s.stack+' pt-3'}>
        {!phone && <div>
          <strong>Webhook URL</strong>
          <code className="block select-all text-xs">{origin}/api/crm/social/{provider}</code>
          <p>{provider==='google'?'Use this URL and the same key in your Google Ads lead form. Save the form in Google first, then enter its ID here. Google’s test shows nothing in the portal.':
            'Use a trusted forwarder. Send a Bearer token and JSON containing advertiser_id, form_id, lead_id, name and phone.'}</p>
        </div>}
        <div className={s.grid}>
          <label>{phone?'Phone number ID':provider==='google'?'Customer ID':'Advertiser ID'}
            <Input name="account" required inputMode="numeric" readOnly={!!current} maxLength={30} defaultValue={current?.account} placeholder="Digits only"/>
          </label>
          {phone ? <FormSelect label="Associated Facebook Page" name="pageId" defaultValue={current?.pageId??''} options={[{value:'',label:'Independent number'},
            ...status.pages.map(p=>({value:p.account,label:p.label || p.account,detail:p.label ? p.account : undefined}))]}/> : <label>Account name<Input name="label" maxLength={120} defaultValue={current?.label??''}/></label>}
        </div>
        {!phone && <label>Approved lead form IDs<Input name="forms" required defaultValue={current?.forms.join(', ')} placeholder="Comma-separated IDs" maxLength={3200}/></label>}
        <label>{phone?'WhatsApp access token':provider==='google'?'Webhook key':'Bearer token'}
          <Input type="password" name="token" autoComplete="new-password" minLength={20} maxLength={4096} required={!current}
            placeholder={current?'Leave blank to keep current settings':phone?'System user token':'Unique random key, at least 20 characters'}/>
        </label>
        <p>{phone?'Use the ID from WhatsApp Manager, not the phone number. We verify the number with Meta and discard the token. The Page association applies only in this CRM.':
          'Only a fingerprint of the key is stored. A lead from a form that is not listed waits in Needs review.'}</p>
        {error && <p role="alert">{error}</p>}
        {removing && <p>Disconnect this account and stop capture? Existing leads and pending inquiries stay available.</p>}
        <div className={s.row}>
          {removing ? <>
            <Button variant="outline" type="button" onClick={()=>setRemoving(false)}>Keep connection</Button>
            <Button variant="destructive" type="submit" value="remove" formNoValidate>Confirm disconnect</Button>
          </> : <>
            <Button type="submit">{pending?'Saving…':current?'Save changes':phone?'Verify number':'Save webhook'}</Button>
            {current && <Button variant="outline" type="button" onClick={()=>setRemoving(true)}>Disconnect</Button>}
          </>}
        </div>
      </fieldset>
    </form>
  </details>
}

export function ChannelControls(props:Props) {
  function editors(provider:Provider) {
    const entries=props.status.accounts?.filter(a=>a.provider===provider)??[]
    return [...entries.map(a=><ChannelEditor {...props} key={a.revision} provider={provider} current={a} onSaved={saved}/>),
      <ChannelEditor {...props} key={provider} provider={provider} onSaved={saved}/>]
  }
  return <section id="whatsapp" className={s.editor+' '+s.stack+' scroll-mt-24'}>
    <div className={s.row}>
      <h2>WhatsApp Business</h2>
      <Link href={'/w/'+props.wid+'/crm/whatsapp'} className="underline underline-offset-4">Tracking settings</Link>
    </div>
    <p>Connect each number once. Subscribe to WhatsApp messages using the Meta callback above, and subscribe the Meta app to the WhatsApp Business account (POST /account ID/subscribed_apps). Agents keep chatting in WhatsApp.</p>
    <div className={s.group}>{editors('whatsapp')}</div>
    <h2>Ad webhooks</h2>
    <div className={s.group}>{editors('google')}{editors('tiktok')}</div>
  </section>
}
