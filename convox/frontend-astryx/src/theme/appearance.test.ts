import { describe, it, expect, afterEach } from 'vitest';
import {
  applyWorkspaceAppearance,
  clearWorkspaceAppearance,
  normalizeWorkspaceAppearance,
  APPEARANCE_OVERRIDE_PROPS,
} from './appearance';

describe('runtime workspace appearance', () => {
  afterEach(() => clearWorkspaceAppearance(document.documentElement));

  it('normalizes only valid appearance values', () => {
    expect(normalizeWorkspaceAppearance({
      primaryColor: '#112233', accentColor: '#445566', radius: 'rounded',
      density: 'compact', defaultMode: 'dark', unknown: true,
    })).toEqual({
      primaryColor: '#112233', accentColor: '#445566', radius: 'rounded',
      density: 'compact', defaultMode: 'dark',
    });
    expect(normalizeWorkspaceAppearance({ primaryColor: 'green', radius: 'pill', density: 'huge', defaultMode: 'auto' })).toEqual({});
    expect(normalizeWorkspaceAppearance(null)).toEqual({});
  });

  it('applies brand colour, radius and density overrides to CSS custom properties', () => {
    const applied = applyWorkspaceAppearance({
      primaryColor: '#112233', accentColor: '#445566', radius: 'rounded',
      density: 'compact', defaultMode: 'dark',
    }, document.documentElement);
    expect(applied.defaultMode).toBe('dark');
    expect(document.documentElement.style.getPropertyValue('--color-primary-500')).toBe('#112233');
    expect(document.documentElement.style.getPropertyValue('--color-accent')).toBe('#445566');
    expect(document.documentElement.style.getPropertyValue('--control-radius')).toBe('10px');
    expect(document.documentElement.style.getPropertyValue('--control-min-height')).toBe('30px');
    expect(document.documentElement.getAttribute('data-workspace-radius')).toBe('rounded');
    expect(document.documentElement.getAttribute('data-workspace-density')).toBe('compact');
  });

  it('clears all previous overrides when applying empty or resetting', () => {
    applyWorkspaceAppearance({ primaryColor: '#112233', radius: 'sharp', density: 'compact' });
    expect(document.documentElement.style.getPropertyValue('--color-primary-500')).toBe('#112233');
    applyWorkspaceAppearance(null);
    for (const prop of APPEARANCE_OVERRIDE_PROPS) {
      expect(document.documentElement.style.getPropertyValue(prop)).toBe('');
    }
    expect(document.documentElement.getAttribute('data-workspace-density')).toBeNull();
  });
});
