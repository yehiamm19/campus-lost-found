// Campus Lost & Found remote MCP server (CSE363 bonus).
// Transport: Streamable HTTP on a single endpoint `/mcp` (stateless JSON mode).
// Auth: Authorization: Bearer <token>; every token maps to a real app user + scope.
// Data access: this server NEVER touches PostgreSQL. It calls the application REST API
// (public endpoints for reads, internal service endpoints with a shared secret + user
// header for write/list-my operations), so validation, ownership rules and business
// logic stay in the application.
import express from 'express';
import crypto from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

const PORT = Number(process.env.PORT) || 3001;
const APP_API_URL = (process.env.APP_API_URL || 'http://app:3000').replace(/\/$/, '');
const MCP_INTERNAL_TOKEN = process.env.MCP_INTERNAL_TOKEN || '';
const TOKENS_RAW = process.env.MCP_TOKENS || '';

if (!MCP_INTERNAL_TOKEN) {
  console.error('[mcp] FATAL: MCP_INTERNAL_TOKEN is not set');
  process.exit(1);
}

// MCP_TOKENS format: token:email:role:scope, comma separated.
// scope: "readwrite" (default) or "read" (deny create/update tools).
function parseTokens(raw) {
  const map = [];
  for (const part of raw.split(',')) {
    const item = part.trim();
    if (!item) continue;
    const bits = item.split(':');
    if (bits.length < 3) {
      console.error('[mcp] ignoring malformed MCP_TOKENS entry (expected token:email:role[:scope])');
      continue;
    }
    const [token, email, role, scope = 'readwrite'] = bits;
    if (!token || !email || !['user', 'admin'].includes(role) || !['read', 'readwrite'].includes(scope)) {
      console.error('[mcp] ignoring invalid MCP_TOKENS entry');
      continue;
    }
    map.push({ token, email: email.trim().toLowerCase(), role, scope });
  }
  return map;
}
const TOKENS = parseTokens(TOKENS_RAW);
if (TOKENS.length === 0) {
  console.error('[mcp] FATAL: MCP_TOKENS has no valid token entries');
  process.exit(1);
}
console.log(`[mcp] loaded ${TOKENS.length} scoped token(s): ${TOKENS.map((t) => `${t.email}(${t.role}/${t.scope})`).join(', ')}`);

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function authenticate(req) {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return null;
  const supplied = match[1].trim();
  for (const entry of TOKENS) {
    if (safeEqual(entry.token, supplied)) {
      return { email: entry.email, role: entry.role, scope: entry.scope };
    }
  }
  return null;
}

