/** Settings for a database client. No request to an address under `path` stays open longer than `ms`, or than the caller's own limit
    if that is shorter. A failed read is not repeated by itself: four tries took longer than a page may take, and the page offers to try again. */
export const dataLimits = (ms:number, path='/') => ({
  db:{retry:false},
  global:{fetch:((input,init)=>fetch(input,new URL(input instanceof Request ? input.url : input).pathname.startsWith(path) ? {
    ...init,cache:'no-store',signal:AbortSignal.any([AbortSignal.timeout(ms),...(init?.signal ? [init.signal] : [])]),
  } : init)) as typeof fetch},
})
