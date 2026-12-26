/** The browser reports an unreachable server as a TypeError. Redirects and server errors continue to Next.js. */
export function connectionLost(error: unknown) {
  if (!(error instanceof TypeError)) throw error
  return 'Connection lost. Check your connection, then try again.'
}
