import { createHmac, timingSafeEqual } from 'crypto';
import { config } from '../config';
import { logger } from '../config/logger';
import { Pool } from 'pg';

const PAYSTACK_BASE = 'https://api.paystack.co';

export type PlanTier = 'starter' | 'growth' | 'business' | 'unlimited';
export type BillingInterval = 'month' | 'year';
export type PlanStatus = 'active' | 'past_due' | 'canceled';

const PLAN_CODE_MAP: Record<PlanTier, Record<BillingInterval, string>> = {
  starter: { month: config.paystack.plans.starterMonthly, year: config.paystack.plans.starterAnnual },
  growth: { month: config.paystack.plans.growthMonthly, year: config.paystack.plans.growthAnnual },
  business: { month: config.paystack.plans.businessMonthly, year: config.paystack.plans.businessAnnual },
  unlimited: { month: '', year: '' },
};

function getPlanCode(tier: PlanTier, interval: BillingInterval): string {
  const code = PLAN_CODE_MAP[tier][interval];
  if (!code) {
    throw new Error(`No Paystack plan code configured for ${tier} ${interval}`);
  }
  return code;
}

async function paystackRequest<T = any>(
  method: string,
  path: string,
  body?: Record<string, unknown>,
): Promise<T> {
  const url = `${PAYSTACK_BASE}${path}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.paystack.secretKey}`,
    'Content-Type': 'application/json',
  };

  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  const json = (await res.json()) as { status: boolean; message?: string; data: T };

  if (!res.ok || !json.status) {
    throw new Error(json.message || `Paystack API error: ${res.status} ${path}`);
  }

  return json.data as T;
}

export function getPlanIdent(tier: PlanTier, interval: BillingInterval): string {
  return getPlanCode(tier, interval);
}

/**
 * Initialize a Paystack transaction for a subscription plan.
 * Returns an authorization_url the user must visit to pay.
 */
export async function initializeTransaction(params: {
  accountId: string;
  accountName: string;
  userEmail: string;
  plan: PlanTier;
  interval: BillingInterval;
  callbackUrl: string;
  coupon?: string;
}): Promise<{ url: string; reference: string }> {
  const planCode = getPlanCode(params.plan, params.interval);

  if (!config.paystack.secretKey) {
    throw new Error('PAYSTACK_SECRET_KEY is not configured');
  }

  const data = await paystackRequest<any>('POST', '/transaction/initialize', {
    email: params.userEmail,
    plan: planCode,
    ...(params.coupon ? { coupon: params.coupon } : {}),
    metadata: {
      account_id: params.accountId,
      plan: params.plan,
      interval: params.interval,
      cancel_action: params.callbackUrl,
    },
    callback_url: params.callbackUrl,
  });

  logger.info(
    { reference: data.reference, accountId: params.accountId, plan: params.plan },
    'Paystack transaction initialized',
  );

  return { url: data.authorization_url, reference: data.reference };
}

/**
 * Verify a transaction reference (used on callback return).
 */
export async function verifyTransaction(reference: string): Promise<{
  status: string;
  customerCode: string;
  subscriptionCode?: string;
  plan?: string;
}> {
  const data = await paystackRequest<any>('GET', `/transaction/verify/${encodeURIComponent(reference)}`);

  return {
    status: data.status,
    customerCode: data.customer?.customer_code || '',
    subscriptionCode: data.subscription?.subscription_code,
    plan: data.plan_object?.plan_code,
  };
}

/**
 * Fetch a subscription from Paystack by code or id.
 */
export async function fetchSubscription(code: string): Promise<{
  status: string;
  customerCode: string;
  planCode: string;
  nextPaymentDate: string | null;
  subscriptionCode: string;
  emailToken: string;
}> {
  const data = await paystackRequest<any>('GET', `/subscription/${encodeURIComponent(code)}`);

  return {
    status: data.status,
    customerCode: data.customer?.customer_code || '',
    planCode: data.plan?.plan_code || '',
    nextPaymentDate: data.next_payment_date || null,
    subscriptionCode: data.subscription_code,
    emailToken: data.email_token,
  };
}

/**
 * Disable a subscription (cancel auto-renewal).
 */
export async function disableSubscription(params: {
  subscriptionCode: string;
  emailToken: string;
}): Promise<void> {
  await paystackRequest('POST', '/subscription/disable', {
    code: params.subscriptionCode,
    token: params.emailToken,
  });

  logger.info({ subscriptionCode: params.subscriptionCode }, 'Paystack subscription disabled');
}

/**
 * Verify Paystack webhook signature (HMAC SHA512).
 */
