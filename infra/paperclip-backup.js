import "dotenv/config";
import { Pool } from "pg";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  CopyObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { readFileSync, readdirSync, statSync, existsSync } from "fs";
import { readFile } from "fs/promises";
import { resolve, dirname, extname, basename } from "path";
import { fileURLToPath } from "url";
import { loadavg, cpus } from "os";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = resolve(__dirname, "..");

const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 2000;
const FULL_SNAPSHOT_INTERVAL_MINUTES = 60;
const BACKUP_INTERVAL_MINUTES =
  parseInt(process.env.BACKUP_INTERVAL_MINUTES, 10) || 3;
const ENABLED =
  (process.env.BACKUP_ENABLED || "true").toLowerCase() !== "false";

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
  { src: resolve(PROJECT_DIR, ".env.example"), name: ".env.example" },
  { src: resolve(__dirname, ".env.example"), name: "infra-env.example" },
  { src: resolve(__dirname, "docker-compose.yml"), name: "docker-compose.yml" },
  { src: resolve(__dirname, "document-sync-config.json"), name: "document-sync-config.json" },
  { src: resolve(__dirname, "s3-currency-config.md"), name: "s3-currency-config.md" },
  { src: resolve(__dirname, "ecosystem.config.cjs"), name: "ecosystem.config.cjs" },
];

const COMPANY_SCOPED_TABLES = [
  "activity_log", "agent_config_revisions", "agent_memberships", "agents",
  "approval_comments", "approvals", "assets", "budget_incidents",
  "company_logos", "company_secrets", "company_skills", "cost_events",
  "document_revisions", "documents", "finance_events", "goals",
  "issue_approvals", "issue_attachments", "issue_comments", "issue_documents",
  "issue_execution_decisions", "issue_labels", "issue_recovery_actions",
  "issue_relations", "issue_thread_interactions", "issue_work_products",
  "issues", "labels", "plugin_logs", "plugins", "project_goals",
  "project_memberships", "projects", "routine_runs", "routine_triggers",
  "routines", "secret_access_events",
];

const OLD_S3_PREFIXES = [
  "comprehensive-backups", "company-backups", "project-backups",
  "documents", "content",
];

const COMPANY_STATIC_SOURCES = {
  "3bb7eebb-b212-48da-b623-1639962ee7a1": {
    media: [
      { name: "screenshots", dir: resolve(PROJECT_DIR, "content", "video") },
      { name: "videos", dir: resolve(PROJECT_DIR, "content", "video-scripts", "allpost-demo", "renders") },
    ],
  },
  "6428b595-fc89-4997-9d51-fd0973bbe44e": {
    designs: [
      { name: "logos", dir: resolve(PROJECT_DIR, "content", "brand", "logos") },
      { name: "styles", dir: resolve(PROJECT_DIR, "content", "brand", "styles") },
      { name: "mockups", dir: resolve(PROJECT_DIR, "content", "mockups") },
    ],
    media: [],
  },
};

const MEDIA_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico",
  ".mp4", ".mov", ".avi", ".webm", ".mp3", ".wav", ".ogg",
  ".pdf", ".zip", ".tar", ".gz",
]);

