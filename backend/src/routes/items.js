// REST endpoints for lost & found items, accounts' ownership and up to 5 WebP photos per item.
// Express 5 automatically forwards errors thrown in async handlers to the error middleware.
const express = require('express');
const multer = require('multer');
const { pool } = require('../db');
const { requireLogin } = require('../auth');
const { photosEnabled, storageMode, newPhotoKey, savePhoto, photoUrl, deletePhoto } = require('../storage');
const { convertToWebp, ImageValidationError } = require('../images');
const config = require('../config');
const {
  TYPES,
  STATUSES,
  CATEGORIES,
  detectImageType,
  validateNewItem,
  validateStatus,
  parseId,
} = require('../validation');

const MAX_PHOTOS = config.photos.maxPerItem;
const MAX_BYTES = config.photos.maxFileBytes;
const MAX_MB = Math.round(MAX_BYTES / (1024 * 1024));

// One shared SELECT so every response has the owner name and contact phone.
// date_reported is formatted as YYYY-MM-DD text so it is not shifted by time zones.
const ITEM_SELECT = `
  SELECT i.id, i.title, i.description, i.category, i.type, i.location,
         COALESCE(i.contact_phone, '') AS contact_phone,
         to_char(i.date_reported, 'YYYY-MM-DD') AS date_reported, i.status,
         i.user_id AS owner_id, u.name AS owner_name, i.created_at, i.updated_at
  FROM items i
  LEFT JOIN users u ON u.id = i.user_id`;

// Keeps uploaded files (max 5 MB each, max 5 per request) in memory; they are converted
// to WebP and sent straight to storage, never written to the database.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: MAX_PHOTOS, fields: 5, parts: 10 },
});

function canManage(req, ownerId) {
  if (!req.user) return false;
  return req.user.role === 'admin' || ownerId === req.user.id;
}

