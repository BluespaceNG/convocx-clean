# LibreDesk 3-pane inbox restyle — design spec (CON-854)

Deep visual pass on the unified inbox. LibreDesk is the **structure and density
reference only**; the ConvoCX brand theme (`design-system-v2`, purple primary
`primary.500 #7c5cfc`, Chat Bubble logo, light-first per PRD D8) is unchanged.

Reference inspection: `docs/libredesk-ui-adoption.md`. Shell work (sidebar CTA +
counts, nav fix) shipped in [CON-853](/CON/issues/CON-853); this spec covers the
conversation queue, thread, and details panes.

Files: `src/inbox/ConversationQueue.tsx`, `src/inbox/ConversationThread.tsx`,
`src/inbox/ConversationDetails.tsx`, `src/inbox/InboxPage.tsx`,
`src/inbox/inbox.css`.

---

## 1. Pane geometry (desktop 1440, tablet 768, mobile 390)

| Pane        | Desktop | Tablet (≤1024)        | Mobile (≤768)                 |
| ----------- | ------- | --------------------- | ----------------------------- |
| Queue       | 340px   | 340px + thread        | 100% (single column)          |
| Thread      | flex (≈540px) | flex             | 100% — shown after drill-in   |
| Details     | 300px   | hidden                | hidden                        |

- Mobile drill-in: `.ccx-inbox.has-thread` hides the queue, reveals the thread;
  the thread back button (`.ccx-thread__back`) appears only ≤768px.
- Touch targets on coarse pointers: queue rows `min-height: 44px` (measured
  57px); login links `min-height: 44px`.

## 2. Queue row grammar

LibreDesk row = `avatar | name + relative time | bold subject | muted preview | unread pill`.

Component: `ConversationQueue` row (`.ccx-queue__row`).

| Part            | Token / rule                                      |
| --------------- | ------------------------------------------------- |
| Avatar          | `Avatar size="md"` (36px), initials/fallback       |
| Name            | `--color-text-primary`, 13px, 600; 700 when unread |
| Relative time   | `--color-text-secondary`, 11px, `margin-left:auto` |
| Subject         | `--color-text-primary`, 13px, 700 (only when `subject !== preview`) |
| Preview         | `--color-text-secondary`, 12px, ellipsized         |
| Channel dot     | `--color-channel-{platform}` (8px)                 |
| Labels          | `.ccx-queue__label` — 9px uppercase pill           |
| Unread pill     | `.ccx-queue__unread` — `--color-accent` fill, `--color-on-accent` text, 11px 700, `99+` cap |

**States**

- Default: transparent bg, 1px transparent border.
- Hover: `--color-background-muted`.
- Focus-visible: 2px `--color-accent` outline, `-2px` offset (keyboard).
- Active/selected: `--color-overlay-hover` tint + `--color-border-emphasized`
  border + 3px `--color-accent` left bar via `::before`.
- Unread: name weight 700 + unread pill.
- Loading (first paint): `.ccx-queue__state` "Loading conversations…".
- Empty: `.ccx-queue__state` centered "No conversations match this filter."
- Error: `.ccx-queue__state` `Badge variant="error"` + Retry `Button`.

**Accessibility**: rows are `role="button"`, `tabIndex=0`, Enter/Space select,
`aria-selected` mirrors selection. Row text AA-verified in light + dark.

## 3. Queue header (density)

Component: `.ccx-queue__search` + `.ccx-queue__filters` + `.ccx-queue__list-head`.

- Search `TextInput` (label hidden, placeholder "Search conversations…"),
  10px/12px padding.
- Multi-select **Status** + **Channel** dropdowns preserved (CON-853) at `sm`
  size, count badge on selection.
- `.ccx-queue__list-head`: "All conversations" + `Badge` with live count
  (LibreDesk queue-count habit).

## 4. Thread pane

Component: `ConversationThread`.

**Header** (`.ccx-thread__head`)

- Avatar `md`, identity name (700), meta line: status pill + channel + unread
  count.
