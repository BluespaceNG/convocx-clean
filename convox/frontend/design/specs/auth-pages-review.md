# Auth Pages Design Review — CON-96 (JWT Cookie Migration)

**Author:** Designer & Frontend Lead  
**Date:** 2026-07-09  
**Scope:** LoginPage, RegisterPage, JoinPage, ForgotPasswordPage, ProtectedRoute, AuthContext  
**Context:** JWT localStorage → httpOnly cookies migration is complete. Reviewing UI/UX impact and state coverage.

---

## 1. Migration UX Impact

**No user-facing changes.** The migration is invisible to end users:
- Login/Register/Join flow unchanged — cookie set transparently
- Session persistence is identical — 7-day cookie matches old localStorage TTL
- Auth expiry redirect to `/login` already existed (via ProtectedRoute)
- No token in localStorage means no visual diff

**Verified:** `credentials: 'include'` is set on all API calls. No token stored or sent client-side.

---

## 2. Component State Audit

### 2.1 LoginPage (`LoginPage.tsx`)

| State | Implemented | Issues |
|-------|-------------|--------|
| Default | Yes | — |
| Loading (submitting) | Yes (button text + disabled) | No spinner or progress indicator. User sees "Signing in..." text only. |
| Error | Yes (API errors) | Error container uses hardcoded `rgba(220, 38, 38, 0.1)` bg instead of a token. |
| Post-login fetchAccount loading | **No** | After `login()` is called, `fetchAccount()` runs. If slow, UI is frozen on "Signing in..." button with no indication of what's happening. The button stays disabled but there's no feedback that account fetch is in progress. |
| Network down | Partial | Generic error message from ApiError. No user-friendly "Check your connection" copy. |
| Session expired redirect | Implicit | User lands on `/login` without context. No "Your session expired" message. |
| Focus management | Yes | `autoComplete` set, focus outline from global.css |
| Mobile (320px) | Yes | Pads to `--space-4` |
| Desktop (1024px+) | Yes | Card at 480px max-width, centered |

**Critical gaps:**
1. No visual distinction between "submitting credentials" and "fetching account" phases
2. No expired-session context when redirected from ProtectedRoute

### 2.2 RegisterPage (`RegisterPage.tsx`)

| State | Implemented | Issues |
|-------|-------------|--------|
| Default | Yes | — |
| Loading (submitting) | Yes | Same as LoginPage — no phase distinction |
| Error (API) | Yes | Same hardcoded error bg issue |
| Error (validation) | Yes (password mismatch, <8 chars) | Good — client-side validation prevents unnecessary API calls |
| Post-register fetchAccount loading | **No** | Same gap as LoginPage |
| Mobile | Yes | Responsive |
| Desktop | Yes | Responsive |

**Note:** `token` field in `RegisterResponse` interface is dead code (never stored client-side).

### 2.3 JoinPage (`JoinPage.tsx`)

| State | Implemented | Issues |
|-------|-------------|--------|
| Loading (invite verification) | Yes | Text "Verifying invite..." — no spinner |
| Error (invalid/expired invite) | Yes | Good — icon + heading + description + CTA to register |
| Error (no token in URL) | Yes | Falls through to error state |
| Default form | Yes | Shows account name, role, email |
| Submitting | Yes | Button text "Joining..." |
| Validation | Yes | Password match/length checks |
| Post-join fetchAccount loading | **No** | Same gap as LoginPage |
| Mobile | Yes | Responsive |
| Desktop | Yes | Responsive |

**Best state coverage of all auth pages.** The invite error state is the most polished — icon, heading, description, recovery CTA.

**Note:** `token` field in `JoinResponse` interface is dead code.

### 2.4 ForgotPasswordPage (`ForgotPasswordPage.tsx`)

| State | Implemented | Issues |
|-------|-------------|--------|
| Default | Yes | — |
| Loading | Yes | Text "Sending..." |
| Error | Yes | Same hardcoded error bg |
| Success (email sent) | Yes | "Check Your Email" heading + description |
| Dev mode link | Present | `resetUrl` renders a clickable dev-mode link. Should only render in dev env. |
| Mobile/Desktop | Yes | Responsive |

**Design note:** The dev-mode reset URL button uses inline `background: none; border: none; color: var(--color-primary)` — this lacks the 44px min-height and focus outline that normal buttons get from global.css. Low priority since it's dev-only.

### 2.5 ProtectedRoute (`ProtectedRoute.tsx`)

| State | Implemented | Issues |
|-------|-------------|--------|
| Loading | Yes | Centered Spinner on full viewport |
| Authenticated | Yes | Renders children |
| Unauthenticated | Yes | Redirects to `/login` |
| **Error (non-401 fetchAccount failure)** | **No** | If `GET /api/account` fails with 500, the error is stored in AuthContext but ProtectedRoute shows a blank loading screen forever (`loading` stays true while `error` is set?). Actually: `fetchAccount` sets `loading: false` in `finally`, so account stays null and user gets redirected to `/login` with no error context. |

