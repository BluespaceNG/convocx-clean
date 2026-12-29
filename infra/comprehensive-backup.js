/**
 * @deprecated — Use paperclip-backup.js instead.
 *
 * This script has been superseded by infra/paperclip-backup.js which provides
 * the same comprehensive backup functionality with a cleaner folder structure
 * (company-name/ as root prefix instead of comprehensive-backups/company-name/).
 *
 * This file is kept for reference. To migrate: run paperclip-backup.js --fresh.
 */
import "dotenv/config";
import { Pool } from "pg";
import { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command, CopyObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { readFileSync, readdirSync, statSync, existsSync, mkdirSync, writeFileSync } from "fs";
import { readFile } from "fs/promises";
import { resolve, dirname, basename, extname } from "path";
import { fileURLToPath } from "url";
import { loadavg, cpus } from "os";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = resolve(__dirname, "..");

const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 2000;
const PAGE_SIZE = 200;
const FULL_SNAPSHOT_INTERVAL_MS = 60 * 60 * 1000;
const S3_ROOT_PREFIX = "comprehensive-backups";
const MANIFEST_KEY = `${S3_ROOT_PREFIX}/_manifest.json`;

const POOL_CONFIG = {
  host: process.env.PGHOST || "localhost",
  port: parseInt(process.env.PGPORT || "54329", 10),
  user: process.env.PGUSER || "paperclip",
  database: process.env.PGDATABASE || "paperclip",
  password: process.env.PGPASSWORD || "",
  max: 3,
  connectionTimeoutMillis: 10000,
  idleTimeoutMillis: 300000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
};

const pool = new Pool(POOL_CONFIG);
pool.on("error", (err) => console.error(`PG pool error: ${err.message}`));
pool.on("connect", (client) => {
  client.query("SET statement_timeout = '60000'").catch(() => {});
  client.query("SET idle_in_transaction_session_timeout = '120000'").catch(() => {});
});

const S3_CONFIG = {
  bucket: process.env.S3_BUCKET || "paperclip",
  region: process.env.S3_REGION || "garage",
  endpoint: process.env.S3_ENDPOINT || "http://192.168.1.92:3900",
  forcePathStyle: true,
};

const CONFIG_FILES = [
  { src: resolve(PROJECT_DIR, "package.json"), name: "package.json" },
  { src: resolve(__dirname, "docker-compose.yml"), name: "docker-compose.yml" },
  { src: resolve(__dirname, "document-sync-config.json"), name: "document-sync-config.json" },
  { src: resolve(PROJECT_DIR, ".env.example"), name: ".env.example" },
  { src: resolve(__dirname, ".env.example"), name: "infra-env.example" },
  { src: resolve(__dirname, "s3-currency-config.md"), name: "s3-currency-config.md" },
];

const COMPANY_SCOPED_TABLES = [
  "agents", "approvals", "goals", "issues", "projects", "routines",
  "company_secrets", "labels", "documents", "issue_comments",
  "issue_attachments", "activity_log", "budget_incidents",
  "cost_events", "finance_events", "plugins", "plugin_logs",
  "secret_access_events", "issue_documents", "issue_labels",
  "project_goals", "project_memberships", "routine_triggers",
  "routine_runs", "document_revisions", "issue_relations",
  "issue_approvals", "issue_execution_decisions", "issue_recovery_actions",
  "issue_thread_interactions", "issue_work_products",
  "agent_config_revisions", "agent_memberships",
  "approval_comments", "company_skills", "assets", "company_logos",
];

function sanitizeName(name) {
  return name.replace(/[^a-zA-Z0-9_-]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");
}

function getContentType(filePath) {
  const ext = extname(filePath).toLowerCase();
  const types = {
    ".json": "application/json", ".md": "text/markdown", ".yml": "text/yaml",
    ".yaml": "text/yaml", ".js": "application/javascript", ".mjs": "application/javascript",
    ".html": "text/html", ".css": "text/css", ".svg": "image/svg+xml",
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  };
  return types[ext] || "application/octet-stream";
}

async function withRetry(fn, context = "operation") {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt < MAX_RETRIES && isRetryable(err)) {
        console.log(`  ~ ${context} retry ${attempt + 1}: ${err.message}`);
        await new Promise(r => setTimeout(r, RETRY_DELAY_MS));
      } else {
        throw err;
      }
    }
  }
}

