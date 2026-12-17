import { describe, it, expect } from 'vitest';
import { describeIntegrationEvent, eventTypeOf } from './integrationRecords';

describe('describeIntegrationEvent', () => {
  it('normalizes a WooCommerce order with line-item products', () => {
    const rec = describeIntegrationEvent('woocommerce', 'order.created', JSON.stringify({
      id: 1042,
      number: '1042',
      status: 'processing',
      total: '125.50',
      currency: 'USD',
      billing: { email: 'buyer@example.com', first_name: 'Ada', last_name: 'Lovelace' },
      line_items: [
        { name: 'ConvoCX Pro Plan', quantity: 2, price: '50.00' },
        { name: 'Onboarding Add-on', quantity: 1, price: '25.50' },
      ],
    }));
    expect(rec.kind).toBe('order');
    expect(rec.title).toBe('WooCommerce order #1042');
    expect(rec.amount).toBe(125.5);
    expect(rec.currency).toBe('USD');
    expect(rec.status).toBe('processing');
    expect(rec.items.map((i) => i.name)).toEqual(['ConvoCX Pro Plan', 'Onboarding Add-on']);
    expect(rec.email).toBe('buyer@example.com');
  });

  it('normalizes a Paystack payment (minor units -> major amount)', () => {
    const rec = describeIntegrationEvent('paystack', 'charge.success', {
      event: 'charge.success',
      data: { reference: 'ref_abc', status: 'success', amount: 150000, currency: 'NGN', channel: 'card', customer: { email: 'ada@example.com' } },
    });
    expect(rec.kind).toBe('payment');
    expect(rec.title).toBe('Paystack payment — success');
    expect(rec.amount).toBe(1500);
    expect(rec.currency).toBe('NGN');
    expect(rec.reference).toBe('ref_abc');
  });

  it('normalizes Paddle and Bachs payloads', () => {
    const paddle = describeIntegrationEvent('paddle', null, JSON.stringify({
      event_id: 'evt_1', event_type: 'transaction.completed',
      data: { id: 'txn_1', status: 'completed', customer: { email: 'p@example.com' }, details: { totals: { total: '4200', currency_code: 'USD' } }, items: [{ price: { description: 'Starter plan' }, quantity: 1 }] },
    }));
    expect(paddle.eventType).toBe('transaction.completed');
    expect(paddle.items[0].name).toBe('Starter plan');
    expect(paddle.amount).toBe(4200);
    expect(paddle.currency).toBe('USD');

    const bachs = describeIntegrationEvent('bachs', 'collection.succeeded', {
      id: 'evt_b', type: 'collection.succeeded', data: { id: 'col_1', amount: '29.00', currency: 'USD', customer: { email: 'b@example.com' } },
    });
    expect(bachs.title).toBe('Bachs collection succeeded');
    expect(bachs.amount).toBe(29);
    expect(bachs.currency).toBe('USD');
  });

  it('normalizes Zoho CRM leads/deals and lead-platform records', () => {
    const lead = describeIntegrationEvent('zoho-crm', 'Leads.create', {
      Leads: [{ id: 'z-1', First_Name: 'Ada', Last_Name: 'Lovelace', Email: 'ada@acme.co', Phone: '+2348012345678', Company: 'Acme Retail', Lead_Status: 'Qualified', Owner: { name: 'Sam Owner' }, Lead_Source: 'Web' }],
    });
    expect(lead.kind).toBe('lead');
    expect(lead.title).toBe('Zoho CRM lead — Ada Lovelace');
    expect(lead.detail).toContain('Stage: Qualified');
    expect(lead.detail).toContain('Owner: Sam Owner');
    expect(lead.email).toBe('ada@acme.co');

    const deal = describeIntegrationEvent('zoho-crm', 'Deals.create', {
      Deals: [{ id: 'z-2', Deal_Name: 'Acme annual', Full_Name: 'Ada Lovelace', Deal_Stage: 'Proposal', Amount: 2500000, Currency: 'NGN', Next_Step: 'Send contract' }],
    });
    expect(deal.kind).toBe('deal');
    expect(deal.amount).toBe(2500000);
    expect(deal.detail).toContain('Next step: Send contract');

    const fb = describeIntegrationEvent('facebook-leads', 'lead.created', {
      lead: { id: 'fb-1', name: 'Ada Lovelace', email: 'ada@acme.co', phone: '+2348012345678', company: 'Acme Retail', formName: 'October Quote Form', campaignName: 'Q4 Retargeting' },
    });
    expect(fb.kind).toBe('lead');
    expect(fb.title).toBe('Facebook Lead Ads — Ada Lovelace');
    expect(fb.detail).toContain('Form: October Quote Form');
  });

  it('extracts event types across provider envelopes', () => {
    expect(eventTypeOf({ type: 'collection.succeeded' })).toBe('collection.succeeded');
    expect(eventTypeOf({ event_type: 'transaction.completed' })).toBe('transaction.completed');
    expect(eventTypeOf({ event: 'charge.success' })).toBe('charge.success');
    expect(eventTypeOf({ notification: { type: 'subscription.updated' } })).toBe('subscription.updated');
  });
});
