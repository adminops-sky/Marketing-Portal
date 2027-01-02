/** The access and menu reads that start every page and every save. They never write, so asking twice is harmless. */
const repeatable=/\/rpc\/(my_account_approval|portal_workspace_context|portal_entry_workspace|portal_shell_context|crm_context)$/

/** Settings for a database client. No request to an address under `path` stays open longer than `ms`, or than the caller's own limit
    if that is shorter. A failed read is not repeated by itself: four tries took longer than a page may take, and the page offers to try again.
    Only an access read is asked once more, within the same limit: the first request after a pause can meet a connection that is already closed,
    and a database that is busy for a moment stops a statement after 8 seconds. Without the answer no page opens. */
export const dataLimits = (ms:number, path='/') => ({
  db:{retry:false},
  global:{fetch:((input,init)=>{
    const {pathname}=new URL(input instanceof Request ? input.url : input)
    if (!pathname.startsWith(path)) return fetch(input,init)
    const signal=AbortSignal.any([AbortSignal.timeout(ms),...(init?.signal ? [init.signal] : [])])
    const ask=()=>fetch(input,{...init,cache:'no-store',signal})
    if (!repeatable.test(pathname)) return ask()
    return ask().then(answer=>answer.status<500 ? answer : ask(),error=>{
      if (signal.aborted) throw error
      return ask()
    })
  }) as typeof fetch},
})
