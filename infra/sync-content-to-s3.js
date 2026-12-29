/**
 * @deprecated — Use paperclip-backup.js instead.
 *
 * This script has been superseded by infra/paperclip-backup.js which provides
 * comprehensive backup including documents, issues, assets, media, config files,
 * and DB snapshots — all organized per company.
 *
 * This file is kept for reference. To migrate: run paperclip-backup.js --fresh.
 */
import "dotenv/config";
import { Pool } from "pg";
import { S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { readFileSync, readdirSync, statSync, existsSync } from "fs";
import { readFile } from "fs/promises";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 2000;
const PAGE_SIZE = 100;

async function withRetry(fn, context = "operation") {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt < MAX_RETRIES && isRetryable(err)) {
        console.log(`  ~ ${context} failed (attempt ${attempt + 1}/${MAX_RETRIES + 1}), retrying: ${err.message}`);
        if (err.message?.includes("shared memory") || err.code === "58P01" || err.code === "57P01") {
          console.log("  ~ DB connection lost, waiting for server recovery...");
          await new Promise(r => setTimeout(r, 15000));
        } else {
          await new Promise(r => setTimeout(r, RETRY_DELAY_MS));
        }
      } else {
        throw err;
      }
    }
  }
}

function isRetryable(err) {
  const retryableCodes = [
    "CredentialsProviderError",
    "RequestTimeout",
    "NetworkingError",
    "SlowDown",
    "ServiceUnavailable",
    "InternalError",
  ];
  const dbRetryCodes = ["58P01", "57P01", "57P03", "08006", "08003"];
  if (dbRetryCodes.some(c => err.code === c || err.message?.includes(c))) return true;
  if (err.message?.includes("shared memory") || err.message?.includes("no route to host")) return true;
  return retryableCodes.some(code => err.name === code || err.code === code || err.message?.includes(code));
}

const __dirname = dirname(fileURLToPath(import.meta.url));

const POOL_CONFIG = {
  host: process.env.PGHOST || "localhost",
  port: parseInt(process.env.PGPORT || "54329", 10),
  user: process.env.PGUSER || "postgres",
  database: process.env.PGDATABASE || "paperclip",
  password: process.env.PGPASSWORD,
  max: 2,
  connectionTimeoutMillis: 10000,
  idleTimeoutMillis: 300000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
};

const pool = new Pool(POOL_CONFIG);

pool.on("error", (err) => {
  console.error(`  ~ PG pool error: ${err.message}`);
});

pool.on("connect", (client) => {
  client.query("SET statement_timeout = '30000'").catch(() => {});
  client.query("SET idle_in_transaction_session_timeout = '60000'").catch(() => {});
});

async function poolQuery(text, params) {
  return pool.query(text, params);
}

async function poolQueryWithRetry(text, params, context = "query") {
  let lastError;
  for (let attempt = 0; attempt <= MAX_RETRIES + 1; attempt++) {
    try {
      return await poolQuery(text, params);
    } catch (err) {
      lastError = err;
      const isDbLost = err.code === "58P01" || err.code === "57P01" || err.code === "57P03"
        || err.code === "08006" || err.code === "08003"
        || err.message?.includes("shared memory") || err.message?.includes("no route to host");
      if (attempt < MAX_RETRIES + 1 && isDbLost) {
        console.log(`  ~ DB ${context} failed (attempt ${attempt + 1}), waiting 15s for PG recovery: ${err.message}`);
        await new Promise(r => setTimeout(r, 15000));
      } else if (attempt < MAX_RETRIES + 1) {
        console.log(`  ~ ${context} failed (attempt ${attempt + 1}), retrying: ${err.message}`);
        await new Promise(r => setTimeout(r, RETRY_DELAY_MS));
      }
    }
  }
  throw lastError;
}

const S3_CONFIG = {
  bucket: process.env.S3_BUCKET || "paperclip",
  region: process.env.S3_REGION || "garage",
  endpoint: process.env.S3_ENDPOINT || "http://192.168.1.92:3900",
  forcePathStyle: process.env.S3_FORCE_PATH_STYLE === "true" || true,
};

const DOC_MANIFEST_KEY = "_sync-manifest.json";
const STATIC_DIRS = [
  { name: "brand", dir: resolve(__dirname, "..", "content", "brand"), s3Prefix: "content/brand/" },
  { name: "lead-magnets", dir: resolve(__dirname, "..", "content", "lead-magnets"), s3Prefix: "content/lead-magnets/" },
  { name: "shared", dir: resolve(__dirname, "..", "content", "shared"), s3Prefix: "content/shared/" },
  { name: "mockups", dir: resolve(__dirname, "..", "content", "mockups"), s3Prefix: "mockups/" },
];

function loadConfig() {
  const configPath = resolve(__dirname, "document-sync-config.json");
  if (!existsSync(configPath)) {
    return { rootPrefix: "documents/", mappings: {}, defaultMappings: {}, fallbackPattern: "{issueIdentifier}/{docKey}" };
  }
  return JSON.parse(readFileSync(configPath, "utf-8"));
}

