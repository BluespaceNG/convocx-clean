#!/usr/bin/env node

// Scrub stale heartbeat scratch env vars inherited from a parent run shell.
// If this server is (re)started from within an agent run (e.g. `pm2 restart
// --update-env` inside a heartbeat), TMPDIR points at that run's scratch dir.
// The scratch dir is deleted when the run ends, after which every fs.mkdtemp
// in the server fails with ENOENT (os.tmpdir() resolves to the deleted dir).
for (const key of ["TMPDIR", "TEMP", "TMP"]) {
  if (typeof process.env[key] === "string" && process.env[key].includes("paperclip-run-")) {
    console.warn(`[guard] Ignoring stale scratch env ${key}=${process.env[key]}`);
    delete process.env[key];
  }
}
for (const key of [
  "PAPERCLIP_RUN_SCRATCH_DIR",
  "PAPERCLIP_TASK_SCRATCH_DIR",
  "PAPERCLIP_SCRATCH_DIR",
  "PAPERCLIP_TMPDIR",
]) {
  delete process.env[key];
}

process.env.PGIDLE_TIMEOUT = "60";
process.env.PGMAX_LIFETIME = "1800";
process.env.PGKEEP_ALIVE = "30";
process.env.PGCONNECT_TIMEOUT = "10";
process.env.PGMAX_CONNS = "20";
process.env.PGAPPLICATION_NAME = "paperclip-server";
process.env.HEARTBEAT_SCHEDULER_ENABLED = "true";
process.env.HEARTBEAT_SCHEDULER_INTERVAL_MS = "300000";
process.env.OPENCODE_ALLOW_ALL_MODELS = "true";
process.env.HEARTBEAT_MAX_CONCURRENT_RUNS = "50";
process.env.PAPERCLIP_ADAPTER_MODELS = JSON.stringify({
  opencode_local: [
    { id: "opencode-go/deepseek-v4-pro", label: "DeepSeek V4 Pro" },
    { id: "opencode-go/deepseek-v4-flash", label: "DeepSeek V4 Flash" },
    { id: "opencode-go/qwen3.7-max", label: "Qwen 3.7 Max" },
    { id: "opencode-go/qwen3.7-plus", label: "Qwen 3.7 Plus" },
    { id: "opencode-go/qwen3.6-plus", label: "Qwen 3.6 Plus" },
    { id: "opencode-go/glm-5.2", label: "GLM 5.2 (Gateway)" },
    { id: "opencode-go/glm-5.1", label: "GLM 5.1 (Gateway)" },
    { id: "opencode-go/kimi-k3", label: "Kimi K3 (Gateway)" },
    { id: "opencode-go/kimi-k2.7-code", label: "Kimi K2.7 Code (Gateway)" },
    { id: "opencode-go/kimi-k2.6", label: "Kimi K2.6 (Gateway)" },
    { id: "opencode-go/grok-4.5", label: "Grok 4.5" },
    { id: "opencode-go/hy3", label: "HY3" },
    { id: "opencode-go/mimo-v2.5-pro", label: "Mimo V2.5 Pro" },
    { id: "opencode-go/mimo-v2.5", label: "Mimo V2.5" },
    { id: "opencode-go/minimax-m3", label: "MiniMax M3" },
    { id: "opencode-go/minimax-m2.7", label: "MiniMax M2.7" },
    { id: "openai/gpt-5.2-codex", label: "GPT 5.2 Codex" },
    { id: "openai/gpt-5.4", label: "GPT 5.4" },
    { id: "openai/gpt-5.2", label: "GPT 5.2" },
    { id: "openai/gpt-5.1-codex-max", label: "GPT 5.1 Codex Max" },
    { id: "openai/gpt-5.1-codex-mini", label: "GPT 5.1 Codex Mini" },
    { id: "zai/glm-5.2", label: "Z.AI GLM 5.2" },
    { id: "zai/glm-5.1", label: "Z.AI GLM 5.1" },
    { id: "zai/glm-5", label: "Z.AI GLM 5" },
    { id: "zai/glm-5-turbo", label: "Z.AI GLM 5 Turbo" },
    { id: "zai/glm-5v-turbo", label: "Z.AI GLM 5V Turbo" },
    { id: "zai/glm-4.7", label: "Z.AI GLM 4.7" },
    { id: "zai/glm-4.7-flash", label: "Z.AI GLM 4.7 Flash" },
    { id: "zai/glm-4.7-flashx", label: "Z.AI GLM 4.7 FlashX" },
    { id: "zai/glm-4.6", label: "Z.AI GLM 4.6" },
    { id: "zai/glm-4.6v", label: "Z.AI GLM 4.6V" },
    { id: "zai/glm-4.5", label: "Z.AI GLM 4.5" },
    { id: "zai/glm-4.5-air", label: "Z.AI GLM 4.5 Air" },
    { id: "zai/glm-4.5-flash", label: "Z.AI GLM 4.5 Flash" },
    { id: "zai/glm-4.5v", label: "Z.AI GLM 4.5V" },
    { id: "moonshotai/kimi-k3", label: "Kimi K3" },
    { id: "moonshotai/kimi-k2.7-code", label: "Kimi K2.7 Code" },
    { id: "moonshotai/kimi-k2.7-code-highspeed", label: "Kimi K2.7 Code Highspeed" },
    { id: "moonshotai/kimi-k2.6", label: "Kimi K2.6" },
    { id: "moonshotai/kimi-k2.5", label: "Kimi K2.5" },
    { id: "moonshotai/kimi-k2-thinking", label: "Kimi K2 Thinking" },
    { id: "moonshotai/kimi-k2-thinking-turbo", label: "Kimi K2 Thinking Turbo" },
    { id: "moonshotai/kimi-k2-turbo-preview", label: "Kimi K2 Turbo Preview" },
    { id: "moonshotai/kimi-k2-0905-preview", label: "Kimi K2 0905 Preview" },
    { id: "moonshotai/kimi-k2-0711-preview", label: "Kimi K2 0711 Preview" },
    { id: "kimi-for-coding/k3", label: "Kimi for Coding K3" },
    { id: "kimi-for-coding/k3-256k", label: "Kimi for Coding K3 256K" },
    { id: "freemodel/gpt-5.5", label: "FreeModel GPT 5.5" },
    { id: "freemodel/gpt-5.4", label: "FreeModel GPT 5.4" },
    { id: "freemodel/gpt-5.4-mini", label: "FreeModel GPT 5.4 Mini" },
    { id: "freemodel/gpt-5.3-codex", label: "FreeModel GPT 5.3 Codex" },
    { id: "freemodel/claude-opus-4-8", label: "FreeModel Claude Opus 4.8" },
    { id: "freemodel/claude-sonnet-4-6", label: "FreeModel Claude Sonnet 4.6" },
    { id: "freemodel/claude-haiku-4-5-20251001", label: "FreeModel Claude Haiku 4.5" },
    { id: "freemodel/claude-fable-5", label: "FreeModel Claude Fable 5" },
    { id: "google/gemini-3.1-pro-preview", label: "Gemini 3.1 Pro Preview" },
    { id: "google/gemini-3.1-flash-lite", label: "Gemini 3.1 Flash Lite" },
    { id: "google/gemini-3.5-flash", label: "Gemini 3.5 Flash" },
    { id: "google/gemini-3-flash-preview", label: "Gemini 3 Flash Preview" },
    { id: "google/gemini-2.5-pro", label: "Gemini 2.5 Pro" },
    { id: "google/gemini-2.5-flash", label: "Gemini 2.5 Flash" },
    { id: "nvidia/qwen3-235b-a22b", label: "NVIDIA Qwen3 235B" },
    { id: "nvidia/qwen3-30b-a3b", label: "NVIDIA Qwen3 30B" },
    { id: "nvidia/qwen3-coder-30b", label: "NVIDIA Qwen3 Coder 30B" },
    { id: "nvidia/deepseek-r1", label: "NVIDIA DeepSeek R1" },
    { id: "nvidia/deepseek-v3", label: "NVIDIA DeepSeek V3" },
    { id: "nvidia/deepseek-v3-0324", label: "NVIDIA DeepSeek V3 0324" },
    { id: "nvidia/llama-3.1-nemotron-ultra-253b", label: "NVIDIA Llama 3.1 Nemotron Ultra 253B" },
    { id: "nvidia/llama-3.3-nemotron-super-49b", label: "NVIDIA Llama 3.3 Nemotron Super 49B" },
    { id: "nvidia/llama-3.1-nemotron-70b-instruct", label: "NVIDIA Llama 3.1 Nemotron 70B" },
    { id: "nvidia/nemotron-4-340b-instruct", label: "NVIDIA Nemotron 4 340B" },
    { id: "nvidia/llama-3.1-405b-instruct", label: "NVIDIA Llama 3.1 405B" },
    { id: "nvidia/llama-3.3-70b", label: "NVIDIA Llama 3.3 70B" },
    { id: "nvidia/mistral-large-2", label: "NVIDIA Mistral Large 2" },
    { id: "nvidia/phi-4", label: "NVIDIA Phi-4" },
    { id: "nvidia/gemma-3-27b-it", label: "NVIDIA Gemma 3 27B" },
    { id: "nvidia/llama-3.2-nemotron-3b-instruct", label: "NVIDIA Llama 3.2 Nemotron 3B" },
  ],
});

