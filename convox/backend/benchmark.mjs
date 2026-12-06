import http from 'http';

const TARGET = process.env.BENCHMARK_URL || 'http://localhost:3001';
const CONCURRENCY = parseInt(process.env.BENCHMARK_CONCURRENCY || '10', 10);
const DURATION_SEC = parseInt(process.env.BENCHMARK_DURATION || '5', 10);
const P99_THRESHOLD_MS = parseInt(process.env.BENCHMARK_P99_THRESHOLD || '1000', 10);
const ERROR_RATE_THRESHOLD = parseFloat(process.env.BENCHMARK_ERROR_THRESHOLD || '0.05');
const ENDPOINTS = (process.env.BENCHMARK_ENDPOINTS || '/api/health/live,/api/plans').split(',');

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

async function main() {
  let globalFail = 0;

  for (const endpoint of ENDPOINTS) {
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
