# Phase 08 verification gaps

The [regression matrix](phase-08-regression.csv) retains the source scenarios, expected results and workspace interpretations. R77–R82 replace client boundaries with company workspaces. P08 rows add pilot checks. **Passed locally** refers to the mapped synthetic assertions. Partial coverage leaves the last column open. No row implies live provider validation.

| Coverage | Meaning |
| --- | --- |
| covered | Local assertions address the stated behavior. |
| partial | The final column identifies a remaining check or a limitation of the fixture. |
| blocked | A direct check needs a fixture, capability or external approval. Evidence can point to the relevant implementation. |
| excluded | The final column explains why the case is outside this local exercise. |

## 01-CRM-Plan.md

- The proposed default for portal administrators differs from the adopted [Phase 03 decision](phase-03.md#administration). Approved workspace Admins and Super Admins have CRM access within their permitted workspaces. Use ordinary members for the no-grant cases. A standalone CRM Admin role still needs separate customer permissions.

## 08-Verification-and-pilot.md

- **Scale · R48, R72, P08-16.** The [benchmark](phase-08-performance.md) exercises the actual paginated RPC. The calendar, customer directory, pipeline and assistant still load full collections. Verify their latency before large imports.
- **Recovery · R73, R122, P08-15.** The [upgrade rehearsal](../../tests/phase08/run.sh) compares selected local records. The previous portal build still needs a login, task and time-entry comparison against the upgraded schema. Verify recovery of the intended environment before remote migration.
- **Concurrency and access · R13, R30, R34, R77, R81, R82, R90.** Repeat webhook delivery, duplicate decisions and round robin with overlapping sessions. The [two-session claim](../../tests/phase08/loser.sql) covers a different transaction. Switch workspaces with a pending request and compare visible rows, counts, downloads and rejected foreign links.
- **Pilot reconciliation · P08-13, P08-14, P08-17.** The [112-inquiry fixture](../../tests/crm-overlap.sql) replays both batches and a matching webhook. It retains the original campaign on all 100 historical inquiries and produces no historical alerts. The file and simulated API tests check the same mapped input and a fresh batch retry. Compare ownership and unresolved rows with an authorized export before bulk intake.
- **External dependencies · R75, R116, P08-19.** Local fixtures cannot establish provider permissions, historical export availability, authorized staff delivery or model quality. Keep external sends, scheduling and paid processing disabled during rehearsal. Review one approved workspace and channel before expansion. R76 excludes deployment, push and remote CI from this local exercise.

## Regression.csv

- **Legacy surfaces · R49, R50, R68, R115, R119.** The current CRM lacks persisted shared filters. [Lead recovery](../../tests/crm-recycle.sql) now covers R65. Attachment downloads, knowledge retrieval and credit decisions are outside this verification scope.
- **AI · R104, R111, R113, R120.** The [assistant SQL fixture](../../tests/crm-ai.sql) rejects stale completions. Instrument the mock provider to count further calls after revocation, timeout and shutdown. Revoke access from the same reviewer before confirmation.
