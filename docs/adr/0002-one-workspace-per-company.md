# One workspace per company, with its clients inside it

Each company gets its own workspace, and the clients that company works for sit inside it. We considered one agency workspace that lists every client, but leads, roles and settings must stay separate for each company, and the workspace is already the line that every access rule checks.

## Consequences

- A lead, campaign, project or task can name a client. The client stays empty in a workspace that only sells for itself.
- Access to a lead depends on role and team, never on the client.
- Only a Super Admin can open leads in every workspace. Everyone else needs a role in that workspace.
