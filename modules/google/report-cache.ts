import 'server-only'
import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

// One round trip for a hit or a lease. An expired owner cannot overwrite its successor.
const claim = `
  local value=redis.call('get',KEYS[1])
  if value then return value end
  if redis.call('set',KEYS[2],ARGV[1],'NX','EX',12) then return 1 end
  return 0`
const finish = `
  if redis.call('get',KEYS[2])~=ARGV[1] then return 0 end
  if ARGV[2]~='' then redis.call('set',KEYS[1],ARGV[2],'EX',60) end
  return redis.call('del',KEYS[2])`

// Only cache provider output after the caller has rechecked RLS, mapping and grant.
// An occupied lease returns null after one retry so the report can use its saved rows.
export async function cachedAnalytics<T>(secret:Buffer,scope:unknown[],load:()=>Promise<T>,
  env:Readonly<Record<string,string|undefined>>=process.env):Promise<T|null> {
  const url=env.UPSTASH_REDIS_REST_URL?.trim()
  const token=env.UPSTASH_REDIS_REST_TOKEN?.trim()
  if (!token || !url || !/^https:\/\/[a-z0-9-]+\.upstash\.io\/?$/i.test(url)) return load()
  const key=createHmac('sha256',secret).update('portal:ga4:v1').digest()
  const id='ga4:{'+createHmac('sha256',key).update(JSON.stringify(scope)).digest('hex')+'}'
  const owner=randomUUID()
  async function command(script:string,...args:string[]) {
    const res=await fetch(url!,{method:'POST',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(800),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify(['EVAL',script,2,id,id+':lease',owner,...args])})
    if (!res.ok) throw Error('Cache unavailable')
    return (await res.json()).result
  }
  try {
    let hit=await command(claim)
    if (hit===0) {
      await delay(120+Math.random()*100)
      hit=await command(claim)
      if (hit===0) return null
    }
    if (typeof hit==='string') {
      const bytes=Buffer.from(hit,'base64')
      const cipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12))
      cipher.setAAD(Buffer.from(id))
      cipher.setAuthTag(bytes.subarray(12,28))
      return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString())
    }
    if (hit!==1) return load()
  } catch { return load() }

  let payload=''
  try {
    const result=await load()
    const json=JSON.stringify(result)
    if (json && Buffer.byteLength(json)<=512*1024) {
      const nonce=randomBytes(12)
      const cipher=createCipheriv('aes-256-gcm',key,nonce)
      cipher.setAAD(Buffer.from(id))
      const bytes=Buffer.concat([cipher.update(json),cipher.final()])
      payload=Buffer.concat([nonce,cipher.getAuthTag(),bytes]).toString('base64')
    }
    return result
  } finally {
    await command(finish,payload).catch(()=>{})
  }
}
