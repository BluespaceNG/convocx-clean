import { execFile } from 'child_process';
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

function runCommand(
  file: string,
  args: string[],
  options: { timeout: number; maxBuffer: number; env: NodeJS.ProcessEnv },
): Promise<DeployResult> {
  return new Promise((resolve, reject) => {
    execFile(file, args, options, (err, stdout, stderr) => {
      if (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (typeof code === 'number') {
          resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), code });
          return;
        }
        reject(err);
        return;
      }
      resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), code: 0 });
    });
  });
}

export function executeDeploy(env: DeployEnv): Promise<DeployResult> {
  return runCommand('bash', [DEPLOY_SCRIPT, env], {
    timeout: DEPLOY_TIMEOUT_MS,
    maxBuffer: MAX_OUTPUT_BYTES,
    env: { ...process.env, CI: '1', HOME: process.env.HOME || '/root' },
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
  const scriptPath = sanitizeScriptName(scriptName);
  if (!scriptPath) {
    return Promise.resolve({ stdout: '', stderr: `Invalid script name: ${scriptName}`, code: 2 });
  }

  return runCommand(
    'docker',
    [
      'run', '--rm', '--privileged', '--pid=host',
      '-v', '/opt/convox:/opt/convox:ro',
      'alpine',
      'nsenter', '-t', '1', '-m', '-u', '-i', '-n', '-p', '--',
      'bash', scriptPath, ...args,
    ],
    {
      timeout: HOST_SCRIPT_TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BYTES,
      env: { ...process.env, HOME: process.env.HOME || '/root' },
    },
  );
}