function isRetryable(err) {
  const retryable = ["CredentialsProviderError", "RequestTimeout", "NetworkingError", "SlowDown", "ServiceUnavailable", "InternalError"];
  const dbCodes = ["58P01", "57P01", "57P03", "08006", "08003"];
  if (dbCodes.some(c => err.code === c || err.message?.includes(c))) return true;
  return retryable.some(code => err.name === code || err.code === code);
}

async function query(text, params, context = "query") {
  return withRetry(() => pool.query(text, params), context);
}

async function uploadJSON(s3, key, data) {
  const body = JSON.stringify(data, null, 2);
  await withRetry(() => s3.send(new PutObjectCommand({
    Bucket: S3_CONFIG.bucket, Key: key, Body: body, ContentType: "application/json",
  })), `upload ${key}`);
}

async function uploadText(s3, key, body, contentType = "text/markdown") {
  await withRetry(() => s3.send(new PutObjectCommand({
    Bucket: S3_CONFIG.bucket, Key: key, Body: body, ContentType: contentType,
  })), `upload ${key}`);
}

async function getManifest(s3) {
  try {
    const res = await withRetry(() => s3.send(new GetObjectCommand({
      Bucket: S3_CONFIG.bucket, Key: MANIFEST_KEY,
    })), "getManifest");
    return JSON.parse(await res.Body.transformToString("utf-8"));
  } catch (err) {
    if (err.name === "NoSuchKey") return { version: 2, companies: {}, lastFullSnapshot: null };
    throw err;
  }
}

async function putManifest(s3, manifest) {
  manifest.updatedAt = new Date().toISOString();
  await uploadJSON(s3, MANIFEST_KEY, manifest);
}

function checkLoad() {
  const cores = cpus().length || 4;
  const threshold = Math.floor(cores * 0.8);
  const [load1m] = loadavg();
  if (load1m >= threshold) {
    console.log(`LOAD HIGH: ${load1m.toFixed(1)} >= ${threshold} — skipping`);
    return false;
  }
  return true;
}

function needsFullSnapshot(manifest) {
  if (!manifest.lastFullSnapshot) return true;
  const elapsed = Date.now() - new Date(manifest.lastFullSnapshot).getTime();
  return elapsed >= FULL_SNAPSHOT_INTERVAL_MS;
}

async function exportCompanyMetadata(company) {
  return {
    id: company.id,
    name: company.name,
    description: company.description || null,
    status: company.status,
    issue_prefix: company.issue_prefix,
    created_at: company.created_at,
    exported_at: new Date().toISOString(),
  };
}

async function exportTableData(companyId, table) {
  try {
    const cols = await query(
      `SELECT column_name FROM information_schema.columns WHERE table_name = $1 AND table_schema = 'public' ORDER BY ordinal_position`,
      [table], `cols-${table}`
    );
    const hasCompanyId = cols.rows.some(c => c.column_name === "company_id");
    if (!hasCompanyId) return null;

    const res = await query(
      `SELECT * FROM ${table} WHERE company_id = $1 ORDER BY created_at DESC NULLS LAST LIMIT 10000`,
      [companyId], `export-${table}`
    );
    return res.rows;
  } catch (err) {
    console.error(`  ~ Error exporting ${table}: ${err.message}`);
    return null;
  }
}