process.on("unhandledRejection", (reason) => {
  console.error(`[guard] Unhandled Rejection: ${reason?.message || reason}`);
});

process.on("uncaughtException", (err) => {
  console.error(`[guard] Uncaught Exception: ${err.message}`);
  console.error(err.stack);
});

const { spawn, execFileSync } = await import("child_process");
const { fileURLToPath } = await import("url");
const { dirname, resolve } = await import("path");
const { existsSync } = await import("fs");
const { execSync } = await import("child_process");

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, "..");

const PG_PORT = process.env.PGPORT || "54329";
const PG_DATA = resolve(process.env.HOME || "/home/paperclip", ".paperclip/instances/default/db");
const PG_BIN = resolve(projectRoot, "node_modules/@embedded-postgres/linux-x64/native/bin/pg_ctl");
const PG_LOG = resolve(process.env.HOME || "/home/paperclip", ".paperclip/instances/default/logs/postgres.log");

function isPostgresRunning() {
  try {
    const out = execSync("ss -tlnp 2>/dev/null || true", { encoding: "utf8" });
    return out.includes(`:${PG_PORT} `);
  } catch {
    return false;
  }
}

function ensurePostgres() {
  if (isPostgresRunning()) {
    console.log(`[guard] Embedded PostgreSQL already running on port ${PG_PORT}`);
    return;
  }

  if (!existsSync(PG_BIN)) {
    console.log("[guard] Embedded PostgreSQL binary not found, skipping auto-start");
    return;
  }

  const stalePid = resolve(PG_DATA, "postmaster.pid");
  if (existsSync(stalePid)) {
    try {
      const pid = execSync(`head -1 "${stalePid}"`, { encoding: "utf8" }).trim();
      try { process.kill(Number(pid), 0); } catch { execSync(`rm -f "${stalePid}"`); }
    } catch {}
  }

  console.log(`[guard] Starting embedded PostgreSQL on port ${PG_PORT}...`);
  try {
    execFileSync(PG_BIN, ["-D", PG_DATA, "-l", PG_LOG, "-w", "start", "-o", `-p ${PG_PORT}`], {
      stdio: "inherit",
      timeout: 30000,
    });
  } catch (err) {
    console.error(`[guard] Failed to start PostgreSQL: ${err.message}`);
    process.exit(1);
  }

  for (let i = 0; i < 30; i++) {
    if (isPostgresRunning()) {
      console.log(`[guard] PostgreSQL started on port ${PG_PORT}`);
      return;
    }
    execSync("sleep 1");
  }
  console.error(`[guard] PostgreSQL did not become ready within 30s`);
  process.exit(1);
}

ensurePostgres();

const paperclipBin = resolve(projectRoot, "node_modules", "paperclipai", "dist", "index.js");
const child = spawn(process.execPath, [paperclipBin, "run"], {
  cwd: projectRoot,
  stdio: "inherit",
  env: process.env,
});

child.on("exit", (code, signal) => {
  console.error(`[guard] paperclipai exited code=${code} signal=${signal}`);
  process.exit(code ?? 1);
});

child.on("error", (err) => {
  console.error(`[guard] Failed to spawn paperclipai: ${err.message}`);
  process.exit(1);
});
