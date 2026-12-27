'use client'

import { saved, useActionError } from './feedback'
import Link from 'next/link'
import { useTransition } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { changeSocial } from './social-actions'
import { sources, type Channel, type SocialData, type Source } from './social-types'
import { displayTime } from './journey'
import s from './config-editor.module.css'

const groups = [
  ['Lead forms',['fb_form','ig_form','google','tiktok']],
  ['Messages and ad referrals',['messenger','ig_dm','ctwa']],
  ['Public comments',['fb_comment','ig_comment']],
] as const

type Props={wid:string;data:SocialData;accounts:Source[];invalid:boolean}
export function SocialControls({wid,data,accounts,invalid}:Props) {
  const [notice,setNotice]=useActionError()
  const [pending,start]=useTransition()
  const rules=data.channels??[]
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
          <FormSelect label="Capture rule" name="mode" defaultValue={connected?rule?.mode??'off':'off'} options={[{value:'off',label:'Off'},
            {value:'review',label:'Review first',disabled:!connected},{value:'auto',label:'Create automatically',disabled:!connected}]}/>
          <Button type="submit" variant="outline">Save rule</Button>
        </fieldset>
        {rule?.failure && <p>{rule.failure}. <Link className="underline" href={'/w/'+wid+'/crm/needs-review?by=forms'}>Review and retry</Link></p>}
      </form>
    })
  }
  return <section className={s.editor+' '+s.stack}>
    <div className={s.row}>
      <h2>{accounts.length} approved {accounts.length===1?'connection':'connections'}</h2>
      <Link className="inline-flex items-center gap-1 underline underline-offset-4" href={'/w/'+wid+'/crm/needs-review?by=forms'}>
        Needs review<ArrowUpRight size={15}/>
      </Link>
    </div>
    {invalid && <p role="alert">Check server account bindings. Capture is unavailable.</p>}
    {(pending||notice) && <p role="status">{pending?'Saving…':notice}</p>}
    <p>Enable capture for approved accounts. Social profiles can enter without a phone. Incomplete forms go to review. Messages stay in the original app.</p>
    {groups.map(([label,channels])=><div className={s.group} key={label}>
      <div className={s.heading}><strong>{label}</strong></div>
      {channels.map(sourceRow)}
    </div>)}
    <p>Start with Review first and test one inquiry. Turn capture off to pause a channel. Waiting inquiries stay in Needs review.</p>
  </section>
}
