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
import { checkoutSchema, cancelSchema } from '../validation/billing';

export const billingRouter: Router = Router();

/**
 * POST /api/billing/checkout
 * Initializes a Paystack transaction for a subscription plan.
 */
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
billingRouter.post('/checkout', validate(checkoutSchema), async (req: Request, res: Response) => {
  try {
    const { accountId, accountName, userEmail, plan, interval } = req.body;
    const billingInterval: 'month' | 'year' = interval === 'year' ? 'year' : 'month';

    const frontendUrl = config.frontendUrl || 'http://localhost:3000';
    const result = await initializeTransaction({
      accountId,
      accountName,
      userEmail,
      plan: plan as PlanTier,
      interval: billingInterval,
      callbackUrl: `${frontendUrl}/billing/success`,
    });

    res.json({ url: result.url, reference: result.reference });
  } catch (err: any) {
    logger.error({ err }, 'Paystack transaction initialization failed');
    res.status(500).json({ error: err.message || 'Failed to initialize transaction' });
  }
});

/**
 * POST /api/billing/cancel
 * Cancels an active subscription by disabling auto-renewal in Paystack.
 * Accepts either direct Paystack tokens or looks them up via accountId from DB.
 */
// @ts-expect-error TS2769 — Express v5 router overload incompatibility
billingRouter.post('/cancel', validate(cancelSchema), async (req: Request, res: Response) => {
  try {
    const { accountId } = req.body;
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
  const signature = req.headers['x-paystack-signature'] as string;
  if (!signature) {
    res.status(400).json({ error: 'Missing x-paystack-signature header' });
    return;
  }

  try {
    const rawBody = (req as any).rawBody as Buffer;
    if (!rawBody) {
      res.status(400).json({ error: 'Missing raw body for signature verification' });
      return;
    }

    const valid = verifyWebhookSignature(rawBody, signature);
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
