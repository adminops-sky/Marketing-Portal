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

The database logs the grant. Use **Manage → People and roles → CRM access** for subsequent grants, team changes and revocations. An administrator cannot change their own grant. Only CRM Admin manages roles. Copying that template omits role administration. The CRM Admin role has no customer access.

## Administrator workflow

1. In **CRM roles**, choose a blank role or copy a template. Set record visibility and actions. Field builder management, reading values and editing values are separate permissions. A custom role can be edited in place. Review the list of affected members before saving. When a custom role stops showing leads, the open leads of its people wait for a new owner in Needs review.
2. In **Teams**, add the teams of the workspace. A team can sit under another team. A team can be renamed, and its people, leads, targets, assignment rules and saved filters follow. A team can be removed once no people, teams, leads, targets or assignment rules use it. Every workspace keeps the team "General" under that name. An import row or an assignment rule can only name a team from this page. Portal departments are independent.
3. In **CRM access**, or on the **Access** page of a person in Staff management, choose a CRM role and teams. A team leader needs exactly one team. A manager needs at least one, and also sees every team below it. Sales and Telesales see their own leads only. A manager or team leader also sees their own leads in other teams, so nobody loses sight of a lead they own by changing teams. The shared queue and the visibility setting were removed in December 2026.
4. **Change history** shows the latest 100 events with previous and new settings. Its **Opened phone numbers** page shows every hidden number people opened, in pages: who, which lead and when. Settings writes include a workspace revision so a stale form cannot silently overwrite another administrator’s changes.

## Phone numbers and export

- The owner of a lead sees its full number. Everyone else with contact access, administrators included, sees the start and the last two digits. A click on the number shows it, and the database logs the click. The log keeps the hidden form only. One person can open 100 numbers a day in all workspaces together, counted from midnight in Cairo. The page **Opened phone numbers** also counts how many each person opened today and in total.
- One person can make 60 CRM changes and 10 exports a minute in one workspace, like in the rest of the portal. Imports are not counted.
- A search by part of a number finds only the searcher's own leads. For other leads it needs at least 9 digits.
- Saving a profile with an empty number keeps the saved one.
- Only Super Admins, Owners and Admins can export leads or reports. A custom role cannot hold that right. Every export is logged in Change history.

## Data boundaries

- The caller's session resolves CRM access for navigation, direct routes and portal feature search. A saved link at `/w/{workspace}/crm?lead={uuid}` performs a fresh record check. The lead list filters the newest 100 visible rows by source or interest.
- Only list-safe fields belong in `public.crm_leads`. RLS guards these rows. Keep contacts, field values and confirmed links in private storage. Populate customer IDs only for confirmed matches. Losing the last assignment removes the related timeline unless another scope grants access.
- Every table in `public` and `private` has row security, and `tests/row-rules.sql` fails when a new one has none. `tests/crm-isolation.sql` checks what each role can read, change and export.
- `crm_record` returns a purpose-specific projection for the signed-in user. It checks contact and field visibility again for search, export and AI. Admin changes use guarded RPCs. Future mutations must enforce the appropriate action inside the transaction.
- Future database workers must call the internal `private.crm_project` with the intended recipient or initiating user at execution time. Notification and background checks return only identifiers for a current owner. A null result cancels delivery. The browser cannot supply a different actor. No provider, export job, AI model or notification sender was connected in this phase.
- The role builder stores workspace-wide field capabilities. Individual field definitions, field-specific rules, the full sales timeline and manual lead entry belong to the manual lead journey in Phase 03. The existing sample worklists remain labeled previews for empty sales views.

## Verification

Migrations `20261220205948_crm_roles_and_visibility` and `20261220210043_crm_event_keys` match hosted migration history. Run `npm run test:sql` for the cross-workspace and field projection cases in `tests/crm-roles.sql`. The browser fixture exercises the editor, narrow screens, direct links and denied access. All customer and staff fixtures remained local.
