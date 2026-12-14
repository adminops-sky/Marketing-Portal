import 'server-only'
import { canonicalAppOrigin } from '@/lib/config'
import { serviceDatabase } from '@/lib/supabase'
import { invitationDeliveryKey } from '@/modules/notifications/delivery-config'
import { openEnvelope, providerResult, retryDelay, type DeliveryResult } from '@/modules/notifications/delivery-policy'
import { staffMailer } from './staff-email'
import { invitationDeliveryResult, staffInvitationLink } from './staff-invitation'

export async function deliverQueuedInvitations(db: NonNullable<ReturnType<typeof serviceDatabase>>) {
  const key = invitationDeliveryKey()
  const mail = staffMailer()
  const origin = canonicalAppOrigin()
  if (!key || !mail || !origin) return 0
  const jobs = await db.rpc('claim_staff_invitation_deliveries')
  if (jobs.error) throw new Error('Could not claim invitation deliveries')
  const results = await Promise.allSettled(jobs.data.map(async job => {
    const code = openEnvelope(job.sealed,job.digest,key)
    const link = staffInvitationLink(origin,code)
    let result: DeliveryResult = 'permanent'
    let hint: string | null | undefined
    if (link) {
      const error = await mail(job.recipient,link).catch(() => ({status:0,code:undefined,retryAfter:null}))
      result = invitationDeliveryResult(error) === 'rate_limited' ? 'rate_limited'
        : providerResult(error ? error.status ?? 0 : 200)
      hint = error?.retryAfter
    }
    const completion = await db.rpc('complete_staff_invitation_delivery',{
      job:job.id, claim:job.lease, result, delay_seconds:retryDelay(result,job.attempts,hint ?? null),
    })
    if (completion.error || !completion.data) throw new Error('Could not finish invitation delivery')
  }))
  if (results.some(result => result.status === 'rejected')) throw new Error('Could not finish invitation deliveries')
  return jobs.data.length
}
