import { CircleCheck, Eye, TriangleAlert } from 'lucide-react'
import { portalWallTime } from '@/lib/portal-time'
import { healthLabels, healthLevel, healthText, type HealthRule } from './clients'

const icons = {risk:TriangleAlert,watch:Eye,good:CircleCheck}

/** How a client is doing. With `reasons` it also says why, one line for each rule that matched. */
export function ClientHealth({rules,reasons}:{rules:HealthRule[]|null;reasons?:boolean}) {
  const level = healthLevel(rules)
  if (!level) return null
  const Icon = icons[level], today = portalWallTime(new Date()).day
  return <>
    <span className="badge normal-case!" data-risk={level==='risk' ? 'high' : level==='watch' ? 'medium' : undefined}>
      <Icon size={13} aria-hidden="true"/><strong>{healthLabels[level]}</strong></span>
    {reasons && !!rules?.length && <ul className="grid gap-1 text-[.8125rem] leading-snug">{rules.map(rule=><li key={rule.rule}>{healthText(rule,today)}</li>)}</ul>}
  </>
}
