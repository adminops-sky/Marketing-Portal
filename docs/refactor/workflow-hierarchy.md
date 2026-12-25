# Dashboard hierarchy and workspace directories

The [continuous dashboard review](marketing-portal-dashboard-layout-plan.md) supersedes the disclosure behavior and measurements in this historical checkpoint.

## Scope and evidence

The checkpoint was local main at `b5461125`. The comparison uses the same realistic demo owner on both local production builds. Brand Portfolio resolves to Company Portfolio through the search alias. It is one screen. No change to provider credentials, hosted data, scheduled work or migrations was required.

| ID | Workflow | Implementation | Regression evidence |
| --- | --- | --- | --- |
| UI-01 | Command center | `overview.tsx`, `dashboard-range*.tsx`, `dashboard-section-links.tsx`, `dashboard-summary.tsx` and `manager-overview.tsx` share report groups, lead with the full-width activity graph and fold the next assignments below it and keep report date controls independent. | Menu selection, Escape, keyboard links from totals, filtered reports, chart resize, forced colors, failed range retries and personal listening in `tests/browser/feature-routes.mjs` and `portal-v5-regression.mjs`. |
| UI-02 | Company Portfolio | `modules/meta/portfolio-view.tsx` and `social-view.tsx` put account data and content before historical trends, observation notes and connection controls. The connection section opens for onboarding, authorization issues and provider returns. | Four fixture provider views, chart/table values, historical expansion, stale account recovery, connection link focus and demo labeling. |
| UI-03 | Operations overview | `task-review-summary.tsx` and `command-center.module.css` put the daily plot above deadlines across widths and fold rating detail below the workload. | Board and tracker destinations, project-only access, date changes, keyboard rating disclosure, daily values and opening the first due task. |
| UI-04 | Time tracker | `time-view.tsx` and `working-hours.tsx` lead with the timer and log. Saved timers and weekly schedules follow. A schedule query or save result opens the report. | Keyboard navigation to both reports at four widths, member hours, time units, duration input and CSV checks. |
| UI-05 | Tasks | `work-views.tsx`, `task-progress.tsx` and `assignee-progress-chart.tsx` combine counts and assignee detail, keep creation closed for empty duration matches and retain explicit creation links. | Keyboard list/board actions, opening progress, empty filtered list and clear filters. The task SQL uses period and review status to calculate elapsed time. Duration bounds can filter out a task. |
| UI-06 | Client accounts | `operations-view.tsx` and `account-actions.ts` separate assignments from browsing, show 30-day hours and keep assignment and archive controls permission-aware. | Scoped member selection, return to the filtered directory, no assignment link on archived rows, restore control and direct route restrictions. |
| UI-07 | Projects | `work-views.tsx`, `data.ts` and `directory-filters.tsx` search within the workspace before pagination. | The prior 320 px table placed Edit beyond the viewport. Keyboard edit, return focus, finding Project 101 from page one, detail and back navigation and empty search recovery are covered. |
| UI-08 | Campaigns | `campaign-view.tsx`, `campaign-actions.ts` and `data.ts` filter before pagination and recover a stale page by retrying the first page. The stop action and its warning are in Edit. | A fixture reproduced the out-of-range error. The browser requests page 99, filters active campaigns, advances to the next page and opens the correct edit form. |
| UI-09 | Shared controls | `directory.module.css` reflows records with labeled values. `profile-avatar-image.tsx` and `profile-photo.module.css` keep the decorative fallback initial out of button text. | The realistic seed exposed an accessible-name mismatch on assigned tasks in the list and board. A controlled check reproduced it and cleared it by generating only the decorative initial through CSS. |

Collapsed reports still use the existing server data and authorization paths. The measurements below describe layout and navigation. They do not imply a reduction in database work or network latency.

## Measurements

At the user's request, the final design prioritizes the graph over the deadline list. The first revision placed the queue before the graph in a shared grid. A narrow chart column or a long queue could push the plot out of view. The final manager layout places Member progress first, gives the graph the full content row and puts the deadline list in a keyboard-operable disclosure below the graph. Team totals and the grouped reports follow. Operations also uses a full row for daily volume. Its deadline list stays visible underneath.

The following comparison uses the same demo owner with default dates before and after the graph correction. Measurements are CSS pixels in Chromium at 390 × 780 and 1440 × 900. Geometry comes from the chart container after loading. A separate test uses the rendered SVG, checks at least 85% of the section width and requires the full plot to be in the initial viewport at 390, 768 and 1440 px with the last 30 days selected.

