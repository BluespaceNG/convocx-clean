import { Router, Request, Response } from 'express';
import { Pool } from 'pg';
import {
  initializeTransaction,
  disableSubscription,
  verifyWebhookSignature,
  handleWebhookEvent,
  type PlanTier,
} from '../services/paystack';
import { logger } from '../config/logger';
import { config } from '../config';
import { validate } from '../validation';
import { authMiddleware } from '../middleware/auth';
import { denyIfMissingPermissionOrAdmin } from '../middleware/permissions';
import type { AuthenticatedRequest } from '../middleware/types';
import { checkoutSchema, cancelSchema } from '../validation/billing';

export const billingRouter: Router = Router();

/**
 * POST /api/billing/checkout
 * Initializes a Paystack transaction for a subscription plan.
 */
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
billingRouter.post('/checkout', authMiddleware(true), validate(checkoutSchema), async (req: AuthenticatedRequest, res: Response) => {
  if (denyIfMissingPermissionOrAdmin(req, res, 'billing.manage')) return;
  try {
    const auth = req.auth!;
    const { plan, interval, cycle } = req.body as { plan: string; interval?: string; cycle?: string };
    const billingInterval: 'month' | 'year' = interval === 'year' || cycle === 'annual' ? 'year' : 'month';

    if (plan === 'unlimited') {
      res.status(422).json({ error: 'The unlimited plan is provisioned by an administrator — no checkout needed.' });
      return;
    }

    const frontendUrl = config.frontendUrl || 'http://localhost:3000';
    // Plan discount coupon (panel-configured; code never leaves the server).
    let coupon: string | undefined;
    try {
      const pg = req.app.locals.pg as import('pg').Pool;
      const disc = await pg.query<{ monthly_discount_code: string | null; yearly_discount_code: string | null }>(
        'SELECT monthly_discount_code, yearly_discount_code FROM enterprise_plans WHERE tier = $1 AND active = TRUE',
        [plan],
      );
      coupon = (billingInterval === 'year' ? disc.rows[0]?.yearly_discount_code : disc.rows[0]?.monthly_discount_code) ?? undefined;
    } catch { /* discounts are optional */ }
    const result = await initializeTransaction({
      coupon,
      accountId: auth.accountId,
      accountName: auth.accountName,
      userEmail: auth.userEmail,
      plan: plan as PlanTier,
      interval: billingInterval,
      callbackUrl: `${frontendUrl}/#/billing`,
    });

    // url + authorization_url + checkout_url: BillingPage reads the latter
    // two, older clients read url — send all three.
    res.json({ url: result.url, authorization_url: result.url, checkout_url: result.url, reference: result.reference });
  } catch (err: any) {
    logger.error({ err }, 'Paystack transaction initialization failed');
    // Missing server config (secret key / plan codes) is a 503, not a 500 —
    // the Billing page can show 'billing not configured yet' honestly.
    const msg = err?.message || 'Failed to initialize transaction';
    if (/not configured|no paystack plan code configured|secret_key is not configured/i.test(msg)) {
      res.status(503).json({ error: 'Billing is not configured on this server yet (Paystack plan codes missing).', code: 'BILLING_NOT_CONFIGURED' });
      return;
    }
    res.status(500).json({ error: msg });
  }
});

/**
 * POST /api/billing/cancel
 * Cancels an active subscription by disabling auto-renewal in Paystack.
 * Accepts either direct Paystack tokens or looks them up via accountId from DB.
 */
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
billingRouter.post('/cancel', authMiddleware(true), validate(cancelSchema), async (req: AuthenticatedRequest, res: Response) => {
  if (denyIfMissingPermissionOrAdmin(req, res, 'billing.manage')) return;
  try {
    // Account identity comes from the session — a body accountId can only
    // narrow to the caller's own account (never cancel someone else's).
    const { accountId: bodyAccountId } = req.body as { accountId?: string };
    const accountId = bodyAccountId && bodyAccountId === req.auth!.accountId ? bodyAccountId : req.auth!.accountId;
    let { subscriptionCode, emailToken } = req.body;

    if (!subscriptionCode || !emailToken) {

      const pg: Pool = req.app.locals.pg;
      const result = await pg.query<{ subscription_code: string; email_token: string }>(
        `SELECT subscription_code, email_token FROM accounts WHERE id = $1`,
        [accountId],
      );

      const row = result.rows[0];
      if (!row || !row.subscription_code || !row.email_token) {
        res.status(404).json({ error: 'No active subscription found for this account' });
        return;
      }

      subscriptionCode = row.subscription_code;
      emailToken = row.email_token;
    }

    await disableSubscription({ subscriptionCode, emailToken });

    res.json({ canceled: true });
  } catch (err: any) {
    logger.error({ err }, 'Subscription cancellation failed');
    res.status(500).json({ error: err.message || 'Failed to cancel subscription' });
  }
});

/**
 * POST /api/billing/webhook
 * Receives Paystack webhook events. Raw body required for HMAC verification.
 */
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
billingRouter.post('/webhook', async (req: Request, res: Response) => {
  try {
    const rawBody = (req as any).rawBody as Buffer;
    if (!rawBody) {
      res.status(400).json({ error: 'Missing raw body for signature verification' });
      return;
    }

    // Paystack's new dashboard signs with a whsec_ signing secret
    // (Paystack-Signature header) and deprecates x-paystack-signature.
    // Prefer the new header when PAYSTACK_WEBHOOK_SIGNING_SECRET is set;
    // otherwise verify the legacy header with the secret key as before.
    const signedHeader = req.headers['paystack-signature'] as string | undefined;
    const signingSecret = process.env.PAYSTACK_WEBHOOK_SIGNING_SECRET || '';
    let valid: boolean;
    if (signedHeader && signingSecret) {
      const { verifyPaystackSignedHeader } = await import('../services/integrations');
      valid = verifyPaystackSignedHeader(rawBody.toString('utf8'), signedHeader, signingSecret);
    } else {
      const signature = req.headers['x-paystack-signature'] as string;
      if (!signature) {
        res.status(400).json({ error: 'Missing x-paystack-signature header' });
        return;
      }
      valid = verifyWebhookSignature(rawBody, signature);
    }
    if (!valid) {
      res.status(401).json({ error: 'Invalid webhook signature' });
      return;
    }

    const event = JSON.parse(rawBody.toString()) as { event: string; data: Record<string, any> };
    const pg: Pool = req.app.locals.pg;
    await handleWebhookEvent(event, pg);

    res.status(200).json({ received: true });
  } catch (err: any) {
    logger.error({ err }, 'Webhook handling failed');
    res.status(400).json({ error: err.message || 'Webhook error' });
  }
});
