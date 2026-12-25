# Phase 02 · Workspace roles and lead visibility

The CRM opens at `/w/{workspace}/crm` for an approved workspace member with an explicit CRM grant. Each workspace starts with assigned-only visibility and no grants. A portal owner or platform administrator receives no exception. Removing workspace membership also removes the CRM grant.

## First administrator

The two schema migrations create no users, grants or customer data. An operator can provision a nominated initial CRM administrator once the workspace and member UUIDs have been verified. Run the following parameterized statement through a trusted database session only. Bind the workspace UUID to $1 and the member UUID to $2. Expect one row. Zero rows means the member is ineligible, an administrator already exists or there is already a grant.

```sql
insert into public.crm_workspace_access (workspace_id, user_id, role_code)
select m.workspace_id, m.user_id, 'crm_admin'
from public.workspace_members m join auth.users u on u.id = m.user_id
where m.workspace_id = $1 and m.user_id = $2
  and private.account_is_approved(m.user_id)
  and (u.invited_at is null or coalesce(u.encrypted_password,'') <> '')
  and (u.banned_until is null or u.banned_until <= now())
  and not exists (
    select from public.crm_workspace_access
    where workspace_id = $1 and role_code = 'crm_admin'
  )
on conflict do nothing
returning workspace_id, user_id;
```

The database logs the grant. Use **CRM settings → Members** for subsequent grants, team changes and revocations. An administrator cannot change their own grant. Only CRM Admin manages roles. Copying that template omits role administration. The CRM Admin role has no customer access.

## Administrator workflow

1. In **Roles**, choose a blank role or copy a template. Set record visibility and actions. Field builder management, reading values and editing values are separate permissions. A custom role can be edited in place. Review the list of affected members before saving.
2. In **Members**, choose a member and role. Enter consistent, case-sensitive CRM team names. A team leader needs exactly one team. A manager can manage multiple teams. A shared queue claimant must belong to the lead’s team. Portal departments are independent.
3. In **Visibility**, choose assigned only, shared queue or team visibility. The setting applies to roles scoped to assigned leads. A manager can release eligible unassigned leads. A claim checks the current grant, team, mode and pending state in the same transaction. Only one concurrent claimant can take ownership.
4. **Change history** shows the latest 100 events with previous and new settings. Settings writes include a workspace revision so a stale form cannot silently overwrite another administrator’s changes.

## Data boundaries

- The caller's session resolves CRM access for navigation, direct routes and portal feature search. A saved link at `/w/{workspace}/crm?lead={uuid}` performs a fresh record check. The lead list filters the newest 100 visible rows by source or interest. The shared queue exposes a claim ID, source, interest and arrival time.
- Only list-safe fields belong in `public.crm_leads`. RLS guards these rows. Keep contacts, field values and confirmed links in private storage. Populate customer IDs only for confirmed matches. Losing the last assignment removes the related timeline unless another scope grants access.
- `crm_record` returns a purpose-specific projection for the signed-in user. It checks contact and field visibility again for search, export and AI. Queue writes and admin changes use guarded RPCs. Future mutations must enforce the appropriate action inside the transaction.
- Future database workers must call the internal `private.crm_project` with the intended recipient or initiating user at execution time. Notification and background checks return only identifiers for a current owner. A null result cancels delivery. The browser cannot supply a different actor. No provider, export job, AI model or notification sender was connected in this phase.
- The role builder stores workspace-wide field capabilities. Individual field definitions, field-specific rules, the full sales timeline and manual lead entry belong to the manual lead journey in Phase 03. The existing sample worklists remain labeled previews for empty non-queue sales views.

## Verification

Migrations `20261220205948_crm_roles_and_visibility` and `20261220210043_crm_event_keys` match hosted migration history. Run `npm run test:sql` for the cross-workspace and field projection cases in `tests/crm-roles.sql`. The browser fixture exercises the editor, narrow screens, direct links and denied access. Local PostgreSQL 17 also ran two overlapping authenticated claims on the same released lead. One returned true and the other false, with one claim event. All customer and staff fixtures remained local.
