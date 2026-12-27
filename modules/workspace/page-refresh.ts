let last = Date.now()

/** Asks the server for the page and its menu again, unless it was loaded or refreshed less than `gap` milliseconds ago. */
export function refreshPage(router:{refresh():void}, gap:number, now=Date.now()) {
  if (now-last<gap) return
  last=now
  router.refresh()
}
