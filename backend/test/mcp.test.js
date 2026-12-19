// Unit tests for the bonus MCP token parser and LLM decision parser (no network/DB).
process.env.DB_NAME = process.env.DB_NAME || 'lostfound-test';
process.env.DB_USER = process.env.DB_USER || 'test';
process.env.DB_PASSWORD = process.env.DB_PASSWORD || 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseMcpTokens, findAgentToken } = require('../src/mcpTokens');
const { parseLlmDecision } = require('../src/agent');

test('parses MCP_TOKENS entries with email, role and scope', () => {
  const raw = 'tok-a:alice@example.com:user:readwrite,tok-b:bob@example.com:user:read,tok-c:admin@example.com:admin';
  const entries = parseMcpTokens(raw);
  assert.equal(entries.length, 3);
  assert.deepEqual(entries[0], { token: 'tok-a', email: 'alice@example.com', role: 'user', scope: 'readwrite' });
  assert.equal(entries[1].scope, 'read');
  assert.equal(entries[2].scope, 'readwrite');
  assert.equal(entries[2].role, 'admin');
});

test('ignores malformed MCP_TOKENS entries and validates roles/scopes', () => {
  const raw = 'bad-entry,tok-a:a@example.com:user:readwrite,tok-b:b@example.com:superuser:readwrite,tok-c:c@example.com:user:write';
  const entries = parseMcpTokens(raw);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].email, 'a@example.com');
});

test('findAgentToken picks the readwrite token for the user, not read-only', () => {
  const raw = 'tok-ro:alice@example.com:user:read,tok-rw:alice@example.com:user:readwrite,tok-bob:bob@example.com:user:readwrite';
  assert.equal(findAgentToken(raw, 'alice@example.com'), 'tok-rw');
  assert.equal(findAgentToken(raw, 'ALICE@example.com'), 'tok-rw');
  assert.equal(findAgentToken(raw, 'nobody@example.com'), null);
  assert.equal(findAgentToken('tok-ro:alice@example.com:user:read', 'alice@example.com'), null);
});

test('parseLlmDecision parses a tool_call JSON (plain and fenced)', () => {
  const d1 = parseLlmDecision('{"type":"tool_call","tool":"search_items","arguments":{"query":"keys"}}');
  assert.equal(d1.type, 'tool_call');
  assert.equal(d1.tool, 'search_items');
  assert.deepEqual(d1.arguments, { query: 'keys' });
  const d2 = parseLlmDecision('```json\n{"type":"tool_call","tool":"list_my_items","arguments":{}}\n```');
  assert.equal(d2.type, 'tool_call');
  assert.equal(d2.tool, 'list_my_items');
});

test('parseLlmDecision parses final answers and tolerates shorthand keys', () => {
  const d1 = parseLlmDecision('{"type":"final","answer":"Done"}');
  assert.deepEqual(d1, { type: 'final', answer: 'Done' });
  const d2 = parseLlmDecision('{"answer":"Inferred final"}');
  assert.deepEqual(d2, { type: 'final', answer: 'Inferred final' });
  const d3 = parseLlmDecision('{"tool":"get_item","arguments":{"id":3}}');
  assert.equal(d3.type, 'tool_call');
  assert.equal(d3.tool, 'get_item');
});

test('parseLlmDecision rejects malformed or unsafe decisions', () => {
  assert.throws(() => parseLlmDecision('not json'));
  assert.throws(() => parseLlmDecision('{"type":"tool_call","arguments":{}}'));
  assert.throws(() => parseLlmDecision('{"type":"tool_call","tool":"x","arguments":[1,2]}'));
  assert.throws(() => parseLlmDecision('{"type":"final","answer":""}'));
});
