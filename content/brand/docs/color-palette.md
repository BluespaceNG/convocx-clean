# Color Palette — ConvoCX

## Brand Colors

| Name | Hex | RGB | HSL | Usage |
|------|-----|-----|-----|-------|
| **Primary Violet** | `#7C3AED` | 124, 58, 237 | 262°, 83%, 58% | CTAs, links, active states, icon |
| **Violet Dark** | `#5B21B6` | 91, 33, 182 | 263°, 70%, 42% | Hover states, dark accents |
| **Violet Light** | `#8B5CF6` | 139, 92, 246 | 259°, 86%, 66% | Highlights, gradients |
| **Emerald Accent** | `#059669` | 5, 150, 105 | 160°, 94%, 30% | Success states, secondary CTAs |
| **Emerald Light** | `#10B981` | 16, 185, 129 | 160°, 84%, 40% | Success highlights |
| **Amber Accent** | `#F59E0B` | 245, 158, 11 | 38°, 92%, 50% | Warnings, attention states |

## Neutral Scale (Dark Mode — Default)

| Name | Hex | RGB | Usage |
|------|-----|-----|-------|
| **Dark BG** | `#0F172A` | 15, 23, 42 | Page background (default) |
| **Card BG** | `#1E293B` | 30, 41, 59 | Card backgrounds |
| **Surface** | `#334155` | 51, 65, 85 | Borders, dividers |
| **Muted Text** | `#94A3B8` | 148, 163, 184 | Secondary text |
| **Light Text** | `#F1F5F9` | 241, 245, 249 | Primary text on dark |

## Neutral Scale (Light Mode)

| Name | Hex | RGB | Usage |
|------|-----|-----|-------|
| **Light BG** | `#F8FAFC` | 248, 250, 252 | Page background |
| **Light Card** | `#FFFFFF` | 255, 255, 255 | Card backgrounds |
| **Light Border** | `#E2E8F0` | 226, 232, 240 | Borders |
| **Light Muted** | `#64748B` | 100, 116, 139 | Secondary text |
| **Light Text** | `#1E293B` | 30, 41, 59 | Primary text on light |

## Semantic Colors

| Token | Hex | Usage |
|-------|-----|-------|
| **Success** | `#059669` | Confirmation, delivered, online |
| **Warning** | `#F59E0B` | Attention, pending, unread |
| **Error** | `#DC2626` | Failure, undelivered, offline |
| **Info** | `#3B82F6` | Information, tips, hints |

## Channel Colors

Colors used to distinguish messaging platforms in the unified inbox.

| Channel | Hex | Usage |
|---------|-----|-------|
| **WhatsApp** | `#25D366` | WhatsApp message indicator |
| **Telegram** | `#0088CC` | Telegram message indicator |
| **Email** | `#64748B` | Email message indicator |
| **Twitter/X** | `#1DA1F2` | Twitter message indicator |
| **Instagram** | `#E4405F` | Instagram message indicator |
| **LinkedIn** | `#0A66C2` | LinkedIn message indicator |
| **Facebook** | `#1877F2` | Facebook message indicator |

## Accessibility Compliance

| Combination | Ratio | WCAG AA | WCAG AAA |
|-------------|-------|---------|----------|
| Light Text (#F1F5F9) on Dark BG (#0F172A) | 14.3:1 | ✅ | ✅ |
| White (#FFFFFF) on Primary Violet (#7C3AED) | 5.4:1 | ✅ | ❌ |
| Light Text (#1E293B) on White (#FFFFFF) | 13.5:1 | ✅ | ✅ |
| Muted Text (#94A3B8) on Dark BG (#0F172A) | 6.3:1 | ✅ | ✅ |
| Emerald (#059669) on Dark BG (#0F172A) | 4.8:1 | ✅ | ❌ |
| Primary Violet (#7C3AED) on Dark BG (#0F172A) | 4.6:1 | ✅ | ❌ |
| Amber (#F59E0B) on Dark BG (#0F172A) | 6.2:1 | ✅ | ✅ |

## Usage Rules

- Primary Violet for main CTAs and interactive elements
- Emerald for success states, confirmation, and "connected" indicators
- Amber for warnings and unread/attention indicators
- Channel colors only for distinguishing platforms — never for UI chrome
- Never use brand colors for body text — use neutral grays
- Maintain minimum 4.5:1 contrast for all text
- Dark mode is the default presentation
