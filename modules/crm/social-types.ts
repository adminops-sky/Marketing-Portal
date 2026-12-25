export const sources = {
  fb_form:'Facebook Lead Ads', ig_form:'Instagram Lead Ads', messenger:'Messenger', ig_dm:'Instagram messages',
  fb_comment:'Facebook comments', ig_comment:'Instagram comments', ctwa:'Click to WhatsApp', google:'Google Ads', tiktok:'TikTok forms',
} as const
export type Channel = keyof typeof sources
export type Source = {channel:Channel;account:string;label?:string|null}
export type Rule = Source & {mode:'auto'|'review'|'off';last?:string;pending:number;failure?:string}
export type Submission = Source & {id:string;input:Record<string,string>;reason:string;arrived:string}
export type SocialData = {channels?:Rule[];events?:Submission[];status?:string}
