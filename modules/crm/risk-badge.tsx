import { TriangleAlert } from 'lucide-react'
import { riskLevel, riskReason, type Risk } from './risk'

/** High or medium risk with the rule that matched. A low risk has nothing to say. */
export function RiskBadge({risk,now}:{risk:Risk;now:number}) {
  const level=riskLevel(risk)
  return <span className="badge normal-case!" data-risk={level}><TriangleAlert size={13} aria-hidden/>
    <strong>{level==='high' ? 'High risk' : 'Medium risk'}</strong> {riskReason(risk,now)}</span>
}
