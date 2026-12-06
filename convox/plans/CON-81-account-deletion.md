# CON-81: Account Deletion Mechanism — Implementation Plan

**Priority:** Low (post-launch, 30 days)
**Estimate:** 2 hours
**Assignee:** Founding Engineer
**Regulation:** GDPR Art. 17, NDPR 2.1(d)
**QA Status:** Red — accepted as launch scope

---

## Scope

Self-service account deletion flow: backend API endpoint, frontend UI on billing settings page, and comprehensive tests. Deletion must cascade correctly through all related data (users, conversations, channels, messages, team invites, accounts) and cancel active Paystack subscriptions.

---

## Database Analysis (No migrations needed)

Existing cascade constraints handle most of the work:

| Table | FK Column | References | ON DELETE |
|-------|-----------|-----------|-----------|
| `conversations` | `account_id` | `accounts(id)` | **CASCADE** |
| `channels` | `account_id` | `accounts(id)` | **CASCADE** |
| `team_invites` | `account_id` | `accounts(id)` | **CASCADE** |
| `messages` | `conversation_id` | `conversations(id)` | **CASCADE** |
| `users` | `account_id` | `accounts(id)` | **SET NULL** |

**Critical:** Users FK is `SET NULL`, not `CASCADE`. Users must be explicitly deleted in a transaction before deleting the account. The deletion procedure in order:

1. Delete all `users WHERE account_id = $1`
2. Delete the `account WHERE id = $1` (cascades to conversations, channels, team_invites, messages)

---

## Implementation Layers

### 1. Backend — `DELETE /api/account`

**File:** `convox/backend/src/routes/account.ts`

Add a new route after the existing GET handlers:

```
DELETE /api/account
```

**Behavior:**
- Requires auth (already enforced by `authMiddleware(true)`)
- Cancels active Paystack subscription if `subscription_code` exists
- Deletes all users for the account, then the account itself — both in a single transaction
- Returns `{ deleted: true }` on success

**Error cases:**
- 500 if database or Paystack fails
- Uses existing `categorizeError` utility for consistent error responses

**Implementation pattern** (follows existing `team.ts` DELETE patterns):

```typescript
accountRouter.delete('/', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const auth = req.auth!;
  const pg: Pool = req.app.locals.pg;

  try {
    // 1. Cancel active Paystack subscription
    if (auth.subscriptionCode) {
      try {
        const { subscription_code, email_token } = await pg.queryOne<{...}>(
          `SELECT subscription_code, email_token FROM accounts WHERE id = $1`,
          [auth.accountId],
        );
        if (subscription_code && email_token) {
          await disableSubscription({ subscriptionCode: subscription_code, emailToken: email_token });
        }
      } catch (err) {
        logger.warn({ err }, 'Failed to cancel Paystack subscription during account deletion');
      }
    }

    // 2. Delete all users, then account (in a transaction)
    await pg.query('BEGIN');
    await pg.query(`DELETE FROM users WHERE account_id = $1`, [auth.accountId]);
    await pg.query(`DELETE FROM accounts WHERE id = $1`, [auth.accountId]);
    await pg.query('COMMIT');

    logger.info({ accountId: auth.accountId }, 'Account deleted');
    res.json({ deleted: true });
  } catch (err) {
    await pg.query('ROLLBACK').catch(() => {});
    logger.error({ err, accountId: auth.accountId }, 'Account deletion failed');
    res.status(500).json(categorizeError(err));
  }
});
```

**Imports needed:**
- `disableSubscription` from `../services/paystack`
- `categorizeError` from `../utils/errors`
- `Pool` from `pg` (already imported)

---

### 2. Backend Tests

**File:** `convox/backend/src/routes/account.test.ts`

Add a `describe('DELETE /api/account')` block.

**Test cases:**
1. Successful deletion: verifies `{ deleted: true }` and 200 status
2. Deletes users then account: mock pg.query to verify correct SQL calls in order (BEGIN, DELETE users, DELETE accounts, COMMIT)
3. Cancels Paystack subscription when active: mock subscription code present in auth, verify `disableSubscription` is called
4. Gracefully handles Paystack cancellation failure: mock `disableSubscription` rejection, verify deletion still succeeds
5. Database error: mock pg.query rejection, verify 500 response and ROLLBACK
6. Handles accounts without subscriptions: null subscriptionCode in auth

