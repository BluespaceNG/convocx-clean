import { exec } from 'child_process';
import * as path from 'path';

export interface DeployResult {
  stdout: string;
  stderr: string;
  code: number;
}

const DEPLOY_SCRIPT = '/opt/convox/scripts/deploy-convocx.sh';
const DEPLOY_TIMEOUT_MS = 5 * 60 * 1000;
const HOST_SCRIPT_TIMEOUT_MS = 2 * 60 * 1000;
const MAX_OUTPUT_BYTES = 10 * 1024 * 1024;
const SCRIPTS_DIR = '/opt/convox/scripts';

export type DeployEnv = 'staging' | 'production';

export function executeDeploy(env: DeployEnv): Promise<DeployResult> {
  return new Promise((resolve, reject) => {
    const command = `bash "${DEPLOY_SCRIPT}" ${env}`;

    const child = exec(command, {
      timeout: DEPLOY_TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BYTES,
      env: { ...process.env, CI: '1', HOME: process.env.HOME || '/root' },
    });

    let stdout = '';
    let stderr = '';

    child.stdout?.on('data', (data: string) => {
      stdout += data;
    });

    child.stderr?.on('data', (data: string) => {
      stderr += data;
    });

    child.on('close', (code: number | null) => {
      const exitCode = code ?? -1;
      resolve({ stdout, stderr, code: exitCode });
    });

    child.on('error', (err: Error) => {
      reject(err);
    });
  });
}

const SAFE_SCRIPT_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*\.(sh|bash)$/;

function sanitizeScriptName(name: string): string | null {
  if (!name || name.length > 128) return null;
  if (!SAFE_SCRIPT_PATTERN.test(name)) return null;
  const resolved = path.resolve(SCRIPTS_DIR, name);
  if (!resolved.startsWith(SCRIPTS_DIR + path.sep)) return null;
  return resolved;
}

export function executeHostScript(scriptName: string, args: string[] = []): Promise<DeployResult> {
  return new Promise((resolve, reject) => {
    const scriptPath = sanitizeScriptName(scriptName);
    if (!scriptPath) {
      // Resolve synchronously with a rejection-like result
      resolve({ stdout: '', stderr: `Invalid script name: ${scriptName}`, code: 2 });
      return;
    }

    const quotedArgs = args.map((a) => `"${a.replace(/"/g, '\\"')}"`).join(' ');
    const nsenterCmd = `nsenter -t 1 -m -u -i -n -p -- bash "${scriptPath}" ${quotedArgs}`;
    const command = `docker run --rm --privileged --pid=host -v /opt/convox:/opt/convox:ro alpine ${nsenterCmd}`;

    const child = exec(command, {
      timeout: HOST_SCRIPT_TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BYTES,
      env: { ...process.env, HOME: process.env.HOME || '/root' },
    });

    let stdout = '';
    let stderr = '';

    child.stdout?.on('data', (data: string) => {
      stdout += data;
    });

    child.stderr?.on('data', (data: string) => {
      stderr += data;
    });

    child.on('close', (code: number | null) => {
      resolve({ stdout, stderr, code: code ?? -1 });
    });

    child.on('error', (err: Error) => {
      reject(err);
    });
  });
}
