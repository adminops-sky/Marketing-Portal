import 'server-only'
import { createHash } from 'node:crypto'
import type { ChannelBinding, MetaStatus } from './meta-types'
import type { Binding } from './social-connections'

export function verifier(provider:string,key:string) {
  return createHash('sha256').update(provider+'\0'+key).digest('hex')
}

export function accountRows(wid:string,status:MetaStatus):ChannelBinding[] {
  return [...status.pages.map(p=>({...p,provider:'page' as const,wid})),...(status.accounts??[]).map(a=>({...a,wid}))]
}

// Use the same uniqueness rules for the settings screen, webhook and retries.
export function mergeChannels(existing:Binding[],rows:ChannelBinding[],staff:string[]=[]) {
  const list=[...existing]
  const keys=new Set(list.map(b=>b.channel+'/'+b.account))
  for (const row of rows) {
    const {wid,provider,account,forms,igForms=[],instagram}=row
    function add(channel:Binding['channel'],id=account,allowed?:string[]) {
      const key=channel+'/'+id
      if (keys.has(key)) throw Error('Account already registered')
      keys.add(key)
      list.push({channel,wid,account:id,forms:allowed})
    }
    if (provider==='page') {
      if (forms.some(id=>igForms.includes(id)) || existing.some(b=>
        (b.account===account && ['fb_form','ig_form','messenger','fb_comment'].includes(b.channel)) ||
        (b.account===instagram && ['ig_dm','ig_comment'].includes(b.channel)))) throw Error('Conflicting Page registrations')
      if (forms.length) add('fb_form',account,forms)
      add('messenger')
      add('fb_comment')
      if (instagram) {
        add('ig_dm',instagram)
        add('ig_comment',instagram)
        if (igForms.length) add('ig_form',account,igForms)
      }
    } else if (provider==='whatsapp') {
      if (staff.includes(account)) throw Error('Use a separate staff number')
      add('whatsapp')
      add('ctwa')
    } else add(provider,account,forms)
  }
  return list
}
