# Architecture review of the local changes

16 December 2026 · [Requirement ledger](requirements-matrix.md) · [Prior decisions](architecture-decisions.md) · [Reporting and access](access-followup.md) · [Native evidence](native-followup.md)

## Graph provenance

Graphify graph_stats for `adminops-sky/Marketing-Portal` returned `b5461125e3804eb53b034290ca03d8d41a0aa6c4`, matching both HEAD and the local origin/main reference. The promoted graph contains 3,413 nodes, 8,419 edges and 252 communities. Graphify provided no mechanism to promote uncommitted edits. The local check below parses the working files, including new untracked modules. The two tools count different entities.

Graphify strict callers at that SHA found 42 for `requireWorkspace`, 44 for `requireWorkspaceFeature`, 7 for `canOpenWorkspaceView`, 24 for `authenticated` and 11 for `hasPlatformAccess`. These include workspace dispatch, navigation, provider callbacks, connector consent, platform administration and search. The same query returned no callers for `changeDashboardRange`. Direct inspection found its import and invocation in [dashboard-range-slot.tsx](../../modules/workspace/dashboard-range-slot.tsx). Relying on recorded call edges alone would have missed this cycle.

## Dependency measurements

| Snapshot | Production source files | Local dependency pairs | Client entries | Directly imported by test sources | Cyclic groups | Reachable server-only markers from client |
|---|---:|---:|---:|---:|---:|---:|
| HEAD | 299 | 1,186 | 74 | 21 | 1 | 0 |
| Original 52-path staged implementation | 300 | 1,200 | 74 | 25 | 1 | 0 |
| Follow-up before dashboard extraction | 315 | 1,257 | 76 | 25 | 1 | 0 |
| Follow-up after extraction and provider fixtures | 318 | 1,270 | 77 | 30 | 0 | 0 |
| Resumed working tree with scoped selectors | 320 | 1,282 | 78 | 30 | 0 | 0 |

These are snapshots while implementation proceeded. The additional files include parallel feature changes. All 330 JS and TS files inspected in the baseline comparison copy matched Git's HEAD blobs. Run `node tests/architecture.mjs` from the repository root to inspect the current tree. To compare the temporary reference copies while available, use the following command.

```sh
node tests/architecture.mjs /private/tmp/mp-b546-1215/restore-check /private/tmp/portal-final-b546
```

[The check](../../tests/architecture.mjs) parses imports, re-exports and literal dynamic imports under app, components, hooks, lib, modules, supabase/functions and proxy.ts. It skips explicit type-only edges and non-code styles, JSON and SVG. It deduplicates caller and target pairs and groups mutually reachable files. Client traversal stops at explicit server actions. It fails for unresolved local imports, cycles or client reachability of a module marked server-only in the current tree. Both reference trees may contain prior failures. The direct-test metric counts production modules imported by tests or test helpers. It cannot measure executed statements, route coverage, SQL call relationships, computed imports, exposure of unmarked server code or private data passed to client props.

## Dashboard dependency removed

The server action rendered one dashboard section by importing the same modules that assembled the full page. Each page included the range region, which rendered the client slot, which called the action. That closed a five-file loop. The loop was present at HEAD. The graph established architectural coupling. It did not demonstrate a production rendering failure.

```text
Before
overview and manager-overview → range region → client slot → server action
       ↑                                                         │
       └─────────────────────────────────────────────────────────┘

After
overview → range region → client slot → server action
    │                                        │
    └──→ personal-section, manager-overview ←─┘
```

[Overview](../../modules/workspace/overview.tsx) now owns both page layouts, the supervisor display and the request-local maps of pending reads. The [management](../../modules/workspace/manager-overview.tsx) and [personal](../../modules/workspace/personal-section.tsx) modules each supply their section selection and renderer. [Operations](../../modules/workspace/operations-view.tsx) reuses the personal renderer. [The action](../../modules/workspace/dashboard-section-action.tsx) still checks workspace, viewer, role, visible sections and period before rendering. This preserves the authorization seam and moves layout changes to one place. Recombining the renderer and page would restore the cycle. No new data layer, global memoization, permission grant or alternate request path was added.

The graph check, TypeScript and targeted ESLint with zero warnings passed. The five cases in `tests/dashboard-range.test.ts` and `modules/workspace/dashboard-counts.test.ts` passed. The renderer itself requires the browser checks for independent ranges, retry, stale selections and personal Listening in `tests/browser/portal-v5-regression.mjs`. Check the [final verification](followup-verification.md) for the exact build tested. To reverse only this extraction, restore the two page wrappers and original section imports together, preserving the supervisor and time changes.

## Access and remaining complexity

- Keep workspace identity and effective policy distinct. The application session resolves current membership, platform authority and section levels independently. Missing authorization contracts trigger the upgrade path. The direct SQL checks for time and group access cover denial, role ceilings, stale group revisions, invitation redemption and assignment changes. A successful navigation test cannot establish write authority. Revocation during an in-flight timer start was separately denied in the native run.
- The most widely imported modules in the candidate were the button primitive, workspace session and workspace contracts. Their reuse gives the existing interfaces leverage. Replacing them with wrappers would move the same decisions across more files. Staff and time views imported 32 and 31 local modules. Keep group mutation rules in the SQL resolver and action module. If another workflow repeats that policy in a view, test the disputed transition through the existing interface before extracting anything.
- Retain separate adapters for social and Google reads. They have different grant lifetimes, identity keys and aggregation rules. The mock and provider adapters justify exercising the same reporting interface with deterministic input. A generic metrics store would obscure unsupported fields and distinct-user totals. See [social](social-followup.md) and [Google](google-followup.md).
- A seeded client directory failure exposed a contract mismatch. The database accepted a literal demo group code, while `accountGroupCode` accepts the built-in codes or a UUID. The initial 28-route check returned HTTP 200 with an error heading on this route. Keep strict application validation and use a deterministic UUID in the fixture. Check rendered headings alongside response codes.
- No static import analysis proves data isolation. Outstanding validation includes the hosted role and extension environment, generated return-type parity, every permission combination across search, exports and connectors, and direct tests for the views with many dependencies. See the per-requirement ledger for the exact open checks.

## Handoff graph check

Graphify still returned the same commit at handoff. The indexed GoogleIntegrationSettings to getGoogleSettings, DashboardRangeRegion to DashboardRangeSlot and Workspace to TimeTracker calls also appeared in the local files. The current TimeTracker reads workspace_time_capabilities and passes the result to the new timeCapabilities helper. The current Google settings path uses readMappings for the optional diagnostic columns. These last two changes are local. The earlier working-tree scan reproduced 318 files, 1,270 edges, zero cycles, zero unresolved local imports and no reachable server-only markers in the client graph.

The working tree now has [one directory action](../../modules/workspace/directory-actions.ts) for the workspace switcher and [project and source controls](../../modules/workspace/directory-select.tsx). It verifies the caller with the workspace session or the requested feature, retains RLS and orders by name and ID. The page size is 100 plus one lookahead row. A separate query resolves references outside the first page by scoped IDs. The project, source and workspace tests exercise the server action through the client. Static analysis counted 320 files, 1,282 edges and 78 client entries without unresolved local imports, cycles or server-only leakage. The direct test target count of 30 excludes browser-only coverage. Graphify still represents the base. See [the new verification record](resume-verification.md).