function resolveFriendlyPath(issueIdentifier, docKey, config) {
  const exactKey = `${issueIdentifier}/${docKey}`;
  if (config.mappings[exactKey]) return config.mappings[exactKey];
  for (const [pattern, template] of Object.entries(config.defaultMappings)) {
    const parts = pattern.split("/");
    if (parts.length !== 2) continue;
    const [issuePat, keyPat] = parts;
    if (issuePat === "*" || issuePat === issueIdentifier) {
      if (keyPat.endsWith("*")) {
        const prefix = keyPat.slice(0, -1);
        if (docKey.startsWith(prefix))
          return template.replace("{issueIdentifier}", issueIdentifier).replace("{docKey}", docKey);
      } else if (keyPat === docKey) {
        return template.replace("{issueIdentifier}", issueIdentifier).replace("{docKey}", docKey);
      }
    }
  }
  return config.fallbackPattern.replace("{issueIdentifier}", issueIdentifier).replace("{docKey}", docKey);
}

function buildDocumentBody(doc) {
  const body = doc.latest_body || "";
  const title = doc.doc_title || `${doc.doc_key} document`;
  const header = `# ${title}\n\n`;
  return body.startsWith("#") ? body : header + body;
}

async function getManifest(s3Client) {
  try {
    const cmd = new GetObjectCommand({ Bucket: S3_CONFIG.bucket, Key: DOC_MANIFEST_KEY });
    const response = await withRetry(() => s3Client.send(cmd), "getManifest");
    const body = await response.Body.transformToString("utf-8");
    return JSON.parse(body);
  } catch (err) {
    if (err.name === "NoSuchKey") {
      return { version: 1, documents: {}, staticFiles: {} };
    }
    throw err;
  }
}

async function putManifest(s3Client, manifest) {
  manifest.updatedAt = new Date().toISOString();
  const cmd = new PutObjectCommand({
    Bucket: S3_CONFIG.bucket,
    Key: DOC_MANIFEST_KEY,
    Body: JSON.stringify(manifest, null, 2),
    ContentType: "application/json",
  });
  await withRetry(() => s3Client.send(cmd), "putManifest");
}

async function uploadToS3(s3Client, key, body, contentType) {
  await withRetry(() => s3Client.send(new PutObjectCommand({
    Bucket: S3_CONFIG.bucket,
    Key: key,
    Body: body,
    ContentType: contentType || "text/markdown",
  })), `upload ${key}`);
}

async function healthCheck() {
  const client = await pool.connect();
  try {
    await client.query("SELECT 1 AS ok");
    console.log("  ~ DB health check passed");
  } finally {
    client.release();
  }
}

