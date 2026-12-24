'use strict';
/**
 * One-time copy of everything in your local MySQL database into Firestore.
 *   npm run migrate -- --yes
 * Reads MySQL with the DB_* settings in .env, writes to the Firebase project in
 * FIREBASE_SERVICE_ACCOUNT / FIREBASE_KEY_FILE. Document ids keep the MySQL ids,
 * so running it again overwrites the same documents instead of making copies.
 */
const mysql = require('mysql2/promise');
const env = require('../src/config/env');
const store = require('../src/config/store');

const TINYINT_BOOL = { posts: ['is_featured'], categories: ['is_active'] };

async function main() {
  if (!process.argv.includes('--yes')) {
    console.log('This copies your MySQL data into Firestore and overwrites documents with the same ids.\nRun again with --yes to go ahead.');
    return;
  }
  const conn = await mysql.createConnection({
    host: env.db.host, port: env.db.port, user: env.db.user, password: env.db.password,
    database: env.db.database, timezone: 'Z', charset: 'utf8mb4',
    ...(env.db.ssl ? { ssl: { rejectUnauthorized: true } } : {}),
    ...(env.db.allowPublicKeyRetrieval ? { allowPublicKeyRetrieval: true } : {}),
  });
  await conn.query("SET time_zone = '+00:00'");
  console.log(`Reading MySQL database "${env.db.database}"...`);

  await store.load(); // connects to Firestore and shows what is already there
  const before = store.TABLES.reduce((n, t) => n + store.all(t).length, 0);
  if (before) console.log(`Firestore already has ${before} documents; matching ids will be overwritten.`);

  let total = 0;
  await store.tx(async (t) => {
    for (const table of store.TABLES) {
      let rows;
      try {
        [rows] = await conn.query(`SELECT * FROM \`${table}\``);
      } catch (err) {
        if (err.code === 'ER_NO_SUCH_TABLE') { console.log(`  ${table}: not in MySQL, skipped`); continue; }
        throw err;
      }
      for (const r of rows) {
        const row = { ...r };
        if (table === 'post_likes') row.id = row.slug, delete row.slug;
        for (const [k, v] of Object.entries(row)) {
          if (typeof v === 'bigint') row[k] = Number(v);
          if (Buffer.isBuffer(v)) row[k] = v.toString('utf8');
        }
        for (const col of TINYINT_BOOL[table] || []) row[col] = row[col] ? 1 : 0;
        t.put(table, row);
      }
      total += rows.length;
      console.log(`  ${table}: ${rows.length}`);
    }
  });
  await conn.end();
  console.log(`\nDone: ${total} rows copied to Firestore.`);
}

main()
  .catch((err) => {
    console.error(`\nFailed: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
