import "dotenv/config";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { readFileSync, readdirSync, statSync } from "fs";
import { resolve, extname } from "path";
import { fileURLToPath } from "url";

const __dirname = resolve(fileURLToPath(import.meta.url), "..");

const s3Client = new S3Client({
  region: process.env.S3_REGION || "garage",
  endpoint: process.env.S3_ENDPOINT || "http://192.168.1.92:3900",
  forcePathStyle: true,
});

const BUCKET = process.env.S3_BUCKET || "paperclip";
const PREFIX = "content/video/";
const VIDEO_DIR = resolve(__dirname, "..", "content", "video");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".md": "text/markdown",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript",
};

function getMimeType(filePath) {
  const ext = extname(filePath).toLowerCase();
  return MIME_TYPES[ext] || "application/octet-stream";
}

function collectFiles(dir) {
  const entries = [];
  for (const item of readdirSync(dir)) {
    const fullPath = resolve(dir, item);
    const stat = statSync(fullPath);
    if (stat.isFile()) {
      entries.push({ fullPath, name: item });
    }
  }
  return entries;
}

async function uploadFile(filePath, key) {
  const body = readFileSync(filePath);
  const contentType = getMimeType(filePath);
  const cmd = new PutObjectCommand({
    Bucket: BUCKET,
    Key: key,
    Body: body,
    ContentType: contentType,
    CacheControl: "public, max-age=3600",
    ACL: "public-read",
  });
  await s3Client.send(cmd);
  console.log(`  ✓ ${key} (${contentType})`);
}

async function main() {
  console.log(`Uploading video assets to s3://${BUCKET}/${PREFIX}`);
  console.log(`Source: ${VIDEO_DIR}\n`);

  const files = collectFiles(VIDEO_DIR);
  console.log(`Found ${files.length} files\n`);

  for (const file of files) {
    const key = `${PREFIX}${file.name}`;
    await uploadFile(file.fullPath, key);
  }

  const embedUrl = `${process.env.S3_ENDPOINT || "http://192.168.1.92:3900"}/${BUCKET}/${PREFIX}allpost-demo.html`;
  console.log(`\n=== Done ===`);
  console.log(`Embed URL: ${embedUrl}`);
}

main().catch((err) => {
  console.error("Upload failed:", err);
  process.exit(1);
});
