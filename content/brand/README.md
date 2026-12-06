# ConvoCX — Brand Assets

## Directory Structure

```
content/brand/
├── README.md                ← This file — master index
├── logos/                   ← SVG logo variants
│   ├── logo.svg             ← Horizontal (icon + wordmark) — primary
│   ├── logo-icon.svg        ← Icon only (message bubble motif)
│   ├── logo-wordmark.svg    ← Wordmark only
│   └── logo-stacked.svg     ← Stacked vertical layout
├── styles/                  ← CSS and design tokens
│   └── design-tokens.css    ← CSS custom properties for the design system
├── mockups/                 ← Dashboard UI rebrand exploration
│   ├── inbox.html           ← Inbox view (sidebar + conversation list)
│   ├── conversation.html    ← Message thread view + composer
│   └── settings.html        ← Settings (channels, profile, team, prefs)
└── docs/                    ← Brand documentation
    ├── brand-guidelines.md  ← Master brand guidelines
    ├── brand-voice.md       ← Voice and messaging framework
    ├── color-palette.md     ← Full color specifications
    └── typography.md        ← Type scale and font usage
```

## Logo Variants

| Variant | File | Preview |
|---------|------|---------|
| Horizontal | `logos/logo.svg` | Primary logo — use by default |
| Icon | `logos/logo-icon.svg` | Square icon — favicon, app icon |
| Wordmark | `logos/logo-wordmark.svg` | Text only |
| Stacked | `logos/logo-stacked.svg` | Icon above text |

## Colors

| Token | Hex | Usage |
|-------|-----|-------|
| Primary Violet | `#7C3AED` | CTAs, links, icon |
| Emerald | `#059669` | Success, secondary accent |
| Dark BG | `#0F172A` | Default background |
| Light Text | `#F1F5F9` | Text on dark |

## Fonts

| Usage | Font | Weight |
|-------|------|--------|
| Headings | Inter | 600–700 |
| Body | Inter | 400 |
| Code | JetBrains Mono | 400 |

## Core Message

"Every conversation, one inbox."
