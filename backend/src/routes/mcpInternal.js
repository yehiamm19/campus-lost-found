// Internal API used ONLY by the MCP server over the private Compose network.
// The MCP server authenticates with X-MCP-Internal-Token and passes the mapped user's
// email in X-MCP-User-Email. Caddy blocks /api/internal/* from the public internet.
// Business rules (validation, ownership, admin override) stay in this application.
const express = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const config = require('../config');
const { validateNewItem, validateStatus, parseId } = require('../validation');

const ITEM_SELECT = `
  SELECT i.id, i.title, i.description, i.category, i.type, i.location,
         COALESCE(i.contact_phone, '') AS contact_phone,
         to_char(i.date_reported, 'YYYY-MM-DD') AS date_reported, i.status,
         i.user_id AS owner_id, u.name AS owner_name, i.created_at, i.updated_at,
         (SELECT COUNT(*)::int FROM item_photos p WHERE p.item_id = i.id) AS photo_count
  FROM items i
  LEFT JOIN users u ON u.id = i.user_id`;

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function createMcpInternalRouter() {
  const router = express.Router();

  router.use((req, res, next) => {
    const supplied = req.headers['x-mcp-internal-token'];
    if (!config.mcp.internalToken || typeof supplied !== 'string' || !safeEqual(config.mcp.internalToken, supplied)) {
      return res.status(401).json({ errors: ['Unauthorized internal MCP request.'] });
    }
    next();
  });

  router.use(async (req, res, next) => {
    const email = typeof req.headers['x-mcp-user-email'] === 'string'
      ? req.headers['x-mcp-user-email'].trim().toLowerCase()
      : '';
    if (!email) return res.status(401).json({ errors: ['Missing MCP user mapping.'] });
    const result = await pool.query(
      'SELECT id, name, email, role FROM users WHERE email = $1',
      [email],
    );
    if (result.rowCount === 0) {
      return res.status(403).json({ errors: [`No application account exists for MCP token user ${email}.`] });
    }
    req.mcpUser = result.rows[0];
    next();
  });

  // GET /api/internal/mcp/my-items - items owned by the token's user only.
  router.get('/my-items', async (req, res) => {
    const result = await pool.query(
      `${ITEM_SELECT} WHERE i.user_id = $1 ORDER BY i.created_at DESC, i.id DESC`,
      [req.mcpUser.id],
    );
    res.json({
      owner: { id: req.mcpUser.id, name: req.mcpUser.name, email: req.mcpUser.email, role: req.mcpUser.role },
      count: result.rowCount,
      items: result.rows,
    });
  });

  // POST /api/internal/mcp/items - create a report owned by the token's user.
  router.post('/items', async (req, res) => {
    const errors = validateNewItem(req.body);
    if (errors.length) return res.status(400).json({ errors });
    const { title, description, category, type, location, date_reported, contact_phone } = req.body;
    const inserted = await pool.query(
      `INSERT INTO items (user_id, title, description, category, type, location, contact_phone, date_reported)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [req.mcpUser.id, title.trim(), description.trim(), category, type, location.trim(), contact_phone.trim(), date_reported],
    );
    const created = await pool.query(`${ITEM_SELECT} WHERE i.id = $1`, [inserted.rows[0].id]);
    res.status(201).json(created.rows[0]);
  });

  // PATCH /api/internal/mcp/items/:id/status - owner or admin only (same rule as UI API).
  router.patch('/items/:id/status', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ errors: ['Item id must be a positive integer.'] });
    const found = await pool.query('SELECT id, user_id FROM items WHERE id = $1', [id]);
    if (found.rowCount === 0) return res.status(404).json({ errors: [`Item ${id} was not found.`] });
    const item = found.rows[0];
    if (req.mcpUser.role !== 'admin' && item.user_id !== req.mcpUser.id) {
      return res.status(403).json({ errors: ['You can only update your own reports.'] });
    }
    const errors = validateStatus(req.body);
    if (errors.length) return res.status(400).json({ errors });
    await pool.query('UPDATE items SET status = $1, updated_at = NOW() WHERE id = $2', [req.body.status, id]);
    const updated = await pool.query(`${ITEM_SELECT} WHERE i.id = $1`, [id]);
    res.json(updated.rows[0]);
  });

  return router;
}

module.exports = createMcpInternalRouter;
