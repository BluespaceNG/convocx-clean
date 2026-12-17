/**
 * Normalize raw integration webhook deliveries into human-readable "app
 * records" for the CRM contact view and in-thread Business context panel.
 *
 * The contact/CRM link is the integration_events.contact_id column — every
 * webhook customer is matched by email/phone to a ConvoCX contact in
 * services/integrations.ts (matchOrCreateContact), so the same rows can be
 * read from both the contact page and the conversation the contact is in.
 * Keeping the payload parser here means cards show orders, line-item
 * products, payment amount/reference/status and provider event names rather
 * than raw JSON.
 */

export type IntegrationRecordKind =
  | 'payment' | 'order' | 'refund' | 'product' | 'customer'
  | 'subscription' | 'payout' | 'invoice' | 'lead' | 'deal' | 'event';

export interface IntegrationRecordItem {
  name: string;
  quantity?: number;
  price?: string;
}

export interface IntegrationRecord {
  provider: string;
  eventType: string;
  kind: IntegrationRecordKind;
  title: string;
  detail: string;
  amount: number | null;
  currency: string | null;
  status: string | null;
  reference: string | null;
  items: IntegrationRecordItem[];
  email: string | null;
  customerName: string | null;
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function str(v: unknown): string | null {
  if (typeof v === 'string' && v.trim()) return v.trim();
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return null;
}

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v.replace(/,/g, ''));
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function kindOf(eventType: string, hint?: IntegrationRecordKind): IntegrationRecordKind {
  if (hint) return hint;
  const e = eventType.toLowerCase();
  if (/lead/.test(e)) return 'lead';
  if (/deal|opportunit/.test(e)) return 'deal';
  if (/refund|dispute|chargeback/.test(e)) return 'refund';
  if (/payout|withdraw|transfer/.test(e)) return 'payout';
  if (/product/.test(e)) return 'product';
  if (/customer/.test(e)) return 'customer';
  if (/subscription/.test(e)) return 'subscription';
  if (/invoice/.test(e)) return 'invoice';
  if (/order|checkout/.test(e)) return 'order';
  if (/payment|charge|collection|transaction|paid|succeeded|completed/.test(e)) return 'payment';
  return 'event';
}

function itemsOf(v: unknown): IntegrationRecordItem[] {
  if (!Array.isArray(v)) return [];
  const out: IntegrationRecordItem[] = [];
  for (const row of v.slice(0, 12)) {
    const r = obj(row);
    const priceObj = obj(r.price);
    const name =
      str(r.name) ?? str(r.title) ?? str(r.description) ?? str(priceObj.description) ??
      str(obj(r.product).name) ?? str(r.sku) ?? str(r.product_id);
    if (!name) continue;
    out.push({
      name: name.slice(0, 160),
      quantity: num(r.quantity) ?? undefined,
      price: str(r.price) ?? str(r.total) ?? str(priceObj.unit_price) ?? str(obj(r.totals).total) ?? undefined,
    });
  }
  return out;
}

function customerNameOf(...sources: Record<string, unknown>[]): string | null {
  for (const s of sources) {
    const full = str(s.name) ?? str(s.full_name) ?? str(s.customer_name);
    if (full) return full;
    const first = str(s.first_name);
    const last = str(s.last_name);
    if (first || last) return [first, last].filter(Boolean).join(' ');
  }
  return null;
}

function build(
  provider: string,
  eventTypeInput: string | null,
  payload: unknown,
  rec: Partial<IntegrationRecord> & { kind?: IntegrationRecordKind },
): IntegrationRecord {
  const eventType = str(eventTypeInput) ?? 'event';
  return {
    provider,
    eventType,
    kind: rec.kind ?? kindOf(eventType),
    title: rec.title ?? `${provider} · ${eventType}`,
    detail: rec.detail ?? '',
    amount: rec.amount ?? null,
    currency: rec.currency ? rec.currency.toUpperCase() : null,
    status: rec.status ?? null,
    reference: rec.reference ?? null,
    items: rec.items ?? [],
    email: rec.email ?? null,
    customerName: rec.customerName ?? null,
  };
}

