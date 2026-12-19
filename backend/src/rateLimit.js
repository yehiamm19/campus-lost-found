// Small in-memory fixed-window rate limiter keyed by client IP.
// Simple on purpose: the app runs on one EC2 instance with no shared cache.
function createRateLimiter({
  windowMs,
  max,
  message = 'Too many requests. Please try again later.',
  now = () => Date.now(),
  keyGenerator = (req) => req.ip || (req.socket && req.socket.remoteAddress) || 'unknown',
}) {
  const hits = new Map();
  const cleanup = setInterval(() => {
    const current = now();
    for (const [key, entry] of hits) {
      if (entry.resetAt <= current) hits.delete(key);
    }
  }, windowMs);
  if (typeof cleanup.unref === 'function') cleanup.unref();

  function middleware(req, res, next) {
    const current = now();
    const key = keyGenerator(req);
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= current) {
      entry = { count: 0, resetAt: current + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    const remaining = Math.max(0, max - entry.count);
    const resetSeconds = Math.ceil(entry.resetAt / 1000);

    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(resetSeconds));

    if (entry.count > max) {
      const retryAfter = Math.max(1, Math.ceil((entry.resetAt - current) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({ errors: [message] });
    }
    return next();
  }

  middleware.reset = () => hits.clear();
  middleware.stop = () => clearInterval(cleanup);
  return middleware;
}

module.exports = { createRateLimiter };
