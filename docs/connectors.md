# Connect Marketing Portal to ChatGPT, Claude and Codex

Marketing Portal exposes a Streamable HTTP MCP endpoint at `/api/mcp` and protected resource discovery at `/.well-known/oauth-protected-resource/api/mcp`. **Read only** gives an agent project names, overview counts, and recent topic totals for the approved workspace.

Workspace Owners and Admins with Full access can choose **Manage workspace** during consent or select **Allow management** for an existing client under **Integrations → Ask your agent**. Manager tools respect the account’s current feature access and the workspace’s normal review and deletion rules.

- Use `list_workspace_records` to read project, task, campaign, source, signal, or assignee records. Pass a record ID to inspect a specific result.
- Sources, signals and topic totals cover only the clients that the person can open. A new source needs a project with a client.
- Create or edit projects, tasks, campaigns, and listening sources. Move and review tasks, start or finish campaigns, and review or dismiss listening evidence. A task needs a project only when it names a campaign or a signal.
- The lead, deal, comments and files of a task are not available to agents. Deleting a task also deletes its comments and files.
- List or save competitor classifications by name and description. Competitor Watch and its AI classifier use the same definitions. The built-in **Service** category covers offerings a company already provides.

For example, ask your agent to add **Warranty coverage** with the description “Use for posts explaining existing vehicle warranty eligibility, covered repairs, or claim terms.” Use **Switch to read only** to remove management access while keeping the connection.

**Ask your agent** lists only the agents that you connected yourself. To stop the agents of somebody else, block **Integrations** for that person under **Staff management → More actions → Role and access**, or for a whole role under **Workspace roles**. This works at once and also prevents new connections. An Admin can always view every section, so for an Admin a block ends management and leaves reading. Removing a person from the workspace deletes their connections.

## Enable at deployment

1. Set `APP_URL` on the deployment to the canonical public HTTPS origin, without a path. On Vercel Production, MCP uses the project's production domain when `APP_URL` is missing or invalid for a hosted connector. Keep the Supabase URL and publishable key set to the same hosted project. [Vercel system environment variables](https://vercel.com/docs/environment-variables/system-environment-variables)
2. In the Supabase project, update **Authentication → URL Configuration**. Set the Site URL to that HTTPS origin and allow the exact `/auth/callback` URL for email confirmation. Enable **Authentication → OAuth Server** and set the authorization path to `/oauth/consent`. Use dynamic client registration for clients configured to register, or create individual confidential/public clients and use their exact published callback URLs. Keep PKCE enabled. [Supabase OAuth server setup](https://supabase.com/docs/guides/auth/oauth-server/getting-started) · [Supabase MCP authentication](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication) Enable the custom access token hook under **Authentication → Hooks** with `public.jupiter_mcp_access_token_hook`. Without it the token does not name the connector, and production answers every request with 401.
3. Verify the discovery document points to the same public MCP URL and Supabase Auth issuer. An unauthenticated POST to `/api/mcp` should return HTTP 401 with a Bearer resource metadata challenge. Approve a test workspace in the consent page, list tools, and verify access stops after revoking the grant in **Integrations**. Then connect the same client again and check that the consent page returns.

## Add the endpoint to each client

- **ChatGPT**. Add the public `/api/mcp` endpoint as a custom app in the workspace’s supported MCP developer interface. Use OAuth and select the workspace in Marketing Portal. Custom apps depend on plan and workspace permissions. [OpenAI authentication](https://developers.openai.com/plugins/build/auth)
- **Claude**. Add it under Customize → Connectors as a remote custom connector. Select the OAuth registration option matching your Supabase configuration and approve access. [Claude custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
- **Codex**. Set the URL in the local MCP config and then run `codex mcp login marketing_portal`. OAuth will open Marketing Portal’s sign-in and consent page. [Codex MCP configuration](https://developers.openai.com/codex/mcp)

```toml
[mcp_servers.marketing_portal]
url = "https://your-portal-domain.example/api/mcp"
```

The dashboard grant expires after 90 days and can be revoked immediately. Revocation removes Marketing Portal's workspace access even if the client retains an access token. When a client has no workspace left, the portal also ends its consent in Supabase. Connecting the same client again then opens the consent page, where the person chooses the workspace. A client that still has a workspace goes straight on and keeps it. To give it another one, revoke the first and connect again. The consent page offers only workspaces that the person is a member of, also to a Super Admin. Server-side token verification checks the Supabase issuer, connector audience, and OAuth client identity. The database checks the same identity against current workspace membership, grant expiry, and exact resource URL.

Use `https://marketing-portal-brown.vercel.app/api/mcp` for this portal. Set the Supabase Auth Site URL to `https://marketing-portal-brown.vercel.app` so its `/oauth/consent` authorization path opens on that host. Reconnect clients that were registered with a protected preview alias. Verify that discovery returns the production resource and that an unauthenticated request returns the OAuth challenge. [Supabase MCP authentication](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication)

A localhost URL is available during local development. The remote ChatGPT and Claude connectors need a publicly reachable HTTPS deployment. If an existing connector was authorized with a localhost URL, revoke that grant in **Integrations → Ask your agent** before reconnecting it with the public endpoint. Verify OAuth for the actual domain and client before promoting it.

## Deployment check

After connecting a client, ask it to list its available Marketing Portal workspaces and summarize an approved workspace. Review the grant under **Integrations → Ask your agent**.

For a count comparison, use an approved test workspace and compare `get_workspace_overview` with the same workspace and feature scope. Its open-task count excludes `done` and `cancelled`. Its listening counts use collected records and pending review status, without the posts of competitors, like the pages. Command Center tiles use the manager's reporting scope and the selected date where applicable. Open and late tasks also include the people of a CRM team that the manager leads. Check membership revocation separately. The [verification record](dashboard-validation.md#integration-checks) records the fixture and hosted results.
