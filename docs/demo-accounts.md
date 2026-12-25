# Local demo accounts

[Create a private fixture cluster](seed-data.md) first. The generated team and platform addresses end in `@portal.example.test`. A profile’s random test password lives only in its private environment file. Source that file locally, never paste it into a ticket, shared log or application environment file. The local gateway checks the password in memory. These accounts are fixtures, with no hosted sign-in or password recovery.

The hosted **Demo workspace** page creates a separate Northstar sample with projects, tasks and time entries. The four fictional teams and example provider charts below appear only in the local preview. To see them, use the owner account and open Command center, Brand Portfolio and Google reports in Demo · Strada Properties. An empty Market Intelligence section is expected.

## Optional local operator

If the isolated realistic database already contains the dedicated local operator and its session, `preview.sh serve` can use a separate `DEMO_PASSWORD` from the checkout’s ignored `.env` for this operator only. Use a unique local password of 8–128 characters, distinct from the generated fixture password. Restart the preview after changing it. The setting does not create an account or grant privileges. The gateway checks the dedicated identity, session and local platform administrator record. Team fixtures continue using the private profile’s random password.

Sign in at [the local preview](http://localhost:3216/login). From Platform administration, select [Demo · Strada Properties](http://localhost:3216/w/3dd34279-7451-4bf9-80fb-04d53061d9f6). This is local test access only. Never copy the local password into hosted settings.

## Team identities

Use `teamW.N@portal.example.test`, replacing W with the team number and N with the staff number. For example, `team1.9@portal.example.test` is the Strada copywriter. The four teams are 1 Strada Properties, 2 B Auto, 3 Sky Insurance and 4 Sky Holding. Each workspace name begins with “Demo ·”.

| N | Staff role | Expected behavior |
| ---: | --- | --- |
| 1 | Owner | Workspace administration and team reports. Cannot confer platform authority. |
| 2 | Admin | Established team administrator. Use as the earlier recipient for notification checks. |
| 3 | Admin | Joined two days ago. Earlier administrators’ personal activity stays private. |
| 4 | Managing director | Leadership review and reports. No personal timer start. |
| 5 | Head | Digital department lead and reviewer of approved logs. Reports to 4. |
| 6 | Manager | Reports to 5. Inspect subordinate views and peer restrictions. |
| 7 | Lead | Reports to 6. Supervises 8, 9 and 10. |
| 8 | Analyst | Assigned campaign tasks, time entries and weekly target. Team 1’s analyst also belongs to team 4. |
| 9 | Member | Campaign editors group, assigned tasks and eligible time tracking. |
| 10 | Member | Arabic display name and explicit Time override denying access. |
| 11 | Viewer | View-only member with no timer start. |
| 12 | Member | Creative reviewers group, no assigned tasks and a muted file topic. |

`platform@portal.example.test` is an independent Super Admin without a team membership. Platform privileges alone must not allow starting personal timers. `pending@portal.example.test` represents a request awaiting approval and has no gateway session. The invitation addresses are separate recipients, with no login sessions. The 48 staff and one platform account have local sessions.

## Browser verification

Use the project checkout with installed dependencies, Node 24, PostgreSQL 17 client tools and PostgREST on PATH. Set `POSTGREST_BIN` to the absolute executable path if needed. The preview builds from a temporary copy of application sources without project environment files. Your normal development server may still point at hosted Supabase. Use a clean Bash session with `cluster` set to the local fixture directory. Keep ports 3216, 54328 and 55472 free. The [preview script](../tests/seed/preview.sh) verifies the fixture identity and socket, builds the portal with a clean environment and serves only on loopback.

```bash
source "$cluster/realistic.env"
bash tests/seed/preview.sh serve
```

Open [the sign-in page](http://localhost:3216/login) and use `team1.1@portal.example.test` and the local `DEMO_PASSWORD` for the owner experience. Use Ctrl+C to stop. Run one mode at a time. To test automatically, install Playwright Chromium and replace `serve` with the mode name. The script writes captures under `$cluster/screens`. For `stress`, source `$cluster/stress.env` first.

| Mode | What it verifies |
|---|---|
| `connections` | Workspace group choices, company settings, client and project charts, social history and Google reports. Use the realistic profile. |
| `compat`, `dashboard` | Google settings and manual entry, then real form login and section date changes |
| `people`, `controls` | Profiles and Time across four workspaces, invitation controls and keyboard focus |
| `groups` | Saves, revocation, archive confirmation and cancellation of an invitation. Runs in a disposable copy of the realistic database and discards that copy on exit. |
| `exports` | Realistic Time export scopes and denial for other teams |
| `stress` | Last pages for task and project selection in the stress profile |
| `probe`, `matrix`, `rtl`, `perf` | Basic navigation, full layout sample, forced direction and timing samples |

The [browser harness](../tests/seed/browser.mjs) obtains a local password session directly, places the session cookie in Chromium and opens the platform and first workspace as the platform user. This path exercises the portal with real PostgreSQL role checks through PostgREST. It bypasses the hosted Auth sign-in UI. Use `matrix` or `perf` in place of `probe` for wider route checks or latency sampling. Move any evidence you want to retain outside the disposable directory before cleanup. The [gateway](../tests/seed/gateway.mjs) binds only to loopback. It implements test session issuance, lookup, logout and REST forwarding, and does not send email, refresh tokens or emulate realtime delivery.

The `dashboard` mode also submits the browser login form using the private owner password. It checks eight leadership sections, the analyst and member views and Mission Control. The `controls` mode tests invitations, a group preview, keyboard focus and twelve Time personas. The `compat` mode verifies that Integrations loads settings and the owner can open manual entry. The `rtl` mode measures layout with an explicit right-to-left document direction. Only use these modes on the disposable fixture.
