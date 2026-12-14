import 'server-only'
import { z } from 'zod'
import type { serviceDatabase } from '@/lib/supabase'
import { notificationEmailConfig, webPushConfig } from './delivery-config'
import { sendNotificationEmail } from './notification-email'
import { providerResult, retryDelay } from './delivery-policy'
import { pushAddress, sendWebPush } from './web-push'

export async function deliverNotificationChannels(db: NonNullable<ReturnType<typeof serviceDatabase>>) {
  const email = notificationEmailConfig()
  const push = webPushConfig()
  if (!email && !push) return 0
  const jobs = await db.rpc('claim_notification_deliveries',{enable_email:!!email,enable_push:!!push})
  if (jobs.error) throw new Error('Could not claim notifications')

  const deliver = async (job: (typeof jobs.data)[number]) => {
    const isPush = job.channel === 'push'
    const endpoint = isPush ? pushAddress(job.address) : null
    let request: Promise<Response> | undefined
    if (push && endpoint) request = sendWebPush(endpoint,push,job.id)
    if (!isPush && email && z.email().safeParse(job.address).success) {
      request = sendNotificationEmail(email,job.address,job.id)
    }
    const response = await request?.catch(() => null)
    const result = request ? providerResult(response?.status ?? 0,isPush) : 'permanent'
    const hint = response?.headers.get('retry-after') ?? null
    await response?.body?.cancel().catch(() => undefined)
    const completion = await db.rpc('complete_notification_delivery',{
      job:job.id,claim:job.claim,result,delay_seconds:retryDelay(result,job.attempts,hint),
    })
    if (completion.error || !completion.data) throw new Error('Could not finish notification delivery')
  }

  let failed = false
  for (let offset=0; offset<jobs.data.length; offset+=2) {
    const outcomes = await Promise.allSettled(jobs.data.slice(offset,offset+2).map(deliver))
    failed ||= outcomes.some(outcome=>outcome.status==='rejected')
  }
  if (failed) throw new Error('Could not finish notification deliveries')
  return jobs.data.length
}
