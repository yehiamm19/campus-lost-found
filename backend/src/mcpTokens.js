// Parser for the shared MCP_TOKENS env value (also parsed independently by mcp-server).
// Format: token:email:role:scope, comma separated. scope is "readwrite" (default) or "read".
function parseMcpTokens(raw) {
  const entries = [];
  if (typeof raw !== 'string') return entries;
  for (const part of raw.split(',')) {
    const item = part.trim();
    if (!item) continue;
    const bits = item.split(':');
    if (bits.length < 3) continue;
    const [token, email, role, scope = 'readwrite'] = bits;
    if (!token || !email || !['user', 'admin'].includes(role) || !['read', 'readwrite'].includes(scope)) continue;
    entries.push({ token: token.trim(), email: email.trim().toLowerCase(), role, scope });
  }
  return entries;
}

// The in-app agent acts on behalf of the signed-in user, so it needs that user's
// readwrite token (a read-only token cannot create/update items).
function findAgentToken(raw, email) {
  if (typeof email !== 'string') return null;
  const wanted = email.trim().toLowerCase();
  const entries = parseMcpTokens(raw);
  const writable = entries.find((e) => e.email === wanted && e.scope === 'readwrite');
  return writable ? writable.token : null;
}

module.exports = { parseMcpTokens, findAgentToken };