function createItemsRouter({ limiters = {} } = {}) {
  const router = express.Router();
  const passthrough = (req, res, next) => next();
  const reportLimiter = limiters.report || passthrough;
  const uploadLimiter = limiters.upload || passthrough;
  const mutationLimiter = limiters.mutation || passthrough;

  const uploadMany = upload.array('photos', MAX_PHOTOS);
  const uploadOne = upload.single('photo');

  async function loadPhotos(itemId) {
    const result = await pool.query(
      `SELECT id, s3_key, content_type, width, height, bytes, created_at
       FROM item_photos WHERE item_id = $1 ORDER BY id ASC`,
      [itemId],
    );
    return Promise.all(result.rows.map(async (row) => ({
      id: row.id,
      url: await photoUrl(row.s3_key),
      content_type: row.content_type,
      width: row.width,
      height: row.height,
      bytes: row.bytes,
      created_at: row.created_at,
    })));
  }

  // Full item shape for single-item responses: all photos with short-lived URLs.
  async function decorateItem(item) {
    if (!item) return item;
    const photos = await loadPhotos(item.id);
    return {
      ...item,
      photos,
      photo_url: photos[0]?.url || null,
      photo_count: photos.length,
    };
  }

  // Lean list shape: only the first photo URL (for card thumbnails) and the count.
  async function decorateList(rows) {
    if (rows.length === 0) return rows;
    const ids = rows.map((row) => row.id);
    const result = await pool.query(
      `SELECT id, item_id, s3_key FROM item_photos
       WHERE item_id = ANY($1::int[]) ORDER BY item_id ASC, id ASC`,
      [ids],
    );
    const firstByItem = new Map();
    const countByItem = new Map();
    for (const row of result.rows) {
      countByItem.set(row.item_id, (countByItem.get(row.item_id) || 0) + 1);
      if (!firstByItem.has(row.item_id)) firstByItem.set(row.item_id, row.s3_key);
    }
    return Promise.all(rows.map(async (row) => ({
      ...row,
      photo_url: firstByItem.has(row.id) ? await photoUrl(firstByItem.get(row.id)) : null,
      photo_count: countByItem.get(row.id) || 0,
    })));
  }

  async function readItem(itemId) {
    const result = await pool.query(`${ITEM_SELECT} WHERE i.id = $1`, [itemId]);
    if (result.rowCount === 0) return null;
    return decorateItem(result.rows[0]);
  }

  async function findOwner(itemId) {
    const result = await pool.query('SELECT id, user_id FROM items WHERE id = $1', [itemId]);
    return result.rows[0] || null;
  }

  async function deleteItemObjects(itemId) {
    const keys = await pool.query('SELECT s3_key FROM item_photos WHERE item_id = $1', [itemId]);
    for (const row of keys.rows) {
      await deletePhoto(row.s3_key);
    }
  }

  // GET /api/items/meta - allowed values and limits for the form (public)
  router.get('/meta', (req, res) => {
    res.json({
      types: TYPES,
      statuses: STATUSES,
      categories: CATEGORIES,
      photos_enabled: photosEnabled,
      photo_storage: storageMode,
      max_photos: MAX_PHOTOS,
      max_photo_mb: MAX_MB,
    });
  });

  // GET /api/items/stats - numbers and recent items for the dashboard (public)
  router.get('/stats', async (req, res) => {
    const counts = await pool.query(`
      SELECT COUNT(*)::int                                    AS total,
             COUNT(*) FILTER (WHERE type = 'LOST')::int       AS lost,
             COUNT(*) FILTER (WHERE type = 'FOUND')::int      AS found,
             COUNT(*) FILTER (WHERE status = 'RETURNED')::int AS returned
      FROM items`);
    const recent = await pool.query(`${ITEM_SELECT} ORDER BY i.created_at DESC, i.id DESC LIMIT 5`);
    res.json({ ...counts.rows[0], recent: await decorateList(recent.rows) });
  });

  // GET /api/items?search=&type=&category=&status= - list with optional filters (public)
  router.get('/', async (req, res) => {
    const { search, type, category, status } = req.query;
    const where = [];
    const values = [];

    // Values are always passed as query parameters ($1, $2...) - never concatenated
    // into the SQL text - which protects against SQL injection.
    if (typeof search === 'string' && search.trim() !== '') {
      const term = search.trim().slice(0, 100).replace(/[\\%_]/g, '\\$&');
      values.push(`%${term}%`);
      where.push(`i.title ILIKE $${values.length} ESCAPE '\\'`);
    }
    if (type) {
      if (!TYPES.includes(type)) return res.status(400).json({ errors: ['Invalid type filter.'] });
      values.push(type);
      where.push(`i.type = $${values.length}`);
    }
    if (category) {
      if (!CATEGORIES.includes(category)) return res.status(400).json({ errors: ['Invalid category filter.'] });
      values.push(category);
      where.push(`i.category = $${values.length}`);
    }
    if (status) {
      if (!STATUSES.includes(status)) return res.status(400).json({ errors: ['Invalid status filter.'] });
      values.push(status);
      where.push(`i.status = $${values.length}`);
    }

    const sql = `${ITEM_SELECT}
                 ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
                 ORDER BY i.created_at DESC, i.id DESC`;
    const result = await pool.query(sql, values);
    res.json(await decorateList(result.rows));
  });

  // GET /api/items/:id - one item with all photos (public)
  router.get('/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ errors: ['Item id must be a positive integer.'] });

    const item = await readItem(id);
    if (!item) return res.status(404).json({ errors: [`Item ${id} was not found.`] });
    res.json(item);
  });

  // POST /api/items - create a new LOST or FOUND report (signed-in users only)
  router.post('/', requireLogin, reportLimiter, async (req, res) => {
    const errors = validateNewItem(req.body);
    if (errors.length) return res.status(400).json({ errors });

    const { title, description, category, type, location, date_reported, contact_phone } = req.body;
    const inserted = await pool.query(
      `INSERT INTO items (user_id, title, description, category, type, location, contact_phone, date_reported)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [req.user.id, title.trim(), description.trim(), category, type, location.trim(), contact_phone.trim(), date_reported],
    );
    res.status(201).json(await readItem(inserted.rows[0].id));
  });

  // PUT /api/items/:id - edit all item fields (owner or admin)
  router.put('/:id', requireLogin, mutationLimiter, async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ errors: ['Item id must be a positive integer.'] });
    const item = await findOwner(id);
    if (!item) return res.status(404).json({ errors: [`Item ${id} was not found.`] });
    if (!canManage(req, item.user_id)) {
      return res.status(403).json({ errors: ['You can only edit your own reports.'] });
    }

    const errors = validateNewItem(req.body);
    if (req.body && req.body.status !== undefined) errors.push(...validateStatus(req.body));
    if (errors.length) return res.status(400).json({ errors });

    const { title, description, category, type, location, date_reported, contact_phone } = req.body;
    const status = req.body.status;
    await pool.query(
      `UPDATE items
       SET title = $1, description = $2, category = $3, type = $4, location = $5,
           contact_phone = $6, date_reported = $7, status = COALESCE($8, status), updated_at = NOW()
       WHERE id = $9`,
      [title.trim(), description.trim(), category, type, location.trim(), contact_phone.trim(), date_reported, status || null, id],
    );
    res.json(await readItem(id));
  });

  // PATCH /api/items/:id/status - update recovery status (owner or admin)
  router.patch('/:id/status', requireLogin, mutationLimiter, async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ errors: ['Item id must be a positive integer.'] });
    const item = await findOwner(id);
    if (!item) return res.status(404).json({ errors: [`Item ${id} was not found.`] });
    if (!canManage(req, item.user_id)) {
      return res.status(403).json({ errors: ['You can only update your own reports.'] });
    }

    const errors = validateStatus(req.body);
    if (errors.length) return res.status(400).json({ errors });

    await pool.query('UPDATE items SET status = $1, updated_at = NOW() WHERE id = $2', [req.body.status, id]);
    res.json(await readItem(id));
  });

  // DELETE /api/items/:id - delete an item, its photos and their stored objects (owner or admin)
  router.delete('/:id', requireLogin, mutationLimiter, async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ errors: ['Item id must be a positive integer.'] });
    const item = await findOwner(id);
    if (!item) return res.status(404).json({ errors: [`Item ${id} was not found.`] });
    if (!canManage(req, item.user_id)) {
      return res.status(403).json({ errors: ['You can only delete your own reports.'] });
    }

    await deleteItemObjects(id);
    await pool.query('DELETE FROM items WHERE id = $1', [id]);
    res.json({ ok: true, id });
  });

  // Shared handler for POST /:id/photos (field "photos") and POST /:id/photo (field "photo").
  async function addPhotos(req, res, files) {
    if (!photosEnabled) return res.status(503).json({ errors: ['Photo storage is not configured on this server.'] });
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ errors: ['Item id must be a positive integer.'] });
    const item = await findOwner(id);
    if (!item) return res.status(404).json({ errors: [`Item ${id} was not found.`] });
    if (!canManage(req, item.user_id)) {
      return res.status(403).json({ errors: ['You can only add photos to your own reports.'] });
    }
    if (!Array.isArray(files) || files.length === 0) {
      return res.status(400).json({ errors: ['Attach at least one image in the "photos" field.'] });
    }

    const existing = await pool.query('SELECT COUNT(*)::int AS count FROM item_photos WHERE item_id = $1', [id]);
    if (existing.rows[0].count + files.length > MAX_PHOTOS) {
      return res.status(400).json({
        errors: [`An item can have at most ${MAX_PHOTOS} photos. Remove a photo before adding more.`],
      });
    }

    // Validate and convert every file first; if one is bad, nothing is saved.
    const processed = [];
    for (const file of files) {
      if (!detectImageType(file.buffer)) {
        return res.status(400).json({ errors: ['Only JPEG, PNG and WebP images are accepted.'] });
      }
      try {
        const converted = await convertToWebp(file.buffer, config.photos);
        processed.push({ ...converted, key: newPhotoKey(id) });
      } catch (err) {
        if (err instanceof ImageValidationError) return res.status(400).json({ errors: [err.message] });
        throw err;
      }
    }

    // Save bytes first, then insert metadata in one transaction. On any failure,
    // remove the objects that were already saved (no orphans, no broken rows).
    const savedKeys = [];
    try {
      for (const photo of processed) {
        await savePhoto(photo.key, photo.data);
        savedKeys.push(photo.key);
      }
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const photo of processed) {
          await client.query(
            `INSERT INTO item_photos (item_id, s3_key, content_type, width, height, bytes)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [id, photo.key, photo.contentType, photo.width, photo.height, photo.bytes],
          );
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    } catch (err) {
      await Promise.allSettled(savedKeys.map((key) => deletePhoto(key)));
      throw err;
    }

    res.json(await readItem(id));
  }

  // POST /api/items/:id/photos - add 1..remaining photos (owner or admin)
  router.post('/:id/photos', requireLogin, uploadLimiter, uploadMany, async (req, res) => {
    await addPhotos(req, res, req.files);
  });

  // POST /api/items/:id/photo - single-photo convenience alias (owner or admin)
  router.post('/:id/photo', requireLogin, uploadLimiter, uploadOne, async (req, res) => {
    await addPhotos(req, res, req.file ? [req.file] : []);
  });

  // DELETE /api/items/:id/photos/:photoId - remove one photo from database and storage (owner or admin)
  router.delete('/:id/photos/:photoId', requireLogin, mutationLimiter, async (req, res) => {
    const id = parseId(req.params.id);
    const photoId = parseId(req.params.photoId);
    if (!id || !photoId) {
      return res.status(400).json({ errors: ['Item id and photo id must be positive integers.'] });
    }
    const item = await findOwner(id);
    if (!item) return res.status(404).json({ errors: [`Item ${id} was not found.`] });
    if (!canManage(req, item.user_id)) {
      return res.status(403).json({ errors: ['You can only remove photos from your own reports.'] });
    }

    const photo = await pool.query(
      'SELECT id, s3_key FROM item_photos WHERE id = $1 AND item_id = $2',
      [photoId, id],
    );
    if (photo.rowCount === 0) {
      return res.status(404).json({ errors: [`Photo ${photoId} was not found for item ${id}.`] });
    }

    await deletePhoto(photo.rows[0].s3_key);
    await pool.query('DELETE FROM item_photos WHERE id = $1 AND item_id = $2', [photoId, id]);
    res.json(await readItem(id));
  });

  return router;
}

module.exports = createItemsRouter;
