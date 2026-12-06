import { Pool, PoolConfig } from 'pg';
import { config } from '../config';
import { logger } from '../config/logger';

export function createPostgresPool(): Pool {
  const poolConfig: PoolConfig = {
    host: config.postgres.host,
    port: config.postgres.port,
    database: config.postgres.database,
    user: config.postgres.user,
    password: config.postgres.password,
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  };

  const pool = new Pool(poolConfig);

  pool.on('error', (err) => {
    logger.error({ err }, 'Unexpected Postgres pool error');
  });

  return pool;
}
