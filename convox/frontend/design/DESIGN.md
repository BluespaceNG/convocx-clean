---
name: Modern Enterprise
colors:
  surface: '#12121d'
  surface-dim: '#12121d'
  surface-bright: '#393844'
  surface-container-lowest: '#0d0d17'
  surface-container-low: '#1b1b25'
  surface-container: '#1f1f29'
  surface-container-high: '#292934'
  surface-container-highest: '#34343f'
  on-surface: '#e4e1f0'
  on-surface-variant: '#c9c4d8'
  inverse-surface: '#e4e1f0'
  inverse-on-surface: '#302f3b'
  outline: '#938ea1'
  outline-variant: '#484555'
  surface-tint: '#cabeff'
  primary: '#cabeff'
  on-primary: '#32009a'
  primary-container: '#947dff'
  on-primary-container: '#2b0088'
  inverse-primary: '#613de0'
  secondary: '#45dfa4'
  on-secondary: '#003825'
  secondary-container: '#00bd85'
  on-secondary-container: '#00452e'
  tertiary: '#f9bd22'
  on-tertiary: '#402d00'
  tertiary-container: '#b88900'
  on-tertiary-container: '#372700'
  error: '#ffb4ab'
  on-error: '#690005'
  error-container: '#93000a'
  on-error-container: '#ffdad6'
  primary-fixed: '#e6deff'
  primary-fixed-dim: '#cabeff'
  on-primary-fixed: '#1c0062'
  on-primary-fixed-variant: '#4918c8'
  secondary-fixed: '#68fcbf'
  secondary-fixed-dim: '#45dfa4'
  on-secondary-fixed: '#002114'
  on-secondary-fixed-variant: '#005137'
  tertiary-fixed: '#ffdf9f'
  tertiary-fixed-dim: '#f9bd22'
  on-tertiary-fixed: '#261a00'
  on-tertiary-fixed-variant: '#5c4300'
  background: '#12121d'
  on-background: '#e4e1f0'
  surface-variant: '#34343f'
  bg-muted: '#111122'
  bg-card: '#1a1a2e'
  border: '#2a2a45'
  text-muted: '#9994b8'
  text-dim: '#6b6590'
  channel-social: '#f472b6'
  channel-chat: '#60a5fa'
  channel-email: '#fbbf24'
  channel-web: '#a78bfa'
  channel-voice: '#fb923c'
  danger: '#f87171'
typography:
  display:
    fontFamily: Inter
    fontSize: 36px
    fontWeight: '800'
    lineHeight: '1.2'
    letterSpacing: -1px
  h1:
    fontFamily: Inter
    fontSize: 28px
    fontWeight: '700'
    lineHeight: '1.3'
    letterSpacing: -0.5px
  h2:
    fontFamily: Inter
    fontSize: 20px
    fontWeight: '600'
    lineHeight: '1.4'
  h3:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '600'
    lineHeight: '1.5'
  body:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '500'
    lineHeight: '1.6'
  caption:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '400'
    lineHeight: '1.5'
  overline:
    fontFamily: Inter
    fontSize: 10px
    fontWeight: '700'
    lineHeight: '1.5'
    letterSpacing: 3px
  mono:
    fontFamily: JetBrains Mono
    fontSize: 12.5px
    fontWeight: '400'
    lineHeight: '1.7'
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  full: 9999px
spacing:
  base: 4px
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  2xl: 32px
  sidebar-width: 280px
  list-width: 380px
---

## Brand & Style

The design system embodies a **Modern Enterprise** aesthetic: high-fidelity, technically sophisticated, and hyper-focused. It is engineered for the power user, prioritizing information density without sacrificing clarity. The personality is professional and reliable, utilizing a "Dark-Mode-First" philosophy to reduce visual fatigue during long-winded communication tasks.

