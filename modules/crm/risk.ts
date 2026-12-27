/** Which rule makes a lead risky, and since when. The database decides (private.crm_risk). No rule means a low risk. */
export type Risk = {rule:'late'|'attempt'|'quiet'|'unplanned'|'silent';at:string|null}
/** The limits of a workspace. Late counts working days, the other two count calendar days. */
export type RiskLimits = {lateDays:number;highDays:number;mediumDays:number}

const high:readonly Risk['rule'][]=['late','attempt','quiet']
export const riskLevel=(risk?:Risk|null)=>!risk ? 'low' : high.includes(risk.rule) ? 'high' : 'medium'

// The largest unit that fits: "48 days", "3 hours".
export function duration(ms:number) {
  const minutes=Math.max(1,Math.floor(ms/60000))
  const [n,unit]=minutes<60 ? [minutes,' minute'] : minutes<1440 ? [Math.floor(minutes/60),' hour'] : [Math.floor(minutes/1440),' day']
  return n+unit+(n===1 ? '' : 's')
}

export function riskReason({rule,at}:Risk,now:number) {
  const since=at ? duration(now-Date.parse(at)) : ''
  return {
    late:'Follow-up is '+since+' late', attempt:'No call for '+since,
    quiet:'No contact for '+since+', nothing planned', unplanned:'Nothing planned', silent:'No contact for '+since,
  }[rule]
}
