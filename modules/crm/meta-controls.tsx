'use client'

import { saved, useActionError } from './feedback'
import { CrmSummary } from './disclosure'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { Check, CircleAlert, Copy, SlidersHorizontal, Plus, ArrowUpRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { updateMetaPage, getCallbackToken } from './meta-actions'
import type { MetaStatus, PageInfo } from './meta-types'
import s from './config-editor.module.css'

type Props={appId?:string;dedicated?:boolean;canCopy:boolean;wid:string;status:MetaStatus;callback:string;storage:boolean;webhook:boolean;delivery:boolean}

function PageEditor({wid,page,storage,delivery,onSaved}:Pick<Props,'wid'|'storage'|'delivery'> &
  {page?:PageInfo;onSaved:(message:string)=>void}) {
  const [enabled,setEnabled]=useState(!!page?.dataset)
  const [error,setError]=useActionError()
  const [removing,setRemoving]=useState(false)
  const [pending,start]=useTransition()
  return <details className={s.access+' '+s.item} onToggle={event=>{
    if (!event.currentTarget.open) setRemoving(false)
  }}>
    <CrmSummary icon={page?<SlidersHorizontal/>:<Plus/>}><span>{page?(page.label?page.label+' · ':'')+'Page '+page.account:'Connect a Facebook Page'}
        {page && <small className="block">{page.instagram && 'Instagram '+page.instagram+' · '}{page.forms.length} Facebook forms · {page.igForms?.length??0} Instagram forms · {page.dataset ?
          'Dataset '+page.dataset+' · '+page.sent+' sent · '+page.pending+' pending · '+page.failed+' failed':'Conversion sharing off'}</small>}
      </span></CrmSummary>
    <form className={s.stack+' pt-3'} onSubmit={e=>{
      e.preventDefault()
      const form=e.currentTarget
      const input=new FormData(form)
      const remove=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='remove'
      if (remove) input.set('operation','remove')
      setError('')
      start(async()=>{
        try {
          const message=await updateMetaPage(wid,input)
          if (message) return setError(message)
          form.reset()
          setEnabled(false)
          const details=form.closest('details')
          if (details) details.open=false
          onSaved(remove?'Page disconnected. Capture and conversion sharing stopped.':
            page?'Page settings saved.':'Page verified. Choose capture rules below.')
        } catch {setError('Unable to confirm this change. Refresh and check the Page.')}
      })
    }}>
      {page && <input type="hidden" name="revision" value={page.revision}/>}
      <fieldset disabled={pending} className={s.stack}>
        <div className={s.grid}>
          <label>Facebook Page ID<Input required inputMode="numeric" name="account" defaultValue={page?.account} readOnly={!!page} maxLength={30}/></label>
          <label>Facebook lead form IDs<Input name="forms" defaultValue={page?.forms.join(', ')} placeholder="Comma-separated IDs" maxLength={3200}/></label>
        </div>
        <div className={s.grid}>
          <label>Instagram professional account ID<Input name="instagram" inputMode="numeric" defaultValue={page?.instagram??''} placeholder="Optional linked account" maxLength={30}/></label>
          <label>Instagram lead form IDs<Input name="igForms" defaultValue={page?.igForms?.join(', ')} placeholder="Comma-separated IDs" maxLength={3200}/></label>
        </div>
        <p>Leave forms blank for messages and comments only. Assign each form to one platform. A lead from a form that is not listed waits in Needs review. Removing a form drops its queued conversions.</p>
        <label>Page access token<Input type="password" required={!page} name="page" autoComplete="new-password" maxLength={4096}
          placeholder={page?'Enter again for the first form or a new Instagram account':'Page token without an end date'}/></label>
        <p>Extend the User token in Meta’s Access Token Debugger before you copy the Page token, or use a system user. Otherwise it ends within hours. Lead forms need leads_retrieval, pages_manage_metadata, pages_show_list, pages_read_engagement, pages_manage_ads and ads_management. Messages also need pages_messaging.</p>
        <div className={s.block+' pt-2'}>
          <label className={s.check}>
            <input type="checkbox" name="conversions" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/>
            Send conversion events to Meta
          </label>
          <p>Use the Conversions API to share the Facebook lead ID and sales milestones. Customer names, notes and phone numbers stay in the CRM.</p>
          {enabled && <>
            <div className={s.grid+' mt-3'}>
              <label>Dataset ID<Input required inputMode="numeric" name="dataset" defaultValue={page?.dataset ?? ''} maxLength={30}/></label>
              <label>Conversions API token<Input required={!page?.dataset} name="secret" type="password" autoComplete="new-password" maxLength={4096}
                placeholder={page?.dataset?'Saved · replace when changing dataset':'From Events Manager'}/></label>
            </div>
            <p>New Facebook leads only. Changing or removing the dataset clears queued events for this Page.</p>
            {!delivery && <p>Server delivery is paused. Pending events remain eligible for up to seven days.</p>}
          </>}
        </div>
        {error && <p role="alert">{error}</p>}
        <div className={s.row}>
          <Button type="submit" disabled={!storage || removing}>{pending?'Saving…':page?'Save Page':'Verify and connect'}</Button>
          {page && !removing && <Button type="button" variant="outline" onClick={()=>setRemoving(true)}>Disconnect</Button>}
        </div>
        {removing && <div className={s.stack}>
          <p>Disconnect this Page and delete its stored tokens and delivery queue? Captured leads stay in this workspace.</p>
          <div className={s.row}>
            <Button variant="outline" type="button" onClick={()=>setRemoving(false)}>Keep Page</Button>
            <Button variant="destructive" type="submit" value="remove" formNoValidate>Confirm disconnect</Button>
          </div>
        </div>}
      </fieldset>
    </form>
  </details>
}

export function MetaControls({wid,status,callback,storage,webhook,delivery,appId,dedicated,canCopy}:Props) {
  const [notice,setNotice]=useActionError()
  const [copied,setCopied]=useState(false)
  const props={wid,storage,delivery,onSaved:saved}
  return <section className={s.editor+' '+s.stack}>
    <div className={s.row}>
      <h2>Facebook Lead Ads</h2>
      <small>{status.demo?'Demo workspace':webhook?'Callback ready':'Setup incomplete'}</small>
    </div>
    <div>
      <div className={s.row+' mb-2'}>
        <strong>{dedicated?'Dedicated CRM app':appId?'Meta app '+appId:'Meta app required'}</strong>
        {!dedicated && <Link href={'/w/'+wid+'/settings/integrations?setup=meta#meta'} className="inline-flex items-center gap-1 underline underline-offset-4">Meta app settings<ArrowUpRight size={15} aria-hidden/></Link>}
      </div>
      <p>Connect each Facebook Page with its linked Instagram account. In Meta, subscribe to leadgen, messages, feed or comments for the channels you need. Capture starts off.</p>
      <p>Switch the Meta app to Live and get leads_retrieval approved. Until then Meta sends only test leads, not those of real customers.</p>
      <div className={s.endpoint+' mt-3 border bg-muted p-2'}>
        <div className="min-w-0 flex-1 basis-56">
          <small className="block">Webhook callback URL</small>
          <code dir="ltr" className="select-all text-xs">{callback}</code>
        </div>
        <Button variant="outline" size="sm" onClick={async()=>{
          try {await navigator.clipboard.writeText(callback);setCopied(true);setNotice('');saved('Callback URL copied.')}
          catch {setNotice('Select the callback URL and copy it manually.')}
        }}>{copied?<Check/>:<Copy/>}{copied?'Copied':'Copy callback URL'}</Button>
        {!status.demo && canCopy && <Button variant="outline" size="sm" onClick={async()=>{
          try {
            const token=await getCallbackToken(wid)
            if (!token) throw Error()
            await navigator.clipboard.writeText(token)
            setNotice('')
            saved('Verification token copied. Paste it into the Meta webhook settings.')
          } catch {setNotice('Could not copy the token. Check clipboard access and administrator permissions.')}
        }}>Copy verify token</Button>}
      </div>
    </div>
    {status.demo ? <p>Use a company workspace to connect a live Page.</p> : <>
      {(!storage || !webhook) && <details className={s.setup}>
        <CrmSummary icon={<CircleAlert className="text-warning"/>} meta="View requirements">Server setup required</CrmSummary>
        {!storage && <p>Configure CRM_META_CREDENTIAL_KEY and the Supabase service key to store Page tokens securely.</p>}
        {!callback.startsWith('https://') && <p>Use a public HTTPS portal address. Meta cannot reach this local callback.</p>}
        {!appId && !dedicated && <p>Ask a platform administrator to save the app ID and secret in Meta app settings.</p>}
      </details>}
      <div className={s.group}>
        {status.pages.map(page=><PageEditor key={page.revision} {...props} page={page}/>)}
        <PageEditor {...props}/>
      </div>
    </>}
    {notice && <p role="status">{notice}</p>}
  </section>
}