async function syncCompanyDocuments(s3, company, prefix, manifest, stats) {
  const companyManifest = manifest.companies[company.id] || {};
  const docState = companyManifest.documents || {};
  const newDocState = {};

  const res = await query(
    `SELECT d.id AS doc_id, d.title AS doc_title, d.format, d.latest_body,
            d.latest_revision_number, d.updated_at,
            idoc.issue_id, idoc.key AS idoc_key,
            i.identifier AS issue_identifier, i.title AS issue_title,
            p.name AS project_name
     FROM documents d
     JOIN issue_documents idoc ON idoc.document_id = d.id
     JOIN issues i ON i.id = idoc.issue_id
     LEFT JOIN projects p ON p.id = i.project_id
     WHERE d.company_id = $1
     ORDER BY p.name NULLS LAST, i.identifier, idoc.key`,
    [company.id], "fetch-docs"
  );

  for (const doc of res.rows) {
    const revNum = doc.latest_revision_number || 1;
    const lookupKey = `${doc.issue_identifier}/${doc.idoc_key}`;
    const prevState = docState[lookupKey];

    const safeTitle = sanitizeName(doc.doc_title || doc.idoc_key);
    const safeIssue = sanitizeName(doc.issue_identifier);

    const isContinuationSummary = /continuation.?summary/i.test(doc.doc_title || "") || /continuation.?summary/i.test(doc.idoc_key || "");
    const flatKey = isContinuationSummary
      ? `${prefix}/documents/continuation-summaries/${safeIssue}_${safeTitle}.md`
      : `${prefix}/documents/${safeIssue}_${safeTitle}.md`;
    const body = doc.latest_body || "";
    const title = doc.doc_title || `${doc.idoc_key} document`;
    const header = `# ${title}\n\n`;
    const fullBody = body.startsWith("#") ? body : header + body;

    if (prevState && prevState.revisionNumber >= revNum) {
      newDocState[lookupKey] = prevState;
      stats.skipped++;
      continue;
    }

    try {
      await uploadText(s3, flatKey, fullBody);
      stats.uploaded++;

      if (doc.project_name) {
        const safeProject = sanitizeName(doc.project_name);
        const nestedKey = `${prefix}/projects/${safeProject}/issues/${safeIssue}/documents/${sanitizeName(doc.idoc_key)}.md`;
        await uploadText(s3, nestedKey, fullBody);
      }

      newDocState[lookupKey] = {
        revisionNumber: revNum, flatKey,
        uploadedAt: new Date().toISOString(),
        issueIdentifier: doc.issue_identifier,
        docKey: doc.idoc_key, docTitle: doc.doc_title,
      };
    } catch (err) {
      console.error(`  ✗ doc ${lookupKey}: ${err.message}`);
      newDocState[lookupKey] = prevState || { revisionNumber: revNum, error: err.message };
      stats.errors++;
    }
  }

  if (!manifest.companies[company.id]) manifest.companies[company.id] = {};
  manifest.companies[company.id].documents = newDocState;
  return res.rows.length;
}