// Calls the app's public API (no internal secret).
async function publicApi(path) {
  let response;
  try {
    response = await fetch(`${APP_API_URL}${path}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    throw new Error(`Application API is unreachable: ${err.message}`);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message = data?.errors?.join(' ') || `Application API error (HTTP ${response.status}).`;
    throw new Error(message);
  }
  return data;
}

// Calls the app's internal service API for operations that need a user identity.
// The user identity comes from the validated token, never from tool arguments.
async function internalApi(path, caller, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(`${APP_API_URL}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'x-mcp-internal-token': MCP_INTERNAL_TOKEN,
        'x-mcp-user-email': caller.email,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    throw new Error(`Application API is unreachable: ${err.message}`);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message = data?.errors?.join(' ') || `Application API error (HTTP ${response.status}).`;
    throw new Error(message);
  }
  return data;
}

function textResult(payload, isError = false) {
  return {
    ...(isError ? { isError: true } : {}),
    content: [{ type: 'text', text: JSON.stringify(payload) }],
  };
}

function summarizeItem(item) {
  return {
    id: item.id,
    title: item.title,
    description: item.description,
    type: item.type,
    category: item.category,
    status: item.status,
    location: item.location,
    date_reported: item.date_reported,
    contact_phone: item.contact_phone,
    owner_name: item.owner_name || null,
    photo_count: item.photo_count ?? undefined,
    created_at: item.created_at,
  };
}

function requireWrite(caller) {
  if (caller.scope !== 'readwrite') {
    throw new Error('This token is read-only and cannot create or update reports.');
  }
}

const idSchema = z.number().int().positive();
const itemType = z.enum(['LOST', 'FOUND']);
const itemStatus = z.enum(['OPEN', 'CLAIMED', 'RETURNED']);
const categories = z.enum([
  'Electronics', 'ID & Cards', 'Keys', 'Bags & Wallets',
  'Clothing', 'Books & Stationery', 'Accessories', 'Other',
]);

function buildMcpServer(caller) {
  const server = new McpServer(
    { name: 'campus-lost-found-mcp', version: '1.0.0' },
    { capabilities: { tools: {} } },
  );

  function logTool(tool, status, detail = '') {
    // Never log tokens or secrets; caller is the mapped user email.
    console.log(`[mcp] tool=${tool} caller=${caller.email} role=${caller.role} scope=${caller.scope} status=${status}${detail ? ` detail=${detail}` : ''}`);
  }

  async function runTool(name, handler) {
    try {
      const payload = await handler();
      logTool(name, 'ok');
      return textResult(payload);
    } catch (err) {
      logTool(name, 'error', String(err.message || err).slice(0, 120).replace(/\s+/g, ' '));
      return textResult({ error: err.message || 'Tool call failed.' }, true);
    }
  }

  server.registerTool(
    'search_items',
    {
      title: 'Search public lost & found reports',
      description: 'Search the public Campus Lost & Found board. Read-only. Filter by text query, type (LOST or FOUND), category, status (OPEN, CLAIMED, RETURNED) and result limit. Returns summary rows with ids, titles, contact phone and owner name.',
      inputSchema: {
        query: z.string().max(100).optional().describe('Words to look for in item titles (e.g. backpack, phone, keys).'),
        type: itemType.optional().describe('LOST or FOUND.'),
        category: categories.optional().describe('Item category.'),
        status: itemStatus.optional().describe('Recovery status: OPEN, CLAIMED or RETURNED.'),
        limit: z.number().int().min(1).max(20).optional().describe('Maximum number of items to return (default 10, max 20).'),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => runTool('search_items', async () => {
      const params = new URLSearchParams();
      if (args.query) params.set('search', args.query);
      if (args.type) params.set('type', args.type);
      if (args.category) params.set('category', args.category);
      if (args.status) params.set('status', args.status);
      const query = params.toString();
      const rows = await publicApi(`/api/items${query ? `?${query}` : ''}`);
      const items = Array.isArray(rows) ? rows.slice(0, args.limit || 10) : [];
      return { count: items.length, items: items.map(summarizeItem) };
    }),
  );

  server.registerTool(
    'get_item',
    {
      title: 'Get one lost & found report',
      description: 'Fetch the full public details of one report by its numeric id (description, status, location, contact phone and photo count). Read-only.',
      inputSchema: {
        id: idSchema.describe('Numeric id of the item/report to fetch.'),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => runTool('get_item', async () => {
      const item = await publicApi(`/api/items/${args.id}`);
      return {
        item: {
          ...summarizeItem(item),
          description: item.description,
          photos: (item.photos || []).map((p) => ({
            id: p.id, content_type: p.content_type, width: p.width, height: p.height, bytes: p.bytes,
          })),
        },
      };
    }),
  );

  server.registerTool(
    'list_my_items',
    {
      title: 'List my own reports',
      description: 'List only the reports owned by the authenticated token user (scoped to that user). Read-only; returns ids, titles, types, categories, statuses and locations.',
      inputSchema: {
        status: itemStatus.optional().describe('Optional status filter: OPEN, CLAIMED or RETURNED.'),
        limit: z.number().int().min(1).max(50).optional().describe('Maximum number of items (default 20).'),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => runTool('list_my_items', async () => {
      const data = await internalApi('/api/internal/mcp/my-items', caller);
      let items = Array.isArray(data?.items) ? data.items : [];
      if (args.status) items = items.filter((item) => item.status === args.status);
      items = items.slice(0, args.limit || 20);
      return { owner_email: caller.email, count: items.length, items: items.map(summarizeItem) };
    }),
  );

  server.registerTool(
    'create_item',
    {
      title: 'Create a lost or found report',
      description: 'Create a new LOST or FOUND report as the authenticated token user. Write tool (requires a readwrite token). The application validates all fields and sets the owner to the token user. Required: title, description, type, category, location, contact_phone. date_reported defaults to today (YYYY-MM-DD).',
      inputSchema: {
        title: z.string().min(1).max(100).describe('Short item name, e.g. "Blue backpack".'),
        description: z.string().min(1).max(1000).describe('What happened and how to identify the item.'),
        type: itemType.describe('LOST or FOUND.'),
        category: categories.describe('Item category.'),
        location: z.string().min(1).max(120).describe('Where the item was lost or found.'),
        contact_phone: z.string().min(7).max(30).describe('Public contact phone number (7-15 digits).'),
        date_reported: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Date in YYYY-MM-DD; defaults to today.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async (args) => runTool('create_item', async () => {
      requireWrite(caller);
      const payload = {
        title: args.title,
        description: args.description,
        type: args.type,
        category: args.category,
        location: args.location,
        contact_phone: args.contact_phone,
        date_reported: args.date_reported || new Date().toISOString().slice(0, 10),
      };
      const item = await internalApi('/api/internal/mcp/items', caller, { method: 'POST', body: payload });
      return {
        created: true,
        owner_email: caller.email,
        item: summarizeItem(item),
      };
    }),
  );

  server.registerTool(
    'update_item_status',
    {
      title: 'Update recovery status of my report',
      description: 'Change the status (OPEN, CLAIMED or RETURNED) of a report owned by the authenticated token user. Admins may update any report; normal users get an error for another user\'s item. Write tool (requires a readwrite token).',
      inputSchema: {
        id: idSchema.describe('Numeric id of the report to update.'),
        status: itemStatus.describe('New status: OPEN, CLAIMED or RETURNED.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (args) => runTool('update_item_status', async () => {
      requireWrite(caller);
      const item = await internalApi(`/api/internal/mcp/items/${args.id}/status`, caller, {
        method: 'PATCH',
        body: { status: args.status },
      });
      return {
        updated: true,
        owner_email: caller.email,
        item: summarizeItem(item),
      };
    }),
  );

  return server;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'campus-lost-found-mcp', tools: 5 });
});

// Every MCP request requires a valid bearer token mapped to a user.
function authMiddleware(req, res, next) {
  const caller = authenticate(req);
  if (!caller) {
    console.warn(`[mcp] auth rejected: path=${req.path} reason=${req.headers.authorization ? 'invalid token' : 'missing token'}`);
    res.setHeader('WWW-Authenticate', 'Bearer');
    return res.status(401).json({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'Unauthorized: missing or invalid bearer token.' },
      id: null,
    });
  }
  req.mcpCaller = caller;
  next();
}

app.post('/mcp', authMiddleware, async (req, res) => {
  const server = buildMcpServer(req.mcpCaller);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless: each request is independent
    enableJsonResponse: true,
  });
  res.on('close', () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error('[mcp] request error:', err.message);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: { code: -32603, message: 'Internal server error.' },
        id: null,
      });
    }
  }
});

// Stateless server: no server-initiated SSE stream or sessions to delete.
app.all('/mcp', (req, res) => {
  res.setHeader('Allow', 'POST');
  res.status(405).json({
    jsonrpc: '2.0',
    error: { code: -32000, message: 'Method not allowed. Use POST /mcp (Streamable HTTP).' },
    id: null,
  });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[mcp] Campus Lost & Found MCP server listening on port ${PORT} (endpoint /mcp, app API ${APP_API_URL})`);
});
