// ConvoCX web chat widget — styles (FR-3.2.1)
// Brand theme, light-first (PRD D8), Chat Bubble mark. Injected into a shadow
// root so the widget can be dropped on any page without CSS collisions.
//
// ALL values are interpolated from src/theme/brand.json — the single source
// of truth shared with design-tokens.css and the runtime theme. To re-brand,
// edit brand.json; nothing is hardcoded here.
import brand from '../theme/brand.json';

// brand.json is JSON — narrow it once, loosely, for interpolation.
const B = brand as unknown as {
  color: {
    primary: Record<string, string>;
    surface: Record<string, { light: string; dark: string }>;
    text: { light: Record<string, string> };
    border: { light: Record<string, string> };
    status: Record<string, { light: string }>;
  };
  widget: { windowRadius: string; controlRadius: string };
  control: Record<string, string>;
  radius: Record<string, string>;
  typography: { sans: string; sansFallback: string };
  shadow: Record<string, string>;
};

const C = B.color;
const W = B.widget;

export const WIDGET_CSS = `
:host {
  --ccx-primary: ${C.primary['500']};
  --ccx-primary-hover: ${C.primary['600']};
  --ccx-primary-soft: ${C.primary['50']};
  --ccx-canvas: ${C.surface.canvas.light};
  --ccx-surface: ${C.surface.surface.light};
  --ccx-border: ${C.border.light.default};
  --ccx-text: ${C.text.light.primary};
  --ccx-text-muted: ${C.text.light.muted};
  --ccx-danger: ${C.status.danger.light};
  --ccx-radius: ${W.windowRadius};
  --ccx-control-radius: ${W.controlRadius};
  --ccx-shadow: ${B.shadow.lg.replace('0 12px 32px', '0 12px 40px')};
  --ccx-font: ${B.typography.sans}, ${brand.typography.sansFallback};
  all: initial;
}

* { box-sizing: border-box; margin: 0; padding: 0; }

.ccx-root { font-family: var(--ccx-font); color: var(--ccx-text); }

/* ── Launcher bubble ─────────────────────────────────────────── */
.ccx-launcher {
  position: fixed;
  right: 20px;
  bottom: 20px;
  width: 60px;
  height: 60px;
  border: none;
  border-radius: 50%;
  background: var(--ccx-primary);
  color: var(--ccx-surface);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: var(--ccx-shadow);
  transition: transform 0.15s ease, background 0.15s ease;
  z-index: 2147483000;
}
.ccx-launcher:hover { background: var(--ccx-primary-hover); transform: scale(1.06); }
.ccx-launcher svg { width: 30px; height: 30px; }
.ccx-launcher.ccx-open { background: var(--ccx-primary-hover); }

/* ── Chat window ─────────────────────────────────────────────── */
.ccx-window {
  position: fixed;
  right: 20px;
  bottom: 92px;
  width: 360px;
  max-width: calc(100vw - 32px);
  height: 540px;
  max-height: calc(100vh - 120px);
  background: var(--ccx-surface);
  border-radius: var(--ccx-radius);
  box-shadow: var(--ccx-shadow);
  border: 1px solid var(--ccx-border);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  z-index: 2147483000;
  font-size: 14px;
  line-height: 1.45;
}
.ccx-hidden { display: none !important; }

/* ── Header ──────────────────────────────────────────────────── */
.ccx-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 16px;
  background: var(--ccx-primary);
  color: var(--ccx-surface);
}
.ccx-header-mark { width: 30px; height: 30px; flex: 0 0 auto; }
.ccx-header-mark svg { width: 30px; height: 30px; }
.ccx-header-title { font-weight: 700; font-size: 15px; }
.ccx-header-sub { font-size: 12px; opacity: 0.85; }
.ccx-header-close {
  margin-left: auto;
  background: none;
  border: none;
  color: var(--ccx-surface);
  font-size: 20px;
  cursor: pointer;
  line-height: 1;
  padding: 2px 6px;
  border-radius: var(--ccx-control-radius);
}
.ccx-header-close:hover { background: rgba(255, 255, 255, 0.18); }

/* ── Body / scroll ───────────────────────────────────────────── */
.ccx-body { flex: 1; overflow-y: auto; padding: 16px; background: var(--ccx-canvas); }
.ccx-body::-webkit-scrollbar { width: 6px; }
.ccx-body::-webkit-scrollbar-thumb { background: var(--ccx-border); border-radius: 3px; }

/* ── Pre-chat form ───────────────────────────────────────────── */
.ccx-form-title { font-weight: 700; font-size: 16px; margin-bottom: 4px; }
.ccx-form-sub { color: var(--ccx-text-muted); font-size: 13px; margin-bottom: 14px; }
.ccx-field { margin-bottom: 12px; }
.ccx-field label { display: block; font-size: 12px; font-weight: 600; margin-bottom: 5px; color: var(--ccx-text); }
.ccx-input {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--ccx-border);
  border-radius: var(--ccx-control-radius);
  font: inherit;
  font-size: ${B.control.fontSize};
  color: var(--ccx-text);
  background: var(--ccx-surface);
}
.ccx-input:focus { outline: 2px solid var(--ccx-primary); outline-offset: 0; border-color: var(--ccx-primary); }
.ccx-error { color: var(--ccx-danger); font-size: 12px; margin-top: 4px; }

/* ── Messages ────────────────────────────────────────────────── */
.ccx-messages { display: flex; flex-direction: column; gap: 10px; }
.ccx-msg { max-width: 82%; padding: 9px 12px; border-radius: ${B.radius.md}; font-size: 14px; white-space: pre-wrap; word-break: break-word; }
.ccx-msg.in { background: var(--ccx-primary-soft); border: 1px solid var(--ccx-border); align-self: flex-start; border-bottom-left-radius: 4px; }
.ccx-msg.out { background: var(--ccx-primary); color: var(--ccx-surface); align-self: flex-end; border-bottom-right-radius: 4px; }
.ccx-msg.ccx-queued { opacity: 0.6; }
.ccx-msg-meta { font-size: 11px; margin-top: 4px; opacity: 0.7; }
.ccx-msg-attachments { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; }
.ccx-msg-image { display: block; max-width: 100%; max-height: 220px; border-radius: 8px; border: 1px solid var(--ccx-border); }
.ccx-msg-audio { width: 100%; max-width: 240px; }
.ccx-msg-file { font-size: 12px; font-weight: 600; color: var(--ccx-primary); text-decoration: underline; word-break: break-word; }
.ccx-msg.out .ccx-msg-file { color: var(--ccx-surface); }

/* ── Composer ────────────────────────────────────────────────── */
.ccx-composer {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  padding: 12px;
  border-top: 1px solid var(--ccx-border);
  background: var(--ccx-surface);
}
.ccx-composer textarea {
  flex: 1;
  border: 1px solid var(--ccx-border);
  border-radius: var(--ccx-control-radius);
  padding: 9px 12px;
  font: inherit;
  font-size: ${B.control.fontSize};
  line-height: 1.45;
  resize: none;
  min-height: 60px;
  max-height: 140px;
  color: var(--ccx-text);
}
.ccx-composer textarea:focus { outline: 2px solid var(--ccx-primary); border-color: var(--ccx-primary); }
.ccx-send {
  border: none;
  border-radius: var(--ccx-control-radius);
  background: var(--ccx-primary);
  color: var(--ccx-surface);
  padding: 10px 16px;
  min-height: 42px;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.ccx-prechat .ccx-send { width: 100%; padding: 12px 16px; font-size: 15px; font-weight: 800; letter-spacing: 0.01em; }
.ccx-send:hover { background: var(--ccx-primary-hover); }
.ccx-send:disabled { opacity: 0.5; cursor: not-allowed; }

.ccx-status { padding: 8px 16px; font-size: 12px; color: var(--ccx-text-muted); background: var(--ccx-surface); border-top: 1px solid var(--ccx-border); }
.ccx-status.ccx-offline { color: var(--ccx-danger); }
/* ── Left placement, unread badge, powered-by, actions, KB, attachments ── */
.ccx-root.ccx-left .ccx-launcher { right: auto; left: 20px; }
.ccx-root.ccx-left .ccx-window { right: auto; left: 20px; }
.ccx-badge {
  position: absolute; top: -2px; right: -2px; min-width: 20px; height: 20px;
  border-radius: 10px; background: var(--ccx-danger); color: #fff; font-size: 11px;
  font-weight: 700; display: flex; align-items: center; justify-content: center; padding: 0 5px;
}
.ccx-badge.ccx-hidden { display: none; }
.ccx-sound-prompt {
  position: fixed; right: 92px; bottom: 30px; z-index: 2147483000;
  display: inline-flex; align-items: center; gap: 6px;
  border: 1px solid var(--ccx-border); border-radius: 999px;
  background: var(--ccx-surface); color: var(--ccx-text);
  box-shadow: var(--ccx-shadow); padding: 8px 12px;
  font-family: var(--ccx-font); font-size: 12px; font-weight: 600;
  cursor: pointer; line-height: 1.2;
}
.ccx-sound-prompt:hover { border-color: var(--ccx-primary); color: var(--ccx-primary); }
.ccx-sound-prompt.ccx-hidden { display: none !important; }
.ccx-root.ccx-left .ccx-sound-prompt { right: auto; left: 92px; }
.ccx-powered { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 4px; text-align: center; font-size: 10px; color: var(--ccx-text-muted); padding: 6px 8px 8px; }
.ccx-powered a { display: inline-flex; align-items: center; gap: 3px; color: var(--ccx-text-muted); text-decoration: none; font-weight: 600; }
.ccx-powered a:hover { color: var(--ccx-primary); text-decoration: underline; }
.ccx-powered__sep { color: var(--ccx-text-muted); font-size: 10px; line-height: 1; }
.ccx-powered__logo { display: inline-flex; align-items: center; justify-content: center; width: 14px; height: 14px; flex: 0 0 auto; }
.ccx-powered__logo svg { width: 14px; height: 14px; display: block; }
.ccx-powered__logo--img { object-fit: contain; border-radius: 3px; }
.ccx-actions { display: flex; gap: 6px; padding: 6px 12px 0; flex-wrap: wrap; }
.ccx-actions.ccx-hidden { display: none; }
.ccx-action-btn {
  border: 1px solid var(--ccx-border); background: var(--ccx-canvas); color: var(--ccx-text);
  border-radius: 999px; font-size: 11px; padding: 4px 10px; cursor: pointer;
}
.ccx-action-btn:hover { border-color: var(--ccx-primary); color: var(--ccx-primary); }
.ccx-action-btn--danger:hover { border-color: var(--ccx-danger); color: var(--ccx-danger); }
.ccx-help-link {
  background: none; border: none; color: var(--ccx-primary); font-size: 12px; cursor: pointer;
  padding: 4px 0; text-align: left;
}
.ccx-help-link:hover { text-decoration: underline; }
.ccx-article-row {
  display: flex; flex-direction: column; gap: 2px; width: 100%; text-align: left;
  background: var(--ccx-canvas); border: 1px solid var(--ccx-border); border-radius: 10px;
  padding: 8px 10px; margin: 6px 0; cursor: pointer; font-size: 13px; color: var(--ccx-text);
}
.ccx-article-row:hover { border-color: var(--ccx-primary); }
.ccx-article-cat { font-size: 10px; text-transform: uppercase; letter-spacing: .04em; color: var(--ccx-text-muted); }
.ccx-article-body { white-space: pre-wrap; font-size: 13px; line-height: 1.5; padding: 8px 2px; }
.ccx-attach { cursor: pointer; font-size: 16px; padding: 4px 2px; }
.ccx-attach.ccx-hidden { display: none; }
.ccx-attach-chips { display: flex; gap: 6px; flex-wrap: wrap; padding: 4px 12px; }
.ccx-attach-chips.ccx-hidden { display: none; }
.ccx-chip {
  font-size: 11px; background: var(--ccx-primary-soft); color: var(--ccx-primary);
  border-radius: 999px; padding: 2px 8px; display: inline-flex; gap: 4px; align-items: center;
}
.ccx-chip button { background: none; border: none; cursor: pointer; color: inherit; font-size: 12px; padding: 0; }
.ccx-csat-stars { display: flex; gap: 4px; margin: 8px 0; }
.ccx-csat-star { background: none; border: none; font-size: 26px; line-height: 1; cursor: pointer; color: var(--ccx-border); padding: 2px; }
.ccx-csat-star.ccx-on { color: var(--ccx-primary); }
.ccx-csat-star:hover { transform: scale(1.15); }
.ccx-csat { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
.ccx-csat-feedback { min-height: 78px; resize: vertical; line-height: 1.45; font: inherit; }
.ccx-ended { display: flex; flex-direction: column; gap: 10px; }
.ccx-ended__again { margin-top: 4px; }
.ccx-email-verify { display: flex; flex-direction: column; gap: 6px; padding: 12px; border: 1px solid var(--ccx-border); border-radius: var(--ccx-control-radius); background: var(--ccx-canvas); }
.ccx-email-verify__label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; color: var(--ccx-text-muted); }
.ccx-email-verify__value { font-size: 14px; font-weight: 700; color: var(--ccx-text); word-break: break-word; }
.ccx-email-verify__hint { font-size: 12px; color: var(--ccx-text-muted); line-height: 1.45; }

`;

