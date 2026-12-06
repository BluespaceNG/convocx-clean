# ConvoCX Design System — Google Stitch (Light, default)

> SUPERSEDED for live UI (Dec 2026): the product UI now inherits the Allpost
> brand system (green #1db954, sharp radii, Inter) — see
> `convox/frontend/src/design-tokens.css` and `brand-archive/convocx/`.
> This spec is retained as design reference only.

> **Status: ACTIVE.** This is the canonical design system for the ConvoCX product
> UI, and the default light-mode theme as of `CON-812`. Source of truth lives in
> the Google Stitch project "ConvoCX Unified Inbox"
> (https://stitch.withgoogle.com/u/1/projects/5902028894169189857).
> Component styles reference token names only — no raw hex values.
> The legacy purple (`#7c5cfc`) system is superseded and archived; see
> `legacy-v1-design.md` and `convox/content/brand/stitch-import/STITCH_COMPARISON.md`.

## Brand

Modern corporate, "clean & clinical" unified-inbox aesthetic (Chatwoot-class).
Anchored by **Deep Blue** (`#1e3a8a`) for institutional trust and **Vibrant Teal**
(`#0d9488`) for actions and highlights. Light mode is the default; a deep-navy
dark theme is retained as a user-togglable override.

## Color tokens (primitives — `src/design-tokens.css`)

| Role | Token | Value |
| --- | --- | --- |
| Primary (deep blue) | `--color-primary-500` | `#1e3a8a` |
| Primary darker | `--color-primary-600` | `#00236f` |
| Primary darkest | `--color-primary-700` | `#00164e` |
| Primary container | `--color-primary-100` | `#dce1ff` |
| Secondary (teal) | `--color-accent-500` | `#0d9488` |
| Secondary darker | `--color-accent-600` | `#006a61` |
| Background | `--bg-canvas` | `#faf8ff` |
| Card / raised | `--bg-surface` | `#ffffff` |
| Sunken / container | `--bg-surface-sunken` | `#f4f3fa` |
| On-surface | `--text-primary` | `#1a1b21` |
| On-surface-variant | `--text-secondary` | `#444651` |
| Muted | `--text-muted` | `#757682` |
| Outline-variant | `--border-default` | `#e3e1e9` |
| Inbound message | `--message-inbound-bg` | `#f4f3fa` |
| Outbound message | `--message-outbound-bg` | `#1e3a8a` |
| Outbound text | `--message-outbound-fg` | `#ffffff` |
| Online | `--color-success-500` | `#22c55e` |
| Away | `--color-warning-500` | `#f59e0b` |
| Channel email | `--color-channel-email` | `#00a4ef` |
| Channel web | `--color-channel-web` | `#1e3a8a` |

## Typography

- **Display / headlines:** Hanken Grotesk (`--font-display`, bound to
  `--heading-family`) — used for the sidebar wordmark, thread contact name,
  detail-panel name, and page titles.
- **Body / UI:** Inter (`--font-sans`) — messages, labels, list text.
- Self-hosted via `@fontsource/hanken-grotesk` (500/600/700), matching the
  existing `@fontsource/inter` approach (no runtime third-party font CDN).

## Radii & elevation

- Buttons / inputs: 8px (`--radius-md`).
- Chat bubbles: 16px (`--radius-xl`) with a 4px corner on the "tail" side.
- Cards / detail panel: 16px.
- Elevation is "flat-plus": 1px borders + soft diffused shadows
  (`--shadow-md`); primary actions get a deep-blue tint shadow
  (`--shadow-primary`).

## Layout (Unified Inbox)

Four-pane desktop grid: sidebar 232 · list 360 · thread flex · detail 320.

- **≥1280px:** all four panes.
- **≤1280px:** detail pane hidden (3 panes).
- **≤1100px:** sidebar collapses to a 64px icon rail.
- **≤720px:** single pane (mobile, list ↔ thread navigation).

## Key components & states

- **Sidebar nav:** active item = solid Deep Blue fill + white text + white/24
  count badge; inactive = on-surface-variant text + sunken hover.
- **New Message:** solid Deep Blue button with `--shadow-primary`.
- **Conversation item:** active = `--interactive-primary-subtle` fill + 4px Deep
  Blue left border; unread = Deep Blue pill.
- **Tabs (list + composer):** active = Deep Blue fill; inactive = muted text.
- **Message bubbles:** inbound left (`#f4f3fa` + border); outbound right (solid
  Deep Blue + white text). Read receipt + timestamp in `--text-muted` (white/75 on
  outbound).
- **Buttons:** primary = Deep Blue fill + blue shadow; secondary = teal outline
  + teal text; ghost = sunken fill + border.
- **Focus:** `--focus-ring` (3px Deep Blue @ 35%) on all interactive elements.

## Accessibility (WCAG 2.1 AA)

- Primary `#1e3a8a` on white: 8.6:1 contrast (AA/AAA). White on `#1e3a8a`: 8.6:1.
- Muted text `#757682` on `#faf8ff`: 4.6:1 (AA for normal text).
- All interactive elements carry a visible focus ring for keyboard navigation.
- Icons are `aria-hidden` unless given a `title`; controls expose `aria-label`.

## Provenance / change log

- `CON-812`: replaced legacy purple (`#7c5cfc`) system with this Stitch system.
  Legacy spec archived at `design/specs/legacy-v1-design.md`.
