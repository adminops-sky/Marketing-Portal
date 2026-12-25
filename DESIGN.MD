# Marketing Portal Design

## Direction

An operations workspace using the shadcn Base Lyra taupe preset and a burnt orange accent. The manager overview leads with a full-width activity graph. The next five open tasks follow the graph. Personal dashboards put daily task volume above the work queue at every width. The Sections menu lists the destinations each viewer can open. Keep the date range and its controls with the content they affect. Tables and forms use the same edges and spacing as the dashboard. The interface uses project and source names and explicit empty coverage states.

Marketing Portal uses the supplied SVG mark and a text wordmark. The task board groups work by status and gives each card a compact move menu for keyboard and touch. Integrations puts the MCP endpoint and copyable prompts together, with Meta and provider credentials below.

Operations overview puts Time tracker and Task board beside the heading when available. Keep running timers outside the date range for task progress. Show task volume by creation day and current status, with a table for exact counts. Keep Company Portfolio coverage and demo labels beside the selected account.

On Tasks, keep applied time filters visible and put the status picker above the board. Selecting a column focuses its heading. On Time tracker, put the time log before working hours and link to both near the page heading. Repeat the column labels when member hours stack on small screens.

## Workflow order

Lead with the current scope and the next action. In Command center, keep the activity graph visible before team totals. Put chart modes above the plot. Keep the legend, selected values and date inspector together below it. A section jump closes the menu, focuses the report and leaves its heading clear of the sticky toolbar. Stop following layout changes as soon as the user interacts. Keep team activity and performance together. Group task analytics and advice under Workload, then show Clients and projects followed by Listening. Match the Sections menu to the reading order. Render every authorized section with its own heading, applied dates and controls. A link from a total or section menu moves focus directly to the report. At every width, keep deadlines below the chart on Member progress and Operations overview.

On Company Portfolio, show account selection, observation coverage, trend and content before the history and setup controls. Surface configuration errors and open the account controls when a connection needs attention. In Google reports, place the trend before grouped metrics, comparison notes and paged rows. In Operations, show ratings alongside their sample count below daily activity. On Tasks, keep the current counts, shares and assignee chart visible. On Time tracker, prioritize the active timer and log over saved timers and schedules.

Client accounts, Projects and Campaigns use one directory pattern. Put search and status above records. Keep row actions with their record at narrow widths, repeat column labels where useful and retain the table semantics for assistive technology. Use a sheet for editing and a dedicated assignment view for long member lists.

## Tokens

Primary charts use the shared dashboard plot height, from 15 to 22 rem according to the available container width. Keep exact-value tables, evidence for a single record and setup forms available on demand. The canvas, items, borders and sidebar derive from the shared shadcn CSS variables in `app/globals.css`. Status badges pair color with text. System appearance controls the light and dark palettes.

Geist is used for interface text, Oxanium for page headings, and tabular numbers for timers, charts and headline counts. The interface uses thin borders, visible focus, and descriptive control labels. The shadcn sidebar opens in a sheet on mobile and collapses to an icon rail with the same SVG mark on desktop. Tooltips name each destination. Workspace and account menus keep keyboard focus, while the Signals filters use the same popup styling. Complex grids reflow into single-column stacks. Loading skeletons identify the destination and respect reduced motion.

## Component and theme contracts

Use the local Base UI controls in `components/ui` and shared field labels. Keep the zero radius for panels and controls and the 2.25rem control height. Give icon buttons an accessible name and keep actions inside their own forms. A trigger beside Sign out must work independently. Keep focus visible through keyboard navigation, return it to the opener when closing overlays and respect reduced motion. Use the local icon family of the surrounding component. The registry defaults to Hugeicons and existing Lucide screens retain their icons.

| Purpose | CSS contract |
|---|---|
| Workspace and panels | `--canvas` blends background and muted. `--surface` follows card. Use `--line` for borders. |
| Content and metadata | `--text` follows foreground and `--muted-text` follows muted foreground. Retest metadata on tinted as well as plain surfaces. |
| Actions and state | Pair `--primary` with `--primary-text`. Pair status color with words. Use `--ring` for focus. |
| Layers | Use popover tokens, `--overlay-shadow` and `--overlay-scrim`. Constrain overlays to available space and scroll their content. |
| Dropdowns | Use FormSelect for form values and DropdownMenu for actions and navigation. Keep selected options marked, keyboard focus visible, and popup width and height within the space reported by Base UI. Long options may wrap inside the popup while trigger values stay on one line. |

The root uses the system preference when no explicit theme is set. A saved light or dark preference wins. Edit the shared dark declarations in `app/globals.css` once and compare computed colors on startup, preference changes and reload. Keep headings in Oxanium, body text in Geist and quantities aligned with tabular figures.

Only mark the current destination active. Give each directory its own labeled pager. Preserve selected record links, filters and units through mutations. For dense notification history, keep a focused scroll region and leave room for sticky dates. At widths up to 32rem or heights up to 45rem the outer page can scroll too. Test the last title and pager with End and Tab. Let long names wrap, isolate mixed-direction text such as account addresses and use logical spacing. The shipped document is English. Mixed Arabic content checks do not establish full RTL navigation or translation.
