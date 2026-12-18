#!/usr/bin/env node
/**
 * ConvoCX Growth load-test probe (read-only, dependency-free).
 *
 * NEVER send real emails or run campaigns from this script. It exercises the
 * authenticated Growth read paths (overview, leads, insights, playbook,
 * calendar) and prints latency percentiles + error rate.
 *
 * Usage:
 *   BASE_URL=https://staging.convocx.com \
 *   TOKEN="$(cat /tmp/opencode/fbtoken.txt)" \
 *   CONCURRENCY=20 DURATION_SECONDS=60 ERROR_RATE_MAX=0.01 \
 *   node scripts/loadtest/growth-load.mjs
 *
 * Optional:
 *   ENDPOINTS="/api/outreach/overview,/api/outreach/insights"  (comma list)
 *   THINK_TIME_MS=0   (pause per virtual user between requests)
 *   TIMEOUT_MS=15000
 */
const BASE_URL = (process.env.BASE_URL || '').replace(/\/$/, '');
const TOKEN = process.env.TOKEN || process.env.LOAD_TOKEN || '';
const CONCURRENCY = Math.max(1, Math.min(1000, Number(process.env.CONCURRENCY) || 10));
const DURATION_SECONDS = Math.max(1, Math.min(3600, Number(process.env.DURATION_SECONDS) || 30));
const THINK_TIME_MS = Math.max(0, Number(process.env.THINK_TIME_MS) || 0);
const TIMEOUT_MS = Math.max(1000, Number(process.env.TIMEOUT_MS) || 15000);
const ERROR_RATE_MAX = Math.max(0, Number(process.env.ERROR_RATE_MAX ?? 0.01));

if (!BASE_URL || !TOKEN) {
  console.error('Missing BASE_URL or TOKEN (or LOAD_TOKEN).');
  process.exit(2);
}

const now = new Date();
const from = new Date(now.getTime() - 7 * 86_400_000).toISOString();
const to = new Date(now.getTime() + 45 * 86_400_000).toISOString();
const defaultEndpoints = [
  '/api/outreach/overview',
  '/api/outreach/leads',
  '/api/outreach/insights',
  '/api/outreach/playbook',
  `/api/outreach/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
];
const endpoints = (process.env.ENDPOINTS ? process.env.ENDPOINTS.split(',').map((s) => s.trim()).filter(Boolean) : defaultEndpoints)
  .map((path) => (path.startsWith('http') ? path : `${BASE_URL}${path}`));

const latencies = [];
const statusCounts = {};
const errorsByEndpoint = {};
let total = 0;
let errors = 0;
let inFlight = 0;
let peakInFlight = 0;
let stop = false;

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function oneRequest(url) {
  const started = performance.now();
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/json', 'User-Agent': 'ConvoCX-LoadTest/1.0' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // Drain the body so socket reuse matches real clients.
    await res.arrayBuffer();
    const ms = performance.now() - started;
    statusCounts[res.status] = (statusCounts[res.status] || 0) + 1;
    if (!res.ok) {
      errors += 1;
      errorsByEndpoint[url] = (errorsByEndpoint[url] || 0) + 1;
    }
    latencies.push(ms);
  } catch (err) {
    const ms = performance.now() - started;
    latencies.push(ms);
    errors += 1;
    statusCounts['network_error'] = (statusCounts['network_error'] || 0) + 1;
    errorsByEndpoint[url] = (errorsByEndpoint[url] || 0) + 1;
  } finally {
    total += 1;
  }
}

async function worker(workerId) {
  let i = workerId;
  while (!stop) {
    const url = endpoints[i % endpoints.length];
    i += 1;
    inFlight += 1;
    peakInFlight = Math.max(peakInFlight, inFlight);
    try {
      await oneRequest(url);
    } finally {
      inFlight -= 1;
    }
    if (THINK_TIME_MS > 0) await new Promise((r) => setTimeout(r, THINK_TIME_MS));
  }
}

const startedAt = Date.now();
const interval = setInterval(() => {
  if (Date.now() - startedAt >= DURATION_SECONDS * 1000) stop = true;
}, 100);
const workers = Array.from({ length: CONCURRENCY }, (_, i) => worker(i));
await Promise.all(workers);
clearInterval(interval);
const elapsedSec = (Date.now() - startedAt) / 1000;
latencies.sort((a, b) => a - b);
const errorRate = total ? errors / total : 0;
const summary = {
  baseUrl: BASE_URL,
  endpoints,
  concurrency: CONCURRENCY,
  durationSeconds: Number(elapsedSec.toFixed(2)),
  totalRequests: total,
  requestsPerSecond: Number((total / elapsedSec).toFixed(2)),
  errors,
  errorRate: Number((errorRate * 100).toFixed(3)),
  peakInFlight,
  statusCounts,
  errorsByEndpoint,
  latencyMs: {
    min: Number((latencies[0] || 0).toFixed(1)),
    p50: Number(percentile(latencies, 50).toFixed(1)),
    p75: Number(percentile(latencies, 75).toFixed(1)),
    p90: Number(percentile(latencies, 90).toFixed(1)),
    p95: Number(percentile(latencies, 95).toFixed(1)),
    p99: Number(percentile(latencies, 99).toFixed(1)),
    max: Number((latencies[latencies.length - 1] || 0).toFixed(1)),
  },
};
console.log(JSON.stringify(summary, null, 2));
if (errorRate > ERROR_RATE_MAX) {
  console.error(`ERROR: error rate ${(errorRate * 100).toFixed(2)}% exceeds threshold ${(ERROR_RATE_MAX * 100).toFixed(2)}%`);
  process.exitCode = 1;
}