The visual language leans into **Minimalism** with a touch of **Glassmorphism**. It utilizes subtle tonal layering and backdrop blurs to establish hierarchy. Surfaces are crisp, with depth indicated through light-based cues (glows and rings) rather than heavy skeuomorphism. This approach creates a "focused" environment where the content—the conversation—remains the singular point of truth.

## Colors

The palette is built on a foundation of deep indigos and rich blacks, providing a high-contrast environment that makes vibrant brand accents pop.

- **Primary & Brand:** The primary violet (`#7c5cfc`) is reserved for core actions, unread indicators, and active navigation states.
- **Semantic Logic:** Green (Emerald) is strictly for success and "online" status; Amber is for warnings and "away" status; Red is for errors and destructive actions.
- **Channel Identification:** Dedicated colors for Social, Chat, Email, Web, and Voice are used exclusively for source identification to prevent cognitive overload.
- **Surface Tiers:**
  - **Level 0:** Primary Background (`#0a0a14`)
  - **Level 1:** Sidebars/Panels (`#111122`)
  - **Level 2:** Cards/Inputs (`#1a1a2e`)

## Typography

This design system uses **Inter** for all UI elements to ensure maximum legibility across different resolutions. To combat the "thinning" effect of light text on dark backgrounds, the standard body weight is bumped to **Medium (500)**.

**Overlines** are used for high-level section identifiers and should always be uppercase with generous letter spacing (3px) to create an editorial feel. For technical content, logs, or code snippets, **JetBrains Mono** is the preferred monospace face.

## Layout & Spacing

The system operates on a rigorous **4px base unit**. All spacing, padding, and margins must be multiples of 4.

The layout follows a **fixed-column model** for enterprise efficiency:
- **Navigation Sidebar:** Fixed at 280px.
- **Conversation List:** Fixed at 380px.
- **Main Content:** Fluid area that expands to fill remaining viewport width.

Gaps between major UI cards should be 12px or 16px, while internal component padding (like inside a button or input) should stick to the 8px or 12px scale.

## Elevation & Depth

Hierarchy is established primarily through **Tonal Layering**. As components rise in importance or "nearness" to the user, their background color becomes lighter:
- **Base Layer:** Deepest dark.
- **In-page Cards:** One step lighter.
- **Overlays/Modals:** The lightest neutral shade.

**Ambient Shadows** are used sparingly:
- **Level 1 (Cards):** Subtle 3px blur for separation.
- **Level 2 (Popovers):** 12px blur with 40% opacity.
- **Level 3 (Modals):** Large 24px diffused shadow to create focus.

**Glassmorphism** is applied to top navigation bars using a 12px backdrop blur to maintain context of the content scrolling beneath.

## Shapes

The shape language is **Rounded**, balancing professional structure with modern softness.

- **Standard Buttons/Inputs:** 8px radius.
- **Cards/Conversation Rows:** 10px radius.
- **Badges/Chips:** Full pill (20px+) for distinct visual separation from interactive buttons.
- **Message Bubbles:** Asymmetrical radius—16px on all corners except for the origin corner (4px) to indicate directionality.

## Components

### Buttons & Inputs
Buttons use an 8px radius. The **Primary Variant** uses a solid brand violet fill with white text. **Ghost Variants** use the muted text color and only show a background on hover. Inputs utilize the card-background (`#1a1a2e`) with a 1px border; on focus, they trigger a 3px soft violet glow.

### Cards
Cards are the primary container for information. They feature a 10px corner radius and a 1px border (`#2a2a45`). Interactive cards shift their background to `#222240` on hover.

### Chips & Badges
Channel identification chips use a pill shape and the specific channel color palette. Status indicators (Online/Away) are small 8px circles placed adjacent to avatars.

### Lists
Conversation lists should have no internal borders; instead, use a 1px divider between items. Active items are highlighted with a subtle primary-pale background tint or a vertical 3px primary-colored bar on the left edge.

### Avatars
Avatars are strictly circular. In list views, they should be 40px; in detail views, 64px. Online status dots overlap the bottom-right quadrant of the avatar.