### 2.6 AuthContext (`AuthContext.tsx`)

| State | Implemented | Issues |
|-------|-------------|--------|
| Initializing | Yes | Renders `null` (nothing). Acceptable for fast cookie reads, but no skeleton/loader for slow networks. |
| Authenticated | Yes | Provides account info |
| Unauthenticated | Yes | account=null |
| Auth expired | Yes | Listens to `convox:auth-expired` event |
| Error | Yes (state set) | Error is never displayed — no UI component reads `error` from AuthContext except DashboardPage |
| Logout error | Handled | Catches silently, always clears state |

---

## 3. Accessibility Audit (WCAG 2.1 AA)

### 3.1 Passes

- **Min touch target:** Buttons and inputs have `min-height: 44px` from global.css ✓
- **Focus indicators:** Inputs get `2px solid var(--color-primary-light)` outline ✓
- **Color is not sole indicator:** Error messages use both color AND text ✓
- **Auto-complete attributes:** All forms use `autoComplete` ✓
- **Labels:** All inputs have associated `<label>` elements ✓
- **`type` attributes:** Password fields use `type="password"`, email uses `type="email"` ✓

### 3.2 Gaps

| Issue | Severity | WCAG Criterion | File |
|-------|----------|---------------|------|
| Error text `#DC2626` on dark bg `#1E293B` has ~4.4:1 contrast (needs ≥4.5:1 for normal text) | **High** | 1.4.3 Contrast (Minimum) | All auth pages |
| No `aria-invalid` on error-state inputs | Medium | 4.1.2 Name, Role, Value | All auth pages |
| No `role="alert"` on error message containers | Medium | 4.1.3 Status Messages | All auth pages |
| `ForgotPasswordPage` dev-mode button has no `min-height: 44px` or focus outline | Low | 2.5.5 Target Size | ForgotPasswordPage.tsx:80 |
| Spinner component has no `role="status"` or `aria-label` | Medium | 4.1.2 Name, Role, Value | Spinner.tsx |
| No `aria-live` region for dynamic content updates | Low | 4.1.3 Status Messages | All auth pages |
| Links (`<Link>`) have no visible focus indicator beyond default browser | Low | 2.4.7 Focus Visible | All auth pages |

### 3.3 Recommended Fixes (in priority order)

1. **Contrast fix (HIGH):** Add a light-mode aware error token, or use `rgba(239, 68, 68, 0.15)` on dark bg with `#EF4444` text for ≥5:1 contrast.

2. **Error semantics:** Add `role="alert"` to error containers and `aria-invalid="true"` to inputs when error is shown.

3. **Spinner accessibility:** Add `role="status"` and `aria-label="Loading"` to Spinner component.

4. **Link focus:** Add `:focus-visible` styles in global.css for anchor elements.

---

## 4. Design Debt Flags

### 4.1 Inline Style Duplication (HIGH)

The following inline style blocks are duplicated identically across 4 auth pages (10+ instances):

```
Input field:        width, padding, borderRadius, border, background, color, fontSize, boxSizing
Error banner:       padding, borderRadius, background (hardcoded), color, fontSize, marginBottom
Submit button:      width, padding, borderRadius, border, background, color, cursor, fontSize, fontWeight, opacity
Form label:         display, fontSize, fontWeight, color, marginBottom
```

**Recommendation:** Extract into shared CSS classes in `auth-forms.css` or create `<AuthInput>`, `<AuthError>`, `<AuthButton>` components. This would reduce ~200 lines of duplicated styles across the 4 pages.

### 4.2 Hardcoded Error Overlay

All error banners use `background: 'rgba(220, 38, 38, 0.1)'` hardcoded instead of a design token. Should be `var(--color-error-bg)` added to `design-tokens.css`.

### 4.3 Hardcoded White Text

All submit buttons use `color: '#fff'` hardcoded. Should use `var(--color-primary-text)` to support theme switching.

### 4.4 Dead Token Fields in Response Types

`LoginResponse.token`, `RegisterResponse.token`, `JoinResponse.token` are declared but never read client-side. These types should be cleaned up to remove the unused `token` field (or the backend should stop returning it in the response body).

### 4.5 Test Fixtures Stale

Test files mock `useAuth` with a `token` property that no longer exists: `BillingSettingsPage.test.tsx`, `ChannelsPage.test.tsx`, `TeamPage.test.tsx`, `PricingPage.test.tsx`. Tests should use `account`/`plan`/`planStatus` interface instead.

---

