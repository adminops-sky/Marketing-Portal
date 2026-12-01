# Jupiter architecture

## Product requirements and release order

The platform combines listening, work management, time management, campaigns and reports in a workspace. Build a complete signal-to-task-to-time path first. Deliver campaigns and immutable metrics alongside that foundation. Add collaborative approvals, licensed ingestion and provider-specific coverage, then intelligence and automation. Preserve the source evidence reference when a signal becomes work. The [Jupiter audit](../jupiter-social-listening.md) remains the provider and behavioral reference.

## Approaches

A modular Next.js app plus Supabase keeps authorization and reporting semantics close to the business workflows. Splitting the domains into services early would add deployment and tenant-scoping complexity. Building only an interaction prototype would leave membership, evidence and timer reliability unproven. The modular monolith in the brief is the chosen approach. Use one durable job mechanism backed by PostgreSQL, with bounded workers and leases. Separate adapters by data rights and credentials.

## Data relationships

```mermaid
erDiagram
  ORGANIZATIONS ||--o{ ORGANIZATION_MEMBERS : includes
  ORGANIZATIONS ||--o{ WORKSPACES : owns
  WORKSPACES ||--o{ WORKSPACE_MEMBERS : includes
  WORKSPACES ||--o{ PROJECTS : scopes
  PROJECTS ||--o{ CAMPAIGNS : contains
  PROJECTS ||--o{ SOURCES : configures
  SOURCES ||--o{ SIGNALS : yields
  SOURCES ||--o{ SYNC_RUNS : tracks
  SIGNALS o|--o{ TASKS : supports
  PROJECTS ||--o{ TASKS : contains
  TASKS o|--o{ TIME_ENTRIES : tracks
  WORKSPACES ||--o{ REPORTS : freezes
```

Each business object has a workspace key. Composite references enforce project/source/task pairing. Publication time and observation time are distinct. One partial unique index enforces one active or paused timer per user. Report snapshots freeze their time window and computation version. Provider keys stay server-side.

## Permission matrix

| Role | Workspace data | Configure work and campaigns | Configure listening | Manage integrations | Time |
|---|---|---|---|---|---|
| Owner, admin | Read | Yes | Yes | Yes | Own entries |
| Manager | Read | Yes | Yes | By admin | Own entries |
| Lead | Read | Manage work | Review only | By admin | Own entries |
| Member | Read | Move own assigned tasks | Read | By admin | Own entries |
| Analyst | Read | Read | Review and define sources | By admin | Own entries |
| Viewer | Read | Read | Read | By admin | Read own entries |

Task views use workspace roles and department membership. Owners and admins can manage assignments across the workspace. The managing director can track all departments and assign and review department heads. Heads manage their department's managers, leads, analysts and members. Managers can manage leads, analysts and members in their department. Leads can manage analysts and members in their department. Members and analysts open their own assigned work. Viewers have read access to tasks.

Reviewers can approve a task with a star rating or send it back with feedback. Ratings and progress are tied to assigned work. Fortnight review covers time entries from the start of the previous Cairo workweek through today, with a shortcut back to the regular time log. Exports and background workers check current entitlement.

## Provider capability matrix

| Provider | Eligible acquisition | Constraint |
|---|---|---|
| ScrapeCreators | Selected public references with documented rights and a workspace-approved credit budget. HTTP server adapter is the application integration. The supplier MCP is an optional interactive tool. | Verify platform endpoint, supported identifiers, credit and coverage. Block disallowed or unreviewed sources. |
| Official Facebook Graph | Granted Pages and separately approved Page public access where eligible. | Groups API has retired. Reading an arbitrary Page URL does not establish rights. |
| Official Instagram API | Scoped professional account with approved login configuration. | Linked-Page requirements vary by login type. Private insights and arbitrary comment history require specific eligibility. |
| Claude | Optional analysis adapter using bounded inputs, structured output and evidence linkage. | Analysis cannot authorize writes or spend. Human corrections are separate observations. |

See the [audit provider matrix](../jupiter-social-listening.md#5-meta-integration-analysis) for specific Meta permissions, endpoints and limits. [ScrapeCreators MCP](https://docs.scrapecreators.com/integrations/mcp/) · [Supabase SSR](https://supabase.com/docs/guides/auth/server-side/creating-a-client)
