const http = require('http');
const { spawn } = require('child_process');

const PORT = process.env.DEPLOY_WEBHOOK_PORT || 3999;
const SECRET = process.env.DEPLOY_WEBHOOK_SECRET || '';
const GHCR_PAT_ENV = process.env.GHCR_PAT || '';
const GHCR_USER = process.env.GHCR_USER || 'convox-deploy';

const ALLOWED_ENVS = ['staging', 'production'];
const ALLOWED_ACTIONS = ['deploy', 'rollback'];
const LOG_TAIL_MAX = 300;

// Deploys/rollbacks run async: the HTTP request returns 202 immediately and the
// caller polls GET /deploy for status. A synchronous response cannot
// survive the deploy itself (Traefik restarts kill in-flight requests,
// and Cloudflare terminates long-lived proxied requests).
let deployState = {
  state: 'idle', // idle | running | success | failed
  action: null,
  environment: null,
  startedAt: null,
  finishedAt: null,
  error: null,
  logTail: [],
};

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

function log(msg) {
  process.stderr.write(`[${new Date().toISOString()}] ${msg}\n`);
}

function appendLog(chunk) {
  const lines = chunk
    .toString()
    .split('\n')
    .map((l) => l.replace(/\r$/, ''))
    .filter(Boolean);
  deployState.logTail.push(...lines);
  if (deployState.logTail.length > LOG_TAIL_MAX) {
    deployState.logTail = deployState.logTail.slice(-LOG_TAIL_MAX);
  }
}

// Run a command, streaming output into logTail. Rejects with a sanitized
// error (never includes argv, so secrets cannot leak via error messages).
function run(cmd, args, { cwd, timeoutMs = 600000, stdinInput, env = undefined } = {}) {
  return new Promise((resolve, reject) => {
    const childEnv = env ? { ...process.env, ...env } : process.env;
    const child = spawn(cmd, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: childEnv });
    let stderrBuf = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${cmd} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on('data', appendLog);
    child.stderr.on('data', (d) => {
      stderrBuf += d.toString();
      appendLog(d);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`failed to start ${cmd}: ${err.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve();
      const tail = stderrBuf.trim().split('\n').slice(-5).join(' | ').slice(0, 500);
      reject(new Error(`${cmd} exited with code ${code}${tail ? `: ${tail}` : ''}`));
    });

    if (stdinInput !== undefined) {
      child.stdin.write(stdinInput);
    }
    child.stdin.end();
  });
}

async function ghcrLogin(pat) {
  if (!pat) {
    log('No GHCR token provided, skipping docker login');
    appendLog('No GHCR token provided, skipping docker login');
    return;
  }
  log('Logging into GHCR...');
  try {
    // PAT goes via stdin only — never appears in argv or logs
    await run('docker', ['login', 'ghcr.io', '-u', GHCR_USER, '--password-stdin'], {
      timeoutMs: 30000,
      stdinInput: `${pat}\n`,
    });
  } catch (loginErr) {
    throw new Error('GHCR docker login failed');
  }
}

async function performDeploy(environment, pat) {
  try {
    log('Installing deploy dependencies...');
    await run('apk', ['add', '--no-cache', 'bash', 'docker-cli', 'docker-cli-compose', 'curl'], {
      timeoutMs: 180000,
    });

    await ghcrLogin(pat);

    log(`Running deploy-convocx.sh ${environment}...`);
    await run('bash', [`/opt/convox/scripts/deploy-convocx.sh`, environment], {
      cwd: '/opt/convox',
      timeoutMs: 600000,
      env: { CI: '1' },
    });

    deployState.state = 'success';
    log(`Deploy complete for ${environment}`);
  } catch (err) {
    deployState.state = 'failed';
    deployState.error = err.message;
    log(`Deploy failed: ${err.message}`);
  } finally {
    deployState.finishedAt = new Date().toISOString();
  }
}

async function performRollback(environment, rollbackSha, pat) {
  try {
    log('Installing rollback dependencies...');
    await run('apk', ['add', '--no-cache', 'bash', 'docker-cli', 'docker-cli-compose', 'curl'], {
      timeoutMs: 180000,
    });

    await ghcrLogin(pat);

    const args = ['/opt/convox/scripts/rollback-convocx.sh', environment];
    if (rollbackSha) {
      args.push(rollbackSha);
      log(`Rolling back ${environment} to ${rollbackSha}...`);
    } else {
      log(`Rolling back ${environment} to previous deployment...`);
    }

    await run('bash', args, {
      cwd: '/opt/convox',
      timeoutMs: 600000,
      env: { CI: '1', GHCR_TOKEN: pat || GHCR_PAT_ENV },
    });

    deployState.state = 'success';
    log(`Rollback complete for ${environment}`);
  } catch (err) {
    deployState.state = 'failed';
    deployState.error = err.message;
    log(`Rollback failed: ${err.message}`);
  } finally {
    deployState.finishedAt = new Date().toISOString();
  }
}

function isAuthorized(req) {
  const auth = req.headers['authorization'] || '';
  const token = auth.replace(/^Bearer\s+/, '');
  return SECRET && token === SECRET;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname;

  if (req.method === 'GET' && path === '/health') {
    return json(res, 200, { status: 'ok' });
  }

  if (!['/deploy', '/api/deploy'].includes(path)) {
    return json(res, 404, { error: 'not found' });
  }

  if (!isAuthorized(req)) {
    return json(res, 401, { error: 'unauthorized' });
  }

  // Status polling endpoint
  if (req.method === 'GET') {
    return json(res, 200, deployState);
  }

  if (req.method !== 'POST') {
    return json(res, 405, { error: 'method not allowed' });
  }

  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
  });
  req.on('end', () => {
    let action = 'deploy';
    let environment = 'staging';
    let ghcrToken = '';
    let rollbackSha = '';
    try {
      const parsed = JSON.parse(body || '{}');
      // Accept both `environment` (documented contract) and `env` (legacy CI payloads)
      const requestedEnv = parsed.environment || parsed.env;
      if (requestedEnv && ALLOWED_ENVS.includes(requestedEnv)) {
        environment = requestedEnv;
      }
      const requestedAction = parsed.action || parsed.deploy_action;
      if (requestedAction && ALLOWED_ACTIONS.includes(requestedAction)) {
        action = requestedAction;
      }
      ghcrToken = parsed.ghcr_token || '';
      // Accept `rollback_sha` (documented contract), `rollbackSha`, and `sha`
      // (sent by deploy.yml rollback jobs and the pre-CON-494 webhook contract).
      rollbackSha = parsed.rollback_sha || parsed.rollbackSha || parsed.sha || '';
    } catch (_) {}

    if (deployState.state === 'running') {
      return json(res, 409, {
        status: 'already_running',
        action: deployState.action,
        environment: deployState.environment,
        startedAt: deployState.startedAt,
      });
    }

    log(`${action === 'rollback' ? 'Rollback' : 'Deploy'} triggered for ${environment}`);
    deployState = {
      state: 'running',
      action,
      environment,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
      logTail: [],
    };

    // Respond first, then run — the caller polls GET for status.
    json(res, 202, { status: 'started', action, environment, startedAt: deployState.startedAt });

    const pat = ghcrToken || GHCR_PAT_ENV;
    if (action === 'rollback') {
      void performRollback(environment, rollbackSha, pat);
    } else {
      void performDeploy(environment, pat);
    }
  });
});

server.listen(PORT, () => {
  log(`Deploy webhook listening on port ${PORT}`);
});