// Chat Bubble mark (design-system-v1) — the ONLY approved ConvoCX logo.
// Outline recolours with the brand primary; body/dots stay brand-white.
export const CHAT_BUBBLE_SVG = `
<svg viewBox="0 0 274 343" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
  <path d="M172.24 57H81.76C58.6966 57 40 77.0935 40 101.88V199.12C40 223.907 58.6966 244 81.76 244H172.24C195.303 244 214 223.907 214 199.12V101.88C214 77.0935 195.303 57 172.24 57Z" style="fill:var(--ccx-surface)"/>
  <path d="M64.9923 73.5923C45.7886 92.796 35.0001 118.842 35.0001 146C32.3649 166.227 35.8305 186.78 44.9526 205.024C54.0747 223.268 68.4376 238.372 86.2001 248.4V299.6L137.4 248.4C164.558 248.4 190.604 237.611 209.808 218.408C229.012 199.204 239.8 173.158 239.8 146C239.8 118.842 229.012 92.796 209.808 73.5923C190.604 54.3885 164.558 43.6 137.4 43.6C110.242 43.6 84.196 54.3885 64.9923 73.5923Z" style="fill:none;stroke:var(--ccx-primary)" stroke-width="40.96" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M137.4 166.48C148.711 166.48 157.88 157.311 157.88 146C157.88 134.689 148.711 125.52 137.4 125.52C126.089 125.52 116.92 134.689 116.92 146C116.92 157.311 126.089 166.48 137.4 166.48Z" style="fill:var(--ccx-surface)"/>
  <path d="M214.2 166.48C225.511 166.48 234.68 157.311 234.68 146C234.68 134.689 225.511 125.52 214.2 125.52C202.889 125.52 193.72 134.689 193.72 146C193.72 157.311 202.889 166.48 214.2 166.48Z" style="fill:var(--ccx-surface)"/>
  <path d="M60.6001 166.48C71.9109 166.48 81.0801 157.311 81.0801 146C81.0801 134.689 71.9109 125.52 60.6001 125.52C49.2893 125.52 40.1201 134.689 40.1201 146C40.1201 157.311 49.2893 166.48 60.6001 166.48Z" style="fill:var(--ccx-surface)"/>
</svg>`;

