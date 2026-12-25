// Next strips Content-Encoding from route responses. Leave compression to the HTTP server.
export function privateJson(value:unknown) {
  return Response.json(value,{headers:{'Cache-Control':'private, no-store'}})
}