export function describeIntegrationEvent(
  providerInput: string,
  eventTypeInput: string | null,
  payloadInput: unknown,
): IntegrationRecord {
  const provider = (providerInput || 'custom').toLowerCase();
  let payload: unknown = payloadInput;
  if (typeof payload === 'string') {
    try { payload = JSON.parse(payload); } catch { payload = {}; }
  }
  const root = obj(payload);
  const envelopeData = obj(root.data);
  const eventData = obj(root.eventData);
  const data = Object.keys(envelopeData).length > 0 ? envelopeData : eventData;
  const nested = obj(data.object);
  const txn = Object.keys(nested).length > 0 ? nested : data;
  const mergedEventType =
    str(eventTypeInput) ?? str(root.type) ?? str(root.event_type) ?? str(root.event) ??
    str(root.action) ?? str(obj(root.notification).type) ?? null;
  const eventType = mergedEventType ?? 'event';

  if (provider === 'paystack') {
    const customer = obj(txn.customer);
    const status = str(txn.status) ?? str(root.status);
    const reference = str(txn.reference) ?? str(txn.id);
    const email = str(customer.email) ?? str(txn.email);
    const currency = str(txn.currency);
    const amountRaw = num(txn.amount);
    const amount = amountRaw !== null ? amountRaw / 100 : null;
    const channel = str(txn.channel);
    const kind = kindOf(eventType);
    return build(provider, eventType, payload, {
      kind,
      title: `Paystack ${kind === 'refund' ? 'refund' : 'payment'}${status ? ` — ${status}` : ''}`,
      detail: [email, channel, txn.gateway_response ? String(txn.gateway_response) : null].filter(Boolean).join(' · '),
      amount, currency, status, reference, email,
      customerName: customerNameOf(customer),
    });
  }

  if (provider === 'flutterwave') {
    const customer = obj(txn.customer);
    const status = str(txn.status);
    const reference = str(txn.tx_ref) ?? str(txn.flw_ref) ?? str(txn.id);
    const email = str(customer.email);
    const amount = num(txn.amount);
    const currency = str(txn.currency);
    const kind = kindOf(eventType);
    return build(provider, eventType, payload, {
      kind,
      title: `Flutterwave ${kind === 'refund' ? 'refund' : 'payment'}${status ? ` — ${status}` : ''}`,
      detail: [str(txn.payment_type), email].filter(Boolean).join(' · '),
      amount, currency, status, reference, email,
      customerName: customerNameOf(customer),
      items: itemsOf(txn.items ?? obj(txn.meta).items ?? (txn.product ? [txn.product] : undefined)),
    });
  }

  if (provider === 'monnify') {
    const txnData = Object.keys(eventData).length > 0 ? eventData : txn;
    const customer = obj(txnData.customer);
    const product = obj(txnData.product);
    const status = str(txnData.paymentStatus) ?? str(txnData.status);
    const reference = str(txnData.transactionReference) ?? str(txnData.paymentReference);
    const email = str(customer.email);
    const amount = num(txnData.amount);
    return build(provider, eventType, payload, {
      kind: kindOf(eventType),
      title: `Monnify payment${status ? ` — ${status}` : ''}`,
      detail: [product.name ? String(product.name) : null, email].filter(Boolean).join(' · '),
      amount, currency: str(txnData.currency) ?? 'NGN', status, reference, email,
      customerName: customerNameOf(customer),
      items: product.name ? [{ name: String(product.name) }] : [],
    });
  }

  if (provider === 'bachs') {
    const customer = obj(txn.customer) ?? obj(root.customer);
    const status = str(txn.status) ?? str(txn.payment_status);
    const reference = str(txn.id) ?? str(txn.reference) ?? str(txn.payment_id);
    const email = str(customer.email) ?? str(txn.customer_email) ?? str(txn.email);
    const amount = num(txn.amount) ?? num(obj(txn.collection).amount);
    const currency = str(txn.currency) ?? str(obj(txn.collection).currency);
    const items = itemsOf(txn.items ?? txn.line_items);
    return build(provider, eventType, payload, {
      kind: kindOf(eventType),
      title: `Bachs ${eventType.replace(/[._]/g, ' ')}`,
      detail: [customerNameOf(customer), email, txn.description ? String(txn.description) : null].filter(Boolean).join(' · '),
      amount, currency, status, reference, email,
      customerName: customerNameOf(customer),
      items,
    });
  }

  if (provider === 'paddle') {
    const customer = obj(txn.customer);
    const totals = obj(obj(txn.details).totals);
    const currency = str(txn.currency_code) ?? str(totals.currency_code) ?? str(txn.currency);
    const amount = num(totals.total) ?? num(txn.amount) ?? num(totals.subtotal);
    const items = itemsOf(txn.items);
    const status = str(txn.status);
    const reference = str(txn.id) ?? str(root.event_id);
    const email = str(customer.email) ?? str(obj(txn.billing_details).email);
    return build(provider, eventType, payload, {
      kind: kindOf(eventType),
      title: `Paddle ${eventType.replace(/[._]/g, ' ')}`,
      detail: [customerNameOf(customer, obj(txn.billing_details)), email, reference].filter(Boolean).join(' · '),
      amount, currency, status, reference, email,
      customerName: customerNameOf(customer, obj(txn.billing_details)),
      items,
    });
  }

  if (provider === 'stripe') {
    const customer = obj(txn.customer);
    const details = obj(txn.customer_details);
    const currency = str(txn.currency);
    const amountRaw = num(txn.amount_total) ?? num(txn.amount) ?? num(obj(txn.amount_received));
    const amount = amountRaw !== null ? amountRaw / 100 : null;
    const status = str(txn.status) ?? str(txn.payment_status);
    const reference = str(txn.id) ?? str(txn.payment_intent) ?? str(root.id);
    const email = str(details.email) ?? str(customer.email) ?? str(txn.customer_email);
    const lines = obj(txn.lines);
    const items = itemsOf(lines.data ?? txn.items);
    return build(provider, eventType, payload, {
      kind: kindOf(eventType),
      title: `Stripe ${eventType.replace(/[._]/g, ' ')}`,
      detail: [customerNameOf(details, customer), email, reference].filter(Boolean).join(' · '),
      amount, currency, status, reference, email,
      customerName: customerNameOf(details, customer),
      items,
    });
  }

  if (provider === 'zoho-crm' || provider === 'zoho') {
    const arrFirst = (v: unknown): Record<string, unknown> => {
      if (Array.isArray(v) && v.length) return obj(v[0]);
      return obj(v);
    };
    const leadObj = arrFirst(root.Leads ?? root.leads ?? root.Deals ?? root.deals ?? root.Contacts ?? root.contacts);
    const src = Object.keys(leadObj).length ? leadObj : (Object.keys(txn).length ? txn : root);
    const fullName = str(src.Full_Name) ?? str(src.name) ?? [str(src.First_Name), str(src.Last_Name)].filter(Boolean).join(' ');
    const email = str(src.Email) ?? str(src.email) ?? str(src.Secondary_Email);
    const phone = str(src.Phone) ?? str(src.Mobile) ?? str(src.phone);
    const company = str(src.Company) ?? str(obj(src.Account_Name).name) ?? str(src.Account_Name) ?? str(src.Company_Name);
    const owner = str(src.Owner) ?? str(obj(src.Owner).name) ?? str(src.owner);
    const stage = str(src.Deal_Stage) ?? str(src.Lead_Status) ?? str(src.Stage) ?? str(src.Status) ?? str(src.status);
    const nextStep = str(src.Next_Step) ?? str(src.next_step);
    const isDeal = /deal|opportunit/i.test(`${provider} ${eventType}`) || Boolean(src.Deal_Stage) || Number.isFinite(num(src.Amount)) && Boolean(src.Closing_Date);
    const isLead = /lead/i.test(`${provider} ${eventType}`) || Boolean(src.Lead_Status) || Boolean(src.Lead_Source);
    const kind: IntegrationRecordKind = isDeal ? 'deal' : isLead ? 'lead' : 'customer';
    const label = kind === 'deal' ? 'deal' : kind === 'lead' ? 'lead' : 'contact';
    const reference = str(src.id) ?? str(src.Id) ?? str(src.record_id);
    return build(provider, eventType, payload, {
      kind,
      title: `Zoho CRM ${label}${fullName ? ` — ${fullName}` : reference ? ` #${reference}` : ''}`,
      detail: [
        stage ? `Stage: ${stage}` : null,
        owner ? `Owner: ${owner}` : null,
        company ? `Company: ${company}` : null,
        email,
        phone,
        nextStep ? `Next step: ${nextStep}` : null,
      ].filter(Boolean).join(' · '),
      amount: num(src.Amount) ?? num(src.Expected_Revenue),
      currency: str(src.Currency) ?? 'USD',
      status: stage,
      reference,
      email,
      customerName: fullName || null,
    });
  }

  if (['facebook-leads', 'instagram-leads', 'linkedin-leads', 'google-ads', 'tiktok-leads', 'webhook-leads'].includes(provider)) {
    const lead = obj(txn.lead ?? data.lead ?? root.lead);
    const pick = (...vals: unknown[]) => vals.find((v) => typeof v === 'string' && v.trim()) as string | undefined;
    const fullName = pick(lead.name, root.name, txn.name, data.name)
      ?? [pick(lead.firstName, root.firstName), pick(lead.lastName, root.lastName)].filter(Boolean).join(' ');
    const email = pick(lead.email, root.email, txn.email, data.email)?.toLowerCase();
    const phone = pick(lead.phone, root.phone, txn.phone, data.phone);
    const company = pick(lead.company, root.company, txn.company, data.company);
    const form = pick(lead.formName, root.formName, txn.formName, data.formName);
    const campaign = pick(lead.campaignName, root.campaignName, txn.campaignName, data.campaignName);
    const status = pick(lead.status, root.status, txn.status) ?? 'new';
    const providerLabel = provider === 'facebook-leads' ? 'Facebook Lead Ads'
      : provider === 'instagram-leads' ? 'Instagram Lead Ads'
      : provider === 'linkedin-leads' ? 'LinkedIn Lead Gen'
      : provider === 'google-ads' ? 'Google Ads Lead Form'
      : provider === 'tiktok-leads' ? 'TikTok Lead Gen'
      : 'Web Lead';
    return build(provider, eventType, payload, {
      kind: 'lead',
      title: `${providerLabel} — ${fullName || email || phone || 'New lead'}`,
      detail: [
        company ? `Company: ${company}` : null,
        form ? `Form: ${form}` : null,
        campaign ? `Campaign: ${campaign}` : null,
        email,
        phone,
      ].filter(Boolean).join(' · '),
      status,
      reference: str(lead.id) ?? str(root.leadId) ?? str(root.id) ?? str(txn.leadId),
      email: email ?? null,
      customerName: fullName || null,
    });
  }

  if (provider === 'shopify') {
    const customer = obj(root.customer);
    const amount = num(root.total_price) ?? num(root.subtotal_price);
    const currency = str(root.currency);
    const reference = str(root.name) ?? str(root.order_number) ?? str(root.id);
    const email = str(root.email) ?? str(customer.email);
    const items = itemsOf(root.line_items);
    const status = str(root.financial_status) ?? str(root.fulfillment_status);
    return build(provider, eventType, payload, {
      kind: 'order',
      title: `Shopify order ${reference ? (String(reference).startsWith('#') ? reference : `#${reference}`) : eventType}`,
      detail: [customerNameOf(customer), email, items.map((i) => i.name).slice(0, 3).join(', ')].filter(Boolean).join(' · '),
      amount, currency, status, reference, email,
      customerName: customerNameOf(customer),
      items,
    });
  }

  if (provider === 'woocommerce') {
    const billing = obj(root.billing);
    const shipping = obj(root.shipping);
    const isProduct = !root.billing && !root.number && !root.line_items && (root.name || root.sku) && (root.price || root.sku || root.type === 'product');
    if (isProduct) {
      return build(provider, eventType, payload, {
        kind: 'product',
        title: `WooCommerce product — ${String(root.name ?? root.id ?? 'Unnamed')}`,
        detail: [str(root.sku) ? `SKU ${root.sku}` : null, str(root.price) ? `Price ${root.price}` : null].filter(Boolean).join(' · '),
        status: str(root.status), reference: str(root.id),
        email: str(billing.email) ?? str(root.email),
      });
    }
    const items = itemsOf(root.line_items);
    const reference = str(root.number) ?? str(root.id);
    const email = str(billing.email) ?? str(root.email);
    const amount = num(root.total) ?? num(root.total_tax);
    const currency = str(root.currency) ?? str(root.currency_symbol);
    return build(provider, eventType, payload, {
      kind: 'order',
      title: `WooCommerce order ${reference ? `#${String(reference).replace(/^#/, '')}` : eventType}`,
      detail: [customerNameOf(billing, shipping), email, items.map((i) => i.name).slice(0, 3).join(', ')].filter(Boolean).join(' · '),
      amount, currency, status: str(root.status), reference, email,
      customerName: customerNameOf(billing, shipping),
      items,
    });
  }

  // Custom / generic webhook: surface the common envelope fields.
  const genericEmail = str(txn.email) ?? str(obj(txn.customer).email) ?? str(root.email);
  const genericAmount = num(txn.amount) ?? num(txn.total) ?? num(root.amount) ?? num(root.total);
  return build(provider, eventType, payload, {
    kind: kindOf(eventType),
    title: `${provider} · ${eventType}`,
    detail: [
      str(obj(txn.customer).name) ?? str(root.name),
      genericEmail,
      str(txn.reference) ?? str(root.reference),
    ].filter(Boolean).join(' · '),
    amount: genericAmount,
    currency: str(txn.currency) ?? str(root.currency),
    status: str(txn.status) ?? str(root.status),
    reference: str(txn.reference) ?? str(txn.id) ?? str(root.id) ?? str(root.reference),
    email: genericEmail,
    customerName: customerNameOf(obj(txn.customer)),
    items: itemsOf(txn.items ?? txn.line_items ?? root.items),
  });
}

/** Best-effort event type extraction shared by the webhook sink. */
export function eventTypeOf(payload: unknown): string | null {
  const root = obj(payload);
  const data = obj(root.data);
  const notification = obj(root.notification);
  return (
    str(root.type) ?? str(root.event_type) ?? str(root.eventType) ?? str(root.event) ??
    str(notification.type) ?? str(root.action) ?? str(data.type) ?? null
  );
}