// Inverted variant: colours swapped (use when the widget colour equals the logo colour so the mark stays legible on the launcher).
export const CHAT_BUBBLE_SVG_INVERTED = `
<svg viewBox="0 0 274 343" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
  <path d="M172.24 57H81.76C58.6966 57 40 77.0935 40 101.88V199.12C40 223.907 58.6966 244 81.76 244H172.24C195.303 244 214 223.907 214 199.12V101.88C214 77.0935 195.303 57 172.24 57Z" style="fill:var(--ccx-primary)"/>
  <path d="M64.9923 73.5923C45.7886 92.796 35.0001 118.842 35.0001 146C32.3649 166.227 35.8305 186.78 44.9526 205.024C54.0747 223.268 68.4376 238.372 86.2001 248.4V299.6L137.4 248.4C164.558 248.4 190.604 237.611 209.808 218.408C229.012 199.204 239.8 173.158 239.8 146C239.8 118.842 229.012 92.796 209.808 73.5923C190.604 54.3885 164.558 43.6 137.4 43.6C110.242 43.6 84.196 54.3885 64.9923 73.5923Z" style="fill:none;stroke:var(--ccx-surface)" stroke-width="40.96" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M137.4 166.48C148.711 166.48 157.88 157.311 157.88 146C157.88 134.689 148.711 125.52 137.4 125.52C126.089 125.52 116.92 134.689 116.92 146C116.92 157.311 126.089 166.48 137.4 166.48Z" style="fill:var(--ccx-primary)"/>
  <path d="M214.2 166.48C225.511 166.48 234.68 157.311 234.68 146C234.68 134.689 225.511 125.52 214.2 125.52C202.889 125.52 193.72 134.689 193.72 146C193.72 157.311 202.889 166.48 214.2 166.48Z" style="fill:var(--ccx-primary)"/>
  <path d="M60.6001 166.48C71.9109 166.48 81.0801 157.311 81.0801 146C81.0801 134.689 71.9109 125.52 60.6001 125.52C49.2893 125.52 40.1201 134.689 40.1201 146C40.1201 157.311 49.2893 166.48 60.6001 166.48Z" style="fill:var(--ccx-primary)"/>
</svg>`;
