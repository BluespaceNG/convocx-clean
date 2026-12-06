# LibreDesk UI adoption (CON-853)

Board asked us to match the LibreDesk inbox UI while keeping ConvoCX branding
(logo, palette, type). This note records what LibreDesk actually renders and how
it maps onto our shell. It is the reference for the 3-pane restyle (CON-854,
shipped in `libredesk-inbox-restyle-spec.md`); the shell work (CON-853) was the
first pass.

Source: live inspection of the LibreDesk demo (`demo.libredesk.io`) at
1440x900, signed in as `demo@libredesk.io`.

## What LibreDesk renders

Three horizontal zones:

1. **Icon rail (far left, ~48px).** Global destinations as icons only:
   `/inboxes`, `/contacts`, `/reports`, `/admin/general`; bottom of the rail
   carries help + the signed-in user (name + email).
2. **Queue sidebar (~300px).** Top: search field and a primary **New
   conversation** button. Then the queue taxonomy, each row with a live count:
   - *My Inbox, Mentions, Unassigned, All*
   - `TEAM INBOXES` (Support, Sales, Engineering, ... each with an avatar)
   - `VIEWS` (saved filters, e.g. "Open", "High priority")
   - `SHARED VIEWS`
   - `Toggle Sidebar`
   Below the taxonomy: the conversation list (contact name, relative time,
   bold subject, muted preview, unread count pill).
3. **Conversation pane.** Chat header with contact identity + actions, message
   thread, composer, and a right-hand contact/details panel.

## Visual tokens observed (LibreDesk)

| Token   | LibreDesk                          |
| ------- | ---------------------------------- |
| Font    | Geist, system sans                 |
| Body bg | `#fdfdfd` (light default)          |
| Primary | dark green `rgb(47,106,78)`        |
| Radius  | 6px on controls                    |
| Density | compact rows, 36px control height  |

We do **not** copy these; we keep the ConvoCX brand theme (`design-system-v2`,
purple primary, Chat Bubble logo, light-first per PRD D8). LibreDesk is the
**structure and density** reference, not the palette.

## Mapping onto the ConvoCX shell

| LibreDesk                   | ConvoCX (this PR / follow-up)                                   |
| --------------------------- | --------------------------------------------------------------- |
| Icon rail                   | Global `SideNav` (labels kept visible — the board explicitly does not want a collapsed icon-only rail) |
| Sidebar search              | Wired to the existing inbox CommandBar via the queue search (CON-854 restyle keeps the search + filter row) |
| **New conversation** CTA    | Shipped: `shell-new-conversation` in the sidebar (nav to inbox) |
| Queue counts                | Shipped: open-conversation count badge on the Inbox nav item    |
| Queue taxonomy groups       | `SideNav` sections (Workspace / Manage / Support)               |
| Conversation list rows      | Shipped (CON-854): restyled `ConversationQueue` rows to the LibreDesk row grammar — avatar, bold subject, muted preview, relative time, unread count pill, hover/selected states (see `libredesk-inbox-restyle-spec.md`) |
| Conversation pane + contact | Shipped (CON-854): restyled `ConversationThread` header + actions, day-grouped bubbles, `ConversationDetails` sections/tags/CRM context |
| Profile pinned bottom-left  | Kept top-right per the board's earlier request                  |

## Why the sidebar "list was reduced" (fixed)

The nav is role-gated. On reload the session token survived but the user object
was rebuilt from the JWT payload, which has no `role`, so the shell rendered the
agent (reduced) menu. `/api/auth/me` is now fetched on restore, and the full
menu list (14 items) returns on every load. Verified by the screenshot harness
asserting `>= 14` nav items on desktop.
