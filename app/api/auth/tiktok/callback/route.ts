import { socialApps } from '@/modules/meta/app-config'
import { NextResponse, type NextRequest } from 'next/server'
import { metaPortfolioPath, openMetaState } from '@/modules/meta/oauth'
import { metaDatabase } from '@/modules/meta/server'
import { exchangeTikTok, ownedTikTokProfile, tiktokCallback, TikTokFailure } from '@/modules/meta/tiktok'
import { sourceAdmins } from '@/modules/workspace/contracts'
import { requireWorkspaceFeature } from '@/modules/workspace/session'

const headers = {'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}

export async function GET(request:NextRequest) {
  const config = (await socialApps()).tiktok
  const admin = metaDatabase()
  if (!config || !admin) return new Response(null,{status:503,headers})
  const params = request.nextUrl.searchParams
  const state = openMetaState('tiktok:'+config.secret,request.cookies.get(config.cookie)?.value??'',params.get('state')??'')
  if (!state) return new Response('Authorization expired. Reopen Company Portfolio.',{status:400,headers})
  const respond = (status:string)=>{
    const response = NextResponse.redirect(new URL(metaPortfolioPath(state.workspace,status),config.origin),{headers})
    response.cookies.set(config.cookie,'',{secure:true,httpOnly:true,sameSite:'lax',path:tiktokCallback,maxAge:0})
    return response
  }
  const ctx = await requireWorkspaceFeature(state.workspace,'portfolio','full')
  if (!sourceAdmins.includes(ctx.role) || ctx.user!==state.user || ctx.sessionId!==state.session) return respond('permission')
  const code = params.get('code')
  if (params.has('error') || !code || code.length>4096) return respond('tiktok-cancelled')
  const budget = await ctx.db.rpc('take_meta_oauth_budget',{wid:state.workspace})
  if (!budget.data) return respond('rate')
  try {
    const credential = await exchangeTikTok(config,{code})
    const account = await ownedTikTokProfile(credential)
    const {error} = await admin.rpc('offer_tiktok_account',{wid:state.workspace,actor_id:ctx.user,
      external_key:account.open_id,label:account.display_name,credential})
    return respond(error?'tiktok-failed':'tiktok-confirm')
  } catch (error) {
    return respond(error instanceof TikTokFailure
      ? error.reason==='issuer' ? 'app-secret' : 'tiktok-'+(error.reason==='expired'?'access':error.reason)
      : 'tiktok-failed')
  }
}
