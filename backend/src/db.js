// Database connection pool and schema initialization.
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const config = require('./config');

// A pool keeps a few open connections and reuses them for each request.
const pool = new Pool({
  ...config.db,
  max: 10,
  connectionTimeoutMillis: 5000,
});

// Unexpected errors on idle connections (e.g. the database restarted) are logged,
// not allowed to crash the whole process.
pool.on('error', (err) => {
  console.error('[db] Unexpected error on idle client:', err.message);
});

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Waits until PostgreSQL accepts connections, then applies db/schema.sql.
// Retrying makes startup robust even if the database container is slow to start.
async function initDatabase({ retries = 10, delayMs = 3000 } = {}) {
  const schema = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      await pool.query(schema);
      console.log(`[db] Connected to ${config.db.host}:${config.db.port}/${config.db.database}; schema is ready`);
      return;
    } catch (err) {
      console.error(`[db] Attempt ${attempt}/${retries} failed: ${err.message}`);
      if (attempt === retries) throw err;
      await sleep(delayMs);
    }
  }
}

module.exports = { pool, initDatabase };
