# Design Review: CON-96 — JWT Cookie Auth Migration

**Date:** 2026-07-09
**Reviewer:** Designer (420b401a)
**Issue:** CON-96 DELEGATE-3: JWT localStorage → httpOnly cookies migration
**Scope:** Auth flow UI components post cookie-based auth migration

---

## 1. Implementation Status

> **⚠️ CORRECTION (2026-07-09): This design review describes desired/future state, not actual implementation.**
> Source code audit confirms NONE of these changes have been made. See `CON-101 DELEGATE-4` completion notes.

All backend and frontend cookie auth changes are **proposed (not yet implemented)**:

| Criterion | Status | Location |
|---|---|---|
| httpOnly cookie on login/register | ❌ Not implemented | `backend/src/routes/auth.ts` — still uses `res.json({ token })` |
| /api/auth/logout clears cookie | ❌ Not implemented | `backend/src/routes/auth.ts:225-234` — no cookie clearing |
| Auth middleware reads cookie | ❌ Not implemented | `backend/src/middleware/auth.ts:17` — reads `Authorization` header only |
| No localStorage token | ❌ Not implemented | `frontend/src/context/AuthContext.tsx:28` — still uses `localStorage.getItem('convox_token')` |
| Auth from /api/account (not token) | ❌ Not implemented | `frontend/src/context/AuthContext.tsx:37` — passes `Authorization: Bearer` header |
| `credentials: 'include'` on all fetch | ❌ Not implemented | `frontend/src/api/client.ts:28` — passes `Authorization: Bearer` header |
| CSP header restricts inline scripts | ❌ Not implemented | No nginx.conf changes found |
| E2E test for cookie migration | ❌ Missing | Not applicable — feature not built |

WebSocket reads token from URL query param: `backend/src/ws/server.ts:48` — **now fixed to first-message auth protocol via DELEGATE-4**

---

## 2. Component State Audit

### 2.1 LoginPage (`frontend/src/pages/LoginPage.tsx`)

| State | Covered? | Notes |
|---|---|---|
| Idle | ✅ | Form rendered with email + password fields |
| Loading | ✅ | "Signing in..." text, opacity 0.7, cursor not-allowed |
| Error (API) | ✅ | Error banner below password, above submit button |
| Error (network) | ❌ | Falls through to generic error message — no network-specific messaging |
| Field-level error | ❌ | Only form-level errors. Invalid email format or empty fields are caught by backend, not inline validation |
| Success | ✅ | Navigates to `/onboarding` |
| Already authenticated | ❌ | If user visits `/login` while already logged in, they see the form instead of being redirected |

### 2.2 RegisterPage (`frontend/src/pages/RegisterPage.tsx`)

| State | Covered? | Notes |
|---|---|---|
| Idle | ✅ | Full registration form rendered |
| Loading | ✅ | "Creating account..." text, disabled state |
| Error (API) | ✅ | Error banner rendered |
| Client-side validation | ⚠️ | Only password mismatch and length checks. No email format, no required field indication beyond HTML `required` |
| Error (409 duplicate) | ✅ | Handled via API error message |
| Field-level error | ❌ | No per-field error styling or messages |
| Success | ✅ | Navigates to `/onboarding` |
| Already authenticated | ❌ | Same as LoginPage |

### 2.3 ProtectedRoute (`frontend/src/components/ProtectedRoute.tsx`)

| State | Covered? | Notes |
|---|---|---|
| Loading (initial auth check) | ✅ | Full-screen Spinner centered in viewport |
| Authenticated | ✅ | Renders children |
| Unauthenticated | ✅ | Redirects to `/login` |
| Auth expired (401 event) | ⚠️ | `convox:auth-expired` event clears state silently — no toast or notification to user |
| Auth check network error | ❌ | `AuthContext.fetchAccount()` sets error state but ProtectedRoute ignores it. If `GET /api/account` fails with 5xx, `loading` may stay `true` and user sees spinner forever |

### 2.4 Layout (`frontend/src/components/Layout.tsx`)

| State | Covered? | Notes |
|---|---|---|
| Authenticated | ✅ | Shows account name, PlanBadge, Logout button |
| Unauthenticated | ✅ | Shows "Not signed in" + "Get Started" CTA |
| Offline | ✅ | Yellow offline banner `convox:network-error` |
| Logout | ✅ | Calls `/api/auth/logout`, clears local state, navigates to `/` |

---

## 3. Accessibility Gaps

### 3.1 LoginPage & RegisterPage (high priority)

