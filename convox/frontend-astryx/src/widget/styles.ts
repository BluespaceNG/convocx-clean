// ConvoCX web chat widget — styles (FR-3.2.1)
// Brand theme, light-first (PRD D8), Chat Bubble mark. Injected into a shadow
// root so the widget can be dropped on any page without CSS collisions.
export const WIDGET_CSS = `
:host {
  --ccx-primary: #1db954;
  --ccx-primary-hover: #17a34a;
  --ccx-primary-soft: #f0fdf4;
  --ccx-canvas: #f7f7fb;
  --ccx-surface: #ffffff;
  --ccx-border: #e4e4ee;
  --ccx-text: #0a0a14;
  --ccx-text-muted: #6b6b80;
  --ccx-danger: #a33131;
  --ccx-radius: 12px;
  --ccx-shadow: 0 12px 40px rgba(10, 10, 20, 0.18);
  --ccx-font: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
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
  color: #ffffff;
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
.ccx-hidden { display: none; }

/* ── Header ──────────────────────────────────────────────────── */
.ccx-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 16px;
  background: var(--ccx-primary);
  color: #ffffff;
}
.ccx-header-mark { width: 30px; height: 30px; flex: 0 0 auto; }
.ccx-header-mark svg { width: 30px; height: 30px; }
.ccx-header-title { font-weight: 700; font-size: 15px; }
.ccx-header-sub { font-size: 12px; opacity: 0.85; }
.ccx-header-close {
  margin-left: auto;
  background: none;
  border: none;
  color: #ffffff;
  font-size: 20px;
  cursor: pointer;
  line-height: 1;
  padding: 2px 6px;
  border-radius: 6px;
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
  border-radius: 8px;
  font: inherit;
  font-size: 14px;
  color: var(--ccx-text);
  background: var(--ccx-surface);
}
.ccx-input:focus { outline: 2px solid var(--ccx-primary); outline-offset: 0; border-color: var(--ccx-primary); }
.ccx-error { color: var(--ccx-danger); font-size: 12px; margin-top: 4px; }

/* ── Messages ────────────────────────────────────────────────── */
.ccx-messages { display: flex; flex-direction: column; gap: 10px; }
.ccx-msg { max-width: 82%; padding: 9px 12px; border-radius: 12px; font-size: 14px; white-space: pre-wrap; word-break: break-word; }
.ccx-msg.ccx-in { background: var(--ccx-primary-soft); border: 1px solid var(--ccx-border); align-self: flex-start; }
.ccx-msg.ccx-out { background: var(--ccx-primary); color: #ffffff; align-self: flex-end; }
.ccx-msg.ccx-queued { opacity: 0.6; }
.ccx-msg-meta { font-size: 11px; margin-top: 4px; opacity: 0.7; }

/* ── Composer ────────────────────────────────────────────────── */
.ccx-composer {
  display: flex;
  gap: 8px;
  padding: 12px;
  border-top: 1px solid var(--ccx-border);
  background: var(--ccx-surface);
}
.ccx-composer textarea {
  flex: 1;
  border: 1px solid var(--ccx-border);
  border-radius: 8px;
  padding: 10px 12px;
  font: inherit;
  font-size: 14px;
  resize: none;
  min-height: 42px;
  max-height: 120px;
  color: var(--ccx-text);
}
.ccx-composer textarea:focus { outline: 2px solid var(--ccx-primary); border-color: var(--ccx-primary); }
.ccx-send {
  border: none;
  border-radius: 8px;
  background: var(--ccx-primary);
  color: #ffffff;
  padding: 0 16px;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.ccx-send:hover { background: var(--ccx-primary-hover); }
.ccx-send:disabled { opacity: 0.5; cursor: not-allowed; }

.ccx-status { padding: 8px 16px; font-size: 12px; color: var(--ccx-text-muted); background: var(--ccx-surface); border-top: 1px solid var(--ccx-border); }
.ccx-status.ccx-offline { color: var(--ccx-danger); }
`;

// Chat Bubble mark (design-system-v1) — the ONLY approved ConvoCX logo.
export const CHAT_BUBBLE_SVG = `
<svg viewBox="0 0 274 343" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
  <path d="M172.24 57H81.76C58.6966 57 40 77.0935 40 101.88V199.12C40 223.907 58.6966 244 81.76 244H172.24C195.303 244 214 223.907 214 199.12V101.88C214 77.0935 195.303 57 172.24 57Z" fill="#ffffff"/>
  <path d="M64.9923 73.5923C45.7886 92.796 35.0001 118.842 35.0001 146C32.3649 166.227 35.8305 186.78 44.9526 205.024C54.0747 223.268 68.4376 238.372 86.2001 248.4V299.6L137.4 248.4C164.558 248.4 190.604 237.611 209.808 218.408C229.012 199.204 239.8 173.158 239.8 146C239.8 118.842 229.012 92.796 209.808 73.5923C190.604 54.3885 164.558 43.6 137.4 43.6C110.242 43.6 84.196 54.3885 64.9923 73.5923Z" stroke="#1db954" stroke-width="40.96" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M137.4 166.48C148.711 166.48 157.88 157.311 157.88 146C157.88 134.689 148.711 125.52 137.4 125.52C126.089 125.52 116.92 134.689 116.92 146C116.92 157.311 126.089 166.48 137.4 166.48Z" fill="#ffffff"/>
  <path d="M214.2 166.48C225.511 166.48 234.68 157.311 234.68 146C234.68 134.689 225.511 125.52 214.2 125.52C202.889 125.52 193.72 134.689 193.72 146C193.72 157.311 202.889 166.48 214.2 166.48Z" fill="#ffffff"/>
  <path d="M60.6001 166.48C71.9109 166.48 81.0801 157.311 81.0801 146C81.0801 134.689 71.9109 125.52 60.6001 125.52C49.2893 125.52 40.1201 134.689 40.1201 146C40.1201 157.311 49.2893 166.48 60.6001 166.48Z" fill="#ffffff"/>
</svg>`;