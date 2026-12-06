import "dotenv/config";
import { Pool } from "pg";
import { writeFileSync, mkdirSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));

const POOL_CONFIG = {
  host: process.env.PGHOST || "localhost",
  port: parseInt(process.env.PGPORT || "54329", 10),
  user: process.env.PGUSER || "paperclip",
  database: process.env.PGDATABASE || "paperclip",
  password: process.env.PGPASSWORD || "",
  max: 2,
  connectionTimeoutMillis: 10000,
};

const pool = new Pool(POOL_CONFIG);

const COMPANY_SCOPED_TABLES = [
  "agents", "approvals", "goals", "issues", "projects", "routines",
  "company_secrets", "labels", "documents", "issue_comments",
  "issue_attachments", "activity_log", "budget_incidents",
  "cost_events", "finance_events", "plugins", "plugin_logs",
  "secret_access_events",
];

async function exportCompanyData(company, outputDir) {
  const companyDir = resolve(outputDir, company.name.replace(/[^a-zA-Z0-9_-]/g, "_"));
  mkdirSync(companyDir, { recursive: true });

  const info = {
    id: company.id,
    name: company.name,
    description: company.description,
    status: company.status,
    issue_prefix: company.issue_prefix,
    created_at: company.created_at,
    exported_at: new Date().toISOString(),
  };
  writeFileSync(resolve(companyDir, "_company.json"), JSON.stringify(info, null, 2));

  let totalRows = 0;
  for (const table of COMPANY_SCOPED_TABLES) {
    try {
      const columns = await pool.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_name = $1 AND table_schema = 'public'
         ORDER BY ordinal_position`,
        [table]
      );
      const hasCompanyId = columns.rows.some(c => c.column_name === "company_id");
      if (!hasCompanyId) continue;

      const res = await pool.query(
        `SELECT * FROM ${table} WHERE company_id = $1 ORDER BY created_at DESC NULLS LAST LIMIT 5000`,
        [company.id]
      );
      if (res.rows.length > 0) {
        writeFileSync(
          resolve(companyDir, `${table}.json`),
          JSON.stringify(res.rows, null, 2)
        );
        totalRows += res.rows.length;
      }
    } catch (err) {
      console.error(`  ~ Error exporting ${table} for ${company.name}: ${err.message}`);
    }
  }

  return { company: company.name, rows: totalRows, path: companyDir };
}

async function main() {
  const outputDir = process.argv[2];
  if (!outputDir) {
    console.error("Usage: node export-company-data.js <output-dir>");
    process.exit(1);
  }

  mkdirSync(outputDir, { recursive: true });

  const companies = await pool.query("SELECT * FROM companies ORDER BY name");
  console.log(`Found ${companies.rows.length} companies\n`);

  const results = [];
  for (const company of companies.rows) {
    console.log(`Exporting data for: ${company.name} (${company.id})`);
    const result = await exportCompanyData(company, outputDir);
    results.push(result);
    console.log(`  Exported ${result.rows} rows to ${result.path}\n`);
  }

  const summary = {
    exported_at: new Date().toISOString(),
    company_count: companies.rows.length,
    companies: results,
  };
  writeFileSync(resolve(outputDir, "_summary.json"), JSON.stringify(summary, null, 2));

  console.log(`Done. ${results.reduce((s, r) => s + r.rows, 0)} total rows exported.`);
  await pool.end();
}

main().catch(async (err) => {
  console.error("Fatal:", err.message);
  await pool.end().catch(() => {});
  process.exit(1);
});
