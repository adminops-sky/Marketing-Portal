import 'server-only'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

export function providerResult(status: number, push = false) {
  if (status >= 200 && status < 300) return 'accepted'
  if (push && (status === 404 || status === 410)) return 'expired'
  if (status === 429) return 'rate_limited'
  if (status === 0 || status === 408 || status >= 500) return 'transient'
  return 'permanent'
}

export type DeliveryResult = ReturnType<typeof providerResult> | 'cancelled'

export function retryDelay(result: DeliveryResult, attempt: number, hint: string | null, now = Date.now(), jitter = Math.random()) {
  if (attempt >= 5 || (result !== 'rate_limited' && result !== 'transient')) return null
  const hintSeconds = hint && (/^\d+$/.test(hint) ? Number(hint) : (Date.parse(hint) - now) / 1000)
  const backoff = 60 * 2 ** (attempt - 1)
  const seconds = Math.ceil(Math.max(result === 'rate_limited' ? 300 : 0,
    Number(hintSeconds) || 0, backoff * (1 + jitter / 4)))
  return seconds <= 3600 ? seconds : null
}

function codeDigest(code: string) {
  return createHash('sha256').update(code, 'utf8').digest('hex')
}

export function envelope(code: string, key: Buffer) {
  const digest = codeDigest(code)
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(digest, 'hex'))
  const sealed = Buffer.concat([nonce, cipher.update(code), cipher.final(), cipher.getAuthTag()]).toString('base64url')
  return { sealed, digest }
}

export function openEnvelope(sealed: string, digest: string, key: Buffer) {
  try {
    const data = Buffer.from(sealed, 'base64url')
    if (data.length !== 92 || !/^[a-f0-9]{64}$/.test(digest)) return null
    const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
    cipher.setAAD(Buffer.from(digest, 'hex'))
    cipher.setAuthTag(data.subarray(-16))
    const code = Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]).toString()
    return codeDigest(code) === digest ? code : null
  } catch {
    return null
  }
}
