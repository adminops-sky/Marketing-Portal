import { serviceDatabase } from '@/lib/supabase'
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
    const outcomes = await Promise.allSettled([deliverQueuedInvitations(db),deliverNotificationChannels(db)])
    const [invitations,notifications] = outcomes
    if (invitations.status==='rejected' || notifications.status==='rejected') {
      console.warn('Portal delivery worker could not process a batch',{
        invitations:invitations.status==='rejected',notifications:notifications.status==='rejected',
      })
      return new Response(null,{status:503,headers})
    }
    return Response.json({invitations:invitations.value,notifications:notifications.value},{headers})
  } catch {
    return new Response(null,{status:503,headers})
  }
}
