import 'server-only'
import { createECDH, createPrivateKey, sign } from 'node:crypto'
import { z } from 'zod'

export function pushAddress(value: string) {
  if (value.length > 2048 || !/^https:\/\//.test(value) || /[\s\\]/.test(value)) return null
  let url: URL
  try { url = new URL(value) } catch { return null }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash || url.pathname === '/') return null
  const host = url.hostname
  if (host === 'fcm.googleapis.com' && /^\/(fcm\/send|wp)\/[^/]/.test(url.pathname)) return url
  if (host.endsWith('.push.services.mozilla.com') && url.pathname.startsWith('/wpush/')) return url
  if (host === 'web.push.apple.com' || host.endsWith('.notify.windows.com')) return url
  return null
}

export function vapidConfig(scalar: string | undefined, email: string | undefined) {
  if (!scalar || !/^[A-Za-z0-9_-]{43}$/.test(scalar) || !z.email().safeParse(email).success) return null
  try {
    const curve = createECDH('prime256v1')
    curve.setPrivateKey(Buffer.from(scalar,'base64url'))
    const point = curve.getPublicKey()
    const key = createPrivateKey({format:'jwk',key:{
      kty:'EC',crv:'P-256',d:scalar,x:point.subarray(1,33).toString('base64url'),y:point.subarray(33).toString('base64url'),
    }})
    return { key, publicKey:point.toString('base64url'), subject:'mailto:'+email }
  } catch {
    return null
  }
}

type Vapid = NonNullable<ReturnType<typeof vapidConfig>>

export function vapidAuthorization(config: Vapid, endpoint: URL, now = Math.floor(Date.now()/1000)) {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const input = encode({typ:'JWT',alg:'ES256'})+'.'+encode({aud:endpoint.origin,exp:now+3600,sub:config.subject})
  const signature = sign('sha256',Buffer.from(input),{key:config.key,dsaEncoding:'ieee-p1363'}).toString('base64url')
  return 'vapid t='+input+'.'+signature+', k='+config.publicKey
}

export function sendWebPush(endpoint: URL, config: Vapid, id: string) {
  // The service worker displays fixed copy, so no notification content crosses the push service.
  return fetch(endpoint,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(7000),headers:{
    Authorization:vapidAuthorization(config,endpoint),
    TTL:'300',
    Urgency:'normal',
    Topic:id.replaceAll('-','').slice(0,32),
    'Content-Length':'0',
  }})
}
