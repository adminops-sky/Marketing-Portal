# Security audit

| Severity | Finding | Disposition |
|---|---|---|
| High | Legacy Team directory exposed contacts beyond the reporting group. | Local migration and authenticated-role tests cover directory, direct member rows, profile contacts and avatars. Hosted rollout is deferred. |
| High | Approval lookup treated suspended accounts as approved, and the legacy approval endpoint did not require a workspace assignment. | Local SQL checks current Auth status, workspace assignment and invite eligibility. The legacy endpoint now permits only one unambiguous workspace. |
| High | Public staff setup resend could schedule mail without administrative authorization. | Removed public action in the new app. Scope, role, workspace and invitation version are checked before administrative sends. The previously deployed app must be cut over before retiring its service-only recovery RPC. |
| Medium | Reissuing an expired invitation could compete with a current version. | Rotation now checks for another active invitation under the workspace lock. |
| Medium | Role-based inbox history could expose older notifications to new members. | Local recipient snapshots and legacy join-date guards. Read changes use the same visibility check. Platform reviewers use the existing review authorization. |
| Medium | Callback redirects used request host, and a global header overrode route referrer protection. | Configured-origin redirects, strict-origin pages, no-referrer OAuth callbacks, and a forged-header regression. |
| Medium | Dependency advisory check is unverified. | Automatic approval review blocked submission to npm. User requested keeping dependency metadata local. Lockfile integrity and registry origin were checked locally. |
| Medium | Hosted advisor warnings remain. | Baseline advisory results include authenticated definer execution, leaked-password protection and an overlapping task policy. No claim that all warnings are remediated. |
| Open | Native concurrency tests, hosted Auth/SMTP, production role matrix, hosted-versus-file function body drift and recovery readiness. | Required before remote migration or an unconditional release. Synthetic PostgreSQL and browser results cover only their recorded scopes. |

The hosted catalog identified 127 migrations, every public table had RLS, and no public security-definer function was executable by anonymous users at baseline. Source checks found no recognized private-key or Supabase secret patterns in the changed app source. Read-only inspection used project metadata and aggregate catalog data. No live identity, email, integration credential or provider payload was used as a test fixture.

## V5 delivery review

| Boundary | Verification |
|---|---|
| Realtime | Publication carries viewer and wakeup timestamp only. SQL denies cross-viewer reads, invalid sessions and browser writes. The feed enforces resource authorization after each wakeup. |
| Optional channels | Private outbox and subscriptions are service-only. SQL tests cover disabled channels, stale leases, removed subscriptions and removed workspace access. Device mutations require a canonical Origin and verified matching account/session. |
| Outbound push and email | Push accepts approved HTTPS provider hosts and rejects redirects, alternate ports and embedded credentials. The VAPID private scalar stays on the server. Email goes to the current confirmed address through the configured provider with a stable idempotency key and generic content. |
| Invitation links | AES-GCM ciphertext uses the invitation digest as authenticated data. Stale versions, expired links and invalid issuer authority are discarded. Provider errors are reduced to categories. Supabase Auth does not expose a caller-supplied idempotency key, so a mail-provider timeout can leave acceptance ambiguous and a retry can produce a second message. |
| Release controls | Hosted read-only review found the existing RLS-without-policy advisory, authenticated security-definer advisory and leaked-password protection warning. Runtime dependency metadata stayed local. Hosted recovery and concurrent native PostgreSQL verification remain open. |

## T17–T20 follow-up

- Workspace removal uses the current administrator identity and the existing database ownership lock. The platform directory distinguishes workspace membership from global account deletion and Super Admin rights. Tests preserved audit attribution, other workspace memberships and custom-role dependency guards.
- User Logs returns the same authorized email and workspace projection with date filters and keyset paging. Direct scope checks still guard the legacy and current RPCs. Hide, restore and clear create an audit event and leave underlying events intact.
- Tasks aggregates only rows visible through both task and time-entry RLS. Display preferences stay in the view URL, and CSV keeps canonical seconds. Dashboard range requests reauthorize the active workspace and account for every call.
- Hosted inspection found that the existing removal and log-reader RPCs are present, while the task-duration migration’s prerequisite `private.time_duration_window(text)` is absent. No remote migration was applied. Recovery and native PostgreSQL concurrency remain open.

The Task analytics duration RPC retains the existing manager role, reporting roster, time-feature and Cairo-period authorization checks. Eligible task seconds are grouped before thresholds, counts and pagination. The personal Listening range uses invoker rights under signal RLS. Legacy invitation email requires a successful authorized issuance, an active link check, and the administrator’s explicit email selection.
