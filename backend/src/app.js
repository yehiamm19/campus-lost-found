// Builds the Express application (kept separate from server.js so it is easy to test).
const fs = require('fs');
const path = require('path');
const express = require('express');
const config = require('./config');
const { pool } = require('./db');
const { storageMode } = require('./storage');
const { attachUser } = require('./auth');
const { createRateLimiter } = require('./rateLimit');
const createItemsRouter = require('./routes/items');
const createAuthRouter = require('./routes/auth');
const createAdminRouter = require('./routes/admin');
const createMcpInternalRouter = require('./routes/mcpInternal');
const createAgentRouter = require('./routes/agent');

// Baseline security headers. The React build uses no inline scripts or styles, so a strict
// CSP works; images may come from this origin (local /media) or S3 presigned https URLs.
function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https: data:; "
    + "font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; "
    + "form-action 'self'; frame-ancestors 'none'",
  );
  next();
}

function createApp({ staticDir = config.staticDir } = {}) {
  const app = express();
  const rate = config.rateLimit;

  app.disable('x-powered-by');
  // Optional HTTPS reverse proxy (Caddy/nginx): trust one hop of X-Forwarded-* so rate
  // limiting sees the real client IP and secure cookies work behind TLS termination.
  // Leave TRUST_PROXY unset/0 when the app is reached directly (plain HTTP on EC2 port 80).
  if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
  app.use(securityHeaders);
  // Chat requests carry short conversation history, so allow a slightly larger JSON body
  // for the agent chat endpoint only; every other JSON route stays capped at 20 KB.
  app.use('/api/agent/chat', express.json({ limit: '100kb' }));
  app.use(express.json({ limit: '20kb' }));

  // Simple request log: method, path, status code and duration.
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      if (req.path !== '/api/health' && !req.path.startsWith('/media/')) {
        console.log(`[http] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - start} ms)`);
      }
    });
    next();
  });

  // Local photo fallback (laptop mode without S3_BUCKET): serve converted WebP files read-only.
  if (storageMode === 'local') {
    app.use('/media', express.static(config.photos.localDir, {
      fallthrough: false,
      index: false,
      redirect: false,
      dotfiles: 'deny',
      setHeaders(res) {
        res.setHeader('Content-Type', 'image/webp');
        res.setHeader('Cache-Control', 'private, max-age=300');
      },
    }));
  }

  // Internal service API for the MCP server only (shared secret + mapped user header).
  // Mounted before cookie auth/rate limit; Caddy blocks /api/internal/* from the internet.
  app.use('/api/internal/mcp', createMcpInternalRouter());

  // Rate limiting per client IP (in-memory; documented values in config.js).
  app.use('/api', createRateLimiter({ windowMs: rate.windowMs, max: rate.apiMax }));
  app.use('/api', attachUser);

  const mutationLimiter = createRateLimiter({
    windowMs: rate.windowMs,
    max: rate.mutationMax,
    message: 'Too many changes from this address. Please wait a few minutes and try again.',
  });

  const itemsRouter = createItemsRouter({
    limiters: {
      report: createRateLimiter({
        windowMs: rate.windowMs,
        max: rate.reportMax,
        message: 'Too many reports were submitted from this address. Please wait a few minutes and try again.',
      }),
      upload: createRateLimiter({
        windowMs: rate.windowMs,
        max: rate.uploadMax,
        message: 'Too many photo uploads from this address. Please wait a few minutes and try again.',
      }),
      mutation: mutationLimiter,
    },
  });

  const authRouter = createAuthRouter({
    limiters: {
      auth: createRateLimiter({
        windowMs: rate.windowMs,
        max: rate.authMax,
        message: 'Too many sign-in or sign-up attempts from this address. Please wait a few minutes and try again.',
      }),
    },
  });

  const adminRouter = createAdminRouter({ limiters: { mutation: mutationLimiter } });
  const agentRouter = createAgentRouter({ limiters: { mutation: mutationLimiter } });

  // Health check used by Docker. It is only "healthy" if the database answers.
  app.get('/api/health', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ok', database: 'connected' });
    } catch (err) {
      res.status(503).json({ status: 'error', database: 'unreachable', message: err.message });
    }
  });

  app.use('/api/auth', authRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/items', itemsRouter);
  app.use('/api/agent', agentRouter);

  // Unknown API routes return JSON 404 instead of the React page.
  app.use('/api', (req, res) => res.status(404).json({ errors: ['API endpoint not found.'] }));

  // Serve the built React app. Any non-API path returns index.html so that
  // React Router can handle URLs like /items/5 after a browser refresh.
  if (staticDir && fs.existsSync(path.join(staticDir, 'index.html'))) {
    app.use(express.static(staticDir));
    app.get('/{*splat}', (req, res) => res.sendFile(path.join(staticDir, 'index.html')));
  }

  // Central error handler: invalid JSON -> 400, everything else -> 500.
  // Internal error details are logged but never sent to the browser.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ errors: ['Request body is not valid JSON.'] });
    }
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ errors: ['Request body is too large.'] });
    }
    if (err.name === 'MulterError') {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ errors: ['Each photo must be at most 5 MB.'] });
      }
      return res.status(400).json({
        errors: ['Invalid photo upload. Use the "photos" field and upload at most 5 images.'],
      });
    }
    if (err instanceof URIError) {
      return res.status(400).json({ errors: ['Malformed request URL.'] });
    }
    const status = err.status || err.statusCode;
    if (Number.isInteger(status) && status >= 400 && status < 500) {
      return res.status(status).json({ errors: [status === 404 ? 'Not found.' : 'Request failed.'] });
    }
    console.error('[error]', err);
    res.status(500).json({ errors: ['Internal server error. Please try again later.'] });
  });

  return app;
}

module.exports = { createApp, securityHeaders };
