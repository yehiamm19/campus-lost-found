// Admin-only account management endpoints.
const express = require('express');
const { pool } = require('../db');
const { requireAdmin, hashPassword, publicUser, hashToken, parseCookies } = require('../auth');
const { deletePhoto } = require('../storage');
const config = require('../config');
const { ROLES, validateAccount, validatePassword, parseId } = require('../validation');

function createAdminRouter({ limiters = {} } = {}) {
  const router = express.Router();
  const mutationLimiter = limiters.mutation || ((req, res, next) => next());

  router.use(requireAdmin);

  // GET /api/admin/users - all registered accounts with how many items each owns
  router.get('/users', async (req, res) => {
    const result = await pool.query(
      `SELECT u.id, u.name, u.email, u.student_id, u.role, u.created_at,
              COUNT(i.id)::int AS item_count
       FROM users u LEFT JOIN items i ON i.user_id = u.id
       GROUP BY u.id
       ORDER BY u.created_at DESC, u.id DESC`,
    );
    res.json(result.rows.map((row) => ({ ...publicUser(row), item_count: row.item_count })));
  });

  // POST /api/admin/users - create an account with a chosen role
  router.post('/users', mutationLimiter, async (req, res) => {
    const errors = validateAccount(req.body);
    if (errors.length) return res.status(400).json({ errors });

    const name = req.body.name.trim();
    const email = req.body.email.trim().toLowerCase();
    const studentId = req.body.student_id.trim();
    const role = req.body.role || 'user';
    if (!ROLES.includes(role)) return res.status(400).json({ errors: ['Role must be user or admin.'] });

    const exists = await pool.query(
      'SELECT id FROM users WHERE email = $1 OR student_id = $2 LIMIT 1',
      [email, studentId],
    );
    if (exists.rowCount > 0) {
      return res.status(409).json({ errors: ['An account with this email or student ID already exists.'] });
    }

    const passwordHash = await hashPassword(req.body.password);
    try {
      const result = await pool.query(
        `INSERT INTO users (name, email, student_id, password_hash, role)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, name, email, student_id, role, created_at`,
        [name, email, studentId, passwordHash, role],
      );
      res.status(201).json({ user: { ...publicUser(result.rows[0]), item_count: 0 } });
    } catch (err) {
      if (err.code === '23505') {
        return res.status(409).json({ errors: ['An account with this email or student ID already exists.'] });
      }
      throw err;
    }
  });

  // PATCH /api/admin/users/:id/role - promote to admin or demote to user
  router.patch('/users/:id/role', mutationLimiter, async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ errors: ['User id must be a positive integer.'] });
    const role = req.body && req.body.role;
    if (!ROLES.includes(role)) return res.status(400).json({ errors: ['Role must be user or admin.'] });
    if (id === req.user.id) {
      return res.status(400).json({ errors: ['You cannot change your own role.'] });
    }
    const result = await pool.query(
      `UPDATE users SET role = $1 WHERE id = $2
       RETURNING id, name, email, student_id, role, created_at`,
      [role, id],
    );
    if (result.rowCount === 0) return res.status(404).json({ errors: [`User ${id} was not found.`] });
    res.json({ user: publicUser(result.rows[0]) });
  });

  // PATCH /api/admin/users/:id/password - change an account's password.
  // Existing sessions of that account are revoked (if the admin changes their own
  // password, only their current session is kept so they are not logged out).
  router.patch('/users/:id/password', mutationLimiter, async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ errors: ['User id must be a positive integer.'] });
    const password = req.body && req.body.password;
    const errors = validatePassword(password);
    if (errors.length) return res.status(400).json({ errors });

    const target = await pool.query('SELECT id FROM users WHERE id = $1', [id]);
    if (target.rowCount === 0) return res.status(404).json({ errors: [`User ${id} was not found.`] });

    const passwordHash = await hashPassword(password);
    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [passwordHash, id]);

    if (id === req.user.id) {
      const token = parseCookies(req.headers.cookie)[config.auth.cookieName];
      const currentHash = token ? hashToken(token) : '';
      await pool.query(
        'DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2',
        [id, currentHash],
      );
    } else {
      await pool.query('DELETE FROM sessions WHERE user_id = $1', [id]);
    }
    res.json({ ok: true, id });
  });

  // DELETE /api/admin/users/:id - delete an account, its items and their stored photos
  router.delete('/users/:id', mutationLimiter, async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ errors: ['User id must be a positive integer.'] });
    if (id === req.user.id) {
      return res.status(400).json({ errors: ['You cannot delete your own admin account.'] });
    }
    const target = await pool.query('SELECT id, role FROM users WHERE id = $1', [id]);
    if (target.rowCount === 0) return res.status(404).json({ errors: [`User ${id} was not found.`] });
    if (target.rows[0].role === 'admin') {
      const admins = await pool.query("SELECT COUNT(*)::int AS count FROM users WHERE role = 'admin'");
      if (admins.rows[0].count <= 1) {
        return res.status(400).json({ errors: ['At least one admin account must remain.'] });
      }
    }

    const keys = await pool.query(
      `SELECT p.s3_key FROM item_photos p
       JOIN items i ON i.id = p.item_id
       WHERE i.user_id = $1`,
      [id],
    );
    for (const row of keys.rows) {
      await deletePhoto(row.s3_key);
    }
    await pool.query('DELETE FROM users WHERE id = $1', [id]);
    res.json({ ok: true, id });
  });

  return router;
}

module.exports = createAdminRouter;
