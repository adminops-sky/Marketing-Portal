import 'server-only'
import { canonicalAppOrigin } from '@/lib/config'
import { z } from 'zod'
import { vapidConfig } from './web-push'

export function deliverySecret() {
  const value = process.env.PORTAL_DELIVERY_CRON_SECRET
  return value && value.length >= 32 ? value : null
}

export function invitationDeliveryKey() {
  const value = process.env.PORTAL_INVITATION_DELIVERY_KEY
  if (!value || !/^[A-Za-z0-9_-]{43}$/.test(value) || !deliverySecret() || !canonicalAppOrigin()) return null
  const key = Buffer.from(value,'base64url')
  return key.length === 32 ? key : null
}

export function notificationEmailConfig() {
  const apiKey = process.env.RESEND_API_KEY
  const from = process.env.PORTAL_NOTIFICATION_FROM_EMAIL
  const origin = canonicalAppOrigin()
  return apiKey && origin && deliverySecret() && z.email().safeParse(from).success && from ? {apiKey,from,origin} : null
}

export function webPushConfig() {
  if (!deliverySecret() || !canonicalAppOrigin()) return null
  return vapidConfig(process.env.PORTAL_WEB_PUSH_PRIVATE_KEY,process.env.PORTAL_WEB_PUSH_CONTACT_EMAIL)
}
