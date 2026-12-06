# QA Status — Updated 2026-08-11 (CON-547 Final)

## CON-547 Inbox Design Gaps — QA Verification

**Verdict: PASS** — All 10 inbox gaps implemented, all tests pass, lint/typecheck clean. InboxPage orchestrator test added.

### Gap Verification Results

| # | Gap | Component | Source Lines | Test Coverage | Status |
|---|-----|-----------|-------------|---------------|--------|
| 1 | Composer action buttons | MessageComposer | `MessageComposer.tsx:81-106` | ✓ Tested | Verified |
| 2 | Date dividers | MessageView | `MessageView.tsx:182-203` | ✓ Tested | Verified |
| 3 | Read receipts | MessageView | `MessageView.tsx:211` | ✓ Tested | Verified |
| 4 | System messages | MessageView | `MessageView.tsx:192` | ✓ Tested | Verified |
| 5 | Typing indicator | MessageView | `MessageView.tsx:219-224` | ✓ Tested | Verified |
| 6 | Per-message time/sender | MessageView | Already correct (CSS was missing) | ✓ Tested | Verified |
| 7 | CRM tags section | ContactPanel | `ContactPanel.tsx:193-204` | ✓ Tested | Verified |
| 8 | Activity timeline | ContactPanel | `ContactPanel.tsx:210-226` | ✓ Tested | Verified |
| 9 | View Full Profile button | ContactPanel | `ContactPanel.tsx:234-238` | ✓ Tested | Verified |
| 10 | New conversation button | ConversationList | `ConversationList.tsx:170-175` | ✓ Tested | Verified |

### CI Gate Results

| Gate | Backend | Frontend |
|------|---------|----------|
| Tests | 341 passed (22 files) | **164 passed (15 files)** |
| Lint | 0 errors, 39 warnings | 0 errors, 51 warnings |
| Typecheck | Clean | Clean |
| Coverage | Thresholds met (40/30/35/40) | Thresholds met (25/20/25/25) |

### Gaps Identified

| Severity | Issue | Owner | Action |
|----------|-------|-------|--------|
| Sev 2 | `InboxPage.test.tsx` missing — page orchestrator has 0% coverage | **Fixed** | 16 tests covering desktop/mobile layouts, error states, empty states, flag passing |
| Sev 3 | 90 `no-explicit-any` warnings (39 backend + 51 frontend) | Founding Engineer | Fix types or adjust rule |
| Sev 3 | Stale CI: convox/.github/workflows/ci.yml was Node 20 | Fixed | Upgraded to Node 22 all 6 jobs |
| Sev 3 | No ENCRYPTION_KEY in CI test job env vars | Founding Engineer | Add if tests need it (currently passing without) |
| Sev 3 | WebSocket benchmark not activated in CI (`BENCHMARK_WS=true`) | Founding Engineer | 1-line change in ci.yml performance job |

---

## Test Suite Inventory

### Backend (22 test files, 341 tests)

| Test File | Coverage Focus |
|-----------|---------------|
| `src/config/index.test.ts` | Config |
| `src/middleware/auth.test.ts` | Auth middleware |
| `src/middleware/plan.test.ts` | Plan middleware |
| `src/middleware/rateLimit.test.ts` | Rate limiting |
| `src/routes/account.test.ts` | Account routes |
| `src/routes/auth.test.ts` | Auth routes |
| `src/routes/billing.test.ts` | Billing routes |
| `src/routes/channels.test.ts` | Channel routes |
| `src/routes/conversations.test.ts` | Conversation routes |
| `src/routes/deploy.test.ts` | Deploy routes |
| `src/routes/health.test.ts` | Health endpoints |
| `src/routes/internal.test.ts` | Internal routes |
| `src/routes/metrics.test.ts` | Metrics routes |
| `src/routes/plans.test.ts` | Plans routes |
| `src/routes/team.test.ts` | Team routes |
| `src/routes/webhooks.test.ts` | Webhook routes |
| `src/services/conversations.test.ts` | Conversations service |
| `src/services/conversations-crud.test.ts` | Conversations CRUD |
| `src/services/paystack.test.ts` | Paystack service |
| `src/services/portal.test.ts` | Portal service |
| `src/utils/crypto.test.ts` | Crypto utilities |
| `src/utils/errors.test.ts` | Error utilities |

