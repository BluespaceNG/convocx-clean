# ConvoCX — Brand Guidelines

## 1. Brand Overview

**Name:** ConvoCX
**Tagline:** Every conversation, one inbox.
**One-liner:** ConvoCX unifies WhatsApp, Telegram, email, and social media messages into a single inbox — so your team never misses a customer conversation.

### Mission
Make customer communication seamless by bringing every channel into one place.

### Vision
A world where businesses never lose a customer conversation across any platform.

### Values
- **Connected** — One inbox, every channel. Nothing falls through the cracks.
- **Accessible** — Simple enough for any team. No training required.
- **Reliable** — Messages never lost. Inbox always in sync.
- **Open** — Built on open standards. Own your data.

## 2. Brand Positioning

**Positioning statement:**
> For teams overwhelmed by managing customer conversations across WhatsApp, Telegram, email, and social media, ConvoCX is the unified inbox that brings every message into one place — so you reply faster and never miss a conversation.

**Key differentiators:**
- One inbox for every messaging channel
- Connect channels in under 30 seconds
- Real-time sync across all platforms
- Self-hosted — you own your data
- Built by Bluespace Technology — open-source DNA

**Competitive frame:**
- vs. Intercom/Zendesk: Fraction of the cost. Self-hosted. No enterprise bloat.
- vs. Switching tabs: One inbox. Every reply. No context switching.
- vs. WhatsApp Business API alone: Multi-channel from day one.

## 3. Logo Usage

### Logo Mark
The ConvoCX logo combines a message bubble motif with a connecting thread — representing conversations flowing into one place.

### Logo Variants

| Variant | File | Use Case |
|---------|------|----------|
| Horizontal | `logos/logo.svg` | Default — website header, app header |
| Icon only | `logos/logo-icon.svg` | Favicon, app icon, social profile photo |
| Wordmark | `logos/logo-wordmark.svg` | Tight spaces, email signatures |
| Stacked | `logos/logo-stacked.svg` | Vertical layouts, mobile |

### Clear Space
Minimum clear space: 1x the height of the icon on all sides.

### Minimum Sizes
- Icon: 24px height
- Horizontal: 140px width
- Wordmark: 100px width

### Prohibited
- Stretching or distorting
- Recoloring (except approved monochrome variants)
- Adding drop shadows or effects
- Placing on low-contrast backgrounds (minimum 4.5:1 ratio)
- Rotating or tilting

### Production Note
Horizontal and wordmark variants use `<text>` elements referencing Inter Bold. For production distribution (favicons, social avatars, app icons), convert text to outlines using a vector editor (Figma, Illustrator, Inkscape) to ensure consistent rendering when Inter is not available in the SVG context. The icon-only variant (`logo-icon.svg`) is already fully path-based.

## 4. Color Palette

See [color-palette.md](color-palette.md) for full details.

**Quick reference:**
- Primary Violet: `#7C3AED`
- Violet Dark: `#5B21B6`
- Emerald Accent: `#059669`
- Dark BG: `#0F172A`
- Light Text: `#F1F5F9`

## 5. Typography

See [typography.md](typography.md) for full details.

**Fonts:** Satoshi (display/logo), Inter (UI/body), JetBrains Mono (code)

**Quick reference:**
- H1: 2.5rem / 700 / Satoshi
- H2: 2rem / 600 / Inter
- Body: 1rem / 400 / Inter
- Code: 0.875rem / 400 / JetBrains Mono

## 6. Brand Voice

See [brand-voice.md](brand-voice.md) for full details.

**Voice: Connected, Efficient, Friendly, Clear, Reliable**

## 7. Iconography

See [iconography.md](iconography.md) for icon library, sizing, and usage rules.

**Quick reference:**
- Library: Lucide (MIT, 1.5px stroke, 24×24 viewBox)
- Sizes: xs (12px) through xl (32px)
- Colors: Neutral for chrome, brand colors for status/action

## 8. Design Tokens

See [design-tokens.css](../styles/design-tokens.css) for CSS custom properties.

Sections: Brand Colors, Dark/Light Mode, Sidebar, Channel Colors, Typography, Spacing, Border Radius, Shadows, Transitions, Z-Index, Gradients, Glow, Ring/Focus, Layout, Breakpoints, Inbox Layout, Avatars, Touch, Badges & Indicators.

## 9. Application Guidelines

### Inbox UI (Dark Mode — Default)
- Background: `#0F172A`
- Sidebar: `#0B1120` (slightly darker for depth)
- Cards/Message panels: `#1E293B`
- Primary text: `#F1F5F9`
- CTAs: Primary Violet `#7C3AED`
- Connected/Success: Emerald `#059669`
- Channel indicators: Use channel colors sparingly

### Marketing Website
- Hero: Dark BG with violet gradient overlay
- Cards: Dark card backgrounds on dark BG
- CTAs: Violet buttons, emerald for secondary
- Screenshots: Product UI on device mockups
- Testimonials: Card layout with avatar + quote

### Social Media
- Profile photo: Icon on dark card background
- Cover images: Dark BG with violet gradient, logo centered
- Posts: Light text on dark, product screenshots over stock photos

### Product UI
- Sidebar: Darker than main content for depth (`#0B1120`)
- Active conversation: Violet left-border accent
- Unread badges: Violet pill with white text
- Online indicators: Emerald dot
- Message composer: Fixed bottom, dark surface background
- Empty states: Centered, encouraging, with channel connection CTA

## 10. Component Patterns

### Buttons
| Variant | Background | Text | Border | Hover |
|---------|------------|------|--------|-------|
| Primary | `#7C3AED` | White | None | `#5B21B6` |
| Secondary | Transparent | `#7C3AED` | `#7C3AED` | `#F5F3FF` bg |
| Ghost | Transparent | `#94A3B8` | None | `#1E293B` bg |
| Danger | `#DC2626` | White | None | `#B91C1C` |

### Cards
| Variant | Background | Border | Shadow |
|---------|------------|--------|--------|
| Default | `#1E293B` | None | None |
| Elevated | `#1E293B` | `#334155` | `shadow-md` |
| Interactive | `#1E293B` | None | None (hover: `#334155` bg) |

### Input Fields
- Background: `#1E293B`
- Border: `#334155`
- Focus: `#7C3AED` border, violet ring
- Placeholder: `#64748B`
- Text: `#F1F5F9`
- Height: 40px (default), 36px (compact)

### Message Bubbles
| Type | Background | Text | Border Radius |
|------|------------|------|---------------|
| Inbound | `#1E293B` | `#F1F5F9` | 0 12px 12px 12px |
| Outbound | `#7C3AED` | White | 12px 0 12px 12px |
| System | `#334155` | `#94A3B8` | 8px |

### Avatars
- Shape: Circle (`radius-full`)
- Sizes: sm (24px), md (40px), lg (48px), xl (64px)
- Fallback: Initials on violet background
- Group: Overlapping with -8px offset

## 11. Brand Assets Checklist

- [x] Horizontal logo (SVG)
- [x] Icon logo (SVG)
- [x] Wordmark (SVG)
- [x] Stacked logo (SVG)
- [ ] Favicon (ICO + PNG)
- [ ] Social profile photo (PNG)
- [ ] Cover image template
- [ ] App icon (PNG, sizes for PWA)
- [ ] Brand guide PDF
