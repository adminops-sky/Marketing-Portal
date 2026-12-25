# Architecture and compatibility decisions

## Access and identity

Resolve the signed-in account and approval before workspace reads. Keep the request-local React cache and parallel independent reads. The membership row describes the assigned role. The independent platform RPC controls Super Admin status. The owner alias is limited to existing workspace policy evaluation. Keep the Super Admin label in the shell and profile. Authorize platform operations separately. Navigation uses the feature set, guards use the effective section level and the database checks scope and relationships again. See the [route matrix](route-role-matrix.md).

The membership column and per-section RPC predate migration 130. Missing columns or unusable levels on allowed rows now route to the database-update screen. An absent feature stays unavailable. Errors never imply full permission. Keep optional display-name, role-label, entry, legacy invitation and report fallbacks while the deferred migrations remain outstanding. No permission comes from profile metadata. The application overlay now requires the RPC level. The [catalog checks](database-evidence.md) validate declared columns and RPC argument names. They do not establish full return-type or deployed-schema parity.

## Transactions and integration boundaries

Keep transactional mutations in scoped RPCs. Do not change role labels, reporting relationships, approval, quota, timer or invitation policies. The worker distinguishes a job cancelled before dispatch from an unknown charge after dispatch. Settlement retries reuse the same claim and never repeat the supplier request. Preserve terminal states and redact evidence from logs. See [worker and integration evidence](integration-evidence.md).

## Migration and recovery

This change adds no production SQL. The ordered migrations and existing generated file stay intact. A clean local replay and synthetic upgrade exercise separate scenarios. Before a future rollout, verify a restorable backup, compare the ledger and generated types against a disposable Supabase instance and rehearse the previous and candidate clients. Historical evidence about the hosted database is not a current rollout approval. Retain backward-compatible RPCs until all callers migrate. Recover by reverting application changes on a reviewed branch and repairing schema issues forward. Never erase audit rows or reset a shared database.

## Route and data ownership

Keep the existing workspace dispatcher. Render report snapshots from their own server module. Read workspace-bound projects, sources, reports and task options through the same range logic. Sort by the existing business field and a stable ID. Request one more row than is displayed to decide whether the next page exists. A stale range falls back to page one once. Other errors propagate. An explicit project detail or source selection stays scoped to the selected workspace. Loading a directory never expands write permission. Keep required totals on task, signal, campaign and staff pages.

Graphify at `b5461125` links the shared pager to listening, campaigns, staff, task analytics, task time, time logs and work views. The existing total and size contract stays available alongside the new next-page flag. ChartContainer connects listening activity, Google trends, command center, task status and member progress. The responsive rule is limited to charts using that slot. Existing feature access flows from `authenticated` through `requireWorkspace` to the layout, dispatch, read models and action-specific guards. The worker call chain and database checks are documented separately. Graph links apply to the indexed revision. The new files and changed signatures were checked against the working tree.

Rollback the range readers with their dispatcher, report module, pager and time view. Revert theme and layout rules with their corresponding UI changes. Keep the schema guard when isolating a UI issue. If an environment lacks the required access contracts, upgrade that environment through a reviewed migration process or keep affected workspaces unavailable.
