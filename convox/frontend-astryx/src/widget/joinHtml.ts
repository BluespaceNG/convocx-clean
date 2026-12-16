/**
 * Cloudflare RealtimeKit join page builder (shared by the agent inbox thread
 * and the visitor widget).
 *
 * The meeting UI itself is Cloudflare's prebuilt `rtk-meeting` web component
 * (video tiles, mic/camera controls, chat, and SCREEN SHARING in the control
 * bar when the participant preset allows it). We load it from CDN inside a
 * sandboxed iframe/blob page so neither the Astryx bundle nor the visitor's
 * host page needs the SDK — the per-participant authToken (from our broker
 * endpoints) is the only secret, embedded here.
 */
export function buildRealtimeKitJoinHtml(authToken: string): string {
  const tokenJson = JSON.stringify(authToken);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>ConvoCX video call</title>
<style>html,body{margin:0;height:100%;background:#111827}rtk-meeting{display:block;height:100%}</style>
<!-- browser.js is an IIFE that defines the global RealtimeKitClient (not an ES module) -->
<script src="https://cdn.jsdelivr.net/npm/@cloudflare/realtimekit@latest/dist/browser.js"></script>
<script type="module">
  import { defineCustomElements } from 'https://cdn.jsdelivr.net/npm/@cloudflare/realtimekit-ui@latest/loader/index.es2017.js';
  defineCustomElements();
  const authToken = ${tokenJson};
  const meeting = await window.RealtimeKitClient.init({ authToken, defaults: { audio: true, video: true } });
  const el = document.getElementById('rtk-meeting');
  el.meeting = meeting;
  el.showSetupScreen = true;
</script>
</head>
<body>
<rtk-meeting id="rtk-meeting" mode="fill"></rtk-meeting>
</body>
</html>`;
}
