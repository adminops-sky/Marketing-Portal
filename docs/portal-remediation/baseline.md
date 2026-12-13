# Portal baseline

The implementation starts at `bc727f8abb2821bacded553c585fa673fed69d4d` on `codex/portal-remediation`, with the incoming working tree captured separately. The source checkout was on `main`, with 65 tracked paths changed and 23 untracked paths. The source checkout is preserved. The attached worktree requires sandbox escalation to write, so the verified local commits are prepared in an isolated writable copy.

## Runtime and checks

| Check | Evidence |
|---|---|
| Framework and package manager | npm lockfile, Next 16.4.6, React 19.3.1, Supabase JS 2.119.2 and SSR 0.12.7 |
| Node | Package engine 24.x, available shell used Node 26.13.1 for this baseline |
| `npm run lint` | Exit 0 |
| `npm run typecheck` | Exit 0 |
| Node runner across all original `*.test.ts` and `*.test.mjs` | 36 passed |
| `NEXT_TELEMETRY_DISABLED=1 npm run build` | Exit 0, Next compiled with webpack |
| Existing browser suite | No npm E2E script or repository browser test runner was present |
| Hosted database | Repository environment host matched connected `jupiterdashboard`; local working-tree and hosted migration ID sets match 127/127 |
| Hosted schema | 69 app tables, 67 public/private/storage policies, every public table had RLS, zero anonymous-callable public definer functions, zero public app views, 22 Data API table grants, zero public buckets and zero unvalidated app constraints |
| Hosted advisors | Security surfaced 33 policy-free RLS entries, 79 authenticated definer-function warnings and a leaked-password-protection warning. Performance surfaced 11 unindexed FKs, 23 unused indexes and one overlapping permissive tasks policy. Health returned no findings. |
| Native SQL fixture runtime | PostgreSQL 17 `initdb` fails with a host shared-memory allocation error in both normal and escalated shells. PGlite fallback is under test. |
| Integrations and production data | Read-only metadata used. No Supabase settings, automated email, real identities or production fixture writes. |

## Route, role and action inventory

| Surface | Canonical owner | Viewer scope | Write authority to verify |
|---|---|---|---|
| Login, register, join, staff invitation, confirmation, recovery | `app/auth`, `app/login`, `app/register`, `app/join`, `lib/supabase.ts`, `lib/invite-continuation.ts` | Public entry with session-bound private continuation | Setup, recovery and acceptance verify identity and invite |
| Approval and workspace entry | `app/pending-approval`, `app/platform/approval-actions.ts`, `modules/administration`, `modules/workspace/session.ts` | Own pending state or approved eligible workspace list | Authorized approver, independent membership scope |
| Platform users, audit and account controls | `app/platform/{users,logs}`, `app/settings/account`, `modules/administration` | Platform administrator or scoped workspace administrator, depending on action | Target role and authorization checked in RPCs |
| Portal shell, dashboard, Member progress and Task analytics | `app/w/[workspace]/(portal)`, `modules/workspace/{navigation,overview,command-center-data,mission-control-data}` | Current authenticated workspace, feature and reporting scope | Operational actions use their domain API and database guard |
| Staff, Team, role editor and profiles | `modules/workspace/{staff-view,staff-actions,staff-manager-options,team-view,profile-view}`, `modules/administration` | Staff management requires elevated capability; ordinary directory is scoped | Role, department, report hierarchy, target and workspace |
| Projects, clients, campaign, tasks and time | `modules/workspace/{work-views,operations-view,task-workspace,time-view,time-actions}` | Authorized projects/features, task/person and current reporting scope | Domain-specific actions and RLS/RPC safeguards; viewers are read-only |
| Listening, social, AI, Google and Meta | `modules/{listening,google,meta,integrations}` and corresponding route handlers | Workspace and explicit integration/provider entitlement | Current workspace capability, worker secret or provider grant |
| Inbox and settings | `app/notifications`, `app/api/notifications`, `modules/notifications` | Authenticated notification scope | Personal read-through/preferences and domain-event producers |
| Exports, media, internal workers and MCP | `app/w/[workspace]/{reports,assets}`, `app/api/{me,workspace-avatar,internal,mcp}` | Current report/file authorization or scoped MCP grant; worker endpoints use a separate secret | Per-method, scope, grant and size controls require case-by-case review |
| Website catalog | `/api/website/catalog` has no tracked route, reference, or build entry | No local consumer discovered | T13 must check historical/deployed evidence before treating this as a portal feature |
| Global search | No shared entity lookup found in starting route tree | T12-B will use the canonical feature registry and user-scoped data | Search is read-only; opening a result requires normal route/record authorization |

```mermaid
flowchart TD
  Browser --> Proxy
  Proxy --> Session[Supabase SSR and verified session]
  Session --> Account[Approval and workspace context]
  Account --> Routes[Pages, server actions and route handlers]
  Routes --> UserDb[User-scoped Supabase Data API]
  UserDb --> RLS[Table RLS and scoped RPCs]
  Routes --> Adapters[Server-only integration adapters]
  Workers --> Adapters
  Adapters --> Providers[External providers]
```

Migration version parity does not prove identical function bodies, tested recovery, or compatibility. Browser tests and transaction fixtures are evaluated under their individual tasks. Native Supabase Auth, SMTP, Google Cloud and Web Push require separate safe environments or provider authorization.

The local PostgreSQL WASM runner replayed all 127 migrations using a minimal synthetic Supabase Auth/Vault schema and ran nine repository transaction fixtures. This covers app SQL and simulated user-role RLS. It does not validate GoTrue, managed extensions, recovery or live configuration. Four self-contained SQL fixtures are still pending.