async function syncDocuments(s3Client, config, manifest) {
  console.log("\n=== Syncing DB documents ===");

  await healthCheck();

  const manifestKey = `${config.rootPrefix}_sync-manifest.json`;
  const tracked = manifest.documents || {};
  let uploaded = 0, skipped = 0, errors = 0;
  const newManifestDocs = {};
  let offset = 0;
  let totalFetched = 0;

  while (true) {
    const res = await poolQueryWithRetry(
      `SELECT d.id AS doc_id, d.company_id, d.title AS doc_title, d.format,
              d.latest_body, d.latest_revision_number, d.updated_at,
              idoc.issue_id, idoc.key AS doc_key,
              i.identifier AS issue_identifier, i.title AS issue_title
       FROM documents d
       JOIN issue_documents idoc ON idoc.document_id = d.id
       JOIN issues i ON i.id = idoc.issue_id
       ORDER BY d.company_id, i.identifier, idoc.key
       LIMIT $1 OFFSET $2`,
      [PAGE_SIZE, offset],
      "fetch docs page"
    );
    const docs = res.rows;
    if (docs.length === 0) break;

    totalFetched += docs.length;
    console.log(`  Fetched ${docs.length} docs (offset ${offset})...`);

    for (const doc of docs) {
      const docLookupKey = `${doc.issue_identifier}/${doc.doc_key}`;
      const revNum = doc.latest_revision_number || 1;
      const prevState = tracked[docLookupKey];

      if (prevState && prevState.revisionNumber >= revNum) {
        newManifestDocs[docLookupKey] = prevState;
        skipped++;
        continue;
      }

      const friendlyPath = resolveFriendlyPath(doc.issue_identifier, doc.doc_key, config);
      const s3Key = `${config.rootPrefix}${friendlyPath}/r${revNum}.md`;

      try {
        await uploadToS3(s3Client, s3Key, buildDocumentBody(doc));
        console.log(`  \u2713 ${friendlyPath}/r${revNum}.md`);
        newManifestDocs[docLookupKey] = {
          revisionNumber: revNum, friendlyPath, s3Key,
          uploadedAt: new Date().toISOString(),
          issueIdentifier: doc.issue_identifier,
          docKey: doc.doc_key, docTitle: doc.doc_title,
        };
        uploaded++;
      } catch (err) {
        console.error(`  \u2717 ${friendlyPath}/r${revNum}.md: ${err.message}`);
        newManifestDocs[docLookupKey] = prevState || { revisionNumber: revNum, friendlyPath, s3Key, error: err.message };
        errors++;
      }
    }

    if (docs.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  manifest.documents = newManifestDocs;
  console.log(`Documents: ${uploaded} uploaded, ${skipped} up-to-date, ${errors} errors (${totalFetched} total).`);
  return { uploaded, skipped, errors };
}

function collectStaticFiles(dir, relativePath = "") {
  const entries = [];
  const items = readdirSync(dir);
  for (const item of items) {
    const fullPath = resolve(dir, item);
    const relPath = relativePath ? `${relativePath}/${item}` : item;
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      entries.push(...collectStaticFiles(fullPath, relPath));
    } else if (!item.startsWith("_")) {
      entries.push({ fullPath, relPath, mtimeMs: stat.mtimeMs, size: stat.size });
    }
  }
  return entries;
}

function getContentType(filePath) {
  if (filePath.endsWith(".html") || filePath.endsWith(".htm")) return "text/html; charset=utf-8";
  if (filePath.endsWith(".svg")) return "image/svg+xml";
  if (filePath.endsWith(".css")) return "text/css; charset=utf-8";
  if (filePath.endsWith(".js")) return "application/javascript; charset=utf-8";
  if (filePath.endsWith(".md")) return "text/markdown";
  if (filePath.endsWith(".json")) return "application/json";
  if (filePath.endsWith(".png")) return "image/png";
  if (filePath.endsWith(".jpg") || filePath.endsWith(".jpeg")) return "image/jpeg";
  if (filePath.endsWith(".ico")) return "image/x-icon";
  return "application/octet-stream";
}

async function syncStaticFiles(s3Client, config, manifest) {
  console.log("\n=== Syncing static content files ===");
  const tracked = manifest.staticFiles || {};
  let uploaded = 0, skipped = 0, errors = 0;
  const newTracked = {};

  const rootPrefix = config.rootPrefix;

  for (const source of STATIC_DIRS) {
    if (!existsSync(source.dir)) {
      console.log(`  ~ ${source.name}: directory not found, skipping`);
      continue;
    }
    const files = collectStaticFiles(source.dir);
    console.log(`  ${source.name}: ${files.length} files`);

    for (const file of files) {
      const trackKey = `${source.name}/${file.relPath}`;
      const prevState = tracked[trackKey];
      const s3Key = `${rootPrefix}${source.s3Prefix}${file.relPath}`;
      const contentType = getContentType(file.fullPath);

      if (prevState && prevState.size === file.size) {
        newTracked[trackKey] = prevState;
        skipped++;
        continue;
      }

      try {
        const body = await readFile(file.fullPath);
        await uploadToS3(s3Client, s3Key, body, contentType);
        console.log(`  \u2713 ${s3Key}`);
        newTracked[trackKey] = {
          sourceDir: source.name, path: file.relPath,
          size: file.size, contentType,
          uploadedAt: new Date().toISOString(),
        };
        uploaded++;
      } catch (err) {
        console.error(`  \u2717 ${s3Key}: ${err.message}`);
        newTracked[trackKey] = prevState || { sourceDir: source.name, path: file.relPath, error: err.message };
        errors++;
      }
    }
  }

  manifest.staticFiles = newTracked;
  console.log(`Static files: ${uploaded} uploaded, ${skipped} up-to-date, ${errors} errors.`);
  return { uploaded, skipped, errors };
}

async function main() {
  const { region, endpoint, forcePathStyle, bucket } = S3_CONFIG;
  console.log(`S3 endpoint: ${endpoint}, bucket: ${bucket}`);
  const s3Client = new S3Client({ region, endpoint, forcePathStyle });

  const config = loadConfig();
  const manifest = await getManifest(s3Client);

  let docResult = { uploaded: 0, skipped: 0, errors: 0 };
  try {
    docResult = await syncDocuments(s3Client, config, manifest);
  } catch (err) {
    console.error(`  ~ DB sync unavailable: ${err.message}`);
  }
  const staticResult = await syncStaticFiles(s3Client, config, manifest);

  console.log("\nUpdating sync manifest on S3...");
  await putManifest(s3Client, manifest);
  console.log(`  \u2713 ${DOC_MANIFEST_KEY}`);

  const totalUploaded = docResult.uploaded + staticResult.uploaded;
  const totalSkipped = docResult.skipped + staticResult.skipped;
  const totalErrors = docResult.errors + staticResult.errors;
  console.log(`\n=== Sync complete ===`);
  console.log(`Uploaded: ${totalUploaded} | Skipped: ${totalSkipped} | Errors: ${totalErrors}`);
  return { uploaded: totalUploaded, skipped: totalSkipped, errors: totalErrors };
}

main().catch(async (err) => {
  console.error("Fatal:", err);
  await pool.end().catch(() => {});
  process.exit(1);
});