**Mock setup:** Use existing `vi.mock('../middleware/auth', ...)` pattern. Mock `../services/paystack`'s `disableSubscription` function. Mock pg with `vi.fn()` chain.

---

### 3. Frontend — Delete Account UI

**File:** `convox/frontend/src/pages/BillingSettingsPage.tsx`

Add a new card section at the bottom of the page (after the Cancel Subscription card), following the same card-based layout pattern:

**UI design:**
- Card with header "Delete Account" (matches "Cancel Subscription" styling)
- Warning text: "Permanently delete your account and all associated data. This action cannot be undone."
- "Delete Account" button — danger styling (red border, transparent bg, like cancel button)
- Two-step confirmation to prevent accidents:
  1. First click shows `window.confirm('Are you sure? This permanently deletes your account and all data.')`
  2. If confirmed, shows a second `window.prompt('Type "DELETE" to confirm')` requiring exact text match

**State management:**
- `deleteLoading` boolean state for button disabled/loading text
- Uses `del()` from `../api/client` (already exists)
- On success: calls `logout()` from AuthContext (clears localStorage, redirects to landing)
- On error: sets message to error state (reuses existing `message` state)

**API call:**
```typescript
const handleDelete = async () => {
  if (!window.confirm('Permanently delete your account and all data? This cannot be undone.')) return;
  const typed = window.prompt('Type "DELETE" to confirm account deletion.');
  if (typed !== 'DELETE') return;

  setDeleteLoading(true);
  try {
    await del('/account', token!);
    logout(); // From AuthContext — clears auth state and redirects
  } catch (err) {
    setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Failed to delete account' });
    setDeleteLoading(false);
  }
};
```

**Imports needed:**
- `del` from `../api/client`
- `logout` from `useAuth()` (already destructured)

---

### 4. Frontend Tests

**File:** `convox/frontend/src/pages/BillingSettingsPage.test.tsx`

Add test cases for the delete account section:

1. Renders "Delete Account" card with warning text
2. Shows confirmation dialog on button click
3. Calls DELETE API and logs out on success
4. Shows error message on API failure
5. Aborts if user cancels confirmation dialog
6. Aborts if user types incorrect confirmation text

**Mock:** Mock `del` from api/client, `window.confirm`, `window.prompt`, and `logout` from AuthContext.

---

### 5. E2E Tests (optional, post-launch)

**File:** `convox/backend/e2e/account-deletion.spec.ts`

1. Login, navigate to `/billing`, verify delete section visible
2. Click delete, confirm dialogs, verify redirect to landing page
3. Verify login with deleted credentials fails
4. Mobile viewport regression test

---

## Security & Compliance Notes

- **GDPR Art. 17 (Right to Erasure):** Satisfied — users can delete their entire account and all personal data
- **NDPR 2.1(d):** Satisfied — data subject can withdraw consent and delete data
- **No soft delete:** This is hard deletion. If soft delete (e.g., `deleted_at` column) is desired for recovery or audit, that should be a separate follow-up ticket
- **No consent logging on deletion:** The `window.confirm` + `window.prompt` combo provides explicit user intent capture but no server-side audit log. A consent audit trail (SEV 2 item D3) is a separate concern
- **Paystack cleanup:** Active subscriptions are canceled before deletion. If Paystack API is unreachable, deletion proceeds anyway (logged as warning) — the webhook will eventually mark the subscription as inactive

---

## Verification Checklist

- [ ] `DELETE /api/account` returns 200 and `{ deleted: true }` for authenticated user
- [ ] Users, conversations, channels, messages, team_invites are all removed from DB
- [ ] Paystack subscription is canceled (if active)
- [ ] Account row is removed from `accounts` table
- [ ] Frontend shows delete section on `/billing` page
- [ ] Two-step confirmation prevents accidental deletion
- [ ] After deletion, user is logged out and redirected to landing
- [ ] `DELETE /api/account` returns 401 when unauthenticated
- [ ] All unit tests pass (backend + frontend)
- [ ] No CI regressions

---

## Out of Scope

- Soft delete / data retention period
- Deletion audit trail / consent logging (SEV 2 item D3)
- Admin-initiated account deletion
- Data export before deletion (GDPR Art. 20 — Right to Portability)
- Batch/offline account cleanup
