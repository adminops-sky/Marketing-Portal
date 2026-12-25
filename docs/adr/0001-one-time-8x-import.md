# Import 8X data once instead of syncing it

8X CRM holds about 142,000 leads that the workspace CRM will take over. We import them once from an export file and do not keep the two systems in sync. Two-way sync would need conflict rules for owners, stages and deals, and direct 8X API access is unverified.

## Consequences

- Leads added to 8X after the export need a second import. Rows already imported are recognised by their source reference.
- Lead lists, reports and imports must work at 150,000 leads per workspace.
