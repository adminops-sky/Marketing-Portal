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