async function syncCompanyIssues(s3, company, prefix, manifest, stats) {
  const companyManifest = manifest.companies[company.id] || {};
  const issueState = companyManifest.issues || {};
  const newIssueState = {};

  const issues = await query(
    `SELECT * FROM issues WHERE company_id = $1 ORDER BY created_at DESC NULLS LAST`,
    [company.id], "fetch-issues"
  );

  for (const issue of issues.rows) {
    const safeId = sanitizeName(issue.identifier);
    const stateKey = issue.identifier;
    const prevState = issueState[stateKey];
    const updatedAt = issue.updated_at ? new Date(issue.updated_at).getTime() : 0;

    const issueData = {
      id: issue.id, identifier: issue.identifier, title: issue.title,
      description: issue.description, status: issue.status, priority: issue.priority,
      created_at: issue.created_at, updated_at: issue.updated_at,
      completed_at: issue.completed_at, project_id: issue.project_id,
      goal_id: issue.goal_id, parent_id: issue.parent_id,
      assignee_agent_id: issue.assignee_agent_id,
    };

    if (prevState && prevState.updatedAt >= updatedAt) {
      newIssueState[stateKey] = prevState;
      stats.skipped++;
    } else {
      try {
        await uploadJSON(s3, `${prefix}/issues/${safeId}.json`, issueData);
        stats.uploaded++;
        newIssueState[stateKey] = { updatedAt, uploadedAt: new Date().toISOString() };
      } catch (err) {
        console.error(`  ✗ issue ${safeId}: ${err.message}`);
        newIssueState[stateKey] = prevState || { updatedAt, error: err.message };
        stats.errors++;
      }
    }

    try {
      const comments = await query(
        `SELECT * FROM issue_comments WHERE issue_id = $1 ORDER BY created_at ASC`,
        [issue.id], "fetch-comments"
      );
      if (comments.rows.length > 0) {
        const commentsData = comments.rows.map(c => ({
          id: c.id, body: c.body, author_agent_id: c.author_agent_id,
          author_user_id: c.author_user_id, created_at: c.created_at,
          updated_at: c.updated_at,
        }));

        const commentsKey = `${prefix}/issues/${safeId}.comments.json`;
        const prevCommentsState = issueState[`${stateKey}:comments`];
        const latestCommentAt = comments.rows[comments.rows.length - 1]?.created_at;
        const commentsUpdatedAt = latestCommentAt ? new Date(latestCommentAt).getTime() : 0;

        if (!prevCommentsState || prevCommentsState.updatedAt < commentsUpdatedAt) {
          await uploadJSON(s3, commentsKey, commentsData);
          stats.uploaded++;
        } else {
          stats.skipped++;
        }
        newIssueState[`${stateKey}:comments`] = { updatedAt: commentsUpdatedAt };
      }
    } catch (err) {
      console.error(`  ✗ comments for ${safeId}: ${err.message}`);
      stats.errors++;
    }
  }

  if (!manifest.companies[company.id]) manifest.companies[company.id] = {};
  manifest.companies[company.id].issues = newIssueState;
  return issues.rows.length;
}

async function syncCompanyProjects(s3, company, prefix) {
  const projects = await query(
    `SELECT * FROM projects WHERE company_id = $1 ORDER BY name`,
    [company.id], "fetch-projects"
  );

  for (const project of projects.rows) {
    const safeProject = sanitizeName(project.name);
    const projectData = {
      id: project.id, name: project.name, description: project.description,
      status: project.status, created_at: project.created_at,
      updated_at: project.updated_at,
    };
    await uploadJSON(s3, `${prefix}/projects/${safeProject}/_project.json`, projectData);
  }
  return projects.rows.length;
}

async function syncCompanyTableData(s3, company, prefix, tableName) {
  const rows = await exportTableData(company.id, tableName);
  if (!rows || rows.length === 0) return 0;

  const safeName = sanitizeName(tableName);
  await uploadJSON(s3, `${prefix}/${safeName}/${safeName}.json`, rows);
  return rows.length;
}

async function syncConfigFiles(s3, company, prefix) {
  let uploaded = 0;
  for (const file of CONFIG_FILES) {
    if (!existsSync(file.src)) continue;
    try {
      const content = await readFile(file.src);
      const key = `${prefix}/config/${file.name}`;
      await withRetry(() => s3.send(new PutObjectCommand({
        Bucket: S3_CONFIG.bucket, Key: key, Body: content,
        ContentType: getContentType(file.src),
      })), `config ${file.name}`);
      uploaded++;
    } catch (err) {
      console.error(`  ✗ config ${file.name}: ${err.message}`);
    }
  }
  return uploaded;
}

