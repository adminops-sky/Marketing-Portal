# Local operational data

Use these fictional records for development and verification on a disposable machine. No provider data or real operational records were supplied. The process creates its own local PostgreSQL cluster. It accepts no database URL, remote project reference or existing target for initialization.

## Create and repeat

Use Node 24, Bash, PostgreSQL 17 binaries and extensions (including pgcrypto and pg_trgm), and OpenSSL. Run as an ordinary user in the repository root. Ensure your PostgreSQL 17 binaries are first on PATH. A free native shared memory slot is required. If initdb cannot start, keep any other clusters and system resources intact.

```sh
cluster=$(bash tests/seed/local.sh create realistic)
printf 'Private test directory %s\n' "$cluster"
. "$cluster/realistic.env"
psql -X -v ON_ERROR_STOP=1 -f tests/seed/validate.sql

# A second run checks the same manifest and repeats validation.
bash tests/seed/local.sh seed "$cluster" realistic
bash tests/seed/local.sh seed "$cluster" minimal
bash tests/seed/local.sh seed "$cluster" stress
```

Keep the directory path until cleanup. Each profile has an independent database and a private environment file. Source the corresponding file to switch profiles. Restart the local gateway when switching. Each profile is initialized once, so repeat runs preserve any local edits and validation detects changes to covered invariants. For a new run after migration changes or a new calendar anchor, create a fresh cluster.

[The runner](../tests/seed/local.sh) creates a private directory under the system temporary directory, disables TCP, sets a private socket and creates only test roles. Local trust authentication relies on the directory being private. The bootstrap supplies test Auth and Vault tables. All migration files are applied to the fresh baseline in filename order, one transaction per file. Each profile is cloned from that empty migrated baseline. The PostgreSQL data directory, server system identifier and profile must match the manifest. The seed takes a transaction lock and rejects a first run with existing users or workspaces.

## Fixture inventory

| Profile | Clients | Projects | Campaigns | Tasks | Entries | Invitations | Reviews | Asset records |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| minimal | 8 | 8 | 8 | 40 | 64 | 8 | 8 | 4 |
| realistic | 24 | 48 | 40 | 344 | 1,600 | 24 | 40 | 60 |
| stress | 120 | 420 | 200 | 1,720 | 8,000 | 120 | 200 | 300 |

These totals include one direct task per client. A project task cannot also target a client. Repeat the seed command once for an older profile to add the direct assignments. The manifest records that update so subsequent runs preserve edits. Use the [local sign-in guide](demo-accounts.md) to preview the data.

All profiles include four teams, 50 Auth identities, 49 memberships, 24 supervisor assignments, 16 weekly targets, eight group assignments and 12 mappings each for company-owned social and Google. Dates are relative to Cairo midnight. Core IDs derive from the stable fixture namespace, workspace and item ordinal. The validator prints an ordered ID fingerprint. Event timestamps and database-generated metadata may differ on a fresh run.

The private fixture schema links projects to clients, reconciles approved entry seconds by campaign in `demo.reviews` and associates asset metadata with a local demo brief. The setup script writes a 1,024-byte PDF for every revision under the cluster’s profile-specific assets directory. No external storage upload occurs. The application’s listening report table remains empty. Social-listening sources, ingestion runs, Signals, competitor and watch intelligence, crisis records, topic or sentiment analysis and listening-derived reports are excluded. Existing listening tests keep their own isolated fixtures.

Company-owned accounts and Google mappings use marked demo data with no sync credentials. Dashboard history and error states illustrate the provider contracts. No real business conclusions should be drawn. Delivery preferences are off and the failed invitation examples have no usable links. Do not start external workers against these fixtures.

## Cleanup

Stop the app, gateway and any test runners first. Confirm the path is the one printed at creation. This discards **all profiles in that temporary cluster** and its local password files.

```sh
bash tests/seed/local.sh cleanup "$cluster"
unset DEMO_PASSWORD PGHOST PGPORT PGUSER PGDATABASE cluster
```

Cleanup requires the original private directory, running socket, matching server identity and matching manifests for all profile databases. Unexpected databases block deletion. Keep unrelated files and databases outside the fixture directory. There is no hosted cleanup command.

See [accounts and browser setup](demo-accounts.md), [workflows](seed-workflows.md), [validation](seed-validation.md) and [native database tests](refactor/native-followup.md).
