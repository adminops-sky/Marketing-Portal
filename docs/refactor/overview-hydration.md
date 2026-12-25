# Overview and invitation verification

## Scope

The Command center keeps the Base Lyra palette, Oxanium headings, Geist text and independent Cairo date filters. The header offers a grouped Sections menu with only the viewer's destinations. Its links close the menu and focus the first control in the destination. Escape restores the trigger. On larger screens the team activity chart shares its date range with a queue of up to five open tasks. The queue uses the existing authorized analytics response. Personal work and progress retain their own ranges.

The client and project charts use an integer scale based on the busiest row. If two names would have the same shortened prefix, the chart uses a distinguishing branch name or the end of the name. Full names remain in the tables.

## Reproduction and fix

On the pre-change build a browser using “at” between a medium date and a short time produced React error 418 on pending invitations. The server had joined the same parts with a comma. The browser regression supplies this alternate formatter and checks the invited and expiry text after the checkboxes become interactive. The bulk deletion assertion waits for the refreshed empty list because the success message can precede the refreshed server content.

The shared `formatPortalTime` implementation uses Cairo wall-clock parts with stable English month names, punctuation and AM/PM spacing. The original `time` attributes and expiry values used to validate mutations are unchanged. The supplied timestamp displays as “Dec 7, 2026, 12:37 PM”. Unit coverage includes a year boundary at midnight and the Cairo summer offset. No hydration warnings were suppressed.

## Measurements

The original realistic desktop capture placed Team totals about 367 px from the top at 1440 × 900, with the plot below the viewport. The redesigned section starts at 174 px. The first due item starts at 513 px and the plot at 626 px. At 390 × 780 the totals start at 206 px, previously about 387 px. For a member at 1440 px the first plot moved from 1191 px in the initial revision to 757 px after pairing personal work with progress.

| Evidence | Result |
| --- | --- |
| `tests/portal-time.test.ts` and `tests/browser/portal-v5-regression.mjs` | The timestamp regression failed on the baseline and passed with the fix on Next 16.4.6 Turbopack and a local production build. Selection, confirmation and cancellation still work. |
| `tests/browser/feature-routes.mjs` | Section grouping, Escape, focus inside the chosen section, forced colors and resizing passed. The initial menu stayed open on anchor navigation. Enabling close on selection fixed it. |
| Local test runs | Lint, TypeScript, 116 Node results, 33 SQL files, 322 RPC and 23 table contracts, eight HTTP and 84 Chromium results passed. Browser results include nested route cases. The final chart label refinement was tested separately with the seeded production build. |
| `tests/seed/browser.mjs` and local layout inspection | Five due items sorted by date, drill-through to the selected task, all 16 section date controls, keyboard navigation and six distinct client labels. The fixture uses local Auth and real PostgreSQL through PostgREST. |
| Layout and accessibility | Super Admin, owner and member at 320, 390, 768, 1024 and 1440 px, two themes and both normal and forced RTL directions. 60 repeated layout measurements, six mobile axe scans. No document overflow, page errors or reported axe violations. Manual screen reader testing remains open. |

Temporary evidence is under `/private/tmp/portal-evening-1217`. See `invites-red.log`, `dev-invites.log`, `overview-local.log`, `final-browser.log`, `overview-build.log`, `overview-seed.log`, `matrix/` for the baseline and `design-final/` for the redesign. The launch script and screenshots are local only. This change needs no database migration.
