// Entry point: connect to the database, create the default admin if needed, then listen.
const config = require('./config');
const { pool, initDatabase } = require('./db');
const { ensureDefaultAdmin } = require('./auth');
const { createApp } = require('./app');

async function main() {
  await initDatabase();
  await ensureDefaultAdmin();

  const app = createApp({ staticDir: config.staticDir });
  const server = app.listen(config.port, () => {
    console.log(`[server] Campus Lost & Found API listening on port ${config.port}`);
  });

  // Graceful shutdown: "docker stop" sends SIGTERM; we finish requests and close the DB pool.
  const shutdown = (signal) => {
    console.log(`[server] ${signal} received, shutting down`);
    server.close(() => pool.end().then(() => process.exit(0)));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('[server] Failed to start:', err.message);
  process.exit(1);
});
