# Seed verification · 16 December 2026

Run [the local setup](seed-data.md), then source the generated environment file for the selected profile. Repeat the seed command for the same cluster and compare the last field. The validator opens a read-only transaction. The legacy and authority fixtures make transaction-local changes and roll them back. The race runner creates, isolates and discards its own database. Stop PostgREST before cloning its template.

```sh
psql -X -v ON_ERROR_STOP=1 -f tests/seed/validate.sql
# These three tests expect the realistic profile
psql -X -v ON_ERROR_STOP=1 -f tests/seed/legacy.sql
psql -X -v ON_ERROR_STOP=1 -f tests/seed/permissions.sql
node tests/seed/concurrency.mjs
```

| Profile | Accounts | Projects | Campaigns | Tasks | Entries | Invitations | Reviews | PDF records | Personal recipients | Audit events | Approved seconds |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Minimal | 8 | 8 | 8 | 32 | 64 | 8 | 8 | 4 | 1,064 | 257 | 70,800 |
| Realistic | 24 | 48 | 40 | 320 | 1,600 | 24 | 40 | 60 | 6,360 | 1,225 | 2,313,600 |
| Stress | 120 | 420 | 200 | 1,600 | 8,000 | 120 | 200 | 300 | 32,108 | 5,225 | 11,522,400 |

Accounts in this table are clients. Each profile also has 50 auth identities, 49 memberships, four workspaces, eight group assignments, 16 current weekly targets and 24 supervisor links. All profiles passed the row, time, scope and sum checks twice. The checks detected no overlapping entries or invalid review chronology. Four teams have 12 social mappings and 12 Google mappings in total. The realistic run counted 300 social snapshots, 360 daily Google metrics and 360 detail rows. No feature activation credentials exist.

| Profile | Deterministic inventory digest on both runs |
|---|---|
| Minimal | `c9a23ee8912439bbf253ee8b1e593d36` |
| Realistic | `dbaa76de5bddf6ac207876b70b529975` |
| Stress | `8a0176a1cbdeb8cba00ebcf8ec5f0227` |

The digest compares sorted business identifiers listed in [validate.sql](../tests/seed/validate.sql). Timestamps are relative to the Cairo calendar. Sequence-generated event IDs and derived timestamps are outside the digest. Validation also rejects listening sources, sync runs, signals, source checkpoints, linked signal IDs and listening reports. The generator never deletes existing rows. The fixture refuses initial population of a database with auth users or workspaces.

The initial client group had a literal demo code. That passed the SQL text constraint and failed the portal's UUID parser with HTTP 200 and an error heading. The corrected fixture uses a deterministic UUID and checks it at validation time. Review [native results](refactor/native-followup.md) and [browser results](refactor/followup-verification.md).

The final runner verified 4, 60 and 300 generated PDF payloads byte for byte. All 60 realistic revisions parsed as one page with pdfinfo. They are private local specimens. Cloudinary downloads need the external storage service. [Dashboard reconciliation](../tests/seed/dashboard.sql) checked three recent windows on each profile. The [workflow query](seed-workflows.md) returned eight tasks, 36 approved entries and 58,200 approved seconds for the first realistic campaign, exactly equal to the private review.

The final read-only check joined every approved time entry in all three profiles to its task, campaign summary, the reviewer's recipient for that submission and the assignee's staff audit record in the same workspace. All three passed. In the realistic profile each of the 1,400 approved entries had a reviewer recipient. The membership record documents staff enrollment. The portal has no report-publication audit event for these private summaries. See tests/seed/validate.sql and the local handoff-validation.log.
