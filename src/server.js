'use strict';
const env = require('./config/env');
const { pool, checkConnection } = require('./config/db');
const app = require('./app');

async function start() {
  try {
    await checkConnection();
    console.log(`Database connected (${env.db.database})`);
  } catch (err) {
    console.error('Could not connect to MySQL. Check your .env settings.\n', err.message);
    process.exit(1);
  }

  const server = app.listen(env.port, () => {
    console.log(`API running on http://localhost:${env.port}/api  [${env.nodeEnv}]`);
  });

  // Big uploads take a while. Node's default gives up on a request after 5 minutes.
  server.requestTimeout = 60 * 60 * 1000;

  const shutdown = (signal) => {
    console.log(`${signal} received, shutting down...`);
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

process.on('unhandledRejection', (reason) => console.error('Unhandled rejection:', reason));

start();