export function verifyWebhookSignature(payload: Buffer, signature: string): boolean {
  if (!config.paystack.secretKey) {
    throw new Error('PAYSTACK_SECRET_KEY is not configured');
  }

  const hash = createHmac('sha512', config.paystack.secretKey)
    .update(payload)
    .digest('hex');

  try {
    return timingSafeEqual(Buffer.from(hash), Buffer.from(signature));
  } catch {
    return false;
  }
}

export interface PaystackEvent {
  event: string;
  data: Record<string, any>;
}

/**
 * Handle charge.success — first charge creates subscription. Also handles renewals.
 */
export async function handleChargeSuccess(event: PaystackEvent, pg: Pool): Promise<void> {
  const data = event.data;
  const metadata = data.metadata || {};
  const accountId = metadata.account_id;
  const customerCode = data.customer?.customer_code;

  if (!accountId || !customerCode) {
    logger.warn({ eventId: data.id }, 'charge.success missing account_id or customer_code');
    return;
  }

  const plan = metadata.plan || 'starter';
  const subscriptionCode = data.subscription?.subscription_code;
  const nextPaymentDate = data.subscription?.next_payment_date || null;
  const emailToken = data.subscription?.email_token || null;

  if (subscriptionCode) {
    await pg.query(
      `UPDATE accounts SET
         paystack_customer_code = $1,
         plan = $2,
         plan_status = 'active',
         subscription_code = $3,
         email_token = $4,
         next_payment_date = $5,
         updated_at = NOW()
       WHERE id = $6`,
      [customerCode, plan, subscriptionCode, emailToken, nextPaymentDate, accountId],
    );
  } else {
    await pg.query(
      `UPDATE accounts SET
         paystack_customer_code = $1,
         plan_status = 'active',
         updated_at = NOW()
       WHERE id = $2`,
      [customerCode, accountId],
    );
  }

  logger.info({ accountId, customerCode, subscriptionCode }, 'charge.success handled');
}

/**
 * Handle subscription.disable — subscription was cancelled.
 */
export async function handleSubscriptionDisable(event: PaystackEvent, pg: Pool): Promise<void> {
  const data = event.data;
  const customerCode = data.customer?.customer_code;

  if (!customerCode) {
    logger.warn({ eventId: data.id }, 'subscription.disable missing customer_code');
    return;
  }

  await pg.query(
    `UPDATE accounts SET
       plan_status = 'canceled',
       subscription_code = NULL,
       email_token = NULL,
       next_payment_date = NULL,
       updated_at = NOW()
     WHERE paystack_customer_code = $1`,
    [customerCode],
  );

  logger.info({ customerCode }, 'subscription.disable handled');
}

/**
 * Handle invoice.update — invoice paid or status changed.
 */
export async function handleInvoiceUpdate(event: PaystackEvent, pg: Pool): Promise<void> {
  const data = event.data;
  const customerCode = data.customer?.customer_code;

  if (!customerCode) return;

  if (data.paid) {
    await pg.query(
      `UPDATE accounts SET
         plan_status = 'active',
         subscription_code = COALESCE($2, subscription_code),
         email_token = COALESCE($3, email_token),
         next_payment_date = $4,
         updated_at = NOW()
       WHERE paystack_customer_code = $1`,
      [
        customerCode,
        data.subscription?.subscription_code || null,
        data.subscription?.email_token || null,
        data.subscription?.next_payment_date || null,
      ],
    );
  }
}

/**
 * Handle invoice.payment_failed — renewal payment failed.
 */
export async function handleInvoicePaymentFailed(event: PaystackEvent, pg: Pool): Promise<void> {
  const data = event.data;
  const customerCode = data.customer?.customer_code;

  if (!customerCode) return;

  await pg.query(
    `UPDATE accounts SET
       plan_status = 'past_due',
       updated_at = NOW()
     WHERE paystack_customer_code = $1`,
    [customerCode],
  );

  logger.warn({ customerCode, invoiceId: data.id }, 'invoice.payment_failed handled');
}

/**
 * Route a Paystack webhook event to the appropriate handler.
 */
export async function handleWebhookEvent(event: PaystackEvent, pg: Pool): Promise<void> {
  switch (event.event) {
    case 'charge.success':
      await handleChargeSuccess(event, pg);
      break;
    case 'subscription.disable':
      await handleSubscriptionDisable(event, pg);
      break;
    case 'invoice.update':
      await handleInvoiceUpdate(event, pg);
      break;
    case 'invoice.payment_failed':
      await handleInvoicePaymentFailed(event, pg);
      break;
    default:
      logger.debug({ eventType: event.event }, 'Unhandled Paystack webhook event');
  }
}
