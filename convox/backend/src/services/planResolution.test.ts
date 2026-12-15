import { describe, it, expect } from 'vitest';
import { mapMixpostPlanToTier, type MixpostPlanRow } from './planResolution';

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
