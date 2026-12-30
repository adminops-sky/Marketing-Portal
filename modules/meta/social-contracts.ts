import type { Json } from '../../lib/database.types'

export const networks = {facebook:'Facebook',instagram:'Instagram',tiktok:'TikTok',meta_ads:'Meta ads'}
export type Provider = keyof typeof networks
export type SocialAccount = {
  id: string; provider: Provider; display_name: string; status: string;
  last_success_at: string | null; capabilities: string[]; demo: boolean; client_id: string | null
}
export type SocialSnapshot = { day: string; observed_at: string; metrics: Json; content: Json }
export type SocialClaim = { account: string; lease: string; provider: Provider; external_id: string; credential: Json }

export type SocialFunctions = {
  read_social_apps: { Args:Record<never,never>; Returns:{network:string;app_key:string;app_secret:string;revision:string}[] }
  save_social_app: { Args:{actor:string;network:string;app_key:string;app_secret:string;expected:string|null}; Returns:undefined }
  social_accounts: { Args:{wid:string}; Returns:SocialAccount[] }
  social_history: { Args:{wid:string;account:string;first_day:string;last_day:string}; Returns:SocialSnapshot[] }
  social_meta_accounts: { Args:{wid:string;actor_id:string}; Returns:{provider:Provider;external_id:string}[] }
  social_meta_status: { Args:{wid:string}; Returns:{expires_at:string|null}[] }
  offer_tiktok_account: { Args:{wid:string;actor_id:string;external_key:string;label:string;credential:Json}; Returns:undefined }
  social_connect: { Args:{wid:string;actor_id:string;network:Provider;external_key:string;label:string;revision_id:string;page_token:string|null}; Returns:string }
  social_control: { Args:{wid:string;account:string;command:string}; Returns:boolean }
  social_disconnect: { Args:{wid:string;account:string;actor_id:string}; Returns:Json }
  claim_social_jobs: { Args:Record<never,never>; Returns:SocialClaim[] }
  rotate_social_token: { Args:{account:string;lease:string;credential:Json}; Returns:boolean }
  finish_social_job: { Args:{account:string;lease:string;outcome:string;counts:Json;posts:Json}; Returns:boolean }
}

export const socialStatus:Record<string,string>={
  confirm:'Confirm profile',ready:'Queued for the next scheduled run',current:'Connected',partial:'Partial coverage · some fields or content unavailable',
  access:'Refresh paused · reconnect and grant access',sponsor:'Refresh stopped · the person it ran for no longer manages accounts',
  rate:'Rate limited · retry scheduled',paused:'Refresh paused',
  unavailable:'Provider unavailable · retry scheduled',disconnected:'Disconnected',refreshing:'Refresh in progress',
}
