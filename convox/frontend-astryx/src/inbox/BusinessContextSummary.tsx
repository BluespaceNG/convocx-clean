/**
 * Shared business-context summary for the inbox conversation drawer, the
 * ongoing-call dashboard and the contact CRM preview.
 *
 * Groups connected-app records by provider and renders a purpose-built
 * mockup for each: Shopify/WooCommerce orders, Paystack/Stripe payments,
 * Zoho CRM leads/deals, and lead-form providers (Facebook/LinkedIn/Google/
 * TikTok/webhook). Keeps a detailed activity stream below the summary cards.
 */
import { AppLogo } from '../brand/AppLogo';
import {
  describeIntegrationRecord,
  formatRecordAmount,
  type ClientIntegrationRecord,
  type IntegrationEventLike,
} from './integrationRecords';

export interface BusinessContextSummaryProps {
  events: IntegrationEventLike[];
  compact?: boolean;
  eventTestId?: string;
  showEvents?: boolean;
  emptyLabel?: string;
}

const PROVIDER_META: Record<string, { label: string; logo: string; group: 'commerce' | 'payment' | 'crm' | 'lead' }> = {
  shopify: { label: 'Shopify', logo: 'shopify', group: 'commerce' },
  woocommerce: { label: 'WooCommerce', logo: 'woocommerce', group: 'commerce' },
  paystack: { label: 'Paystack', logo: 'paystack', group: 'payment' },
  stripe: { label: 'Stripe', logo: 'stripe', group: 'payment' },
  flutterwave: { label: 'Flutterwave', logo: 'flutterwave', group: 'payment' },
  monnify: { label: 'Monnify', logo: 'monnify', group: 'payment' },
  bachs: { label: 'Bachs', logo: 'bachs', group: 'payment' },
  paddle: { label: 'Paddle', logo: 'paddle', group: 'payment' },
  'zoho-crm': { label: 'Zoho CRM', logo: 'zoho-crm', group: 'crm' },
  zoho: { label: 'Zoho CRM', logo: 'zoho-crm', group: 'crm' },
  'facebook-leads': { label: 'Facebook Lead Ads', logo: 'facebook', group: 'lead' },
  'instagram-leads': { label: 'Instagram Lead Ads', logo: 'instagram', group: 'lead' },
  'linkedin-leads': { label: 'LinkedIn Lead Gen', logo: 'linkedin', group: 'lead' },
  'google-ads': { label: 'Google Ads Lead Form', logo: 'googletranslate', group: 'lead' },
  'tiktok-leads': { label: 'TikTok Lead Gen', logo: 'tiktok', group: 'lead' },
  'webhook-leads': { label: 'Web Lead', logo: 'custom', group: 'lead' },
};

const PROVIDER_ORDER = [
  'shopify', 'woocommerce', 'paystack', 'stripe', 'flutterwave', 'monnify', 'bachs', 'paddle',
  'zoho-crm', 'zoho', 'facebook-leads', 'instagram-leads', 'linkedin-leads', 'google-ads', 'tiktok-leads', 'webhook-leads',
];

function metaFor(provider: string) {
  const key = provider.toLowerCase();
  return PROVIDER_META[key] ?? { label: provider.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()), logo: key, group: 'commerce' as const };
}

function statusTone(status?: string | null): string {
  const s = String(status || '').toLowerCase();
  if (/fail|cancel|expire|refund|declin|reject|lost/.test(s)) return 'is-bad';
  if (/success|paid|complete|settle|deliver|won|qualified|customer|active|closed/.test(s)) return 'is-good';
  if (/new|open|pending|proposal|contacted|negotiation|processing/.test(s)) return 'is-info';
  return '';
}

function spentOf(records: ClientIntegrationRecord[]): { total: number; currency: string | null } | null {
  const ok = records.filter((r) => r.amount != null && !/fail|cancel|refund|decline/i.test(r.status || ''));
  if (ok.length === 0) return null;
  const currency = ok[0].currency || null;
  const total = ok.reduce((sum, r) => sum + (r.amount ?? 0), 0);
  return { total, currency };
}

