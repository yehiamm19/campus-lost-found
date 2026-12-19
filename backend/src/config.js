// Reads all configuration from environment variables.
// In Docker these come from compose.yaml + the .env file. Nothing secret is hardcoded here.
const path = require('path');

function required(name) {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function positiveNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const config = {
  port: positiveNumber(process.env.PORT, 3000),
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: positiveNumber(process.env.DB_PORT, 5432),
    database: required('DB_NAME'),
    user: required('DB_USER'),
    password: required('DB_PASSWORD'),
  },
  // Photo storage.
  // - S3_BUCKET set: photos are stored in that private S3 bucket (used on EC2).
  // - S3_BUCKET empty: local fallback directory (used on a laptop) so photos still work.
  photos: {
    bucket: process.env.S3_BUCKET || '',
    region: process.env.AWS_REGION || 'us-east-1',
    urlSeconds: positiveNumber(process.env.PHOTO_URL_SECONDS, 300),
    localDir: process.env.UPLOADS_DIR || path.join(process.cwd(), 'uploads'),
    maxPerItem: positiveNumber(process.env.MAX_PHOTOS_PER_ITEM, 5),
    maxFileBytes: 5 * 1024 * 1024,
    maxDimension: positiveNumber(process.env.PHOTO_MAX_DIMENSION, 1600),
    webpQuality: Math.min(100, positiveNumber(process.env.PHOTO_WEBP_QUALITY, 80)),
  },
  // Accounts, sessions and the bootstrap admin account.
  auth: {
    cookieName: 'lf_session',
    sessionMs: positiveNumber(process.env.SESSION_HOURS, 24 * 7) * 60 * 60 * 1000,
    cookieSecure: process.env.COOKIE_SECURE === 'true',
    adminName: process.env.ADMIN_NAME || 'Campus Admin',
    adminEmail: process.env.ADMIN_EMAIL || 'admin@campus.local',
    adminPassword: process.env.ADMIN_PASSWORD || 'Admin@12345',
  },
  // In-memory rate limits per client IP (all configurable from .env).
  rateLimit: {
    windowMs: positiveNumber(process.env.RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
    apiMax: positiveNumber(process.env.RATE_LIMIT_API_MAX, 300),
    reportMax: positiveNumber(process.env.RATE_LIMIT_REPORT_MAX, 30),
    uploadMax: positiveNumber(process.env.RATE_LIMIT_UPLOAD_MAX, 60),
    mutationMax: positiveNumber(process.env.RATE_LIMIT_MUTATION_MAX, 120),
    authMax: positiveNumber(process.env.RATE_LIMIT_AUTH_MAX, 40),
  },
  // Folder with the built React app (created by "npm run build" in /frontend).
  staticDir: process.env.STATIC_DIR || '',
  // Bonus: remote MCP server (internal Compose hostname) and the in-app AI agent.
  mcp: {
    url: process.env.MCP_URL || 'http://mcp:3001/mcp',
    internalToken: process.env.MCP_INTERNAL_TOKEN || '',
    tokensRaw: process.env.MCP_TOKENS || '',
    agentMaxSteps: positiveNumber(process.env.MCP_AGENT_MAX_STEPS, 6),
  },
  // Primary LLM provider for the in-app agent: Google Gemini API (server-side only).
  // The API key is never sent to the browser and is read from env (EC2 .env, chmod 600).
  gemini: {
    apiKey: process.env.GEMINI_API_KEY || '',
    model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    fallbackModel: process.env.GEMINI_FALLBACK_MODEL || 'gemini-flash-latest',
    baseUrl: process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta',
    timeoutMs: positiveNumber(process.env.GEMINI_TIMEOUT_MS, 30000),
    maxOutputTokens: positiveNumber(process.env.GEMINI_MAX_OUTPUT_TOKENS, 1024),
  },
  // Legacy optional OpenAI-compatible endpoint (used only if no Gemini key is set).
  llm: {
    baseUrl: process.env.LLM_BASE_URL || '',
    apiKey: process.env.LLM_API_KEY || '',
    model: process.env.LLM_MODEL || 'openai-fast',
    timeoutMs: positiveNumber(process.env.LLM_TIMEOUT_MS, 15000),
  },
};

module.exports = config;