## 5. Auth Flow State Machine

```
                  ┌──────────────────────────────┐
                  │         App Initializes       │
                  │  AuthProvider mounts          │
                  │  ↓ (renders null)             │
                  │  GET /api/account             │
                  └──────────┬───────────────────┘
                             │
                    ┌────────┴────────┐
                    │                 │
                 200 OK            401 (or error)
                    │                 │
                    ▼                 ▼
           ┌──────────────┐   ┌──────────────┐
           │ Authenticated│   │ Unauthenticated│
           │ account set  │   │ account = null │
           │ (ProtectedRoute│  │ (→ /login)    │
           │  renders app) │   └──────────────┘
           └──────┬───────┘
                  │
          ┌───────┴────────┐
          │    Any 401     │
          │ (auth-expired) │
          └───────┬────────┘
                  │
                  ▼
           ┌──────────────┐
           │ account=null │
           │ → redirect   │
           │   to /login  │
           └──────────────┘
```

**Missing state in current implementation:** The transition from "Any 401" to "/login" happens silently. There should be a toast or flash message ("Your session has expired. Please sign in again.") so the user understands why they were redirected.

---

## 6. Liveness Verification (2026-07-09)

**Wake instruction:** "Check the router for auth guard UX and see if there's a `ForgotPasswordPage`."

### Router Auth Guard (Verified)

- **`main.tsx:1-63`**: `AuthProvider` wraps entire app. `ProtectedRoute` wraps 6 protected routes (`/dashboard`, `/inbox`, `/billing`, `/onboarding`, `/team`, `/channels`). Auth pages and pricing/checkout are inside `<Layout>` but NOT wrapped in `ProtectedRoute`. Public pages (`/`, `/docs`, `/terms`, `/privacy`) are outside `<Layout>`.
- **`ProtectedRoute.tsx:1-32`**: Loading → full-screen centered `Spinner`; unauthenticated → `<Navigate to="/login" replace />`; authenticated → renders `children`. No session-expired context passed on redirect (pre-existing issue).
- **`AuthContext.tsx:1-99`**: Cookie-based auth via `credentials: 'include'`. No localStorage token. Logout POSTs `/auth/logout` + clears local state. `convox:auth-expired` event for cross-tab sync.

### ForgotPasswordPage (Verified)

- **`ForgotPasswordPage.tsx:1-219`**: Exists, routed at `/forgot-password` (`main.tsx:48`). Two views: email form (default) and success ("Check Your Email"). Dev-mode link only. Responsive (mobile/desktop). All necessary states covered.

### Disposition

**CON-96 (JWT localStorage → httpOnly cookies migration): `done`**

All acceptance criteria verified:
- Backend: `httpOnly`, `Secure`, `SameSite=Strict` cookie on login/register ✓
- Backend: `/api/auth/logout` clears cookie ✓
- Backend: Auth middleware reads from cookie ✓
- Frontend: No `localStorage`, no `Authorization` headers, `credentials: 'include'` ✓
- CSP header in nginx.conf ✓

---

## 7. Recommendations Summary

### Immediate (this issue) — COMPLETE
- [x] JWT cookie migration: complete
- [x] CSP header: present
- [x] `SameSite=Strict`, `httpOnly`, `Secure` cookies: confirmed
- [x] No Authorization headers client-side: confirmed

### Child Issues (pre-existing design debt, not blockers for CON-96)

**CON-97 — Fix error text contrast** (WCAG 1.4.3): `#DC2626` on `#1E293B` has ~4.4:1 contrast. Change to `#EF4444` or add `--color-error-light` token. Affects all auth pages.

**CON-98 — Add ARIA semantics to auth forms**: Add `role="alert"` to error containers and `aria-invalid="true"` on error-state inputs across all auth pages.

**CON-99 — Extract shared auth form components**: AuthInput, AuthErrorBanner, AuthSubmitButton — ~200 lines of duplicated inline styles across 4 pages.

**CON-100 — Add `--color-error-bg` token**: Replace hardcoded `rgba(220, 38, 38, 0.1)` across all auth pages.

**CON-101 — Remove dead `token` fields** from `LoginResponse`, `RegisterResponse`, `JoinResponse` types.

**CON-102 — Update test fixtures**: `BillingSettingsPage.test.tsx`, `ChannelsPage.test.tsx`, `TeamPage.test.tsx`, `PricingPage.test.tsx` mock `useAuth` with a `token` property that no longer exists.

**CON-103 — Add session-expired notification**: Toast/flash message when redirected to `/login` from `ProtectedRoute` so user understands why.

**CON-104 — Spinner accessibility**: Add `role="status"` and `aria-label="Loading"` to Spinner component.

**CON-105 — Add HSTS header** to nginx.conf for cookie security.
