# Marketing Portal

Marketing Portal brings marketing projects, tasks, time tracking, and source-linked listening into one workspace. The [original Jupiter audit](jupiter-social-listening.md) describes the reference product.

## Run locally

To try the portal with sample data and no Supabase project, run `npm ci`, then `npm run dev:test`, and open http://localhost:3226/login. Accounts and limits are in [Deployment guide → Run the test environment](deployment.md#run-the-test-environment-on-httplocalhost3226).

Requirements are Node 24.x, npm, and a dedicated Supabase development project or a current CLI local stack.

1. Run `npm ci`.
2. Start Supabase with `supabase start` and a compatible container runtime. Use a dedicated local stack or development project.
3. Run `supabase db reset` only against the disposable local stack. It applies the migrations and clears that local database. A new hosted development project instead uses the migration workflow in [Deployment](docs/deployment.md).
4. For an isolated database or different project, edit `.env`. Fill in `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (legacy local anon key also works), and `APP_URL`. The local Supabase status output contains connection values. Use the same localhost origin and port as `APP_URL`.
5. Run `npm run dev`. Open the shown local URL and confirm the email for your first account. In your local Supabase SQL editor, insert that confirmed user's ID into `private.platform_administrators(user_id)` to provision the first Super Admin. Open **Platform administration** to create a workspace and approve subsequent accounts.

## Verify a change locally

Use a clean, disposable copy with no environment files or provider credentials. Use Node 24.x, npm and Bash. Install dependencies with `npm ci`, then run `npx playwright install --no-shell chromium` (add `--with-deps` on Linux CI). Run `npm run test:ci` from the repository root. It runs lint, typecheck, unit tests, SQL replay, the production build and both HTTP and browser tests. The GitHub workflow uses this sequence for pull requests and manual checks.

- `npm test` runs Node tests. `npm run test:sql` uses an in-memory PGlite database with synthetic Auth and Vault objects. It checks the migration chain, application contracts and SQL fixtures. See [database limitations](docs/refactor/database-evidence.md).
- After a new migration, run `npm run test:sql -- --write`. It rewrites `tests/sql/functions.sql`, the running text of every database function, so a review shows what really changes. `npm run test:sql` fails while that file is out of date.
- A new table in `public` starts closed for the browser. Its migration must grant what `authenticated` may do.
- `bash tests/run-browser.sh` builds the fixture application and runs `test:contracts` and `test:browser`. Leave ports 3216 and 54328 free. The script starts two loopback servers and stops them on exit. It refuses local production environment files. Set `PORTAL_TEST_SCREENSHOTS` to an absolute directory outside the checkout to save captures.
- [Release checks](docs/refactor/release-verification.md) distinguish fixture results from the outstanding integration checks.

## Workspace hubs

**Brand Hub** displays [owned Facebook, Instagram, TikTok and paid Meta accounts](docs/social-setup.md). Select a company account and window for snapshots, follower growth and top content. The original Page view retains its comments, without the names of their writers. Owners and admins can enter a Page ID and Page access token in **Integrations → Facebook → Set up**, or connect with Facebook if the deployment has OAuth configured.

**Market Intelligence** follows the public Facebook, Instagram and TikTok pages of your clients and their competitors, Facebook groups, and TikTok search words. Review posts, comments, sentiment, topic clusters and crisis alerts. A complaint on a client’s own page, or about its name, alerts the people who work for that client. Everything else comes in one summary a day. **Create task** on a post opens the task form filled in. **Find businesses** finds businesses that pay for ads on Facebook and Instagram and adds the ones you pick as leads.

**Overview** gives managers separate task and social listening charts for their own assignments and those of their direct and indirect reports. One date menu in the heading sets the period of the whole page in Cairo time, and each section can show other dates. Search the roster by name to open a member profile and review assignments, ratings, and logged hours. The AI management advisor uses the workspace’s configured provider and offers metric-based guidance when a provider is unavailable.

**Mission Control** shows each report's current tasks, status, due dates, and recorded stage changes. The interactive **Member progress** chart compares tasks created and completed by member for the selected period. Start separate timers for different tasks in **Time tracker**, then pause or save each one independently. Owners and admins can import campaigns from a Meta ad account with `ads_read` access.

Super Admins, Owners, Admins, and Managing Directors can create workspaces, including a private Northstar sample from **Demo workspace**. **Delete demo workspace** removes that workspace and any changes you made in it.

## Access, files and agents

The workspace creator is the owner. Owners and admins open **Staff management** to send email invitations, track acceptance and update eligible roles and departments. Only an Owner or Super Admin adds, invites, removes or deletes an Admin or Managing Director. Admins do this for department heads and below, and Managing Directors invite and remove them. A valid invitation approves the new account. Somebody who registers without one waits for an administrator. Under **Platform**, a Super Admin can decline the request, which deletes that sign-in. An Owner or Super Admin can also make a member an Owner, and change the role of an Owner while another one stays. To hand over a workspace, make the other person an Owner. They can then change your role. Nobody creates an account or a password for somebody else. Staff accept the invitation with the matching verified Supabase email. An emailed invitation works for one hour. A private link works for 48 hours, also one made later with **New link**. If the person who sent an invitation can no longer invite, somebody else who may can renew it in the same way. A permission group in an invitation applies as it is when the person joins. The full name of the invitation becomes the display name of a new account. Under **Platform → Super Admins**, a Super Admin can reinvite or permanently delete accounts that are in no workspace. There they can also revoke the Super Admin right of somebody else. That person stays the Owner where they are one and becomes a Member in their other workspaces.

Sign in at `/login` or create an account at `/register`. A new account confirms its email first and then chooses a password. A workspace owner can open the workspace switcher, choose **Delete workspace**, and type its exact name to confirm permanent deletion.

In **Staff management**, owners and admins with Full access add, rename and delete departments, except that Digital cannot be deleted. Owners also edit job titles and set monthly hour targets. Choose the manager in the **Reports to** column of a member and save. “Reports to” ends by itself when a new role or department no longer fits it, for the person and for the people who report to them. It stays when one of the two has no department, and when an Owner chose a head of another department on purpose. The manager of an open invitation ends in the same way. Everyone changes their own display name under **My profile**, and the new name shows in all their workspaces. They see their job title there, and an owner changes it. The directory shows how many clients each person works for and the time logged over the last 30 days. Under **Clients → Client groups**, owners can create and rename groups.

Open **More actions → Role and access** on a staff row to follow the workspace role, allow a section, or block it for that member. A block on the role or in a permission group wins over **Allow access** for one person, and the page says so. An Admin can always view every section, so a block only stops their changes. Workspace owners can choose **View**, **Editor**, or **Full access** for each section. Available actions still depend on role and record ownership. Owners’ own access is protected. What you set for one person stays when they get another built-in role. A custom role clears it. The CRM role is separate and stays when the workspace role changes, also for a Viewer or Managing Director. Only becoming an Owner, Admin or Super Admin removes it. A permission group sets the level of its sections for the people in it, also when their role gives more. For an Admin a group only blocks single actions and does not change a section. The Access page shows the result before you save.

Under **Workspace roles** you can build a custom role. It works like a Member or like a Manager. A Manager sees, gives and approves the tasks of team leads, members and analysts in their department.

**Presence** shows who is online, away, busy, in a meeting or offline in the portal right now. Everyone chooses their own status in the account menu: Online, Busy, In a meeting for one hour, or Offline. Online turns into Away after five minutes without input. Everyone in the workspace sees the status. Owners and admins also see since when somebody is online, and managers and team leads see it for their own reports. Only the latest visit is stored. It is deleted after a day, except for people who stay on Busy or Offline, because their choice is kept with it. Whoever chooses Offline is offline for everyone, also for owners, and no time is recorded until they change it.

**User logs** records sign-ins, account changes, staff changes, and workspace activity. Events age out after 30 days. On hosted Supabase, the retention migration schedules the cleanup with pg_cron.

Owners and admins can edit projects and, with Full access, delete projects that have no linked work or delete saved reports. Everyone except Viewers adds tasks for themselves, with or without a client, project, campaign, lead or deal. Owners and admins give tasks to everyone, and the managing director to department heads. Heads, managers and team leads give them to the people below them in their department, and to those who report to them when one of the two has no department. CRM Managers and Team Leaders do so in their CRM teams. Heads, managers and team leads also approve the hours of the people who report to them, unless the two are in different departments. Task managers with Full access can delete tasks in their scope from the list or board. The comments and files of the task are deleted too, and saved time entries are retained. The timer immediately responds to Start, Pause and Resume, and **Stop and save** writes the entry before the time log refreshes.

Workspace owners and admins configure provider keys and scraping budgets under **Integrations**. **Collect now** and **Collect comments** run from the portal server. Automatic schedules run on Supabase. [CreatorCrawl, Meta, TikTok, Google and AI setup](docs/integrations-setup.md)

Use **Collect now** on an approved source to queue a page, or enable its schedule to collect automatically. Collection checks that the provider is available and that credits are left for the day and the month. In **Signals → Segmentation settings**, edit keyword phrases by topic and manage custom competitor categories. Under **Integrations → AI signal classification**, save a key for Gemini, OpenAI GPT, or Claude, then select the provider for unmatched text. Collection also classifies new competitor posts. Use **Classify with AI** on an existing competitor post or campaign. Choose **Keyword rules only** to classify signals locally.

Market Intelligence is open to Owners, Admins and MDs for all clients. Heads, managers, leads and analysts of the **Digital** department, and the account manager of a client, have it for the clients they can open. These four roles in **Digital** also open **Reports** and **Company Portfolio**. The rule belongs to the department code DG, so the department can be renamed but not deleted. Open it for others under **Role and access**. The level of the section decides who can review signals. Heads, managers and analysts can add sources for their clients. Only Owners and Admins approve sources and start or schedule collection.

Add `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` to the private server environment to enable **Files**, the files of a lead, client or task, and profile photos. Workspace files accept images and PDFs up to 3 MB. Profile photos accept JPG, PNG, or WebP up to 3 MB. Click your avatar in the sidebar or your profile to upload, replace, or remove your photo. Uploads use authenticated Cloudinary media. Workspace downloads check membership, and profile photos are delivered with a short-lived signed URL for the signed-in owner. If your Cloudinary plan restricts PDF delivery, enable it in the Cloudinary security settings or use images.

Use **Integrations → Ask your agent** to copy the MCP endpoint and prompts for workspace summaries, projects, and recent signal topics. The [MCP setup guide](docs/connectors.md) covers ChatGPT, Claude, Codex, and hosted OAuth.

## Reference

[Architecture and ERD](docs/architecture.md) · [API contracts](docs/api.md) · [Deployment and security](docs/deployment.md)
