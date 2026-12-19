// In-app AI assistant endpoint: multi-turn typed chat via Gemini + remote MCP.
// The API key is used server-side only and never leaves the server.
const express = require('express');
const config = require('../config');
const { requireLogin } = require('../auth');
const { findAgentToken } = require('../mcpTokens');
const { runAgent } = require('../agent');

function createAgentRouter({ limiters = {} } = {}) {
  const router = express.Router();
  const passthrough = (req, res, next) => next();
  const mutationLimiter = limiters.mutation || passthrough;

  router.post('/chat', requireLogin, mutationLimiter, async (req, res) => {
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (message.length < 2 || message.length > 2000) {
      return res.status(400).json({ errors: ['Message must be between 2 and 2000 characters.'] });
    }
    let history = [];
    if (Array.isArray(req.body?.history)) {
      history = req.body.history
        .slice(-12)
        .filter((item) => item && ['user', 'assistant'].includes(item.role) && typeof item.text === 'string')
        .map((item) => ({ role: item.role, text: item.text.slice(0, 4000) }));
    }
    const token = findAgentToken(config.mcp.tokensRaw, req.user.email);
    if (!token) {
      return res.status(403).json({
        errors: [
          `No read/write MCP token is mapped to ${req.user.email}. Ask an admin to add this account to MCP_TOKENS.`,
        ],
      });
    }
    try {
      const result = await runAgent({ message, token, user: req.user, history });
      res.json(result);
    } catch (err) {
      console.error(`[agent] error user=${req.user.email}: ${err.message}`);
      res.status(502).json({ errors: [`AI agent failed: ${err.message}`] });
    }
  });

  return router;
}

module.exports = createAgentRouter;