- **Actions** (right, `margin-left:auto`): Star (`thread-star`, toggles
  `aria-pressed`, `variant=primary` when starred) and Archive (`thread-archive`)
  icon-only buttons. Back button (mobile only).
- Status pill palette: open=warning tint, pending=accent tint, resolved=success
  tint, snoozed=muted — `.ccx-status--{status}`.

**Message list** (`.ccx-thread__body`)

- `ChatMessageList density="compact" gap=2`.
- **Day grouping**: `Divider` (`.ccx-thread__day`) inserted when the day label
  ("Today" / "Yesterday" / weekday) changes between messages.
- Inbound = assistant bubbles, outbound = user bubbles, sender avatar + name,
  `ChatMessageMetadata` time + read/delivered status per bubble.
- Loading / empty states via `.ccx-thread__state` / `EmptyState`.

**Composer** (`.ccx-thread__composer`)

- `ChatComposer density="compact"`, disabled while sending/reconnecting,
  "Sending…" warning status.

## 5. Details pane

Component: `ConversationDetails`.

Sections (each `.ccx-details__section` + `Divider`):

| Section     | Contents                                                        |
| ----------- | --------------------------------------------------------------- |
| Conversation| Status `Selector`, Assign `Selector`, Unread, Read               |
| Labels      | `.ccx-tag` pills (dot = label color, active = filled + ✕ remove, inactive = bordered + add) |
| Context (CRM)| `.ccx-details__empty` note when no CRM record, else key/value fields (`company`, `title`, …) |
| Actions     | Star, Archive buttons                                            |
| Contact     | Name, Email, Phone, Channel, Created                             |

**Accessibility**: buttons carry full `label` text ("Remove label VIP" /
"Add label VIP"); field rows use `.k`/`.v` label/value pairing.

## 6. Top bar

Unchanged per board decision: theme toggle + profile dropdown stay top-right
(`AppShell.tsx`). Density aligns with the sidebar controls (sm buttons).

## 7. Tokens referenced

`--color-accent`, `--color-on-accent`, `--color-overlay-hover`,
`--color-background-card`, `--color-background-muted`, `--color-background-body`,
`--color-border`, `--color-border-emphasized`, `--color-text-primary`,
`--color-text-secondary`, `--color-text-disabled`, `--color-success[-muted]`,
`--color-warning[-muted]`, `--color-error`, `--color-channel-{platform}`,
`--text-link`, `--text-link-hover`, `--color-primary-600/700` (AA link scale).

## 8. Accessibility baseline (WCAG 2.1 AA)

- Verified row name/time/preview ≥ 4.5:1 and unread pill ≥ 3:1 in light + dark
  (see `scripts/verify-inbox-restyle.mjs`).
- Login-gate link color moved from brand primary (4.38:1 on white, fails) to
  `--text-link` (`primary.600 #6a3fff`, 5.57:1 AA); hover `primary.700` (8.1:1).
- Lighthouse: Accessibility 100, SEO 100 on login and authenticated inbox shell.

## 9. Interaction / handoff notes

- Selection persists across filter changes; clicking a row opens the thread and
  (desktop) the details pane.
- Unread count pill mirrors `unread_count`; `99+` for large counts.
- Star/archive actions are duplicated in thread header and details Actions;
  both stay in sync via the shared `useInbox` state.
- Day dividers re-render per `created_at`; grouping is stable across renders.
- Composer send toggles the `sending` state; the input is disabled while
  `canSend` is false (reconnect).

## 10. Verification

- `npm run build`, `npm run typecheck`, `npx vitest run` (48 tests incl. PWA
  suite CON-835) — green.
- `scripts/verify-inbox-restyle.mjs` — 64/64 checks (pane widths, touch targets,
  unread pill, selected accent bar, thread actions, day divider, CRM context,
  tags, AA contrast) across desktop+mobile × light+dark.
- Lighthouse 100/100 a11y + seo on the built shell.
- Screenshots: `.paperclip-work/con854-screenshots/{desktop,mobile}-{light,dark}.png`.