import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { BusinessContextSummary } from './BusinessContextSummary';

const events = [
  {
    id: 'ev-1', provider: 'shopify', event_type: 'orders/create', created_at: '2026-12-17T09:00:00Z',
    payload: JSON.stringify({ id: 1048, name: '#1048', total_price: '2500.00', currency: 'NGN', financial_status: 'paid', customer: { first_name: 'Ada', last_name: 'Lovelace', email: 'ada@acme.co' }, line_items: [{ name: 'Premium Wireless Headset', quantity: 2, price: '1250.00' }] }),
  },
  {
    id: 'ev-2', provider: 'paystack', event_type: 'charge.success', created_at: '2026-12-16T09:00:00Z',
    payload: JSON.stringify({ event: 'charge.success', data: { reference: 'PAY-A1048', status: 'success', amount: 250000, currency: 'NGN', channel: 'card', customer: { email: 'ada@acme.co' } } }),
  },
  {
    id: 'ev-3', provider: 'zoho-crm', event_type: 'Deals.create', created_at: '2026-12-15T09:00:00Z',
    payload: JSON.stringify({ Deals: [{ id: 'z-1', Full_Name: 'Ada Lovelace', Deal_Stage: 'Proposal', Amount: 4500000, Currency: 'NGN', Owner: { name: 'Sam Owner' }, Next_Step: 'Send annual contract', Email: 'ada@acme.co' }] }),
  },
  {
    id: 'ev-4', provider: 'facebook-leads', event_type: 'lead.created', created_at: '2026-12-14T09:00:00Z',
    payload: JSON.stringify({ lead: { id: 'fb-1', name: 'Ada Lovelace', email: 'ada@acme.co', phone: '+2348012345678', company: 'Acme Retail', formName: 'October Quote Form', campaignName: 'Q4 Retargeting', status: 'new' } }),
  },
];

describe('BusinessContextSummary', () => {
  it('renders dedicated Shopify, Paystack, Zoho CRM and lead cards', () => {
    render(<BusinessContextSummary events={events} eventTestId="ctx-event" />);
    expect(screen.getByTestId('bctx-provider-shopify').textContent).toContain('Shopify');
    expect(screen.getByTestId('bctx-provider-shopify').textContent).toContain('Orders');
    expect(screen.getByTestId('bctx-provider-shopify').textContent).toMatch(/NGN\s?2,500/);
    expect(screen.getByTestId('bctx-provider-shopify').textContent).toContain('Premium Wireless Headset');

    expect(screen.getByTestId('bctx-provider-paystack').textContent).toContain('Paystack');
    expect(screen.getByTestId('bctx-provider-paystack').textContent).toMatch(/NGN\s?2,500/);
    expect(screen.getByTestId('bctx-provider-paystack').textContent).toContain('PAY-A1048');

    expect(screen.getByTestId('bctx-provider-zoho-crm').textContent).toContain('Zoho CRM');
    expect(screen.getByTestId('bctx-provider-zoho-crm').textContent).toContain('Deal stage');
    expect(screen.getByTestId('bctx-provider-zoho-crm').textContent).toContain('Proposal');
    expect(screen.getByTestId('bctx-provider-zoho-crm').textContent).toContain('Sam Owner');
    expect(screen.getByTestId('bctx-provider-zoho-crm').textContent).toContain('Send annual contract');

    expect(screen.getByTestId('bctx-provider-facebook-leads').textContent).toContain('Facebook Lead Ads');
    expect(screen.getByTestId('bctx-provider-facebook-leads').textContent).toContain('October Quote Form');
    expect(screen.getAllByTestId('ctx-event')).toHaveLength(4);
  });

  it('can hide the detailed activity stream for compact call-context cards', () => {
    render(<BusinessContextSummary events={events} compact showEvents={false} />);
    expect(screen.getByTestId('bctx-provider-shopify')).toBeTruthy();
    expect(screen.queryByTestId('business-context-events')).toBeNull();
  });
});