async function syncCompanyAssets(s3, company, prefix, manifest, stats) {
  const companyManifest = manifest.companies[company.id] || {};
  const assetState = companyManifest.assets || {};
  const newAssetState = {};

  const res = await query(
    `SELECT a.id, a.object_key, a.content_type, a.byte_size, a.original_filename, a.sha256, a.created_at
     FROM assets a
     WHERE a.company_id = $1
     ORDER BY a.created_at DESC`,
    [company.id], "fetch-assets"
  );

  let copied = 0;
  for (const asset of res.rows) {
    const stateKey = asset.id;
    const prevState = assetState[stateKey];
    const safeFilename = sanitizeName(asset.original_filename || basename(asset.object_key));
    const destKey = `${prefix}/designs/${safeFilename}`;

    if (prevState && prevState.sha256 === asset.sha256) {
      newAssetState[stateKey] = prevState;
      stats.skipped++;
      continue;
    }

    try {
      const sourceKey = `paperclip/${asset.object_key}`;
      await withRetry(() => s3.send(new CopyObjectCommand({
        Bucket: S3_CONFIG.bucket,
        CopySource: `${S3_CONFIG.bucket}/${sourceKey}`,
        Key: destKey,
        ContentType: asset.content_type,
      })), `copy asset ${safeFilename}`);
      copied++;
      stats.uploaded++;
      newAssetState[stateKey] = {
        sha256: asset.sha256, destKey,
        originalFilename: asset.original_filename,
        contentType: asset.content_type,
        byteSize: asset.byte_size,
        copiedAt: new Date().toISOString(),
      };
    } catch (err) {
      console.error(`  ✗ asset ${safeFilename}: ${err.message}`);
      newAssetState[stateKey] = prevState || { sha256: asset.sha256, error: err.message };
      stats.errors++;
    }
  }

  if (!manifest.companies[company.id]) manifest.companies[company.id] = {};
  manifest.companies[company.id].assets = newAssetState;
  return { total: res.rows.length, copied };
}

const COMPANY_MEDIA_DIRS = {
  "3bb7eebb-b212-48da-b623-1639962ee7a1": [
    { name: "screenshots", dir: resolve(PROJECT_DIR, "content", "video"), s3Prefix: "screenshots/" },
    { name: "videos", dir: resolve(PROJECT_DIR, "content", "video-scripts", "allpost-demo", "renders"), s3Prefix: "videos/" },
  ],
  "6428b595-fc89-4997-9d51-fd0973bbe44e": [
    { name: "brand-logos", dir: resolve(PROJECT_DIR, "content", "brand", "logos"), s3Prefix: "designs/" },
    { name: "brand-styles", dir: resolve(PROJECT_DIR, "content", "brand", "styles"), s3Prefix: "designs/" },
  ],
};

const MEDIA_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico",
  ".mp4", ".mov", ".avi", ".webm", ".mp3", ".wav", ".ogg",
  ".pdf", ".zip", ".tar", ".gz", ".tar.gz",
]);

function collectMediaFiles(dir, relativePath = "") {
  const entries = [];
  if (!existsSync(dir)) return entries;
  const items = readdirSync(dir);
  for (const item of items) {
    if (item === "node_modules" || item.startsWith(".")) continue;
    const fullPath = resolve(dir, item);
    const relPath = relativePath ? `${relativePath}/${item}` : item;
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      entries.push(...collectMediaFiles(fullPath, relPath));
    } else {
      const ext = extname(item).toLowerCase();
      if (MEDIA_EXTENSIONS.has(ext)) {
        entries.push({ fullPath, relPath, mtimeMs: stat.mtimeMs, size: stat.size });
      }
    }
  }
  return entries;
}

async function syncMediaFiles(s3, company, prefix, manifest, stats) {
  const companyManifest = manifest.companies[company.id] || {};
  const mediaState = companyManifest.mediaFiles || {};
  const newMediaState = {};
  let uploaded = 0;

  const mediaDirs = COMPANY_MEDIA_DIRS[company.id] || [];
  if (mediaDirs.length === 0) {
    if (!manifest.companies[company.id]) manifest.companies[company.id] = {};
    manifest.companies[company.id].mediaFiles = newMediaState;
    return uploaded;
  }

  for (const source of mediaDirs) {
    if (!existsSync(source.dir)) continue;
    const files = collectMediaFiles(source.dir);

    for (const file of files) {
      const trackKey = `${source.name}/${file.relPath}`;
      const prevState = mediaState[trackKey];
      const s3Key = `${prefix}/${source.s3Prefix}${file.relPath}`;

      if (prevState && prevState.size === file.size && prevState.mtimeMs === file.mtimeMs) {
        newMediaState[trackKey] = prevState;
        stats.skipped++;
        continue;
      }

      try {
        const body = await readFile(file.fullPath);
        const contentType = getContentType(file.fullPath);
        await withRetry(() => s3.send(new PutObjectCommand({
          Bucket: S3_CONFIG.bucket, Key: s3Key, Body: body, ContentType: contentType,
        })), `media ${file.relPath}`);
        uploaded++;
        stats.uploaded++;
        newMediaState[trackKey] = {
          size: file.size, mtimeMs: file.mtimeMs,
          uploadedAt: new Date().toISOString(),
        };
      } catch (err) {
        if (err.code === "EISDIR") continue;
        console.error(`  ✗ media ${file.relPath}: ${err.message}`);
        newMediaState[trackKey] = prevState || { error: err.message };
        stats.errors++;
      }
    }
  }

  if (!manifest.companies[company.id]) manifest.companies[company.id] = {};
  manifest.companies[company.id].mediaFiles = newMediaState;
  return uploaded;
}

