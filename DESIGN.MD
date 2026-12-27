# Marketing Portal Design

## Direction

An operations workspace using the shadcn Base Lyra taupe preset and a burnt orange accent. The manager overview leads with a full-width activity graph. The next five open tasks follow the graph. Personal dashboards put daily task volume above the work queue at every width. The Sections menu lists the destinations each viewer can open. Keep the date range and its controls with the content they affect. Tables and forms use the same edges and spacing as the dashboard. The interface uses project and source names and explicit empty coverage states.

Marketing Portal uses the supplied SVG mark and a text wordmark. The task board groups work by status and gives each card a compact move menu for keyboard and touch. Integrations puts the MCP endpoint and copyable prompts together, with Meta and provider credentials below.

Operations overview puts Time tracker and Task board beside the heading when available. Keep running timers outside the date range for task progress. Show task volume by creation day and current status, with a table for exact counts. Keep Company Portfolio coverage and demo labels beside the selected account.

On Tasks, keep applied time filters visible and put the status picker above the board. Selecting a column focuses its heading. On Time tracker, put the time log before working hours and link to both near the page heading. Repeat the column labels when member hours stack on small screens. In the Tasks list the name opens the task, with priority and project under it, and a late date says by how many days.

One task, and one person in Staff management, is a record: who or what it is at the top, the contents in the main column, and the facts beside them on a wide screen. The pages about one person (Profile, Details, Permissions, CRM access) are tabs under the same header, and the way back returns to the same rows of the list.

## Workflow order

Lead with the current scope and the next action. In Command center, one line under the heading counts what needs attention and links to each section. The next due tasks keep project, status, priority and date in aligned columns. Clients and Projects sit side by side when the panel is at least 84rem wide. In Command center, keep the activity graph visible before team totals. Put chart modes above the plot. Keep the legend, selected values and date inspector together below it. A section jump closes the menu, focuses the report and leaves its heading clear of the sticky toolbar. Stop following layout changes as soon as the user interacts. Keep team activity and performance together. Group task analytics and advice under Workload, then show Clients and projects followed by Listening. Match the Sections menu to the reading order. Render every authorized section with its own heading, applied dates and controls. A section that only shows how things stand now has no dates to choose. Overdue work, work in review and the next due tasks always cover every open task, so the Open tasks total opens the Tasks page and not a report with dates. A link from a total or section menu moves focus directly to the report. At every width, keep deadlines below the chart on Member progress and Operations overview.

On Company Portfolio, show each platform's total with its own small line, then observation coverage, trend and content before the history and setup controls. Draw the previous period as a dashed line behind the current one. Put a bar under each top post, with exact counts beside it. Surface configuration errors and open the account controls when a connection needs attention. In Google reports, place the trend before grouped metrics, what stands out, the ranked breakdown and paged rows. Name the measures without data in one line instead of showing empty tiles. In Competitor Watch, choose the project and period first, then share of voice in one table with its bar, then the posts with their own search, category and pages. In Operations, show ratings alongside their sample count below daily activity. On Tasks, keep the current counts, shares and assignee chart visible. On Time tracker, prioritize the active timer and log over saved timers and schedules.

The platform pages share one header with tabs for Workspaces, Super Admins and User logs. Keep sign out in its account menu. Show approvals first only when some are waiting. User logs opens with daily activity by type and groups its rows by day.

Every data table comes from `components/data-table.tsx`. A list uses `DataTable`: the server pages, sorts and filters, the address holds the state, and any change returns to page 1. When the list is the whole page, add `fill` so only the rows scroll on a desktop. On a phone rows become cards, the page scrolls and the pager stays at the bottom edge. Mark the column that holds the buttons of a row with `corner`: it stays as narrow as the buttons and moves to the corner of the card. A choice of one from many, such as the view of a day list or a stage, is a menu with counts, never a row of chips that scrolls sideways. A short table that is always shown whole uses `FixedTable`, which keeps its header in view and scrolls sideways in its own box. Record lists such as Leads keep their layout and use the same `Pagination`.

Bulk actions come from `components/bulk-actions.tsx`. Show a checkbox only on rows the viewer may change, and select one page at a time. The bar replaces the pager while something is selected: count, Clear, then the actions, with the destructive one last behind a confirmation that lists the names. Run the same change as the single-record button. Records that are refused stay selected with the reason.

Client accounts, Projects and Campaigns use one directory pattern. Put search and status above records. Keep row actions with their record at narrow widths, repeat column labels where useful and retain the table semantics for assistive technology. Use a sheet for editing and a dedicated assignment view for long member lists.

## Sign-in pages

Sign-in, registration, invitations, password pages and connector consent share `AuthLayout`. The brand panel shows the orbit from the logo at panel size and shrinks to a header strip below 56rem. That orbit is the only decoration. Build every form with `AuthForm`: the zod rules in `lib/auth-forms.ts` run in the browser and again on the server, problems appear under their field, the first one takes the focus, and the fields and button are disabled while sending. A toast reports temporary problems and finished actions. A message that a person must act on stays on the page. Never word an answer so that it shows whether an address has an account.

