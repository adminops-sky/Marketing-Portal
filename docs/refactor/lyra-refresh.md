# Base Lyra refresh · 17 December 2026

This pass covers the portal-wide dropdown experience and the Google Reports and Time Log layouts shown in the screenshots. The attachment describes a broader roadmap for permissions, integrations, performance and deployment. This pass follows the direct UI request. The user confirmed the existing taupe and orange palette. The portal retains its square Base Lyra controls, typography and separate light and dark preferences.

## What changed

- Shared Base UI menus and selects now use the available viewport space. Options can wrap at a readable width, keyboard focus has a visible outline, and the selected option has a check and a separate background. Long lists scroll inside the popup. Touch users get 44 px controls where the shared styles apply. Mixed-direction labels use isolated text.
- Notification type and date filters and Platform invitation workspace and status filters now use the same control as the rest of the portal. Their query keys, option values, and server-side scoping remain in place.
- The Google trend supplies an explicit 15–21 rem plot height before Recharts measures it. It no longer inherits the default 16:9 aspect ratio. The plot stays inside its own region when a user resizes the window. The daily value table and provider data retain their existing roles.
- Time Log brings entries and duration totals next to the heading. The report link and display unit share a row. Apply, clear duration when present, and CSV actions wrap as one group. Task Time uses the same display-unit and report-link layout. Period, duration and export semantics stay the same.

## Measured comparison

The pre-change staged build reproduced the Google overlap in Playwright WebKit 26.5. At 1920 px the 869 px SVG extended 537 px below the start of the daily values disclosure. At 1440 px it extended 291 px below. At 320 px the original plot collapsed to 155 px. Chromium contained the plot in the original fixture.

After the fix, the chart stayed above both the disclosure and the breakdown at 320, 390, 768, 1440 and 1920 px in both engines. The regression requires a plot at least 180 px tall and checks that the disclosure still opens. A second browser regression verifies the aligned Time controls, selected option state, popup bounds on a 390 × 490 viewport, Escape focus return, keyboard selection, and submission of the Time period and Notification date. The visual comparison was unscored.

The before and after files under `/private/tmp/portal-lyra-1217` use fictional data. Compare `webkit-before/google-trend-1920.png` with `webkit-after/google-trend-1920.png`, and `before-layout/time-light.png` with `chromium-final/time-light.png`. Menu examples are in `chromium-final/time-menu-dark.png` and `chromium-final/time-menu-light.png`.

## Verification and scope

The credential-free copy passed lint, no-emit TypeScript, 101 unit results, replay of all 156 migrations with 30 SQL fixtures, five HTTP tests and 77 Chromium results including 22 nested route cases. After a final Time header alignment adjustment, a fresh production build and the two focused tests passed in both Chromium and WebKit.

On the final build and realistic local database, the invitation filters, Google and Time loading checks, and scoped CSV exports passed. Native PostgreSQL matched the expected visibility, start and review decisions for the 48 staff accounts. The 28 rendered destinations passed 280 layout observations in each direction, across five widths and two themes. The 56 mobile axe scans found no violations. The forced RTL pass checks layout direction. Manual Arabic and screen-reader review remain open. Logs are in `/private/tmp/portal-lyra-1217` under `final-ci.log`, `chromium-final.log`, `webkit-after.log` and `seed-*.log`.

The changes require no database migration. Existing workspace scoping, export access and feature checks stay server-side. No live provider checks, hosted deployment or autonomous attack scan took place. The user kept the earlier choice of local measurements without independent judging. The [previous verification](resume-verification.md) and [requirement ledger](requirements-matrix.md) cover the broader roadmap and its remaining gates.
