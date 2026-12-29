import fs from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { config } from '../config';
import { logger } from '../config/logger';

type MigrationFn = (pool: Pool) => Promise<void>;

async function migrate(): Promise<void> {
  const pool = new Pool({
    host: config.postgres.host,
    port: config.postgres.port,
    database: config.postgres.database,
    user: config.postgres.user,
    password: config.postgres.password,
  });

  try {
    await pool.query('SELECT 1');
    logger.info('Migration: PostgreSQL connected');
  } catch (err) {
    logger.error({ err }, 'Migration: Cannot connect to PostgreSQL');
    throw err;
  }

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS _migrations (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL UNIQUE,
        applied_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
  } catch (err) {
    logger.error({ err }, 'Migration: Failed to create migrations tracking table');
    throw err;
  }

  const migrationsDir = path.resolve(__dirname, 'migrations');
  const allFiles = (await fs.promises.readdir(migrationsDir))
    .filter((f) => {
      if (f.endsWith('.d.ts') || f.endsWith('.js.map') || f.endsWith('.d.ts.map')) return false;
      return f.endsWith('.sql') || f.endsWith('.ts') || f.endsWith('.js');
    })
    .sort();

  const { rows: applied } = await pool.query(
    'SELECT name FROM _migrations ORDER BY name',
  );
  const appliedNames = new Set(applied.map((r: { name: string }) => r.name));

  for (const file of allFiles) {
    const baseName = file.replace(/\.(ts|js)$/, '.sql');
    const trackingName = baseName;

    if (appliedNames.has(trackingName)) {
      logger.info(`Migration: ${file} already applied, skipping`);
      continue;
    }

    logger.info(`Migration: Applying ${file}...`);

    try {
      if (file.endsWith('.sql')) {
        const sql = await fs.promises.readFile(path.join(migrationsDir, file), 'utf-8');
        if (!sql.trim()) {
          logger.info(`Migration: ${file} is empty, skipping`);
          await pool.query(
            'INSERT INTO _migrations (name) VALUES ($1)',
            [trackingName],
          );
          continue;
        }
        await pool.query('BEGIN');
        await pool.query(sql);
      } else {
        const mod = await import(path.join(migrationsDir, file));
        const up: MigrationFn = mod.up || mod.default?.up;
        if (!up) {
          throw new Error(`Migration ${file} must export an 'up' function`);
        }
        await pool.query('BEGIN');
        await up(pool);
      }

      await pool.query(
        'INSERT INTO _migrations (name) VALUES ($1)',
        [trackingName],
      );
      await pool.query('COMMIT');
      logger.info(`Migration: ${file} applied successfully`);
    } catch (err) {
      await pool.query('ROLLBACK');
      logger.error({ err }, `Migration: Failed to apply ${file}`);
      throw err;
    }
  }

  logger.info('Migration: All migrations applied');
  await pool.end();
}

migrate().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
