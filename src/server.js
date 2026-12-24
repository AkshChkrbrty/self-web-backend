'use strict';
const env = require('./config/env');
const store = require('./config/store');
const app = require('./app');

async function start() {
  try {
    await store.load();
    console.log(`Firestore connected: ${store.TABLES.map((t) => `${store.all(t).length} ${t}`).join(', ')}`);
  } catch (err) {
    console.error('Could not load data from Firestore. Check FIREBASE_SERVICE_ACCOUNT.\n', err.message);
    process.exit(1);
  }

  const server = app.listen(env.port, () => {
    console.log(`API running on http://localhost:${env.port}/api  [${env.nodeEnv}]`);
  });
  require('./services/notify.service').startNotifier();

  // Big uploads take a while. Node's default gives up on a request after 5 minutes.
  server.requestTimeout = 60 * 60 * 1000;

  const shutdown = (signal) => {
    console.log(`${signal} received, shutting down...`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

process.on('unhandledRejection', (reason) => console.error('Unhandled rejection:', reason));

start();