## Tokens

Primary charts use the shared dashboard plot height, from 15 to 22 rem according to the available container width. Keep exact-value tables, evidence for a single record and setup forms available on demand. The canvas, items, borders and sidebar derive from the shared shadcn CSS variables in `app/globals.css`. Status badges pair color with text. Charts with several categories use the `--series-*` colors in a fixed order and always show a legend. Delete buttons in rows stay quiet, and the confirmation carries the strong color. System appearance controls the light and dark palettes.

Geist is used for interface text, Oxanium for page headings, and tabular numbers for timers, charts and headline counts. The interface uses thin borders, visible focus, and descriptive control labels. The shadcn sidebar opens in a sheet on mobile and collapses to an icon rail with the same SVG mark on desktop. The closed rail shows one icon per section. A section with several pages opens a labelled menu beside its icon, on hover, click or keyboard. Phones show up to four permitted pages and Menu in a bar at the bottom. Tooltips name each destination. Workspace and account menus keep keyboard focus, while the Signals filters use the same popup styling. Complex grids reflow into single-column stacks. Loading skeletons identify the destination and respect reduced motion.

## Component and theme contracts

Use the local Base UI controls in `components/ui` and shared field labels. Keep the zero radius for panels and controls and the 2.25rem control height. Give icon buttons an accessible name and keep actions inside their own forms. A trigger beside Sign out must work independently. Keep focus visible through keyboard navigation, return it to the opener when closing overlays and respect reduced motion. Use the local icon family of the surrounding component. The registry defaults to Hugeicons and existing Lucide screens retain their icons.

| Purpose | CSS contract |
|---|---|
| Workspace and panels | `--canvas` blends background and muted. `--surface` follows card. Use `--line` for borders. |
| Content and metadata | `--text` follows foreground and `--muted-text` follows muted foreground. Retest metadata on tinted as well as plain surfaces. |
| Actions and state | Pair `--primary` with `--primary-text`. Pair status color with words. Use `--primary` for focus outlines. |
| Layers | Use popover tokens, `--overlay-shadow` and `--overlay-scrim`. Constrain overlays to available space and scroll their content. |
| Dates | Use DatePickerField for a date and Calendar for a month grid. A RecordField of type datetime-local opens the same calendar with a time under it. A click or a tap in the field opens it too, and typing goes on beside it. Never show the browser's own calendar. Weeks start on Monday. Calendar cells keep their own styles instead of the record table styles. |
| Waiting | Use PendingLink, or LinkPending inside a link, for page changes and FilterForm for filters. A thin moving line on the lower edge of what was clicked shows that the answer is on its way. Do not add a loading.tsx to a page that can answer 404. |
| Settings of a list | Use a sheet that opens from the heading of the list, such as Topics and labels. The address says that it is open, and its contents are read only then. |
| Failed actions | Show the message with the `action-error` class next to the row or form it belongs to, on a line of its own. Say what to do next. |
| Open sections | Use CrmSummary in the CRM and `create-panel` elsewhere. Both leave 1rem around the contents and between fields. |
| Rows that open a record | Make the name a link and stretch it over the row with `::after`. Put the controls of the row above it. Opening adds a step to the history, so Back closes the record. |
| Posts and comments | Use SignalRow in every list of collected posts, and SignalDetail for one of them. Sentiment and status are menus in the row and save at once, so the search, filters, page and scroll position stay. Leave out a number the platform did not report, and never show it as 0. |
| Color of a sentiment | Put the color of `sentimentColors` as a small square beside the word, in lists and in charts. The word keeps the normal text color. |
| People | Use Person. It shows the photo, or the first letter of the name. |
| Loading problems | Use LoadFailure. It names what failed, says who can fix it, shows the error code with Try again, and logs the cause on the server. |
| Dropdowns | Use FormSelect for form values and DropdownMenu for actions and navigation. Never use a plain `select`, because Safari opens its own menu for it. Keep selected options marked, keyboard focus visible, and popup width and height within the space reported by Base UI. Long options may wrap inside the popup while trigger values stay on one line. |

The root uses the system preference when no explicit theme is set. A saved light or dark preference wins. Edit the shared dark declarations in `app/globals.css` once and compare computed colors on startup, preference changes and reload. Keep headings in Oxanium, body text in Geist and quantities aligned with tabular figures.

Only mark the current destination active. Give each directory its own labeled pager. Preserve selected record links, filters and units through mutations. The notification inbox keeps types and dates in a side rail, read states above the list, and the list in a ScrollArea grouped by day. Keep that region focusable and leave room for sticky dates. At widths up to 32rem or heights up to 45rem the outer page can scroll too. Test the last title and pager with End and Tab. Let long names wrap, isolate mixed-direction text such as account addresses and use logical spacing. The shipped document is English. Mixed Arabic content checks do not establish full RTL navigation or translation.
