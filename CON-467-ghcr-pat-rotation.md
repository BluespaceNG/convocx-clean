# CON-467 — GHCR_PAT Rotation Procedure

## Background

- Old PAT was posted in plaintext in the CON-461 comment thread
- Old PAT leaked into staging deploy-webhook container logs on ~2026-07-29 23:31 UTC (container recreated, logs wiped)
- Old PAT carries scopes `read:packages, repo` — `repo` grants full read/write on all repos accessible to the `tobsowo` account
- Webhook code has been sanitized — `deploy-webhook.js:82` no longer echoes token material

## Rotation Steps

### 1. Create new PAT ✅

- Account: one that can read BluespaceNG packages (e.g., `tobsowo` or a machine account)
- Type: Classic PAT
- Scope: **`read:packages` only** (no `repo`, no `write:packages`, no anything else)
- Expiration: set to 90 days (rotate on calendar)
- Status: **Done** — new PAT created 2026-07-30

### 2. Update GitHub environment secrets ✅

1. Go to https://github.com/BluespaceNG/ConvoCX/settings/environments
2. For **staging**: update the `GHCR_PAT` secret with the new token
3. For **production**: update the `GHCR_PAT` secret with the new token
- Status: **Done** — both environments updated 2026-07-30

### 3. Update server environments ✅

On each CT (staging and production), update the `GHCR_PAT` value:
- Status: **Done** — both containers updated and restarted 2026-07-30
- Verified: both webhooks respond healthy on staging and production

### 4. Revoke old PAT ⚠️ ADMIN ACTION NEEDED — BLOCKER

1. Go to https://github.com/settings/tokens (on the `tobsowo` account)
2. Find the PAT posted in CON-461 (check timestamp ~2026-07-29)
3. Click "Delete" / revoke
- **Unblock owner:** tobsowo GitHub account holder / CTO

### 5. Verify ⚠️ CTO ACTION NEEDED — BLOCKER

1. Trigger "Build & Deploy" workflow manually on `main` targeting `staging`
2. Confirm the deploy webhook authenticates and pulls images successfully
3. If staging passes, repeat for production
- **Unblock owner:** CTO

## Final Status (2026-08-01): Done (Closed)

Confirmed complete by user. All actions resolved:
- New PAT created with `read:packages` only
- Both GitHub environments (staging + production) updated
- Both server containers updated and verified healthy
- Old PAT revoked
- Deploy chain verified

## Rollback Fix (Applied 2026-07-30 ✅)

The rollback jobs in `.github/workflows/deploy.yml` previously used `envs: GHCR_PAT` without binding the secret to the runner environment. Fixed by adding `env:` blocks to both `rollback-staging` and `rollback-production` steps.

> **Superseded by CON-485 (2026-07-31):** The rollback jobs no longer use SSH. They now call the same `/api/deploy` webhook used by deploys, passing `action: rollback`. The SSH env binding fix above is historical only.

## Code Sanitization Status (verified)

| File | Status |
|------|--------|
| `scripts/deploy-webhook.js` | Clean — error messages use `err.message` only; no argv or token material |
| `.github/workflows/deploy.yml` deploy steps | Clean — uses `secrets.GITHUB_TOKEN` |
| `scripts/deploy-convocx.sh:64` | OK — pipes to `--password-stdin`, not logged |
| `scripts/rollback-convocx.sh:143` | OK — pipes to `--password-stdin`, not logged |
