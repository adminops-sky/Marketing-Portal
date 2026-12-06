export function emailLinkCredentials({token_hash,type}:Record<string,unknown>) {
  if (typeof token_hash!=='string' || !/^[A-Za-z0-9_-]{20,512}$/.test(token_hash)) return null
  if (type!=='email' && type!=='invite') return null
  return {token_hash,type}
}
