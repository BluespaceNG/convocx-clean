# ConvoCX Standalone Brand — ARCHIVED (2026-12-06)

This directory preserves the original ConvoCX product identity for **future
standalone use** (`convocx.com` as its own product, Phase 4 of the master plan).
It is reference-only: **nothing in `brand-archive/` is imported by the app.**
The live UI follows the Allpost brand system (`../design-tokens.css`).

## What is preserved here

- `design-tokens.convocx-legacy.css` — full ConvoCX token system as shipped
  pre-alignment (Stitch v2 violet/teal era).
- `design-tokens.astryx-legacy.json` — the Astryx-shell token mirror of the
  same identity.

## The archived identity (summary)

- Brand primary violet scale: 50 `#f4f1fe` → 500 `#7c5cfc` → 950 `#24115c`
  (600 `#6a3fff` AA on light, 700 `#5124d8` AAA on light).
- Accent teal scale around `#06b6d4`.
- Display wordmark: "Convo" (600) + "CX" (800). Logo: chat-bubble outline in
  brand primary `#7c5cfc`, white body, three white dots. Files (kept in tree):
  `../../logos/logo-main.svg` (no-background master),
  `../../logos/logo-on-primary.svg` (rounded-square, for primary surfaces),
  `../../logos/logo-icon.svg` (app icons/favicons only).
- Radii: 4/8/12/16/24 + pill/circle; messages 16px.
- Type: Inter (shared with Allpost — no change needed on convergence).

## Convergence record (Dec 2026)

Live UI re-skinned to the Allpost live theme (`app_color: custom` from Mixpost):
primary green scale 500 `#1db954` (700 `#13823b`, 800 `#156633`,
900 `#13542c`), success `#00714a`, info `#255999`, warning `#cc893d`,
danger `#a33131`, sharp radii (`--radius-md: 6px`), Inter.
The bubble mark artwork is unchanged; only its live colourway follows Allpost.
