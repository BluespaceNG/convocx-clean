import * as http from 'http';
import { logger } from '../config/logger';

export interface ProxyResult {
  status: number;
  body: unknown;
}

const WEBHOOK_HOST = 'convox-deploy-webhook';
const WEBHOOK_PORT = 3999;
const WEBHOOK_PATH = '/api/deploy';
const PROXY_TIMEOUT_MS = 30_000;

export function proxyToDeployWebhook(
  method: string,
  authHeader: string,
  body?: string,
): Promise<ProxyResult> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: authHeader,
    };
    if (body) {
      headers['Content-Length'] = Buffer.byteLength(body).toString();
    }

    const options: http.RequestOptions = {
      hostname: WEBHOOK_HOST,
      port: WEBHOOK_PORT,
      path: WEBHOOK_PATH,
      method,
      headers,
      timeout: PROXY_TIMEOUT_MS,
    };

    const proxyReq = http.request(options, (proxyRes) => {
      let data = '';
      proxyRes.on('data', (chunk) => {
        data += chunk;
      });
      proxyRes.on('end', () => {
        try {
          resolve({
            status: proxyRes.statusCode ?? 502,
            body: JSON.parse(data),
          });
        } catch {
          resolve({
            status: proxyRes.statusCode ?? 502,
            body: { error: 'Invalid response from deploy webhook' },
          });
        }
      });
    });

    proxyReq.on('error', (err) => {
      logger.error({ err }, 'Deploy webhook proxy error');
      reject(err);
    });

    proxyReq.on('timeout', () => {
      proxyReq.destroy();
      reject(new Error('Deploy webhook proxy timeout'));
    });

    if (body) {
      proxyReq.write(body);
    }
    proxyReq.end();
  });
}
