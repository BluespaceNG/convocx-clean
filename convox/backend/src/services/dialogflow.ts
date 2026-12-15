/**
 * Dialogflow ES detectIntent via a Google service account (no SDK dependency):
 * sign a JWT with the SA private key, exchange it for an access token, then
 * call sessions.detectIntent. Workspaces paste their agent's service-account
 * JSON once (stored encrypted like every other integration credential).
 */
import crypto from 'crypto';

export interface DialogflowServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

export function parseServiceAccountJson(raw: string): DialogflowServiceAccount {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Service account JSON is not valid JSON');
  }
  const sa = parsed as Partial<DialogflowServiceAccount>;
  if (!sa.client_email || !sa.private_key) {
    throw new Error('Service account JSON must include client_email and private_key');
  }
  return {
    client_email: sa.client_email,
    private_key: sa.private_key.replace(/\\n/g, '\n'),
    token_uri: sa.token_uri || 'https://oauth2.googleapis.com/token',
  };
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Build + sign the service-account JWT assertion (RS256). */
export function buildServiceAccountJwt(sa: DialogflowServiceAccount, nowSeconds: number): string {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/dialogflow',
    aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
    iat: nowSeconds,
    exp: nowSeconds + 3600,
  }));
  const signingInput = `${header}.${claims}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  const signature = b64url(signer.sign(sa.private_key));
  return `${signingInput}.${signature}`;
}

export async function exchangeServiceAccountToken(sa: DialogflowServiceAccount, nowSeconds: number = Math.floor(Date.now() / 1000)): Promise<string> {
  const assertion = buildServiceAccountJwt(sa, nowSeconds);
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });
  const res = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; error_description?: string; error?: string };
  if (!res.ok || !json.access_token) {
    throw new Error(`Google token exchange failed: ${json.error_description || json.error || res.status}`);
  }
  return json.access_token;
}

export interface DialogflowDetectResult {
  fulfillmentText: string;
  intentName: string | null;
  confidence: number | null;
}

export async function detectDialogflowIntent(
  projectId: string,
  sessionId: string,
  text: string,
  accessToken: string,
  languageCode = 'en',
): Promise<DialogflowDetectResult> {
  const url = `https://dialogflow.googleapis.com/v2/projects/${encodeURIComponent(projectId)}/agent/sessions/${encodeURIComponent(sessionId)}/detectIntent`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ queryInput: { text: { text, languageCode } } }),
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    queryResult?: { fulfillmentText?: string; intent?: { displayName?: string }; intentDetectionConfidence?: number };
  };
  if (!res.ok) {
    throw new Error(`Dialogflow detectIntent failed: HTTP ${res.status}`);
  }
  return {
    fulfillmentText: json.queryResult?.fulfillmentText ?? '',
    intentName: json.queryResult?.intent?.displayName ?? null,
    confidence: typeof json.queryResult?.intentDetectionConfidence === 'number' ? json.queryResult.intentDetectionConfidence : null,
  };
}
