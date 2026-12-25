import 'server-only'
import type { Facts, Feature } from './assistant'

export function providerConfig() {
  const key=process.env.CRM_OPENAI_API_KEY?.trim()
  const model=process.env.CRM_OPENAI_MODEL?.trim()
  const minimum=Number(process.env.CRM_AI_MIN_RESERVE_CENTS)
  return process.env.CRM_AI_ENABLED==='true' && key && model && Number.isSafeInteger(minimum) && minimum>0
    ? {key,model,minimum} : null
}

// Only send bounded, non-identifying facts. All text and links are resolved locally.
export async function selectFocus(feature:Feature,data:Facts,choices:string[],config:{key:string;model:string},request=fetch) {
  const {attempted,connected,eligible}=data
  const facts={feature,attempted,connected,eligible,closed:!!data.closed,
    missing:data.missing?.length,recentEvents:data.activity?.length,
    campaigns:data.campaigns?.slice(0,5).map(({inquiries,qualified,handoffs,won})=>({inquiries,qualified,handoffs,won})),
    workload:data.agents?.slice(0,5).map(({open,overdue})=>({open,overdue}))}
  const response=await request('https://api.openai.com/v1/responses',{
    method:'POST',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000),
    headers:{Authorization:'Bearer '+config.key,'Content-Type':'application/json'},
    body:JSON.stringify({model:config.model,store:false,max_output_tokens:512,
      instructions:'Select one grounded CRM review focus. Prioritize overdue work and contact readiness. For reports primary is the first row, compare is the second. For replies ask means request details and schedule means ask about availability. Never decide eligibility or take an action.',
      input:JSON.stringify(facts),
      text:{format:{type:'json_schema',name:'crm_focus',strict:true,schema:{type:'object',additionalProperties:false,
        required:['focus'],properties:{focus:{type:'string',enum:choices}}}}}}),
  })
  if (!response.ok) throw Error('Provider unavailable')
  const answer=await response.json()
  const message=answer.output?.filter((item:{type:string})=>item.type==='message')
  if (answer.status!=='completed' || message?.length!==1 || message[0].content?.length!==1 ||
    message[0].content[0].type!=='output_text') throw Error('Invalid response')
  const parsed=JSON.parse(message[0].content[0].text)
  if (Object.keys(parsed).length!==1 || !choices.includes(parsed.focus)) throw Error('Invalid focus')
  return parsed.focus as string
}
