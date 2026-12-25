# Company Portfolio, Operations overview, Time tracker and Tasks

Local verification on 19 December 2026 against the staged implementation on `main` at `b5461125`. The test workspace uses the isolated realistic PostgreSQL seed, PostgREST and a local Auth fixture. No live provider calls, migrations or credential changes were required for these views.

## Changes and evidence

| Area | Implementation | Checks |
| --- | --- | --- |
| Company Portfolio | `modules/meta/portfolio-view.tsx`, `social-view.tsx`, `social-trend.tsx` and `portfolio.module.css` pair account metrics with the graph. Coverage, stale and demo indicators stay visible. The old Brand Portfolio search term still works. | Provider links retain the period and date. The Connections link focuses its destination. Seeded follower ticks have distinct values. A stale account cannot substitute another account's observations. |
| Operations overview | `modules/workspace/operations-view.tsx` and `personal-section.tsx` share one initial mission request. Current timers remain outside the progress range. `task-review-summary.tsx` and `task-status-trend.tsx` show stacked daily counts, an equivalent table, the due queue and ratings. | Project-only access hides task and time actions. Changing and clearing dates preserves the timer panel. The seeded owner expanded 30 daily rows and followed one of five upcoming tasks to its matching detail page. |
| Time tracker | `time-view.tsx`, `work-timer.tsx`, `working-hours.tsx` and `operations.module.css` prioritize the current timer and time log, collapse recent saves and stack labeled member hours on narrow screens. | Keyboard links move focus to both reports. The fixture verifies the progress percentage and table width at 320, 390, 768 and 1440 px. |
| Tasks | `work-views.tsx` groups display units with optional time filters and keeps active filters expanded. `task-board.tsx` and the shared `filter-select.tsx` move focus after selection. `task-controls.tsx` and `task-assignee.tsx` include the visible label in the accessible name. | Keyboard filter toggle, list to board and back, jump to the final column, Escape, accessible names, logged time display and viewport checks. |

### Board diagnosis

The original missing-key warning did not reproduce on the local baseline. Status columns and task cards already had keys. The server supplied optional JSX for logged time, a source link and review controls alongside siblings. The board now gives these slots stable keyed fragments by task ID. No console filtering or hydration suppression was added to the app. The exact trigger on the reported account remains unconfirmed. The seed omits synthetic Signals.

The status picker initially scrolled without moving keyboard focus to the destination. Returning the selected heading from the popup's final focus callback fixed this. A local Next 16.4.6 Turbopack probe loaded 60 cards for the Super Admin, 60 for the owner and 43 for a member. For each role, selecting Cancelled focused its heading, Escape restored the trigger and switching between board and list produced no key or hydration warnings.

The mobile accessibility run caught a label mismatch in both themes. For 19 member controls, the visible “Move task” button exposed only “Move” followed by the title. The move menu now shares one caption between visible and accessible text. Assignment controls include the displayed assignee and task title.

### Task duration filters

On the 320 px dark task list, the initial browser run timed out targeting a selected “Hours” option that disappeared. A separate trace found duplicate task titles during a transition. The test in `tests/browser/portal-v5-regression.mjs` now scopes results to the visible list or board and selects the unselected Hours option.

A stronger test reproduced a lost edit. With a 25 minute filter applied, typing 26 and then changing only the display unit reset the field to 25. The old React key included every URL parameter. The key now includes only `durationQueryParams`, so changing display units keeps the edit and the applied URL value stays at 25. The check also restores 25 and verifies conversion preserves exactly 1,500 seconds. See `units-red.log` for the pre-fix assertion.

## Layout measurements

Vertical positions in CSS pixels from the top of the viewport, with the same seeded account before and after. Mobile was 390 × 780 and desktop was 1440 × 900. These measurements quantify how far a user must scroll.

| Element | Before | After |
| --- | ---: | ---: |
| Owner time log heading, mobile | 3151 | 725 |
| Owner first task row, mobile | 979 | 661 |
| Owner task board, mobile | 1022 | 704 |
| Owner first task row, desktop | 667 | 553 |
| Owner task board, desktop | 650 | 553 |
| Super Admin first portfolio metric, mobile | 815 | 643 |
| Super Admin portfolio plot, desktop | 787 | 486 |
| Super Admin time tracker link in Operations, mobile | 1207 | 153 |
| Super Admin board link in Operations, mobile | 1381 | 153 |

The Operations plot starts 36 px lower on mobile to keep the two actions visible. Working hours follows the paginated time log, so a direct keyboard link near the top bypasses the longer list.

## Test record

The final credential-free copy ran lint, TypeScript, unit tests, PGlite SQL checks and the production browser script with one extra targeted duration check. See `tasks-duration-ci.log`. The build, 116 Node results, 33 SQL files, 322 RPC and 23 table contracts, and eight HTTP results passed. Chromium passed 86 of 88 results in the full run, including the new duration check. That check also passed in isolation. Two navigation timeouts occurred during notification sign-in and invitation page loading. Both passed on the same build with the original limits and assertions on isolated rerun in `navigation-recheck.log`. The 88 results include nested route checks. Repeats do not add new cases.

Before the final duration state change the local production build passed 14 seeded interaction checkpoints in the `connections` flow of `tests/seed/browser.mjs`. These include the owner drill-through, invitation and permission groups, demo account history, provider settings and three Google reports.

A local variant of the browser sweep covered the task list, board, time tracker and Operations for all three roles, plus Company Portfolio for the Super Admin and owner. At 320, 390, 768, 1024 and 1440 px in light and dark themes, the 14 role and route combinations produced 140 normal and 140 forced RTL measurements. No page errors or document overflow occurred. The board has its own horizontal scrolling area. All 28 mobile axe scans at 390 px in normal direction reported zero violations. These are repeated measurements. Manual screen reader evaluation and Arabic translation review remain open.

Temporary local evidence under `/private/tmp/portal-evening-1217` includes `pair-before.log`, `pair-final.log`, `time-before.log`, `board-checked.log`, `board-label.log`, `time-verified.log` and the `time-verified/{matrix,rtl}` screenshots and JSON results. The development probe and the layout capture scripts are local only. The browser assertions in `tests/browser/feature-routes.mjs` and `tests/seed/browser.mjs` are part of the repository.
