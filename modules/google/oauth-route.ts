import 'server-only'

import { NextResponse } from 'next/server'
import type { GoogleSource } from './contracts'
import { googleCallbackPath, googleStateSeconds, type GoogleConfig } from './oauth'

export const googleRouteHeaders = {'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}
export const googleCookieOptions = (config:GoogleConfig) => ({
  path:googleCallbackPath,httpOnly:true,secure:config.secure,sameSite:'lax' as const,maxAge:googleStateSeconds,
})

export function googleSettingsRedirect(config:Pick<GoogleConfig,'origin'>,workspace:string,source:GoogleSource,notice:string,client?:string) {
  const dest = new URL('/w/'+workspace+'/settings/integrations',config.origin)
  dest.searchParams.set('google',notice)
  dest.searchParams.set('googleSource',source)
  if (client) dest.searchParams.set('googleClient',client)
  dest.hash = 'google'
  return NextResponse.redirect(dest,{headers:googleRouteHeaders})
}
