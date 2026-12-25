import 'server-only'
import { cache } from 'react'
import { serviceDatabase } from '@/lib/supabase'
import { getMetaConfig, metaPageGraphConfig } from './oauth'
import { tiktokConfig } from './tiktok'

export function snapshotSecret() {
  const secret=process.env.META_SNAPSHOT_CRON_SECRET?.trim()
  return secret && secret.length>=32 ? secret : null
}

export function managedApp(network:'meta'|'tiktok') {
  return network==='meta' ? !!(process.env.META_APP_ID && process.env.META_APP_SECRET)
    : !!(process.env.TIKTOK_CLIENT_KEY && process.env.TIKTOK_CLIENT_SECRET)
}

// Installation credentials are read only on the server. Never bind them to a form or client component.
export const socialApps=cache(async()=>{
  const service=serviceDatabase()
  const stored=service && (!managedApp('meta') || !managedApp('tiktok'))
    ? await service.rpc('read_social_apps',{}) : null
  const entries=stored?.data??[]
  const meta=entries.find(row=>row.network==='meta')
  const tiktok=entries.find(row=>row.network==='tiktok')
  const env={...process.env}
  if (meta && !managedApp('meta')) {
    env.META_APP_ID=meta.app_key
    env.META_APP_SECRET=meta.app_secret
  }
  if (tiktok && !managedApp('tiktok')) {
    env.TIKTOK_CLIENT_KEY=tiktok.app_key
    env.TIKTOK_CLIENT_SECRET=tiktok.app_secret
  }
  return {meta:getMetaConfig(env),page:metaPageGraphConfig(env),tiktok:tiktokConfig(env),
    writable:!!service && !stored?.error,revision:{meta:meta?.revision,tiktok:tiktok?.revision}}
})
