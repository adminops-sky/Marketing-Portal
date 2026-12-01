# Marketing Portal Design

## Direction

An operations workspace using the shadcn Base Lyra taupe preset and a burnt orange accent. The overview leads with workspace state, then listening activity and work in progress. A large chart and a compact work queue share the first viewport. Tables and forms use the same edges and spacing as the dashboard. The interface uses project and source names and explicit empty coverage states.

Marketing Portal uses the supplied SVG mark and a text wordmark. The task board groups work by status and gives each card a compact move menu for keyboard and touch. Integrations puts the MCP endpoint and copyable prompts together, with Meta and provider credentials below.

## Tokens

The canvas, items, borders and sidebar derive from the shared shadcn CSS variables in `app/globals.css`. Status badges pair color with text. System appearance controls the light and dark palettes.

Geist is used for interface text, Oxanium for page headings, and tabular numbers for timers, charts and headline counts. The interface uses thin borders, visible focus, and descriptive control labels. The shadcn sidebar opens in a sheet on mobile and collapses to an icon rail with the same SVG mark on desktop. Tooltips name each destination. Workspace and account menus keep keyboard focus, while the Signals filters use the same popup styling. Complex grids reflow into single-column stacks. Loading skeletons identify the destination and respect reduced motion.
