# Portal access and notifications implementation plan

## Workspace access and invitations

Hosted inspection on December 7 found one workspace, with 2 projects, 18 tasks, 76 signals, 1 saved report and 16 memberships. The only current Super Admin has a workspace membership. There were no pending invitations or account approvals. A repair backfill has no verified targets.

Direct Super Admin creation inserted a global role without a workspace membership. Shared table policies already recognize active platform administrators. Two other code paths treated membership as mandatory: the invitation verifier required a membership for the inviter, and the notification query only searched member workspaces. Newly authenticated invite recipients also reached the general account-approval gate before redemption, both in the application and in PostgREST. The narrowly scoped redemption and personal notification RPCs now run their own recipient checks before any data is returned. A regular Admin-created account deliberately remains pending until an authorized operator approves it.

- [x] Deny direct Super Admin creation in the account UI and database. Issue one-time, verified-email invitations from Staff management and redeem them into the selected real workspace.
- [x] Let active Super Admins vouch for the account they explicitly invite. Preserve delegated account approval for other invitations and direct staff creation.
- [x] Prefer the existing real workspace at sign-in and keep explicit demo access. Validate matching historical and new rows under authenticated RLS.

## Reporting

- [x] Use the portal's searchable people picker for Reports to. Store and validate the choice for invitation and direct staff creation. Show it on the invitation and staff roster.
- [x] Allow full Staff Admins to edit reporting lines for eligible lower roles. Keep the protected roles, manager eligibility and cycle checks in the database.
- [x] Give saved listening reports a named reviewer under the existing Reports permission and keep review authorization and notifications scoped to the workspace.

## Notifications

- [x] Show the 10 newest unread events in the bell, with a separate exact count. Keep All, Unread and Read in a 25-item paginated history and allow marking items read or unread.
- [x] Reuse existing topic rules, delivery events and the daily 30-day prune. Verify recipient isolation and that the prune only removes events and their read markers.
- [x] Use the portal's Geist body, Oxanium headings and existing surface, line, burnt orange accent and muted text tokens. Keep controls above a left-aligned history list. Use an accent marker for unread state and keep pagination after the list.

## Verification and rollout

The hosted notification job ran successfully on its existing daily schedule. The read-only retention check found no expired events out of 23. The migration retains the job and keeps notification cleanup separate from the portal's activity log.

The scratch database regression covers the old direct-creation route, wrong-email acceptance, invitation replay, cross-workspace denial, manager persistence, historical projects, signals, reports and tasks, assigned review, and notification count, scope, pagination, read state and deletion. The browser smoke test uses fake email delivery. Hosted account onboarding and production rollout remain separate.

- [x] Replay migrations and run authenticated access and notification regressions in a scratch database. Run TypeScript, lint, unit tests, and the production build.
- [ ] Apply the migrations before deploying the corresponding app. Verify the notification cron and exercise invitation delivery with controlled accounts before hosted rollout.
