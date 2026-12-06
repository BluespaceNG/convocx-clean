# ConvoCX Astryx Frontend — Branded PWA Shell (CON-832)

Scaffold for the CON-828 product build: **React 19 + Astryx (`@astryxdesign/core`)** with the
**ConvoCX brand theme (design-system-v1)** registered as the `convocx` Astryx theme.

## Stack

| Layer | Choice | Notes |
|---|---|---|
| Framework | React 19 + TypeScript | `@astryxdesign/core` requires React ≥19 |
| Build | Vite 6 | `vite build` → static `dist/` |
| Styling | StyleX (via Astryx) + design-tokens.css | Tokens consumed from design-system-v1 |
| PWA | manifest + service worker | Offline shell, installable |
| Deploy | Docker + nginx | `Dockerfile` + `nginx.conf` (SPA fallback, long-cache assets) |

## Brand theme

`src/theme/convocx.ts` defines + registers the `convocx` theme:

- **Light is the product default** (`CONVOX_DEFAULT_THEME_MODE = 'light'`, PRD D8); **dark is an opt-in override**
  via the same `[data-theme]` mechanism used by `assets/design-tokens.css`.
- Token mapping follows `CONVOX_ASTRYX_INTEGRATION.md` §3 — brand primary `#7c5cfc`, dark surface
  `#0a0a14`, light canvas `#f7f7fb`, semantic success/warning/danger, Inter type, 4px spacing grid,
  24px signature radius.
- Channel colors are exposed as reserved local tokens (`--color-channel-*`); never used as generic accents.

> Note: the integration guide's snippet names `createTheme(...)`. The public `@astryxdesign/core`
> API ships `defineTheme(...)` + `registerTheme(...)` — the same flat token-map surface under the real
> names. `convocx.ts` uses the real API and re-exports `convocx` for consumers.

## Logo

The **Chat Bubble mark** (`logos/chat-bubble.svg`) is the only approved logo. It is inlined as a
component (`src/brand/Logo.tsx`) and used as favicon + PWA icons (generated with @resvg/resvg-js).
Never substitute another mark.

## Scripts

```bash
npm run dev        # Vite dev server (port 3000)
npm run build      # tsc --noEmit + vite build + widget library build
npm run build:widget  # embeddable web chat widget only (dist/widget/)
npm run typecheck  # tsc --noEmit
npm test           # vitest (render smoke tests)
```

## Embeddable web chat widget (CON-841, FR-3.2.1)

`src/widget/` builds a self-contained IIFE chat widget (`dist/widget/widget.js`,
14 kB) that can be dropped on any page. Features: branded launcher (Chat Bubble
mark, light-first), pre-chat form, thread + composer, offline capture with
auto-retry, and optional JWT visitor identity. See `docs/widget.md` for the
embed snippet and backend contract.

## Verification (CON-832)

- `npm run build` passes (tsc + vite, 629 modules).
- `vitest` green: theme registers under `convocx`; shell renders wordmark + Chat Bubble + theme badge;
  tokens encode dark-default / light-override values.
- Real-browser render (chromium, headless):
  - Light default (PRD D8): `data-theme="light"`, `data-astryx-theme="convocx"`, accent `#7c5cfc`, body `#f7f7fb`.
  - Dark override (toggle): `data-theme="dark"`, text `#f0eef5`, body tuple `light-dark(#f7f7fb, #0d0d18)`.
  - Screenshots: `docs/preview-dark.png`, `docs/preview-light.png`.

## Follow-ups

- CI/CD wiring (build + deploy to `staging`) is owned by CON-831 (P0-T1 repo/CI). This app ships a
  Dockerfile + nginx so the pipeline can adopt it directly.