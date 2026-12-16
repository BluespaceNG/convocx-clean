/**
 * Client-side normalization of connected-app webhook events for the CRM
 * contact panel and in-thread Business context. Mirrors the backend
 * `services/integrationRecords.ts` shape; if the backend supplied a
 * normalized `record` we render it directly, otherwise we derive the same
 * summary from the raw payload (older events / test fixtures).
 */

export type IntegrationRecordKind =
  | 'payment' | 'order' | 'refund' | 'product' | 'customer'
  | 'subscription' | 'payout' | 'invoice' | 'event';

export interface IntegrationRecordItem {
  name: string;
  quantity?: number;
  price?: string;
}

export interface ClientIntegrationRecord {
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

export interface IntegrationEventLike {
  provider: string;
  event_type?: string | null;
  payload?: string | null;
  record?: Partial<ClientIntegrationRecord> | null;
  created_at?: string;
}

type Rec = Record<string, unknown>;

const obj = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {});
const str = (v: unknown): string | null => {
  if (typeof v === 'string' && v.trim()) return v.trim();
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return null;
};
const num = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v.replace(/,/g, ''));
    if (Number.isFinite(n)) return n;
  }
  return null;
};

function kindOf(eventType: string, hint?: IntegrationRecordKind): IntegrationRecordKind {
  if (hint) return hint;
  const e = eventType.toLowerCase();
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
    const price = obj(r.price);
    const name = str(r.name) ?? str(r.title) ?? str(r.description) ?? str(price.description) ?? str(obj(r.product).name) ?? str(r.sku);
    if (!name) continue;
    out.push({ name: name.slice(0, 160), quantity: num(r.quantity) ?? undefined, price: str(r.price) ?? str(r.total) ?? str(price.unit_price) ?? undefined });
  }
  return out;
}

function customerName(...sources: Rec[]): string | null {
  for (const s of sources) {
    const full = str(s.name) ?? str(s.full_name);
    if (full) return full;
    const first = str(s.first_name); const last = str(s.last_name);
    if (first || last) return [first, last].filter(Boolean).join(' ');
  }
  return null;
}

