'use strict';
/**
 * Creates the tables on the database named in your settings (.env, or the file in ENV_FILE).
 *   npm run db:init              refuses to touch a database that already has tables
 *   npm run db:init -- --seed    also adds the sample posts (testing only, never on a real site)
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const env = require('../src/config/env');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', 'database', name), 'utf8');

async function main() {
  const dbName = env.db.database;
  if (!/^[A-Za-z0-9_]{1,64}$/.test(dbName)) throw new Error('DB_NAME may contain only letters, numbers and underscores');

  const conn = await mysql.createConnection({
    host: env.db.host, port: env.db.port, user: env.db.user, password: env.db.password,
    charset: 'utf8mb4', multipleStatements: true,
    ...(env.db.ssl ? { ssl: { rejectUnauthorized: true } } : {}),
    ...(env.db.allowPublicKeyRetrieval ? { allowPublicKeyRetrieval: true } : {}),
  });
  console.log(`Connected to ${env.db.host}:${env.db.port} as ${env.db.user}`);

  const [exists] = await conn.query('SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ? AND table_name = ?', [dbName, 'posts']);
  if (Number(exists[0].n) > 0) {
    throw new Error(`The database "${dbName}" already has tables, so nothing was changed.\nThis command only sets up an empty database.`);
  }

  // Take out the dev-only DROP block, and use the database name from the settings.
  const prepare = (sql) => sql.replace(/-- >>> DEV-ONLY[\s\S]*?-- <<< DEV-ONLY\n?/, '').replace(/\bworld_of_akash\b/g, dbName);
  await conn.query(prepare(read('01_schema.sql')));
  console.log('Tables created.');

  if (process.argv.includes('--seed')) {
    await conn.query(prepare(read('02_seed_sample_data.sql')));
    console.log('Sample data added (testing only).');
  }

  const [tables] = await conn.query('SELECT table_name AS name FROM information_schema.tables WHERE table_schema = ? ORDER BY table_name', [dbName]);
  console.log(`\n"${dbName}" now has: ${tables.map((t) => t.name).join(', ')}`);
  console.log('\nNext: npm run create-admin');
  await conn.end();
}

main().catch((err) => {
  console.error(`\nFailed: ${err.message}`);
  process.exit(1);
});
