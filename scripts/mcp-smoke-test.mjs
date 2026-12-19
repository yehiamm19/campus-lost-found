// Bonus MCP server smoke + security test.
// Usage (run from an environment that can reach the MCP URL and has the SDK installed,
// e.g. inside the app container):
//   node mcp-smoke-test.mjs <MCP_URL> <TOKEN_A> [TOKEN_B] [TOKEN_READONLY]
// TOKEN_A/TOKEN_B are bearer tokens for two DIFFERENT users (read/write scope) and
// TOKEN_READONLY is a read-only token (optional). Keep all tokens out of Git.
// Verifies: >=3 tools + schemas, auth 401 for missing/invalid token, read/write tools,
// multi-step create -> list_my_items -> update_item_status chain, per-user isolation
// (TOKEN_B may not update TOKEN_A's item), and read-only token rejection.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const [url, tokenA, tokenB, tokenRO] = process.argv.slice(2);
if (!url || !tokenA) {
  console.error('Usage: node mcp-smoke-test.mjs <MCP_URL> <TOKEN_A> [TOKEN_B] [TOKEN_READONLY]');
  process.exit(2);
}
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`);
}

async function connect(token) {
  const client = new Client({ name: 'cse363-mcp-smoke-test', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return client;
}

async function rawPost(headers) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } },
    }),
  });
  return response;
}

// 1) Unauthenticated request must be 401.
const noToken = await rawPost({});
check('missing token is rejected with 401', noToken.status === 401, `HTTP ${noToken.status}`);
const badToken = await rawPost({ Authorization: 'Bearer definitely-not-a-valid-token' });
check('invalid token is rejected with 401', badToken.status === 401, `HTTP ${badToken.status}`);

const client = await connect(tokenA);
try {
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name);
  check('tools/list returns at least 3 tools', tools.length >= 3, `${tools.length}: ${names.join(', ')}`);
  check('every tool has description + typed JSON schema', tools.every((t) => t.description && t.inputSchema?.type === 'object' && t.inputSchema?.properties));
  check('has at least one read tool and one write tool', names.some((n) => /search|get|list/.test(n)) && names.some((n) => /create|update/.test(n)));

  // 2) Read tool.
  const search = await client.callTool({ name: 'search_items', arguments: { limit: 3 } });
  const searchJson = JSON.parse(search.content?.[0]?.text || '{}');
  check('search_items returns real app data', !search.isError && Array.isArray(searchJson.items), `count=${searchJson.count}`);

  // 3) Write tool -> create, chain list_my_items, chain update_item_status.
  const marker = `MCP smoke ${Date.now()}`;
  const create = await client.callTool({
    name: 'create_item',
    arguments: {
      title: marker,
      description: 'Synthetic report created by scripts/mcp-smoke-test.mjs',
      type: 'FOUND', category: 'Other', location: 'MCP test lab', contact_phone: '01012345678',
    },
  });
  const created = JSON.parse(create.content?.[0]?.text || '{}');
  const createdId = created.item?.id;
  check('create_item creates a report owned by token A user', !create.isError && Number.isInteger(createdId), `id=${createdId}`);

  const mine = await client.callTool({ name: 'list_my_items', arguments: { limit: 50 } });
  const mineJson = JSON.parse(mine.content?.[0]?.text || '{}');
  check('list_my_items contains the created report', !mine.isError && (mineJson.items || []).some((i) => i.id === createdId), `owner=${mineJson.owner_email}`);

  const update = await client.callTool({ name: 'update_item_status', arguments: { id: createdId, status: 'CLAIMED' } });
  const updated = JSON.parse(update.content?.[0]?.text || '{}');
  check('update_item_status updates the owner\'s report', !update.isError && updated.item?.status === 'CLAIMED', `status=${updated.item?.status}`);

  // 4) Per-user isolation with a second user's token.
  if (tokenB && createdId) {
    const clientB = await connect(tokenB);
    try {
      const mineB = await clientB.callTool({ name: 'list_my_items', arguments: { limit: 50 } });
      const mineBJson = JSON.parse(mineB.content?.[0]?.text || '{}');
      check('user B list_my_items does not include user A report', !mineB.isError && !(mineBJson.items || []).some((i) => i.id === createdId), `ownerB=${mineBJson.owner_email}`);
      const hijack = await clientB.callTool({ name: 'update_item_status', arguments: { id: createdId, status: 'RETURNED' } });
      check('user B cannot update user A report (403 error)', hijack.isError === true && /own reports|not authorized/i.test(hijack.content?.[0]?.text || ''), (hijack.content?.[0]?.text || '').slice(0, 120));
    } finally {
      await clientB.close();
    }
  } else {
    check('per-user isolation check (TOKEN_B provided)', true, 'skipped: no TOKEN_B');
  }

  // 5) Read-only token must be rejected for write tools.
  if (tokenRO) {
    const clientRO = await connect(tokenRO);
    try {
      const writeAttempt = await clientRO.callTool({
        name: 'create_item',
        arguments: {
          title: 'Readonly token should fail', description: 'Must be rejected', type: 'LOST',
          category: 'Other', location: 'Test', contact_phone: '01012345678',
        },
      });
      check('read-only token cannot create a report (403 error)', writeAttempt.isError === true && /read-only/i.test(writeAttempt.content?.[0]?.text || ''), (writeAttempt.content?.[0]?.text || '').slice(0, 120));
    } finally {
      await clientRO.close();
    }
  } else {
    check('read-only token rejection (TOKEN_READONLY provided)', true, 'skipped: no TOKEN_READONLY');
  }
} finally {
  await client.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
