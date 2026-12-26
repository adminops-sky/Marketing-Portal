export class TimeLimitError extends Error {}

/** Stop waiting after `ms`. AbortSignal.timeout rejects the request itself, and browser extensions that wrap
 * fetch report that as an unhandled "signal timed out". Here only the caller's wait ends. */
export async function withTimeLimit<T>(ms:number,work:Promise<T>):Promise<T> {
  let timer:ReturnType<typeof setTimeout> | undefined
  const limit=new Promise<never>((_,reject)=>{ timer=setTimeout(()=>reject(new TimeLimitError('Request took too long')),ms) })
  try { return await Promise.race([work,limit]) }
  finally { clearTimeout(timer) }
}