| Measurement | 390 before | 390 final | 1440 before | 1440 final |
| --- | ---: | ---: | ---: | ---: |
| Member progress graph width | 328 | 328 | 679 | 1,078 |
| Member progress graph height | 224 | 240 | 224 | 335 |
| Member progress graph top | 1,376 | 451 | 614 | 323 |
| Member progress graph bottom | 1,600 | 691 | 838 | 658 |
| Daily volume graph width | 313 | 313 | 680 | 1,075 |
| Daily volume graph top | 1,071 | 643 | 498 | 498 |

The graph-first layout adds 141 px of desktop page height on Command center and 410 px on Operations relative to the split layout. The graph has more room and opening the deadline list no longer resizes it. On mobile, opening a deadline requires expanding Due next in Member progress. The next five tasks remain in date order and link to the same details.

The wider workflow comparison starts at the earlier checkpoint, before any dashboard sections were folded. Heights use the main workspace scroll height, and other positions use the element's top edge relative to the viewport.

| Measurement | 390 checkpoint | 390 final | 1440 checkpoint | 1440 final |
| --- | ---: | ---: | ---: | ---: |
| Command center content height | 10,690 | 1,832 | 5,074 | 1,442 |
| First list row, Tasks | 661 | 526 | 553 | 478 |
| Task board | 704 | 571 | 553 | 481 |
| Time log heading | 725 | 663 | 505 | 443 |
| Company content performance | 1,317 | 1,276 | 865 | 824 |

The Projects panel had 194 px of internal horizontal overflow at 320 px and 124 px at 390 px. The reflowed table eliminated both.

## Verification method

- Run `npm run test:ci` in a clean application copy without provider environment files. The production server uses loopback fixtures. The simulated dashboard failure in the retry test is intentional.
- The separate local production build uses the guarded realistic PostgreSQL profile and loopback gateway. The seeded `connections` and `dashboard` modes in `tests/seed/browser.mjs` check chart and queue data, unauthorized controls and all 16 independent date selections across four role/route combinations.
- The local capture harness also varies direction, theme and width. A short-lived hidden stream container held an extra working-hours element before the page settled. The fixture assertion targets the report in the rendered main area. The capture harness checks for a single settled target. The scans cover visible UI and the expanded working-hours report.
- Temporary local evidence under `/private/tmp/portal-evening-1217` includes `directories-red.log`, `directories-before.log`, `hierarchy-before.log`, `graph-before.log`, `graph-after.log`, `axe-details.log`, `graph-verified.log`, `workflow-directories.log` and `graph-ci.log`. The paired screenshots are in `graph-before/probe` and `graph-after/probe`. Layout results and screenshots are in `graph-verified/{matrix,rtl}` and `workflow-directories/matrix`. These files are local to this machine and can expire.

## Seeded results and limits

The loopback demo produced 340 dashboard layout measurements from 17 role/route pairs in light and dark, at 320, 390, 768, 1024 and 1440 px in both layout directions. The additional 180 directory measurements covered nine role/route pairs. No page errors or horizontal document overflow were observed. The 52 mobile axe scans at 390 px in light and dark recorded no violations under the selected WCAG A/AA tags. These are repeated measurements, separate from the automated test case count.

The role set covered a platform Super Admin, a workspace owner and a member. The restricted member has no portfolio route. The dashboard date exercise also used an account with personal listening access. The local `graph-modes.log` records 16 additional comparisons across Task activity, Team total, Compare members and By status. All four views kept the same plot width at each tested size, allowed keyboard changes to the inspected date and stayed inside the page. See `graph-modes/matrix` for captures.

The measurements use demo data and browser fixtures. Live provider consent and delivery, manual assistive technology testing and Arabic localization remain outside this verification. Forced right-to-left direction tests do not establish Arabic language support. No data was sent to a provider, and this pass requires no new migration.

## Local regression run

The final `graph-ci.log` run passed lint, type checking, 116 Node test results, migration replay, 33 SQL files, the Next.js production build, eight HTTP cases and 92 Chromium results. The latter include 22 nested route checks. The schema contract check compared 322 RPCs and 23 tables. These are generated contract checks, separate from the test case counts. The suite passed without skipped or cancelled browser cases. All 35 modified source and test files matched the isolated copy byte for byte.
