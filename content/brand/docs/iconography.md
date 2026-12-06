# Iconography — ConvoCX

## Library

**Lucide** — MIT-licensed, consistent 1.5px stroke, designed at 24×24 viewBox.

```html
<!-- CDN (Icons only, no runtime) -->
<script src="https://unpkg.com/lucide@latest"></script>
<script>lucide.createIcons();</script>

<!-- Usage -->
<i data-lucide="message-circle" class="icon-md"></i>
```

## Sizes

| Token | Dimensions | Usage |
|-------|-----------|-------|
| `xs` | 12×12px | Badges, inline indicators |
| `sm` | 16×16px | Sidebar nav, conversation list |
| `md` | 20×20px | Toolbar, card headers |
| `lg` | 24×24px | Empty states, section headers |
| `xl` | 32×32px | Hero, marketing pages |

## Color Rules

- Navigation: `var(--sidebar-text)` default, `var(--sidebar-text-active)` active
- Toolbar/actions: `var(--text-secondary)`, `var(--text-primary)` on hover
- CTAs: `var(--color-primary)` for interactive, white for primary button icons
- Connected/success: `var(--color-accent)`
- Warning: `var(--color-warning)`
- Danger: `var(--color-error)`
- Muted/disabled: `var(--text-muted)`

## Icon Assignment by Context

### Sidebar Navigation

| Label | Icon |
|-------|------|
| Inbox | `inbox` |
| Assigned | `user-check` |
| Snoozed | `clock` |
| Resolved | `archive` |
| Settings | `settings` |

### Channel Indicators

| Channel | Icon |
|---------|------|
| WhatsApp | `message-circle` |
| Telegram | `send` |
| Email | `mail` |
| Twitter/X | `twitter` |
| Instagram | `instagram` |
| LinkedIn | `linkedin` |
| Facebook | `facebook` |

### Toolbar / Actions

| Action | Icon |
|--------|------|
| Search | `search` |
| Assign | `user-plus` |
| More options | `more-horizontal` |
| Attach file | `paperclip` |
| Emoji | `smile` |
| Send | `send` |
| Archive | `archive` |
| Snooze | `clock` |
| Resolve | `check-circle` |
| Reopen | `rotate-ccw` |

### Settings Navigation

| Section | Icon |
|---------|------|
| Channels | `blocks` |
| Team | `users` |
| Routing | `git-branch` |
| Billing | `credit-card` |
| Profile | `user` |
| Notifications | `bell` |
| API Keys | `key` |
| Webhooks | `webhook` |

### Status Indicators

| Status | Icon |
|--------|------|
| Online | `circle` (filled, `--badge-online`) |
| Away | `clock` (`--badge-away`) |
| Offline | `circle` (`--text-muted`) |
| Error/Warning | `alert-triangle` |
| Success | `check-circle` |
| Info | `info` |

## Usage Rules

- **One icon context per view.** Don't use both a filled and outlined variant of the same icon on one screen.
- **Stroke weight at 1.5px.** Lucide's default. Never artificially double strokes.
- **Channel colors at icon-size only.** Channel-colored icons stay at `sm` (16px). Larger icons revert to neutral.
- **No icon-only buttons without labels.** Every icon button has a `title` attribute or visible label.
- **Icons match text direction.** Left-pointing arrows stay left-pointing even in RTL (no auto-flip unless the product direction changes).
- **Prefer filled icons for status.** `circle` with fill for online/offline. Outlined for inactive.
- **No decorative-only icons.** Every icon must convey information or afford action.

## CSS Helpers

```css
.icon-xs  { width: 12px; height: 12px; }
.icon-sm  { width: 16px; height: 16px; }
.icon-md  { width: 20px; height: 20px; }
.icon-lg  { width: 24px; height: 24px; }
.icon-xl  { width: 32px; height: 32px; }

.icon-primary   { color: var(--color-primary); }
.icon-accent    { color: var(--color-accent); }
.icon-muted     { color: var(--text-muted); }
.icon-danger    { color: var(--color-error); }
.icon-warning   { color: var(--color-warning); }
```
