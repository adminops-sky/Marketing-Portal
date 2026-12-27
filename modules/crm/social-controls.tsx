'use client'

import { saved, useActionError } from './feedback'
import Link from 'next/link'
import { useTransition } from 'react'
import { ArrowUpRight, Check, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { changeSocial } from './social-actions'
import { sources, type Channel, type SocialData, type Source } from './social-types'
import { displayTime } from './journey'
import { PhoneNumber } from './phone-number'
import s from './config-editor.module.css'

const groups = [
  ['Lead forms',['fb_form','ig_form','google','tiktok']],
  ['Messages and ad referrals',['messenger','ig_dm','ctwa']],
  ['Public comments',['fb_comment','ig_comment']],
] as const

type Props={wid:string;review:boolean;data:SocialData;accounts:Source[];invalid:boolean}
export function SocialControls({wid,review,data,accounts,invalid}:Props) {
  const [notice,setNotice]=useActionError()
  const [pending,start]=useTransition()
  const rules=data.channels??[]
  const events=data.events??[]
  function submit(cmd:Record<string,string>) {
    setNotice('')
    start(async()=>{
      try {
        const result=await changeSocial(wid,cmd)
        if (typeof result==='string') setNotice(result)
        else saved(result.message)
      }
      catch {setNotice('Could not confirm this change. Refresh before retrying.')}
    })
  }
  function sourceRow(channel:Channel) {
    const active=accounts.filter(a=>a.channel===channel).map(a=>a.account)
    const known=rules.filter(r=>r.channel===channel).map(r=>r.account)
    const ids=Array.from(new Set([...active,...known]))
    if (!ids.length) return <div className={s.item} key={channel}>
      <div className={s.row}><span>{sources[channel]}</span><small>Not connected</small></div>
    </div>
    return ids.map(account=>{
      const rule=rules.find(r=>r.channel===channel && r.account===account)
      const connected=accounts.find(a=>a.channel===channel && a.account===account)
      return <form className={s.item} key={channel+account+rule?.mode+!!connected} onSubmit={e=>{
        e.preventDefault()
        submit({kind:'configure',account,channel,mode:String(new FormData(e.currentTarget).get('mode'))})
      }}>
        <fieldset disabled={pending} className={s.grid}>
          <div>
            <strong>{sources[channel]}</strong>
            <p>{connected?.label || 'Account'} · {account} · {connected ? rule?.mode==='auto'?'Automatic':rule?.mode==='review'?'Review':'Off':'Disconnected'}</p>
            <p>{rule?.last?'Last received '+displayTime(rule.last)+' Cairo':'No submissions received'} · {rule?.pending??0} waiting</p>
          </div>
          <label>Capture rule<select name="mode" defaultValue={connected?rule?.mode??'off':'off'}>
            <option value="off">Off</option>
            <option disabled={!connected} value="review">Review first</option>
            <option disabled={!connected} value="auto">Create automatically</option>
          </select></label>
          <Button type="submit" variant="outline">Save rule</Button>
        </fieldset>
        {rule?.failure && <p>{rule.failure}. <Link className="underline" href={'/w/'+wid+'/crm/review'}>Review and retry</Link></p>}
      </form>
    })
  }
  return <section className={s.editor+' '+s.stack}>
    <div className={s.row}>
      <h2>{review ? 'Waiting for review ('+events.length+(events.length===100?'+':'')+')' :
        accounts.length+' approved '+(accounts.length===1?'connection':'connections')}</h2>
      <Link className="inline-flex items-center gap-1 underline underline-offset-4" href={'/w/'+wid+'/crm/'+(review?'social':'review')}>
        {review?'Social sources':'Capture review'}<ArrowUpRight size={15}/>
      </Link>
    </div>
    {invalid && <p role="alert">Check server account bindings. Capture is unavailable.</p>}
    {(pending||notice) && <p role="status">{pending?'Saving…':notice}</p>}
    {review ? <>
      {!events.length && <p>No inquiries waiting. Missing contact details and submissions flagged for review appear here.</p>}
      {events.map(({id,input,channel,account,reason,arrived})=>
        <form className={s.group} key={id} onSubmit={e=>{
          e.preventDefault()
          const form=new FormData(e.currentTarget)
          submit({kind:'accept',id,name:String(form.get('name')),phone:String(form.get('phone')),interest:String(form.get('interest'))})
        }}>
          <div className={s.heading}><strong>{sources[channel]}</strong><span>{displayTime(arrived)} Cairo</span></div>
          <fieldset className={s.item} disabled={pending}>
            <strong>{reason}</strong>
            <p>Account {account} · Reference <bdi>{input.ref}</bdi>{input.sender && ' · Sender '+input.sender}</p>
            {input.excerpt && <blockquote dir="auto">{input.excerpt}</blockquote>}
            {[input.form,input.campaign,input.ad].some(Boolean) && <p>{[input.form&&'Form '+input.form,input.campaign&&'Campaign '+input.campaign,input.ad&&'Ad '+input.ad].filter(Boolean).join(' · ')}</p>}
            {input.sender && <p>Check the original platform for sales interest. Leave the phone blank until the customer shares a number.</p>}
            {input.hidden && <p>Received number <PhoneNumber wid={wid} kind="form" id={id} contact={input} name={input.name || 'this inquiry'}/></p>}
            {!input.fetchFailed && <div className={s.grid}>
              <label>Contact name<input required={!input.sender} name="name" maxLength={150} defaultValue={input.name}/></label>
              <label>Phone with country code<input required={!input.sender && !input.hidden} name="phone" type="tel" pattern="[+][0-9]{6,15}" defaultValue={input.phone}
                placeholder={input.hidden && 'Leave empty to keep the received number'}/></label>
              <label>Interest<input name="interest" maxLength={200} defaultValue={input.interest}/></label>
            </div>}
            <div className={s.row}>
              <Button variant="outline" type="button" onClick={()=>submit({kind:'dismiss',id})}>Dismiss inquiry</Button>
              {input.fetchFailed?<Button type="button" onClick={()=>submit({kind:'retry',id})}><RefreshCw/>Retry form</Button>:
                <Button type="submit"><Check/>Accept inquiry</Button>}
            </div>
          </fieldset>
        </form>)}
    </> : <>
      <p>Enable capture for approved accounts. Social profiles can enter without a phone. Incomplete forms go to review. Messages stay in the original app.</p>
      {groups.map(([label,channels])=><div className={s.group} key={label}>
        <div className={s.heading}><strong>{label}</strong></div>
        {channels.map(sourceRow)}
      </div>)}
      <p>Start with Review first and test one inquiry. Turn capture off to pause a channel. Pending inquiries stay in Capture review.</p>
    </>}
  </section>
}
