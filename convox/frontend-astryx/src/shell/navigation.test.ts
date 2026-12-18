import { describe, it, expect } from 'vitest';
import { visibleNavSections, moduleForRoute } from './navigation';

describe('workspace module visibility in navigation', () => {
  it('maps optional modules to routes', () => {
    expect(moduleForRoute('growth')).toBe('growth');
    expect(moduleForRoute('ai-assistant')).toBe('ai');
    expect(moduleForRoute('integrations')).toBe('apps');
    expect(moduleForRoute('inbox')).toBeNull();
  });

  it('hides disabled module nav items but keeps core pages', () => {
    const names = visibleNavSections('workspace_admin', ['growth', 'phone', 'ai', 'apps'])
      .flatMap((section) => section.items.map((item) => item.name));
    expect(names).not.toContain('growth');
    expect(names).not.toContain('phone');
    expect(names).not.toContain('ai-assistant');
    expect(names).not.toContain('integrations');
    expect(names).toContain('inbox');
    expect(names).toContain('contacts');
    expect(names).toContain('channels');
    expect(names).toContain('reports');
  });

  it('keeps everything when nothing is disabled', () => {
    const names = visibleNavSections('workspace_admin', [])
      .flatMap((section) => section.items.map((item) => item.name));
    expect(names).toContain('growth');
    expect(names).toContain('phone');
  });

  it('gives QA reviewers Reports/CSAT and Notifications in their focused nav', () => {
    const names = visibleNavSections('qa_reviewer', [])
      .flatMap((section) => section.items.map((item) => item.name));
    expect(names).toContain('phone');
    expect(names).toContain('reports');
    expect(names).toContain('notifications');
    expect(names).toContain('help');
    expect(names).not.toContain('inbox');
    expect(names).not.toContain('growth');
  });
});