function withinTime(rec: ClientIntegrationRecord, iso?: string): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return rec.eventType;
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function ProviderCard({ provider, items, compact }: { provider: string; items: Array<{ rec: ClientIntegrationRecord; at?: string }>; compact?: boolean }) {
  const meta = metaFor(provider);
  const latest = items[0];
  const recs = items.map((i) => i.rec);
  const sum = spentOf(recs);
  const latestStatus = latest?.rec.status;
  const itemsCount = recs.reduce((n, r) => n + (r.items?.length ?? 0), 0);

  let metrics: Array<{ label: string; value: string }> = [];
  if (meta.group === 'commerce') {
    metrics = [
      { label: 'Orders', value: String(recs.length) },
      { label: 'Total value', value: sum ? formatRecordAmount({ amount: sum.total, currency: sum.currency }) : '—' },
      { label: 'Line items', value: String(itemsCount) },
      { label: 'Latest status', value: latestStatus || '—' },
    ];
  } else if (meta.group === 'payment') {
    const successCount = recs.filter((r) => /success|paid|complete|settle/i.test(r.status || '')).length;
    metrics = [
      { label: 'Transactions', value: String(recs.length) },
      { label: 'Successful', value: String(successCount || (sum ? recs.length : 0)) },
      { label: 'Volume', value: sum ? formatRecordAmount({ amount: sum.total, currency: sum.currency }) : '—' },
      { label: 'Latest', value: latestStatus || '—' },
    ];
  } else if (meta.group === 'crm') {
    const deal = recs.find((r) => r.kind === 'deal') ?? recs.find((r) => r.amount != null);
    const lead = recs.find((r) => r.kind === 'lead');
    const owner = /Owner:\s*([^·]+)/.exec(latest?.rec.detail ?? '')?.[1]?.trim();
    metrics = [
      { label: deal ? 'Deal stage' : 'Lead status', value: (deal ?? latest?.rec)?.status || '—' },
      { label: deal ? 'Deal value' : 'Records', value: deal?.amount != null ? formatRecordAmount(deal) : String(recs.length) },
      { label: 'Owner', value: owner || 'Unassigned' },
      { label: 'Type', value: deal ? 'Deal' : lead ? 'Lead' : 'Contact' },
    ];
  } else {
    const qualified = recs.filter((r) => /qualified|won|converted|customer/i.test(r.status || '')).length;
    metrics = [
      { label: 'Leads', value: String(recs.length) },
      { label: 'Qualified', value: String(qualified) },
      { label: 'Latest', value: latestStatus || 'new' },
      { label: 'Source', value: meta.label },
    ];
  }

  return (
    <section className={`ccx-bctx-card ccx-bctx-card--${meta.group}${compact ? ' is-compact' : ''}`} data-testid={`bctx-provider-${provider}`}>
      <header className="ccx-bctx-card__head">
        <AppLogo id={meta.logo} size={compact ? 26 : 30} label={meta.label} />
        <div className="ccx-bctx-card__titles">
          <strong>{meta.label}</strong>
          <span>{items.length} record{items.length === 1 ? '' : 's'} synced{latest?.at ? ` · latest ${withinTime(latest.rec, latest.at)}` : ''}</span>
        </div>
        {latestStatus && <span className={`ccx-bctx-status ${statusTone(latestStatus)}`}>{latestStatus}</span>}
      </header>

      <div className="ccx-bctx-metrics">
        {metrics.map((m) => (
          <div key={m.label} className="ccx-bctx-metric">
            <span>{m.label}</span>
            <strong>{m.value}</strong>
          </div>
        ))}
      </div>

      {latest && (
        <div className="ccx-bctx-latest">
          <div className="ccx-bctx-latest__title">
            {latest.rec.title}
            {latest.rec.amount != null && <span className="ccx-bctx-amount">{formatRecordAmount(latest.rec)}</span>}
            {latest.rec.reference && <span className="ccx-bctx-ref">{latest.rec.reference.startsWith('#') ? latest.rec.reference : `#${latest.rec.reference}`}</span>}
          </div>
          {latest.rec.detail && <div className="ccx-bctx-latest__detail">{latest.rec.detail}</div>}
          {latest.rec.items.length > 0 && (
            <div className="ccx-bctx-items">
              {latest.rec.items.slice(0, 3).map((item, i) => (
                <span key={i} className="ccx-bctx-item-chip">
                  {item.name}{(item.quantity ?? 1) > 1 ? ` ×${item.quantity}` : ''}{item.price ? ` · ${item.price}` : ''}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {items.length > 1 && !compact && (
        <ul className="ccx-bctx-more">
          {items.slice(1, 4).map(({ rec, at }, i) => (
            <li key={i}>
              <span className={`ccx-bctx-dot ${statusTone(rec.status)}`} />
              <span className="ccx-bctx-more__title">{rec.title}</span>
              {rec.amount != null && <span className="ccx-bctx-more__amount">{formatRecordAmount(rec)}</span>}
              <span className="ccx-bctx-more__time">{withinTime(rec, at)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function BusinessContextSummary({ events, compact = false, eventTestId = 'bctx-event', showEvents = true, emptyLabel }: BusinessContextSummaryProps) {
  if (events.length === 0) {
    return <div className="ccx-channels__state" data-testid="bctx-empty">{emptyLabel ?? 'No connected-app records linked yet.'}</div>;
  }
  const evaluated = events.map((ev) => ({
    ev,
    rec: describeIntegrationRecord(ev),
    at: ev.created_at,
    provider: (ev.provider || ev.record?.provider || 'custom').toLowerCase(),
  }));
  const byProvider = new Map<string, typeof evaluated>();
  for (const row of evaluated) {
    const list = byProvider.get(row.provider) ?? [];
    list.push(row);
    byProvider.set(row.provider, list);
  }
  const providers = [...byProvider.keys()].sort((a, b) => {
    const ai = PROVIDER_ORDER.indexOf(a);
    const bi = PROVIDER_ORDER.indexOf(b);
    return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi) || a.localeCompare(b);
  });

  return (
    <div className={`ccx-bctx${compact ? ' is-compact' : ''}`} data-testid="business-context-summary">
      <div className="ccx-bctx-cards">
        {providers.map((provider) => (
          <ProviderCard
            key={provider}
            provider={provider}
            compact={compact}
            items={(byProvider.get(provider) ?? []).map(({ rec, at }) => ({ rec, at }))}
          />
        ))}
      </div>
      {showEvents && (
        <div className="ccx-bctx-events" data-testid="business-context-events">
          <div className="ccx-bctx-events__label">Activity stream</div>
          {evaluated.map(({ ev, rec, at }) => {
            const amount = formatRecordAmount(rec);
            return (
              <div key={ev.id ?? `${rec.provider}-${at}-${rec.title}`} className="ccx-app-record" data-testid={eventTestId}>
                <div className="ccx-app-record__head">
                  <AppLogo id={rec.provider} size={26} label={rec.provider} />
                  <div className="ccx-app-record__titles">
                    <div className="ccx-app-record__title">{rec.title}</div>
                    <div className="ccx-app-record__meta">
                      {amount && <span className="ccx-app-record__amount">{amount}</span>}
                      {rec.status && <span className={`ccx-app-record__status${/fail|cancel|expire|refund|declin|reject|lost/i.test(rec.status) ? ' is-bad' : /success|paid|complete|settle|deliver|won|qualified|customer|active/i.test(rec.status) ? ' is-good' : ''}`}>{rec.status}</span>}
                      {rec.reference && <span>#{rec.reference}</span>}
                    </div>
                  </div>
                </div>
                {rec.detail && <div className="ccx-app-record__detail">{rec.detail}</div>}
                {rec.items.length > 0 && (
                  <ul className="ccx-app-record__items">
                    {rec.items.map((item, i) => (
                      <li key={i}>
                        <span>{item.name}</span>
                        {(item.quantity ?? 1) > 1 && <span className="ccx-app-record__qty">×{item.quantity}</span>}
                        {item.price && <span className="ccx-app-record__qty">{item.price}</span>}
                      </li>
                    ))}
                  </ul>
                )}
                {at && <div className="ccx-channels__cred-desc">{new Date(at).toLocaleString()}</div>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