async function writeFullSnapshot(s3, company, prefix, tempDir) {
  const timestamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);
  const tsPath = `${timestamp.slice(0, 4)}/${timestamp.slice(4, 6)}/${timestamp.slice(6, 8)}/${timestamp.slice(8, 12)}`;
  const snapshotPrefix = `${prefix}/exports/${tsPath}`;
  const latestPrefix = `${prefix}/exports/latest`;

  const companyData = await exportCompanyMetadata(company);
  await uploadJSON(s3, `${snapshotPrefix}/_company.json`, companyData);
  await uploadJSON(s3, `${latestPrefix}/_company.json`, companyData);

  for (const table of COMPANY_SCOPED_TABLES) {
    const rows = await exportTableData(company.id, table);
    if (rows && rows.length > 0) {
      const safeName = sanitizeName(table);
      await uploadJSON(s3, `${snapshotPrefix}/${safeName}.json`, rows);
      await uploadJSON(s3, `${latestPrefix}/${safeName}.json`, rows);
    }
  }

  console.log(`  ✓ Full snapshot: ${snapshotPrefix}`);
  return snapshotPrefix;
}

async function syncCompany(s3, company, manifest, doFullSnapshot) {
  const safeName = sanitizeName(company.name);
  const prefix = `${S3_ROOT_PREFIX}/${safeName}`;
  const stats = { uploaded: 0, skipped: 0, errors: 0, docs: 0, issues: 0, projects: 0 };

  console.log(`\n=== ${company.name} (${company.id}) ===`);

  const metadata = await exportCompanyMetadata(company);
  await uploadJSON(s3, `${prefix}/_company.json`, metadata);
  stats.uploaded++;

  stats.docs = await syncCompanyDocuments(s3, company, prefix, manifest, stats);
  console.log(`  Documents: ${stats.docs} total`);

  stats.issues = await syncCompanyIssues(s3, company, prefix, manifest, stats);
  console.log(`  Issues: ${stats.issues} total`);

  stats.projects = await syncCompanyProjects(s3, company, prefix);
  console.log(`  Projects: ${stats.projects}`);

  const tableTargets = ["goals", "agents", "routines", "labels", "approvals", "routine_triggers"];
  for (const table of tableTargets) {
    const count = await syncCompanyTableData(s3, company, prefix, table);
    if (count > 0) console.log(`  ${table}: ${count} rows`);
  }

  const configUploaded = await syncConfigFiles(s3, company, prefix);
  console.log(`  Config files: ${configUploaded} uploaded`);

  const assetResult = await syncCompanyAssets(s3, company, prefix, manifest, stats);
  console.log(`  Assets: ${assetResult.total} total, ${assetResult.copied} copied`);

  const mediaUploaded = await syncMediaFiles(s3, company, prefix, manifest, stats);
  if (mediaUploaded > 0) console.log(`  Media files: ${mediaUploaded} uploaded`);

  if (doFullSnapshot) {
    await writeFullSnapshot(s3, company, prefix);
  }

  console.log(`  Stats: ${stats.uploaded} uploaded, ${stats.skipped} skipped, ${stats.errors} errors`);
  return stats;
}