| Issue | Severity | WCAG | Fix |
|---|---|---|---|
| Labels not linked to inputs | **CRITICAL** | 1.3.1 Info and Relationships | Add `htmlFor` to `<label>` and `id` to `<input>` |
| Error not announced to screen readers | **CRITICAL** | 4.1.3 Status Messages | Add `role="alert"` to error banner |
| Error not linked to inputs | High | 3.3.1 Error Identification | Add `aria-describedby` pointing to error element |
| No focus indicator on buttons | High | 2.4.7 Focus Visible | `global.css:42` only styles `input/text/select:focus` — buttons not covered |
| No autocomplete on account name | Low | 1.3.5 Identify Input Purpose | Add `autocomplete="organization"` to RegisterPage company field |
| Password field has no visibility toggle | Low | — | Optional UX enhancement |

### 3.2 ProtectedRoute

| Issue | Severity | WCAG | Fix |
|---|---|---|---|
| Spinner has no loading text | Medium | 4.1.2 Name, Role, Value | Add `role="status"` and `aria-label="Checking authentication..."` |

### 3.3 Global CSS

`global.css:42-45` provides focus indicators for inputs/textareas/selects but **not for buttons or links**. This is a gap for keyboard navigation.

---

## 4. Session Expiry UX

### Current behavior
When the httpOnly cookie expires (7-day `maxAge`), the next API call returns 401. The API client dispatches `convox:auth-expired`, AuthContext clears account state, and ProtectedRoute redirects to `/login`.

**Problem:** The redirect is silent. The user is typing a message and suddenly sees the login page with no explanation.

### Recommended design

Add a **session-expired notification** that appears before redirect:

```
┌──────────────────────────────────────────────────────────┐
│ ⚠ Your session has expired. Please sign in again.        │
│                                          [Sign In]        │
└──────────────────────────────────────────────────────────┘
```

**States:** idle → expired → dismissed (on navigation to /login)
**Token references:**
- Background: `var(--color-warning-bg)`
- Border: `var(--color-warning-border)`
- Text: `var(--color-warning)`
- Button: `var(--color-primary)`
**Behavior:** Show for 3 seconds, then redirect to `/login`. User can dismiss early by clicking "Sign In".

### Session expiry edge cases
| Scenario | Expected behavior |
|---|---|
| User is idle for 7 days | Cookie expires, next action shows expiry notice |
| User is mid-message when session expires | Message unsaved, expiry notice shown |
| WebSocket reconnects with expired cookie | WS close code 4001, reconnect fails, expiry notice |
| User clicks "Sign In" on expiry notice | Redirect to `/login` with `?reason=expired` query param |

---

## 5. CSP & Design System Note

The nginx CSP includes `style-src 'self' 'unsafe-inline'` (`nginx.conf:7`). This is **required** because all component styles use React inline `style={{}}` objects rather than CSS classes. If CSP is tightened to remove `'unsafe-inline'`, the entire design system must be migrated to CSS modules or a CSS-in-JS solution with nonce/hash support.

**Design debt:** The inline style pattern is incompatible with a strict `style-src` CSP. When security posture evolves to require `style-src 'self'` without `'unsafe-inline'`, a full component restyling will be necessary.

---

## 6. E2E Test Gap

The existing E2E auth tests (`convox/e2e/auth.spec.ts`) use API-level testing with `Authorization: Bearer ${token}` headers and `request.newContext()` (no persistent cookie jar). No test verifies:

1. Login → cookie is set in response headers (`Set-Cookie` header present with `HttpOnly`)
2. Login → navigate to protected page → page loads (cookie auth works)
3. No `token` in `localStorage` after login
4. Logout → cookie is cleared (`Set-Cookie` with `Max-Age=0`)
5. Expired cookie → 401 → redirect to login

---

## 7. Recommendations Summary

### Immediate (blocking)
1. **Add `htmlFor`/`id` on auth form labels/inputs** — LoginPage and RegisterPage need accessible label associations
2. **Add `role="alert"` to auth error banners** — screen readers must announce errors
3. **Add focus indicator for buttons** — extend `global.css:42` focus rule or add button focus styles
4. **Add E2E test for cookie-based auth flow** — verify cookie is set and no localStorage token

### Next sprint
5. Add session-expired notification pattern before silent redirect
6. Add loading text to ProtectedRoute spinner (`aria-label`)
7. Add inline field validation to LoginPage and RegisterPage (email format on blur)
8. Add `AlreadyAuthenticated` redirect if user visits `/login` or `/register` while logged in

---

## 8. Design Debt Log

| Item | Filed |
|---|---|
| No focus indicator on buttons (global.css gap) | This review |
| Inline style pattern prevents strict CSP `style-src` | This review (see §5) |
| Auth forms have no field-level validation or inline errors | CON-96 design review |
| Session expiry is silent — no user-facing notification | CON-96 design review |

---

*Handoff to: Engineering Lead for accessibility fixes (§3) and E2E test creation (§6).*
*Design specs for session expiry notification available on request.*
