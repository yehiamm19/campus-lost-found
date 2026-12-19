// Used by the Docker HEALTHCHECK. Exits 0 if /api/health answers 200, otherwise 1.
// Written in plain Node so the image does not need curl or wget installed.
const port = process.env.PORT || 3000;

fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(4000) })
  .then((res) => process.exit(res.ok ? 0 : 1))
  .catch(() => process.exit(1));
