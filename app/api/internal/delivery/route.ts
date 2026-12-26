import { serviceDatabase } from '@/lib/supabase'
import { deliverMetaConversions } from '@/modules/crm/meta-worker'
import { retryLeadForms } from '@/modules/crm/social-ingest'
import { deliverStaffAlerts } from '@/modules/crm/staff-alerts-worker'
import { safelyEqual } from '@/modules/google/oauth'
import { deliverNotificationChannels } from '@/modules/notifications/channel-worker'
import { deliverySecret } from '@/modules/notifications/delivery-config'
import { deliverQueuedInvitations } from '@/modules/workspace/staff-delivery-worker'

export const maxDuration = 60
const headers = {'Cache-Control':'private, no-store'}

export async function POST(request: Request) {
  const secret = deliverySecret()
  if (!secret) return new Response(null,{status:404,headers})
  if (!safelyEqual(request.headers.get('authorization') ?? '', 'Bearer '+secret)) {
    return new Response(null,{status:401,headers})
  }
  const db = serviceDatabase()
  if (!db) return new Response(null,{status:503,headers})
  try {
    const deadlines = await db.rpc('process_crm_deadlines',{})
    if (deadlines.error) console.warn('CRM deadline check failed',deadlines.error.code)
    const automation = await db.rpc('process_crm_automation',{})
    if (automation.error) console.warn('CRM automation failed',automation.error.code)
    const outcomes = await Promise.allSettled([deliverQueuedInvitations(db),deliverNotificationChannels(db),deliverStaffAlerts(db),deliverMetaConversions(db),retryLeadForms(db)])
    const [invitations,notifications,alerts,conversions,forms] = outcomes
    if (forms.status==='rejected' || conversions.status==='rejected' || automation.error || deadlines.error || invitations.status==='rejected' || notifications.status==='rejected' || alerts.status==='rejected') {
      console.warn('Portal delivery worker could not process a batch',{
        forms:forms.status==='rejected',conversions:conversions.status==='rejected',invitations:invitations.status==='rejected',notifications:notifications.status==='rejected',alerts:alerts.status==='rejected',
      })
      return new Response(null,{status:503,headers})
    }
    return Response.json({invitations:invitations.value,notifications:notifications.value+alerts.value},{headers})
  } catch {
    return new Response(null,{status:503,headers})
  }
}
