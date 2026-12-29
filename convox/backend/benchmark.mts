import http from 'http';
import { WebSocket } from 'ws';
import jwt from 'jsonwebtoken';

const TARGET = process.env.BENCHMARK_URL || 'http://localhost:3001';
const CONCURRENCY = parseInt(process.env.BENCHMARK_CONCURRENCY || '10', 10);
const DURATION_SEC = parseInt(process.env.BENCHMARK_DURATION || '5', 10);
const P99_THRESHOLD_MS = parseInt(process.env.BENCHMARK_P99_THRESHOLD || '1000', 10);
const ERROR_RATE_THRESHOLD = parseFloat(process.env.BENCHMARK_ERROR_THRESHOLD || '0.05');
const ENDPOINTS = (process.env.BENCHMARK_ENDPOINTS || '/api/health/live,/api/plans').split(',');
const WS_ENABLED = process.env.BENCHMARK_WS === '1' || process.env.BENCHMARK_WS === 'true';
function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required to run the benchmark`);
  return value;
}
const JWT_SECRET = requiredEnv('JWT_SECRET');

interface Stats {
  totalRequests: number;
  successCount: number;
  errorCount: number;
  minLatency: number;
  maxLatency: number;
  totalLatency: number;
  latencies: number[];
}

async function benchmarkEndpoint(endpoint: string): Promise<Stats> {
  const url = new URL(endpoint, TARGET);
  if (url.protocol === 'ws:' || url.protocol === 'wss:') {
    return benchmarkWebSocket(endpoint);
  }
  return benchmarkHttp(endpoint);
}

async function benchmarkHttp(endpoint: string): Promise<Stats> {
  const url = new URL(endpoint, TARGET);
  const stats: Stats = {
    totalRequests: 0,
    successCount: 0,
    errorCount: 0,
    minLatency: Infinity,
    maxLatency: 0,
    totalLatency: 0,
    latencies: [],
  };

  const startTime = Date.now();
  const deadline = startTime + DURATION_SEC * 1000;
  const workers: Promise<void>[] = [];

  async function worker() {
    while (Date.now() < deadline) {
      const reqStart = Date.now();
      try {
        await new Promise<void>((resolve) => {
          const req = http.get(url.href, { timeout: 5000 }, (res) => {
            let body = '';
            res.on('data', (chunk) => { body += chunk; });
            res.on('end', () => {
              const latency = Date.now() - reqStart;
              stats.latencies.push(latency);
              stats.totalLatency += latency;
              stats.totalRequests++;
              if (latency < stats.minLatency) stats.minLatency = latency;
              if (latency > stats.maxLatency) stats.maxLatency = latency;
              if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
                stats.successCount++;
              } else {
                stats.errorCount++;
              }
              resolve();
            });
          });
          req.on('error', () => {
            stats.errorCount++;
            stats.totalRequests++;
            resolve();
          });
          req.on('timeout', () => {
            req.destroy();
            stats.errorCount++;
            stats.totalRequests++;
            resolve();
          });
        });
      } catch {
        stats.errorCount++;
        stats.totalRequests++;
      }
    }
  }

  for (let i = 0; i < CONCURRENCY; i++) {
    workers.push(worker());
  }

  await Promise.all(workers);

  stats.latencies.sort((a, b) => a - b);
  return stats;
}

async function benchmarkWebSocket(endpoint: string): Promise<Stats> {
  const token = jwt.sign(
    { userId: 'benchmark', email: 'bench@convocx.com', accountId: '00000000-0000-0000-0000-00000000beef' },
    JWT_SECRET,
    { expiresIn: '1h' },
  );

  const separator = endpoint.includes('?') ? '&' : '?';
  const wsUrl = new URL(`${endpoint}${separator}token=${token}`, TARGET);
  wsUrl.protocol = wsUrl.protocol === 'https:' ? 'wss:' : 'ws:';

  const stats: Stats = {
    totalRequests: 0,
    successCount: 0,
    errorCount: 0,
    minLatency: Infinity,
    maxLatency: 0,
    totalLatency: 0,
    latencies: [],
  };

  const startTime = Date.now();
  const deadline = startTime + DURATION_SEC * 1000;
  const workers: Promise<void>[] = [];

  async function worker() {
    while (Date.now() < deadline) {
      const reqStart = Date.now();
      try {
        const latency = await new Promise<number>((resolve, reject) => {
          const ws = new WebSocket(wsUrl.href);
          const timeout = setTimeout(() => {
            ws.close();
            reject(new Error('connect timeout'));
          }, 5000);

          ws.on('open', () => {
            clearTimeout(timeout);
            ws.send(JSON.stringify({ type: 'ping' }));
          });

          ws.on('message', (data: Buffer) => {
            try {
              const msg = JSON.parse(data.toString());
              if (msg.type === 'pong' || msg.type === 'connected') {
                ws.close(1000);
              }
            } catch {
              ws.close(1000);
            }
          });

          ws.on('close', () => {
            resolve(Date.now() - reqStart);
          });

          ws.on('error', () => {
            clearTimeout(timeout);
            reject(new Error('ws error'));
          });
        });

        stats.latencies.push(latency);
        stats.totalLatency += latency;
        stats.totalRequests++;
        if (latency < stats.minLatency) stats.minLatency = latency;
        if (latency > stats.maxLatency) stats.maxLatency = latency;
        stats.successCount++;
      } catch {
        stats.errorCount++;
        stats.totalRequests++;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
  }

  for (let i = 0; i < CONCURRENCY; i++) {
    workers.push(worker());
  }

  await Promise.all(workers);

  stats.latencies.sort((a, b) => a - b);
  return stats;
}

async function main() {
  let globalFail = 0;
  const allEndpoints = [...ENDPOINTS];
  if (WS_ENABLED) {
    const targetUrl = new URL(TARGET);
    allEndpoints.push(`ws://${targetUrl.host}/ws`);
  }

  for (const endpoint of allEndpoints) {
    const trimmed = endpoint.trim();
    process.stdout.write(`Benchmarking ${trimmed}... `);
    const stats = await benchmarkEndpoint(trimmed);

    const avg = stats.totalRequests > 0 ? Math.round(stats.totalLatency / stats.totalRequests) : 0;
    const p50 = stats.latencies[Math.floor(stats.latencies.length * 0.5)] || 0;
    const p95 = stats.latencies[Math.floor(stats.latencies.length * 0.95)] || 0;
    const p99 = stats.latencies[Math.floor(stats.latencies.length * 0.99)] || 0;
    const rps = stats.totalRequests / DURATION_SEC;
    const errorRate = stats.totalRequests > 0 ? stats.errorCount / stats.totalRequests : 0;
    const passes = p99 <= P99_THRESHOLD_MS && errorRate <= ERROR_RATE_THRESHOLD;

    console.log(passes ? 'OK' : 'FAIL');
    console.log(`  Requests: ${stats.totalRequests}  (${rps.toFixed(1)} rps)`);
    console.log(`  Errors:   ${stats.errorCount}  (${(errorRate * 100).toFixed(1)}%)`);
    console.log(`  Latency:  p50=${p50}ms  p95=${p95}ms  p99=${p99}ms  avg=${avg}ms  max=${stats.maxLatency}ms`);
    console.log(`  Result:   ${passes ? 'PASS' : 'FAIL'}  (p99 ${p99}ms <= ${P99_THRESHOLD_MS}ms, errors ${(errorRate * 100).toFixed(1)}% <= ${(ERROR_RATE_THRESHOLD * 100).toFixed(0)}%)`);
    console.log('');

    if (!passes) globalFail = 1;
  }

  process.exit(globalFail);
}

main();
