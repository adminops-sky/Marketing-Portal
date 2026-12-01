export function rateLimited(message = 'Too many requests. Try again in a minute.') {
  return Response.json({ error: message }, {
    status: 429, headers: { 'Retry-After': '60', 'Cache-Control': 'private, no-store' },
  })
}
