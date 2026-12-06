#!/usr/bin/env node
/**
 * ConvoCX Backup Prometheus Exporter
 *
 * Exposes backup status metrics for Prometheus scraping.
 * Reads /opt/convox/backups/last_backup_status and backup directory.
 *
 * Usage: node backup-prometheus-exporter.js [port]
 * Default port: 9188
 *
 * Metrics exposed:
 *   convox_backup_last_success_timestamp_seconds  - Unix timestamp of last successful backup
 *   convox_backup_last_check_timestamp_seconds     - Unix timestamp of last check
 *   convox_backup_age_hours                        - Hours since last successful backup
 *   convox_backup_status                           - 1=ok, 0=stale, -1=missing
 */

const http = require("http");
const fs = require("fs");
const path = require("path");

const STATUS_FILE = "/opt/convox/backups/last_backup_status";
const BACKUP_DIR = process.env.CONVOX_BACKUP_DIR || "/opt/convox/backups/archives";
const PORT = parseInt(process.argv[2] || "9188", 10);

function getLatestBackupFile() {
  try {
    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.startsWith("convox_backup_") && f.endsWith(".tar.gz"))
      .map(f => ({ name: f, path: path.join(BACKUP_DIR, f) }))
      .sort((a, b) => fs.statSync(b.path).mtimeMs - fs.statSync(a.path).mtimeMs);
    return files[0] || null;
  } catch {
    return null;
  }
}

function getMetrics() {
  const now = Math.floor(Date.now() / 1000);
  let lastSuccess = 0;
  let ageHours = -1;
  let status = -1;

  // Check status file
  try {
    if (fs.existsSync(STATUS_FILE)) {
      const content = fs.readFileSync(STATUS_FILE, "utf8").trim();
      const ts = parseInt(content, 10);
      if (!isNaN(ts) && ts > 0) {
        lastSuccess = ts;
        ageHours = (now - ts) / 3600;
        status = ageHours > 26 ? 0 : 1;
      }
    }
  } catch {}

  // Fall back to file modification time
  if (lastSuccess === 0) {
    const latest = getLatestBackupFile();
    if (latest) {
      const mtime = Math.floor(fs.statSync(latest.path).mtimeMs / 1000);
      if (mtime > 0) {
        lastSuccess = mtime;
        ageHours = (now - mtime) / 3600;
        status = ageHours > 26 ? 0 : 1;
      }
    }
  }

  return [
    "# HELP convox_backup_last_success_timestamp_seconds Unix timestamp of last successful backup",
    "# TYPE convox_backup_last_success_timestamp_seconds gauge",
    `convox_backup_last_success_timestamp_seconds ${lastSuccess}`,
    "",
    "# HELP convox_backup_last_check_timestamp_seconds Unix timestamp when this check was performed",
    "# TYPE convox_backup_last_check_timestamp_seconds gauge",
    `convox_backup_last_check_timestamp_seconds ${now}`,
    "",
    "# HELP convox_backup_age_hours Hours since last successful backup",
    "# TYPE convox_backup_age_hours gauge",
    `convox_backup_age_hours ${ageHours.toFixed(1)}`,
    "",
    "# HELP convox_backup_status Backup status: 1=ok, 0=stale, -1=missing",
    "# TYPE convox_backup_status gauge",
    `convox_backup_status ${status}`,
    "",
  ].join("\n");
}

const server = http.createServer((req, res) => {
  if (req.url === "/metrics" || req.url === "/") {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(getMetrics());
  } else if (req.url === "/health") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("ok");
  } else {
    res.writeHead(404);
    res.end("Not found");
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Backup exporter listening on :${PORT}`);
});