function sanitizeName(name) {
  return name.replace(/[^a-zA-Z0-9_-]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");
}

function getContentType(filePath) {
  const ext = extname(filePath).toLowerCase();
  const types = {
    ".json": "application/json", ".md": "text/markdown",
    ".yml": "text/yaml", ".yaml": "text/yaml",
    ".js": "application/javascript", ".mjs": "application/javascript",
    ".cjs": "application/javascript", ".html": "text/html",
    ".css": "text/css", ".svg": "image/svg+xml",
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon",
    ".mp4": "video/mp4",
  };
  return types[ext] || "application/octet-stream";
}

function isRetryable(err) {
  const retryable = ["CredentialsProviderError", "RequestTimeout", "NetworkingError", "SlowDown", "ServiceUnavailable", "InternalError"];
  const dbCodes = ["58P01", "57P01", "57P03", "08006", "08003"];
  if (dbCodes.some((c) => err.code === c || err.message?.includes(c))) return true;
  return retryable.some((code) => err.name === code || err.code === code);
}

async function withRetry(fn, context = "operation") {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try { return await fn(); }
    catch (err) {
      if (attempt < MAX_RETRIES && isRetryable(err)) {
        console.log(`  ~ ${context} retry ${attempt + 1}: ${err.message}`);
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
      } else { throw err; }
    }
  }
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

async function s3UploadJSON(s3, key, data) {
  await withRetry(() => s3.send(new PutObjectCommand({
    Bucket: S3_CONFIG.bucket, Key: key,
    Body: JSON.stringify(data, null, 2), ContentType: "application/json",
  })), `upload ${key}`);
}

async function s3UploadText(s3, key, body, contentType = "text/markdown") {
  await withRetry(() => s3.send(new PutObjectCommand({
    Bucket: S3_CONFIG.bucket, Key: key, Body: body, ContentType: contentType,
  })), `upload ${key}`);
}

async function s3UploadFile(s3, key, filePath, contentType) {
  const body = await readFile(filePath);
  await withRetry(() => s3.send(new PutObjectCommand({
    Bucket: S3_CONFIG.bucket, Key: key, Body: body,
    ContentType: contentType || getContentType(filePath),
  })), `upload ${key}`);
}

async function s3GetJSON(s3, key) {
  try {
    const res = await withRetry(() => s3.send(new GetObjectCommand({
      Bucket: S3_CONFIG.bucket, Key: key,
    })), `get ${key}`);
    return JSON.parse(await res.Body.transformToString("utf-8"));
  } catch (err) {
    if (err.name === "NoSuchKey") return null;
    throw err;
  }
}

async function s3CopyObject(s3, sourceKey, destKey) {
  await withRetry(() => s3.send(new CopyObjectCommand({
    Bucket: S3_CONFIG.bucket,
    CopySource: `${S3_CONFIG.bucket}/${sourceKey}`,
    Key: destKey,
  })), `copy ${sourceKey} → ${destKey}`);
}

async function s3DeleteObject(s3, key) {
  await withRetry(() => s3.send(new DeleteObjectCommand({
    Bucket: S3_CONFIG.bucket, Key: key,
  })), `delete ${key}`);
}

async function s3ListPrefix(s3, prefix) {
  const allKeys = [];
  let continuationToken;
  do {
    const res = await withRetry(() => s3.send(new ListObjectsV2Command({
      Bucket: S3_CONFIG.bucket, Prefix: prefix, MaxKeys: 1000,
      ContinuationToken: continuationToken,
    })), `list ${prefix}`);
    if (res.Contents) allKeys.push(...res.Contents);
    continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (continuationToken);
  return allKeys;
}

async function dbQuery(text, params, context = "query") {
  return withRetry(() => pool.query(text, params), context);
}

async function dbTableHasColumn(table) {
  const cols = await dbQuery(
    `SELECT column_name FROM information_schema.columns WHERE table_name = $1 AND table_schema = 'public' ORDER BY ordinal_position`,
    [table], `cols-${table}`
  );
  return cols.rows.some((c) => c.column_name === "company_id");
}

async function getManifest(s3, companyId) {
  const key = `${sanitizeName(companyId)}/_manifest.json`;
  return (await s3GetJSON(s3, key)) || {
    version: 1, documents: {}, issues: {}, assets: {}, staticFiles: {}, lastFullSnapshot: null,
  };
}

async function putManifest(s3, companyId, manifest) {
  manifest.updatedAt = new Date().toISOString();
  await s3UploadJSON(s3, `${sanitizeName(companyId)}/_manifest.json`, manifest);
}

function needsFullSnapshot(manifest) {
  if (!manifest.lastFullSnapshot) return true;
  const elapsed = Date.now() - new Date(manifest.lastFullSnapshot).getTime();
  return elapsed >= FULL_SNAPSHOT_INTERVAL_MINUTES * 60 * 1000;
}

async function exportCompanyMetadata(company) {
  return {
    id: company.id, name: company.name, description: company.description || null,
    status: company.status, issue_prefix: company.issue_prefix,
    created_at: company.created_at, exported_at: new Date().toISOString(),
  };
}

async function syncConfigFiles(s3, company, stats) {
  const prefix = sanitizeName(company.name);
  for (const file of CONFIG_FILES) {
    if (!existsSync(file.src)) continue;
    try {
      await s3UploadFile(s3, `${prefix}/config/${file.name}`, file.src, getContentType(file.src));
      stats.uploaded++;
    } catch (err) {
      console.error(`  ✗ config ${file.name}: ${err.message}`);
      stats.errors++;
    }
  }
}

async function writeDbSnapshot(s3, company, prefix) {
  const now = new Date();
  const ts = now.toISOString().replace(/[-:T]/g, "").slice(0, 12);
  const tsPath = `${ts.slice(0, 4)}/${ts.slice(4, 6)}/${ts.slice(6, 8)}/${ts.slice(8, 12)}`;
  const snapPrefix = `${prefix}/database/${tsPath}`;
  const latestPrefix = `${prefix}/database/latest`;

  const metadata = await exportCompanyMetadata(company);
  await s3UploadJSON(s3, `${snapPrefix}/_company.json`, metadata);
  await s3UploadJSON(s3, `${latestPrefix}/_company.json`, metadata);

  let totalRows = 0;
  for (const table of COMPANY_SCOPED_TABLES) {
    try {
      const hasCompanyId = await dbTableHasColumn(table);
      if (!hasCompanyId) continue;
      const res = await dbQuery(
        `SELECT * FROM ${table} WHERE company_id = $1 ORDER BY created_at DESC NULLS LAST LIMIT 10000`,
        [company.id], `snapshot-${table}`
      );
      if (res.rows.length > 0) {
        await s3UploadJSON(s3, `${snapPrefix}/${table}.json`, res.rows);
        await s3UploadJSON(s3, `${latestPrefix}/${table}.json`, res.rows);
        totalRows += res.rows.length;
      }
    } catch (err) {
      console.error(`  ✗ snapshot ${table}: ${err.message}`);
    }
  }
  console.log(`  DB snapshot: ${totalRows} rows (${tsPath})`);
  return tsPath;
}

async function syncDocuments(s3, company, prefix, manifest, stats) {
  const docState = manifest.documents || {};
  const newDocState = {};

  const res = await dbQuery(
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

    if (prevState && prevState.revisionNumber >= revNum) {
      newDocState[lookupKey] = prevState;
      stats.skipped++;
      continue;
    }

    const safeTitle = sanitizeName(doc.doc_title || doc.idoc_key);
    const safeIssue = sanitizeName(doc.issue_identifier);
    const body = doc.latest_body || "";
    const title = doc.doc_title || `${doc.idoc_key} document`;
    const header = `# ${title}\n\n`;
    const fullBody = body.startsWith("#") ? body : header + body;

    // Flat view — all docs accessible without navigating issue folders
    const isContinuation = /continuation.?summary/i.test((doc.doc_title || "") + (doc.idoc_key || ""));
    const flatKey = isContinuation
      ? `${prefix}/documents/continuation-summaries/${safeIssue}_${safeTitle}.md`
      : `${prefix}/documents/${safeIssue}_${safeTitle}.md`;

    try {
      await s3UploadText(s3, flatKey, fullBody);
      stats.uploaded++;

      // Nested view — projects/{project}/issues/{issue}/documents/{doc}.md
      if (doc.project_name) {
        const safeProject = sanitizeName(doc.project_name);
        const safeDocKey = sanitizeName(doc.idoc_key);
        const nestedKey = `${prefix}/projects/${safeProject}/issues/${safeIssue}/documents/${safeDocKey}.md`;
        await s3UploadText(s3, nestedKey, fullBody);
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

  manifest.documents = newDocState;
  return res.rows.length;
}

async function syncIssues(s3, company, prefix, manifest, stats) {
  const issueState = manifest.issues || {};
  const newIssueState = {};

  const issues = await dbQuery(
    `SELECT i.id, i.identifier, i.title, i.description, i.status, i.priority,
            i.created_at, i.updated_at, i.completed_at,
            i.project_id, i.goal_id, i.parent_id,
            i.assignee_agent_id, i.assignee_user_id
     FROM issues i WHERE i.company_id = $1
     ORDER BY i.created_at DESC NULLS LAST`,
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
        await s3UploadJSON(s3, `${prefix}/issues/${safeId}.json`, issueData);
        stats.uploaded++;
        newIssueState[stateKey] = { updatedAt, uploadedAt: new Date().toISOString() };
      } catch (err) {
        console.error(`  ✗ issue ${safeId}: ${err.message}`);
        newIssueState[stateKey] = prevState || { updatedAt, error: err.message };
        stats.errors++;
      }
    }

    // Write into projects/ structure too
    try {
      const project = await dbQuery(
        `SELECT name FROM projects WHERE id = $1`, [issue.project_id], `proj-${safeId}`
      );
      if (project.rows.length > 0) {
        const safeProject = sanitizeName(project.rows[0].name);
        await s3UploadJSON(s3, `${prefix}/projects/${safeProject}/issues/${safeId}/issue.json`, issueData);
      }
    } catch (err) {
      // Project lookup failed, skip nested write — flat view exists already
    }

    // Comments
    try {
      const comments = await dbQuery(
        `SELECT * FROM issue_comments WHERE issue_id = $1 ORDER BY created_at ASC`,
        [issue.id], `comments-${safeId}`
      );
      if (comments.rows.length > 0) {
        const commentsKey = `${prefix}/issues/${safeId}.comments.json`;
        const commentsStateKey = `${stateKey}:comments`;
        const prevComments = issueState[commentsStateKey];
        const latestAt = comments.rows[comments.rows.length - 1]?.created_at;
        const commentsUpdatedAt = latestAt ? new Date(latestAt).getTime() : 0;

        if (!prevComments || prevComments.updatedAt < commentsUpdatedAt) {
          const commentsData = comments.rows.map((c) => ({
            id: c.id, body: c.body,
            author_agent_id: c.author_agent_id,
            author_user_id: c.author_user_id,
            created_at: c.created_at, updated_at: c.updated_at,
          }));
          await s3UploadJSON(s3, commentsKey, commentsData);
          stats.uploaded++;
        } else {
          stats.skipped++;
        }
        newIssueState[commentsStateKey] = { updatedAt: commentsUpdatedAt };
      }
    } catch (err) {
      console.error(`  ✗ comments for ${safeId}: ${err.message}`);
      stats.errors++;
    }
  }

  manifest.issues = newIssueState;
  return issues.rows.length;
}

async function syncProjects(s3, company, prefix) {
  const projects = await dbQuery(
    `SELECT * FROM projects WHERE company_id = $1 ORDER BY name`,
    [company.id], "fetch-projects"
  );
  for (const project of projects.rows) {
    const safeProject = sanitizeName(project.name);
    await s3UploadJSON(s3, `${prefix}/projects/${safeProject}/_project.json`, {
      id: project.id, name: project.name, description: project.description,
      status: project.status, created_at: project.created_at, updated_at: project.updated_at,
    });
  }
  return projects.rows.length;
}

async function syncAssets(s3, company, prefix, manifest, stats) {
  const assetState = manifest.assets || {};
  const newAssetState = {};

  const res = await dbQuery(
    `SELECT id, object_key, content_type, byte_size, original_filename, sha256, created_at
     FROM assets WHERE company_id = $1 ORDER BY created_at DESC`,
    [company.id], "fetch-assets"
  );

  let copied = 0;
  for (const asset of res.rows) {
    const stateKey = asset.id;
    const prevState = assetState[stateKey];
    if (prevState && prevState.sha256 === asset.sha256) {
      newAssetState[stateKey] = prevState;
      stats.skipped++;
      continue;
    }

    const safeFilename = sanitizeName(
      asset.original_filename || basename(asset.object_key || "") || asset.id
    );
    const destKey = `${prefix}/designs/${safeFilename}`;

    try {
      const sourceKey = `paperclip/${asset.object_key}`;
      await s3CopyObject(s3, sourceKey, destKey);
      copied++;
      stats.uploaded++;
      newAssetState[stateKey] = {
        sha256: asset.sha256, destKey,
        originalFilename: asset.original_filename,
        contentType: asset.content_type, byteSize: asset.byte_size,
        copiedAt: new Date().toISOString(),
      };
    } catch (err) {
      console.error(`  ✗ asset ${safeFilename}: ${err.message}`);
      newAssetState[stateKey] = prevState || { sha256: asset.sha256, error: err.message };
      stats.errors++;
    }
  }

  manifest.assets = newAssetState;
  return { total: res.rows.length, copied };
}

function collectFiles(dir, relativePath = "") {
  const entries = [];
  if (!existsSync(dir)) return entries;
  const items = readdirSync(dir);
  for (const item of items) {
    if (item === "node_modules" || item.startsWith(".")) continue;
    const fullPath = resolve(dir, item);
    const relPath = relativePath ? `${relativePath}/${item}` : item;
    let stat;
    try { stat = statSync(fullPath); } catch { continue; }
    if (stat.isDirectory()) {
      entries.push(...collectFiles(fullPath, relPath));
    } else {
      entries.push({ fullPath, relPath, mtimeMs: stat.mtimeMs, size: stat.size });
    }
  }
  return entries;
}

async function syncStaticFiles(s3, company, prefix, manifest, stats) {
  const config = COMPANY_STATIC_SOURCES[company.id];
  if (!config) return 0;

  const fileState = manifest.staticFiles || {};
  const newFileState = {};
  let uploaded = 0;

  // designs/
  if (config.designs) {
    for (const source of config.designs) {
      if (!existsSync(source.dir)) continue;
      const files = collectFiles(source.dir);
      for (const file of files) {
        const trackKey = `designs/${source.name}/${file.relPath}`;
        const prevState = fileState[trackKey];
        const s3Key = `${prefix}/designs/${file.relPath}`;
        if (prevState && prevState.size === file.size && prevState.mtimeMs === file.mtimeMs) {
          newFileState[trackKey] = prevState;
          stats.skipped++;
          continue;
        }
        try {
          await s3UploadFile(s3, s3Key, file.fullPath, getContentType(file.fullPath));
          uploaded++;
          stats.uploaded++;
          newFileState[trackKey] = { size: file.size, mtimeMs: file.mtimeMs, uploadedAt: new Date().toISOString() };
        } catch (err) {
          if (err.code === "EISDIR") continue;
          console.error(`  ✗ static ${file.relPath}: ${err.message}`);
          newFileState[trackKey] = prevState || { error: err.message };
          stats.errors++;
        }
      }
    }
  }

  // media/
  if (config.media) {
    for (const source of config.media) {
      if (!existsSync(source.dir)) continue;
      const files = collectFiles(source.dir);
      const subDir = source.name === "videos" ? "videos" : "screenshots";
      for (const file of files) {
        if (!MEDIA_EXTENSIONS.has(extname(file.fullPath).toLowerCase())) continue;
        const trackKey = `media/${source.name}/${file.relPath}`;
        const prevState = fileState[trackKey];
        const s3Key = `${prefix}/media/${subDir}/${file.relPath}`;
        if (prevState && prevState.size === file.size && prevState.mtimeMs === file.mtimeMs) {
          newFileState[trackKey] = prevState;
          stats.skipped++;
          continue;
        }
        try {
          await s3UploadFile(s3, s3Key, file.fullPath, getContentType(file.fullPath));
          uploaded++;
          stats.uploaded++;
          newFileState[trackKey] = { size: file.size, mtimeMs: file.mtimeMs, uploadedAt: new Date().toISOString() };
        } catch (err) {
          if (err.code === "EISDIR") continue;
          console.error(`  ✗ media ${file.relPath}: ${err.message}`);
          newFileState[trackKey] = prevState || { error: err.message };
          stats.errors++;
        }
      }
    }
  }

  manifest.staticFiles = newFileState;
  return uploaded;
}

async function archiveOldPrefixes(s3) {
  const archiveRoot = "_archive";
  let totalArchived = 0;
  console.log("\n── Archiving old S3 prefixes ──");
  for (const oldPrefix of OLD_S3_PREFIXES) {
    try {
      const objects = await s3ListPrefix(s3, `${oldPrefix}/`);
      if (objects.length === 0) {
        console.log(`  ${oldPrefix}/ — empty, skipping`);
        continue;
      }
      let moved = 0;
      for (const obj of objects) {
        if (obj.Key.endsWith("/")) continue;
        const newKey = `${archiveRoot}/${obj.Key}`;
        try {
          await s3CopyObject(s3, obj.Key, newKey);
          await s3DeleteObject(s3, obj.Key);
          moved++;
        } catch (err) {
          console.error(`  ✗ archive ${obj.Key}: ${err.message}`);
        }
      }
      console.log(`  ${oldPrefix}/ → ${archiveRoot}/${oldPrefix}/ (${moved} objects)`);
      totalArchived += moved;
    } catch (err) {
      console.error(`  ✗ Failed to list ${oldPrefix}: ${err.message}`);
    }
  }
  console.log(`  Total archived: ${totalArchived} objects`);
  return totalArchived;
}

async function writeCompanyReadme(s3, company, prefix) {
  const body = [
    `# ${company.name} — S3 Backup`,
    "",
    `- **Company ID**: \`${company.id}\``,
    `- **Status**: ${company.status}`,
    `- **Created**: ${company.created_at}`,
    `- **Last synced**: ${new Date().toISOString()}`,
    "",
    "## Folder Structure",
    "",
    "| Path | Description |",
    "|------|-------------|",
    "| `_company.json` | Company metadata |",
    "| `_manifest.json` | Sync state manifest |",
    "| `_README.md` | This file |",
    "| `config/` | Configuration files (docker-compose, ecosystem, env examples) |",
    "| `documents/` | All documents — flat view, accessible without navigating issue folders |",
    "| `documents/continuation-summaries/` | Per-issue continuation summaries |",
    "| `issues/` | Individual issue JSON files + separated comment JSON files |",
    "| `projects/` | Nestable structure: `projects/{project}/issues/{issue}/documents/{doc}.md` |",
    "| `designs/` | Static design assets (logos, styles, mockups) |",
    "| `media/` | Media files (screenshots, videos) |",
    "| `database/` | Full DB snapshots — timestamped (`YYYY/MM/DD/HHMM`) + `latest/` copy |",
    "",
    `_Auto-generated by paperclip-backup.js — ${new Date().toISOString()}_`,
  ].join("\n");

  await s3UploadText(s3, `${prefix}/_README.md`, body);
}

async function syncCompany(s3, company, forceFullSnapshot) {
  const safeName = sanitizeName(company.name);
  const prefix = safeName;
  const stats = { uploaded: 0, skipped: 0, errors: 0 };

  console.log(`\n=== ${company.name} (${safeName}) ===`);

  const metadata = await exportCompanyMetadata(company);
  await s3UploadJSON(s3, `${prefix}/_company.json`, metadata);
  stats.uploaded++;
  console.log("  ✓ _company.json");

  const manifest = await getManifest(s3, company.id);
  const doFullSnapshot = forceFullSnapshot || needsFullSnapshot(manifest);

  await syncConfigFiles(s3, company, stats);
  console.log("  Config: done");

  const docCount = await syncDocuments(s3, company, prefix, manifest, stats);
  console.log(`  Documents: ${docCount} total`);

  const issueCount = await syncIssues(s3, company, prefix, manifest, stats);
  console.log(`  Issues: ${issueCount} total`);

  const projectCount = await syncProjects(s3, company, prefix);
  console.log(`  Projects: ${projectCount}`);

  const assetResult = await syncAssets(s3, company, prefix, manifest, stats);
  if (assetResult.total > 0) {
    console.log(`  Assets: ${assetResult.total} total, ${assetResult.copied} copied`);
  }

  const staticUploaded = await syncStaticFiles(s3, company, prefix, manifest, stats);
  if (staticUploaded > 0) console.log(`  Static files: ${staticUploaded} uploaded`);

  if (doFullSnapshot) {
    await writeDbSnapshot(s3, company, prefix);
    manifest.lastFullSnapshot = new Date().toISOString();
  }

  await writeCompanyReadme(s3, company, prefix);
  await putManifest(s3, company.id, manifest);

  console.log(`  Stats: ${stats.uploaded} up, ${stats.skipped} skip, ${stats.errors} err`);
  return stats;
}

async function main() {
  const args = process.argv.slice(2);
  const doFresh = args.includes("--fresh");
  const doArchive = doFresh || args.includes("--archive-existing");
  const forceFull = doFresh || args.includes("--full");
  const skipLoadCheck = args.includes("--skip-load-check") || doFresh;
  const runOnce = doFresh || args.includes("--once");

  if (!ENABLED && !runOnce) {
    console.log("Backup disabled (BACKUP_ENABLED=false).");
    return;
  }

  const effectiveInterval = doFresh ? 1 : BACKUP_INTERVAL_MINUTES;

  console.log(`=== Paperclip Backup — ${new Date().toISOString()} ===`);
  console.log(`S3: ${S3_CONFIG.endpoint} / ${S3_CONFIG.bucket}`);
  console.log(`Mode: ${doFresh ? "FRESH (archive + full sync)" : runOnce ? "once" : "continuous"}`);
  console.log(`Interval: ${effectiveInterval} min | Full snapshot: every ${FULL_SNAPSHOT_INTERVAL_MINUTES} min`);

  if (!skipLoadCheck && !checkLoad()) {
    console.log("Skipping due to high system load.");
    if (!runOnce) setTimeout(main, effectiveInterval * 60 * 1000);
    return;
  }

  const s3 = new S3Client({
    region: S3_CONFIG.region,
    endpoint: S3_CONFIG.endpoint,
    forcePathStyle: S3_CONFIG.forcePathStyle,
  });

  if (doArchive) {
    console.log("\n── Phase 1: Archiving old S3 data ──");
    const archived = await archiveOldPrefixes(s3);
    console.log(`Archived: ${archived} objects moved to _archive/`);
    if (doFresh) {
      console.log("\n✓ Archive complete. Old data moved to _archive/ for review.");
      console.log("  Delete the _archive/ folder after verifying the fresh backup below.");
    }
  }

  console.log(`\n── Phase ${doFresh ? "2" : "1"}: Syncing companies ──`);
  const companies = await dbQuery("SELECT * FROM companies ORDER BY name", [], "fetch-companies");
  console.log(`Found ${companies.rows.length} companies`);

  const totalStats = { uploaded: 0, skipped: 0, errors: 0 };
  for (const company of companies.rows) {
    const stats = await syncCompany(s3, company, forceFull);
    totalStats.uploaded += stats.uploaded;
    totalStats.skipped += stats.skipped;
    totalStats.errors += stats.errors;
  }

  console.log(`\n=== Complete ===`);
  console.log(`Uploaded: ${totalStats.uploaded} | Skipped: ${totalStats.skipped} | Errors: ${totalStats.errors}`);
  console.log(`Companies: ${companies.rows.length}`);

  if (!runOnce) {
    console.log(`Next run in ${effectiveInterval} minutes...`);
    setTimeout(main, effectiveInterval * 60 * 1000);
  } else {
    await pool.end().catch(() => {});
  }
}

main().catch(async (err) => {
  console.error("Fatal:", err);
  await pool.end().catch(() => {});
  process.exit(1);
});
