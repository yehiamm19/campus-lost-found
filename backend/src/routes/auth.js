// Authentication routes: register, login, logout, current user.
const express = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const {
  hashPassword,
  verifyPassword,
  publicUser,
  createSession,
  destroySession,
} = require('../auth');
const { validateAccount, validateLogin } = require('../validation');

// Used to keep login timing similar whether or not the email exists.
const DUMMY_HASH = `scrypt$${crypto.randomBytes(8).toString('hex')}$${crypto.scryptSync('dummy-password', 'dummy-salt', 64).toString('hex')}`;

function createAuthRouter({ limiters = {} } = {}) {
  const router = express.Router();
  const authLimiter = limiters.auth || ((req, res, next) => next());

  router.post('/register', authLimiter, async (req, res) => {
    const errors = validateAccount(req.body);
    if (errors.length) return res.status(400).json({ errors });

    const name = req.body.name.trim();
    const email = req.body.email.trim().toLowerCase();
    const studentId = req.body.student_id.trim();
    const password = req.body.password;

    const exists = await pool.query(
      'SELECT id FROM users WHERE email = $1 OR student_id = $2 LIMIT 1',
      [email, studentId],
    );
    if (exists.rowCount > 0) {
      return res.status(409).json({ errors: ['An account with this email or student ID already exists.'] });
    }

    const passwordHash = await hashPassword(password);
    let row;
    try {
      // Self-registration always creates a normal user; admins are created by an admin.
      const result = await pool.query(
        `INSERT INTO users (name, email, student_id, password_hash, role)
         VALUES ($1, $2, $3, $4, 'user')
         RETURNING id, name, email, student_id, role, created_at`,
        [name, email, studentId, passwordHash],
      );
      row = result.rows[0];
    } catch (err) {
      if (err.code === '23505') {
        return res.status(409).json({ errors: ['An account with this email or student ID already exists.'] });
      }
      throw err;
    }

    await createSession(req, res, row.id);
    res.status(201).json({ user: publicUser(row) });
  });

  router.post('/login', authLimiter, async (req, res) => {
    const errors = validateLogin(req.body);
    if (errors.length) return res.status(400).json({ errors });

    const email = req.body.email.trim().toLowerCase();
    const result = await pool.query(
      `SELECT id, name, email, student_id, role, created_at, password_hash
       FROM users WHERE email = $1`,
      [email],
    );
    const row = result.rows[0];
    const ok = await verifyPassword(req.body.password, row ? row.password_hash : DUMMY_HASH);
    if (!row || !ok) {
      return res.status(401).json({ errors: ['Invalid email or password.'] });
    }

    await createSession(req, res, row.id);
    res.json({ user: publicUser(row) });
  });

  router.post('/logout', async (req, res) => {
    await destroySession(req, res);
    res.json({ ok: true });
  });

  router.get('/me', (req, res) => {
    res.json({ user: publicUser(req.user) });
  });

  return router;
}

module.exports = createAuthRouter;
