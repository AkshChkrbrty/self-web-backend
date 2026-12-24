'use strict';
const mysql = require('mysql2/promise');
const env = require('./env');

// All timestamps are stored and read as UTC.
const pool = mysql.createPool({
  host: env.db.host,
  port: env.db.port,
  user: env.db.user,
  password: env.db.password,
  database: env.db.database,
  charset: 'utf8mb4',
  timezone: 'Z',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  namedPlaceholders: true,
  ...(env.db.ssl ? { ssl: { rejectUnauthorized: true } } : {}),
  ...(env.db.allowPublicKeyRetrieval ? { allowPublicKeyRetrieval: true } : {}),
});

// Force every new connection to UTC so CURRENT_TIMESTAMP and UTC_TIMESTAMP() agree.
pool.pool.on('connection', (conn) => {
  conn.query("SET time_zone = '+00:00'");
});

/** Run a prepared query and return the rows. Always pass user input as params. */
async function query(sql, params = []) {
  const [rows] = await pool.execute(sql, params);
  return rows;
}

/** Runs fn(connection) inside a transaction: everything is saved together, or nothing is. */
async function withTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function checkConnection() {
  await pool.query('SELECT 1');
}

module.exports = { pool, query, withTransaction, checkConnection };
