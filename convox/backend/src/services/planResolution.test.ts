import { describe, it, expect, vi } from 'vitest';
import { mapMixpostPlanToTier, resolveEffectiveTier, type MixpostPlanRow } from './planResolution';

const plans: MixpostPlanRow[] = [
  { id: 6, name: 'Free Plan', monthlyAmount: 0 },
  { id: 5, name: 'Creators', monthlyAmount: 500000 },
  { id: 3, name: 'Team', monthlyAmount: 1000000 },
  { id: 9, name: 'Super', monthlyAmount: 2500000 },
];

describe('mapMixpostPlanToTier', () => {
  it('maps by amount rank', () => {
    expect(mapMixpostPlanToTier(plans, { planId: 6, planName: 'Free Plan', free: false })).toBe('starter');
    expect(mapMixpostPlanToTier(plans, { planId: 5, planName: 'Creators', free: false })).toBe('growth');
    expect(mapMixpostPlanToTier(plans, { planId: 3, planName: 'Team', free: false })).toBe('business');
    expect(mapMixpostPlanToTier(plans, { planId: 9, planName: 'Super', free: false })).toBe('unlimited');
  });

  it('free/comped Mixpost plan maps to unlimited', () => {
    expect(mapMixpostPlanToTier(plans, { planId: 3, planName: 'Team', free: true })).toBe('unlimited');
  });

  it('env name map wins', () => {
    expect(mapMixpostPlanToTier(plans, { planId: 5, planName: 'Creators', free: false }, { growth: 'Team', business: 'Creators' })).toBe('business');
  });

  it('unknown plan falls back to starter', () => {
    expect(mapMixpostPlanToTier(plans, { planId: 999, planName: 'Nope', free: false })).toBe('starter');
    expect(mapMixpostPlanToTier(plans, { planId: null, planName: null, free: false })).toBe('starter');
  });
});

describe('resolveEffectiveTier standalone host', () => {
  it('returns the local tier without querying Mixpost when bundle=false', async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    const tier = await resolveEffectiveTier({ query }, 'acct-standalone', 'growth', { bundle: false });
    expect(tier).toBe('growth');
    expect(query).not.toHaveBeenCalled();
  });

  it('still honors a local unlimited comp without querying Mixpost', async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    const tier = await resolveEffectiveTier({ query }, 'acct-comp', 'unlimited', { bundle: true });
    expect(tier).toBe('unlimited');
    expect(query).not.toHaveBeenCalled();
  });
});
