import { describe, it, expect } from 'vitest';
import { buildRealtimeKitJoinHtml } from './joinHtml';

describe('buildRealtimeKitJoinHtml', () => {
  it('embeds the participant token and the rtk-meeting UI', () => {
    const html = buildRealtimeKitJoinHtml('tok-abc-123');
    expect(html).toContain('tok-abc-123');
    expect(html).toContain('rtk-meeting');
    expect(html).toContain('@cloudflare/realtimekit-ui');
    expect(html).toContain('window.RealtimeKitClient.init');
    expect(html).toContain('dist/browser.js');
  });

  it('escapes token quotes', () => {
    const html = buildRealtimeKitJoinHtml('a"b');
    expect(html).not.toContain('"a"b"');
    expect(html).toContain('a\\"b');
  });
});