async function archiveOldPrefixes(s3) {
  const oldPrefixes = ["company-backups", "documents-backup", "documents", "project-backups", "content"];
  const archivePrefix = `${S3_ROOT_PREFIX}/_archive`;
  let archived = 0;

  for (const oldPrefix of oldPrefixes) {
    try {
      let continuationToken = undefined;
      let totalCopied = 0;

      do {
        const listRes = await withRetry(() => s3.send(new ListObjectsV2Command({
          Bucket: S3_CONFIG.bucket,
          Prefix: `${oldPrefix}/`,
          MaxKeys: 100,
          ContinuationToken: continuationToken,
        })), `list ${oldPrefix}`);

        if (!listRes.Contents || listRes.Contents.length === 0) break;

        for (const obj of listRes.Contents) {
          const newKey = `${archivePrefix}/${obj.Key}`;
          try {
            await withRetry(() => s3.send(new CopyObjectCommand({
              Bucket: S3_CONFIG.bucket,
              CopySource: `${S3_CONFIG.bucket}/${obj.Key}`,
              Key: newKey,
            })), `copy ${obj.Key}`);
            await withRetry(() => s3.send(new DeleteObjectCommand({
              Bucket: S3_CONFIG.bucket, Key: obj.Key,
            })), `delete ${obj.Key}`);
            totalCopied++;
          } catch (err) {
            console.error(`  ✗ archive ${obj.Key}: ${err.message}`);
          }
        }

        continuationToken = listRes.IsTruncated ? listRes.NextContinuationToken : undefined;
      } while (continuationToken);

      if (totalCopied > 0) {
        console.log(`  Archived ${totalCopied} objects from ${oldPrefix}/ → ${archivePrefix}/${oldPrefix}/`);
        archived += totalCopied;
      }
    } catch (err) {
      console.error(`  ✗ Failed to archive ${oldPrefix}: ${err.message}`);
    }
  }

  return archived;
}

async function main() {
  const args = process.argv.slice(2);
  const doArchive = args.includes("--archive");
  const forceFull = args.includes("--full");
  const skipLoadCheck = args.includes("--skip-load-check");

  console.log(`=== Comprehensive Backup — ${new Date().toISOString()} ===`);
  console.log(`S3: ${S3_CONFIG.endpoint} / ${S3_CONFIG.bucket}`);

  if (!skipLoadCheck && !checkLoad()) {
    console.log("Skipping due to high system load.");
    return { skipped: true, reason: "high_load" };
  }

  const s3 = new S3Client({
    region: S3_CONFIG.region,
    endpoint: S3_CONFIG.endpoint,
    forcePathStyle: S3_CONFIG.forcePathStyle,
  });

  const manifest = await getManifest(s3);
  const doFullSnapshot = forceFull || needsFullSnapshot(manifest);

  if (doFullSnapshot) console.log("Full snapshot enabled this cycle.");

  if (doArchive) {
    console.log("\n=== Archiving old S3 prefixes ===");
    const archived = await archiveOldPrefixes(s3);
    console.log(`Archived ${archived} objects total.`);
  }

  const companies = await query("SELECT * FROM companies ORDER BY name", [], "fetch-companies");
  console.log(`\nFound ${companies.rows.length} companies`);

  const totalStats = { uploaded: 0, skipped: 0, errors: 0 };
  for (const company of companies.rows) {
    const stats = await syncCompany(s3, company, manifest, doFullSnapshot);
    totalStats.uploaded += stats.uploaded;
    totalStats.skipped += stats.skipped;
    totalStats.errors += stats.errors;
  }

  if (doFullSnapshot) {
    manifest.lastFullSnapshot = new Date().toISOString();
  }

  await putManifest(s3, manifest);

  console.log(`\n=== Complete ===`);
  console.log(`Uploaded: ${totalStats.uploaded} | Skipped: ${totalStats.skipped} | Errors: ${totalStats.errors}`);
  console.log(`Companies: ${companies.rows.length} | Full snapshot: ${doFullSnapshot ? "yes" : "no"}`);

  return totalStats;
}

main().catch(async (err) => {
  console.error("Fatal:", err);
  await pool.end().catch(() => {});
  process.exit(1);
}).then(async () => {
  await pool.end().catch(() => {});
});