### Frontend (15 test files, 164 tests)

| Test File | Coverage Focus |
|-----------|---------------|
| `src/api/client.test.ts` | API client |
| `src/components/ConversationList.test.tsx` | Conversation list component |
| `src/components/MessageView.test.tsx` | Message view (date dividers, receipts, system msgs, typing) |
| `src/components/ContactPanel.test.tsx` | Contact panel (tags, timeline, profile btn) |
| `src/components/MessageComposer.test.tsx` | Message composer (action buttons) |
| `src/pages/InboxPage.test.tsx` | **NEW** — Page orchestrator: layout, selection, WS status, draft tracking |
| `src/pages/BillingSettingsPage.test.tsx` | Billing settings |
| `src/pages/ChannelsPage.test.tsx` | Channels page |
| `src/pages/CheckoutPage.test.tsx` | Checkout page |
| `src/pages/DashboardPage.test.tsx` | Dashboard page |
| `src/pages/LandingPage.test.tsx` | Landing page |
| `src/pages/LoginPage.test.tsx` | Login page |
| `src/pages/NotFoundPage.test.tsx` | 404 page |
| `src/pages/PricingPage.test.tsx` | Pricing page |
| `src/pages/RegisterPage.test.tsx` | Register page |
| `src/pages/TeamPage.test.tsx` | Team page |

### E2E (6 Playwright spec files)

- `e2e/auth.spec.ts`, `e2e/billing.spec.ts`, `e2e/channels.spec.ts`
- `e2e/inbox.spec.ts`, `e2e/responsive.spec.ts`, `e2e/smoke.spec.ts`

---

## Infrastructure Status

| Item | Status | Notes |
|------|--------|-------|
| ESLint configs | Active | `.eslintrc.json` in both backend and frontend |
| CI pipeline | Updated | Node 22, correct paths, critical audit blocks CI |
| Pre-commit hooks | Active | `.husky/pre-commit` + `.lintstagedrc.json` |
| Coverage thresholds | Active | Backend: 40/30/35/40, Frontend: 25/20/25/25 |
| Security audit | Active | `--audit-level=critical` blocks, `--audit-level=high` warns |
| Performance benchmark | Active | 3 endpoints, p99 < 1s threshold |
| Docker build | Active | Multi-stage builds for both backend and frontend |

---

## Remaining Delegated Work

### Founding Engineer (@tobsowo)

1. ~~**Write InboxPage.test.tsx** (Sev 2)~~ — Done 2026-08-11. 16 tests covering desktop/mobile layouts, error states, empty states, star/archive flags, WebSocket connection status.

2. **Fix `no-explicit-any` lint warnings** (Sev 3) — 90 warnings (39 backend + 51 frontend). CI passes with 0 errors. Non-blocking.

3. **Enable WebSocket benchmark in CI** (Sev 2) — add `BENCHMARK_WS: "true"` to CI performance job env block.

4. **Upgrade frontend vite** (Sev 3) — `vite@^5.4.0` has 2 transitive vulns on esbuild. Not blocking CI critical audit.

### QA Engineer

5. **Add API contract tests** for all route handlers — request/response shape validation. Sev 3, good candidate for next QA sprint.

6. **Add E2E test for the full signup→payment→inbox flow** — critical user journey, blocked on test payment credentials in CI.

### Backlog

7. Research raising frontend coverage thresholds from 25/20/25/25 as more tests land.
8. Deduplicate E2E specs — `e2e/` exists at both project root and `backend/e2e/`. Only backend copy is active.
