import 'server-only'
import { socialApps } from '@/modules/meta/app-config'
import { callbackToken } from './meta-events'

// One app signs the shared callback. Never let a workspace choose the signing secret.
export async function crmMetaApp() {
  const dedicated=process.env.CRM_META_APP_SECRET
  const app=dedicated ? null : (await socialApps()).meta
  const secret=dedicated || app?.appSecret
  const override=process.env.CRM_META_VERIFY_TOKEN
  return {
    secret,appId:app?.appId,dedicated:!!dedicated,
    verification:override || (secret && callbackToken(secret)),
    managed:!!override,
  }
}
