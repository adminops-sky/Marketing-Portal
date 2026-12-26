export type LoadError = {code?:string|null; message?:string|null} | null | undefined

// 23514 on a read: the database is older than the page and refuses a setting it does not know yet.
const missing = new Set(['PGRST202','PGRST205','42883','42P01','42703','23514'])
const denied = new Set(['42501','PT403','PT401','PGRST301'])

/** Turn a failed database read into the reason a person can act on. The code itself goes to the server log. */
export function loadProblem(error:LoadError) {
  if (!error) return 'empty' as const
  const code=error.code ?? ''
  if (missing.has(code)) return 'setup' as const
  if (denied.has(code)) return 'access' as const
  if (code==='57014' || /timeout|timed out|aborted/i.test(error.message ?? '')) return 'slow' as const
  return 'failed' as const
}