function base(provider: string, eventType: string, rec: Partial<ClientIntegrationRecord> = {}): ClientIntegrationRecord {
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

function derive(providerInput: string, eventTypeInput: string | null, payloadInput: unknown): ClientIntegrationRecord {
  const provider = (providerInput || 'custom').toLowerCase();
  let payload: unknown = payloadInput;
  if (typeof payload === 'string') {
    try { payload = JSON.parse(payload); } catch { payload = {}; }
  }
  const root = obj(payload);
  const envData = obj(root.data);
  const eventData = obj(root.eventData);
  const data = Object.keys(envData).length ? envData : eventData;
  const nested = obj(data.object);
  const txn = Object.keys(nested).length ? nested : data;
  const eventType = eventTypeInput ?? str(root.type) ?? str(root.event_type) ?? str(root.event) ?? str(root.action) ?? str(obj(root.notification).type) ?? 'event';

  if (provider === 'paystack') {
    const customer = obj(txn.customer);
    const amountRaw = num(txn.amount);
    const status = str(txn.status) ?? str(root.status);
    const kind = kindOf(eventType);
    const email = str(customer.email) ?? str(txn.email);
    return base(provider, eventType, {
      kind,
      title: `Paystack ${kind === 'refund' ? 'refund' : 'payment'}${status ? ` — ${status}` : ''}`,
      detail: [email, str(txn.channel), str(txn.gateway_response)].filter(Boolean).join(' · '),
      amount: amountRaw !== null ? amountRaw / 100 : null,
      currency: str(txn.currency), status, reference: str(txn.reference) ?? str(txn.id),
      email, customerName: customerName(customer),
    });
  }
  if (provider === 'flutterwave') {
    const customer = obj(txn.customer);
    const status = str(txn.status);
    const kind = kindOf(eventType);
    return base(provider, eventType, {
      kind,
      title: `Flutterwave ${kind === 'refund' ? 'refund' : 'payment'}${status ? ` — ${status}` : ''}`,
      detail: [str(txn.payment_type), str(customer.email)].filter(Boolean).join(' · '),
      amount: num(txn.amount), currency: str(txn.currency), status,
      reference: str(txn.tx_ref) ?? str(txn.flw_ref) ?? str(txn.id),
      email: str(customer.email), customerName: customerName(customer),
      items: itemsOf(txn.items ?? obj(txn.meta).items),
    });
  }
  if (provider === 'monnify') {
    const t = Object.keys(eventData).length ? eventData : txn;
    const customer = obj(t.customer); const product = obj(t.product);
    const status = str(t.paymentStatus) ?? str(t.status);
    return base(provider, eventType, {
      title: `Monnify payment${status ? ` — ${status}` : ''}`,
      detail: [str(product.name), str(customer.email)].filter(Boolean).join(' · '),
      amount: num(t.amount), currency: str(t.currency) ?? 'NGN', status,
      reference: str(t.transactionReference) ?? str(t.paymentReference),
      email: str(customer.email), customerName: customerName(customer),
      items: product.name ? [{ name: String(product.name) }] : [],
    });
  }
  if (provider === 'bachs') {
    const customer = obj(txn.customer);
    const status = str(txn.status) ?? str(txn.payment_status);
    const email = str(customer.email) ?? str(txn.customer_email) ?? str(txn.email);
    return base(provider, eventType, {
      title: `Bachs ${eventType.replace(/[._]/g, ' ')}`,
      detail: [customerName(customer), email, str(txn.description)].filter(Boolean).join(' · '),
      amount: num(txn.amount) ?? num(obj(txn.collection).amount),
      currency: str(txn.currency) ?? str(obj(txn.collection).currency),
      status, reference: str(txn.id) ?? str(txn.reference), email,
      customerName: customerName(customer),
      items: itemsOf(txn.items ?? txn.line_items),
    });
  }
  if (provider === 'paddle') {
    const customer = obj(txn.customer);
    const totals = obj(obj(txn.details).totals);
    const email = str(customer.email) ?? str(obj(txn.billing_details).email);
    return base(provider, eventType, {
      title: `Paddle ${eventType.replace(/[._]/g, ' ')}`,
      detail: [customerName(customer, obj(txn.billing_details)), email, str(txn.id)].filter(Boolean).join(' · '),
      amount: num(totals.total) ?? num(txn.amount) ?? num(totals.subtotal),
      currency: str(txn.currency_code) ?? str(totals.currency_code), status: str(txn.status),
      reference: str(txn.id) ?? str(root.event_id), email,
      customerName: customerName(customer, obj(txn.billing_details)),
      items: itemsOf(txn.items),
    });
  }
  if (provider === 'stripe') {
    const customer = obj(txn.customer); const details = obj(txn.customer_details);
    const amountRaw = num(txn.amount_total) ?? num(txn.amount) ?? num(txn.amount_received);
    const email = str(details.email) ?? str(customer.email) ?? str(txn.customer_email);
    return base(provider, eventType, {
      title: `Stripe ${eventType.replace(/[._]/g, ' ')}`,
      detail: [customerName(details, customer), email, str(txn.id)].filter(Boolean).join(' · '),
      amount: amountRaw !== null ? amountRaw / 100 : null,
      currency: str(txn.currency), status: str(txn.status) ?? str(txn.payment_status),
      reference: str(txn.id) ?? str(root.id), email,
      customerName: customerName(details, customer),
      items: itemsOf(obj(txn.lines).data ?? txn.items),
    });
  }
  if (provider === 'shopify') {
    const customer = obj(root.customer);
    const items = itemsOf(root.line_items);
    const reference = str(root.name) ?? str(root.order_number) ?? str(root.id);
    const email = str(root.email) ?? str(customer.email);
    return base(provider, eventType, {
      kind: 'order',
      title: `Shopify order ${reference ? (reference.startsWith('#') ? reference : `#${reference}`) : eventType}`,
      detail: [customerName(customer), email, items.map((i) => i.name).slice(0, 3).join(', ')].filter(Boolean).join(' · '),
      amount: num(root.total_price), currency: str(root.currency), status: str(root.financial_status),
      reference, email, customerName: customerName(customer), items,
    });
  }
  if (provider === 'woocommerce') {
    const billing = obj(root.billing); const shipping = obj(root.shipping);
    const isProduct = !root.billing && !root.number && !root.line_items && (root.name || root.sku) && (root.price || root.sku || root.type === 'product');
    if (isProduct) {
      return base(provider, eventType, {
        kind: 'product',
        title: `WooCommerce product — ${String(root.name ?? root.id ?? 'Unnamed')}`,
        detail: [str(root.sku) ? `SKU ${root.sku}` : null, str(root.price) ? `Price ${root.price}` : null].filter(Boolean).join(' · '),
        status: str(root.status), reference: str(root.id), email: str(billing.email),
      });
    }
    const items = itemsOf(root.line_items);
    const reference = str(root.number) ?? str(root.id);
    const email = str(billing.email) ?? str(root.email);
    return base(provider, eventType, {
      kind: 'order',
      title: `WooCommerce order ${reference ? `#${reference.replace(/^#/, '')}` : eventType}`,
      detail: [customerName(billing, shipping), email, items.map((i) => i.name).slice(0, 3).join(', ')].filter(Boolean).join(' · '),
      amount: num(root.total), currency: str(root.currency), status: str(root.status),
      reference, email, customerName: customerName(billing, shipping), items,
    });
  }
  return base(provider, eventType, {
    detail: [str(obj(txn.customer).name), str(txn.email) ?? str(root.email), str(txn.reference)].filter(Boolean).join(' · '),
    amount: num(txn.amount) ?? num(txn.total) ?? num(root.amount),
    currency: str(txn.currency) ?? str(root.currency),
    status: str(txn.status) ?? str(root.status),
    email: str(txn.email) ?? str(root.email),
    items: itemsOf(txn.items ?? txn.line_items ?? root.items),
  });
}

export function describeIntegrationRecord(ev: IntegrationEventLike): ClientIntegrationRecord {
  const eventType = ev.event_type ?? ev.record?.eventType ?? 'event';
  const fallback = derive(ev.provider, eventType, ev.payload);
  const rec = ev.record;
  if (!rec) return fallback;
  return { ...fallback, ...rec, provider: ev.provider || fallback.provider, eventType: rec.eventType ?? fallback.eventType };
}

export function formatRecordAmount(record: Pick<ClientIntegrationRecord, 'amount' | 'currency'>): string {
  if (record.amount == null || !Number.isFinite(record.amount)) return '';
  const currency = record.currency || '';
  try {
    return new Intl.NumberFormat('en', { style: currency ? 'currency' : 'decimal', currency: currency || undefined, maximumFractionDigits: 2 }).format(record.amount);
  } catch {
    return `${currency ? `${currency} ` : ''}${record.amount.toLocaleString()}`;
  }
}
