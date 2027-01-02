import { RecordLink } from '@/modules/workspace/record-sheet'
import type { RoutingStaff } from './routing-types'

/** Why there is nobody, or only the reader, to give a lead to. Only an administrator can be `manual`, and every administrator opens CRM access. */
export function NoAgents({wid,staff,none=!staff.some(member=>member.agent || member.manual)}:{wid:string;staff:RoutingStaff[];none?:boolean}) {
  const agents=staff.some(member=>member.agent)
  if (agents && !none) return null
  return <p className="text-sm">{none ? 'Nobody '+(agents ? 'else ' : '')+'here can take leads yet. Give someone the CRM role Sales or Telesales.' : 'You are the only choice because nobody has a sales role yet.'}
    {staff.some(member=>member.manual) && <> <RecordLink className="quiet-link" href={'/w/'+wid+'/crm/access'}>Open CRM access</RecordLink></>}</p>
}
