# Typography — ConvoCX

## Font Stack

| Usage | Font | Fallback |
|-------|------|----------|
| Display / Logo | Satoshi | 'Inter', system-ui, -apple-system, sans-serif |
| UI / Headings / Body | Inter | system-ui, -apple-system, sans-serif |
| Code / Technical | JetBrains Mono | 'Fira Code', 'Cascadia Code', monospace |

### Loading

```html
<!-- UI font -->
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">

<!-- Display font: Satoshi Bold (used in logo wordmarks and H1 headlines) -->
<link href="https://api.fontshare.com/v2/css?f[]=satoshi@700&display=swap" rel="stylesheet">
```

### Font Usage by Context

- **Satoshi Bold** — Logo wordmarks, H1 page titles, hero headlines. Provides visual distinction from body copy.
- **Inter** — UI components, H2-H4 headings, body text, form labels, buttons, navigation.
- **JetBrains Mono** — Code blocks, technical documentation, terminal output, API examples.

## Type Scale

| Level | Size | Weight | Line Height | Letter Spacing | Usage |
|-------|------|--------|-------------|---------------|-------|
| H1 | 2.5rem (40px) | 700 | 1.1 | -0.02em | Page titles |
| H2 | 2rem (32px) | 600 | 1.2 | -0.01em | Section headers |
| H3 | 1.5rem (24px) | 600 | 1.3 | — | Subsections |
| H4 | 1.25rem (20px) | 500 | 1.4 | — | Card titles |
| Body Large | 1.125rem (18px) | 400 | 1.6 | — | Lead paragraphs |
| Body | 1rem (16px) | 400 | 1.6 | — | Default body text |
| Body Small | 0.875rem (14px) | 400 | 1.5 | — | Captions, footnotes |
| Message Preview | 0.875rem (14px) | 400 | 1.4 | — | Inbox message snippets |
| Sender Name | 0.875rem (14px) | 600 | 1.3 | — | Inbox sender names |
| Timestamp | 0.75rem (12px) | 400 | 1.33 | — | Message timestamps |
| Button | 0.875rem (14px) | 600 | 1 | — | CTA buttons |
| Code | 0.875rem (14px) | 400 | 1.5 | — | Inline code, code blocks |
| Label | 0.75rem (12px) | 600 | 1.33 | 0.05em | Tags, badges, form labels |
| Stat | 1.75rem (28px) | 700 | 1.1 | -0.01em | Dashboard metrics, KPIs |

## Responsive Scale

| Level | Mobile | Tablet | Desktop |
|-------|--------|--------|---------|
| H1 | 1.75rem (28px) | 2rem (32px) | 2.5rem (40px) |
| H2 | 1.5rem (24px) | 1.75rem (28px) | 2rem (32px) |
| H3 | 1.25rem (20px) | 1.25rem (20px) | 1.5rem (24px) |
| Body | 0.938rem (15px) | 1rem (16px) | 1rem (16px) |

## Inbox Typography Patterns

The unified inbox is the core UI surface. These patterns keep messages scannable.

### Message List Item
```
[Sender Name]  600, 0.875rem, #F1F5F9
[Timestamp]    400, 0.75rem, #94A3B8
[Preview]      400, 0.875rem, #94A3B8 (2-line clamp)
[Channel Icon] 16px colored by channel
```

### Message Detail View
```
[Sender Name]  600, 1rem, #F1F5F9
[Timestamp]    400, 0.75rem, #94A3B8
[Body]         400, 1rem, #F1F5F9 (1.6 line height)
[Channel Badge] Label size, channel-colored background
```

### Sidebar
```
[Channel Group]  600, 0.75rem, 0.05em spacing, uppercase, #64748B
[Conversation]   500, 0.875rem, #F1F5F9 (active), #94A3B8 (inactive)
[Unread Count]   600, 0.75rem, #FFFFFF on violet bg
```

## Best Practices

- Maximum line length: 70 characters for body text
- Minimum font size: 16px on body text (accessibility)
- Use `font-weight: 400` for body text, never lighter
- Headings should use sentence case, not title case
- Code snippets should use JetBrains Mono at 0.875rem
- Never use all-caps for headings — reserved for labels and tags only
- Message previews should truncate at 2 lines with ellipsis
- Channel icons must have a minimum touch target of 24px
