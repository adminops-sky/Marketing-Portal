import {supabaseConfig} from '@/lib/config'
import {authIssuer,connectorResource} from '@/modules/integrations/urls'

export function GET() {
  const config=supabaseConfig()
  const resource=connectorResource()
  if (!config || !resource) return new Response('Connector unavailable',{status:503})
  return Response.json({
    resource,
    authorization_servers:[authIssuer(config.url)],
    bearer_methods_supported:['header'],
    scopes_supported:['openid'],
    resource_name:'Jupiter Workspace',
  },{headers:{'Cache-Control':'public, max-age=300'}})
}
