// Authentication helpers: server-side sessions, cookie parsing and route guards.
// Password hashing lives in passwords.js (Node crypto scrypt, no external dependency).
const crypto = require('crypto');
const config = require('./config');
const { pool } = require('./db');
const { hashPassword, verifyPassword } = require('./passwords');

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function parseCookies(header) {
  const cookies = {};
  if (typeof header !== 'string') return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(value);
      } catch {
        cookies[key] = value;
      }
    }
  }
  return cookies;
}

function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    student_id: row.student_id,
    role: row.role,
    created_at: row.created_at,
  };
}

async function createSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + config.auth.sessionMs);
  await pool.query('DELETE FROM sessions WHERE expires_at < NOW()');
  await pool.query(
    'INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, $3)',
    [userId, hashToken(token), expiresAt],
  );
  res.cookie(config.auth.cookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    // Secure automatically on HTTPS (directly or behind the optional Caddy proxy when
    // TRUST_PROXY=1 makes req.secure true); COOKIE_SECURE=true forces it everywhere.
    secure: config.auth.cookieSecure || req.secure,
    maxAge: config.auth.sessionMs,
    path: '/',
  });
  return token;
}

async function destroySession(req, res) {
  const token = parseCookies(req.headers.cookie)[config.auth.cookieName];
  if (token) {
    await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
  }
  res.clearCookie(config.auth.cookieName, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.auth.cookieSecure || req.secure,
    path: '/',
  });
}

// Attaches req.user when a valid session cookie is present. Never fails the request.
async function attachUser(req, res, next) {
  req.user = null;
  const token = parseCookies(req.headers.cookie)[config.auth.cookieName];
  if (!token) return next();
  try {
    const result = await pool.query(
      `SELECT u.id, u.name, u.email, u.student_id, u.role, u.created_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > NOW()`,
      [hashToken(token)],
    );
    if (result.rowCount > 0) req.user = result.rows[0];
  } catch (err) {
    console.error('[auth] session lookup failed:', err.message);
  }
  return next();
}

function requireLogin(req, res, next) {
  if (!req.user) return res.status(401).json({ errors: ['Please sign in to continue.'] });
  return next();
}

function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ errors: ['Please sign in to continue.'] });
  if (req.user.role !== 'admin') return res.status(403).json({ errors: ['Admin access is required.'] });
  return next();
}

// Creates the first admin account from environment variables when the users table is empty.
async function ensureDefaultAdmin() {
  const existing = await pool.query("SELECT id FROM users WHERE role = 'admin' LIMIT 1");
  if (existing.rowCount > 0) return;
  const anyUser = await pool.query('SELECT id FROM users LIMIT 1');
  if (anyUser.rowCount > 0) return;
  const { adminEmail, adminPassword, adminName } = config.auth;
  const hash = await hashPassword(adminPassword);
  await pool.query(
    `INSERT INTO users (name, email, student_id, password_hash, role)
     VALUES ($1, $2, $3, $4, 'admin')
     ON CONFLICT (email) DO NOTHING`,
    [adminName, adminEmail.toLowerCase(), 'ADMIN', hash],
  );
  console.log(`[auth] Default admin account created: ${adminEmail}`);
}

module.exports = {
  hashPassword,
  verifyPassword,
  hashToken,
  parseCookies,
  publicUser,
  createSession,
  destroySession,
  attachUser,
  requireLogin,
  requireAdmin,
  ensureDefaultAdmin,
};
