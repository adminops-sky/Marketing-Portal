import { listeningRoles, sourceAdmins, taskManagers } from '@/modules/workspace/contracts'
import type { collectionProviders, Signal } from '@/modules/workspace/data'
import type { requireWorkspace } from '@/modules/workspace/session'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
export type SignalAbilities = {review:boolean;task:boolean;collect:boolean;classify:boolean;remove:boolean}

export const canRemoveSignals = (ctx:Context) => ctx.listeningWrite && ctx.sectionLevels.listening==='full' && sourceAdmins.includes(ctx.role)
export const canReviewSignals = (ctx:Context) => ctx.listeningWrite && (listeningRoles.includes(ctx.role) || ctx.role==='lead')
export const canSetLabels = (ctx:Context) =>
  ctx.listeningWrite && ctx.sectionLevels.listening==='full' && ['owner','admin','manager','analyst'].includes(ctx.role)

/** What this person may do with one signal. The server checks it again on every change. */
export function signalAbilities(ctx:Context, providers:Awaited<ReturnType<typeof collectionProviders>>|null) {
  const review = canReviewSignals(ctx), remove = canRemoveSignals(ctx)
  const task = taskManagers.includes(ctx.role) && ctx.features.includes('tasks')
  return (signal:Signal):SignalAbilities => {
    const {provider,eligibility,listening_purpose} = signal.sources, collector = providers?.get(provider)
    const approvedPost = ctx.listeningWrite && signal.evidence_kind==='post' && eligibility==='approved'
    return { review, task, remove,
      collect:approvedPost && sourceAdmins.includes(ctx.role) && !!signal.url && !!collector?.configured && !collector.retry_at,
      classify:approvedPost && listening_purpose==='competitor' && !!signal.content.trim() }
  }
}
