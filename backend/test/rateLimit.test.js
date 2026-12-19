// Unit tests for the in-memory rate limiter. Run with: npm test (no database needed).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createRateLimiter } = require('../src/rateLimit');

function fakeResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test('allows requests up to the limit then returns 429 with Retry-After', () => {
  let clock = 1_000_000;
  const limiter = createRateLimiter({ windowMs: 60_000, max: 2, now: () => clock });
  const req = { ip: '10.0.0.1' };
  try {
    for (let i = 0; i < 2; i += 1) {
      const res = fakeResponse();
      let called = false;
      limiter(req, res, () => { called = true; });
      assert.equal(called, true);
      assert.equal(res.statusCode, 200);
    }
    const blocked = fakeResponse();
    let called = false;
    limiter(req, blocked, () => { called = true; });
    assert.equal(called, false);
    assert.equal(blocked.statusCode, 429);
    assert.match(blocked.body.errors[0], /Too many/);
    assert.ok(Number(blocked.headers['retry-after']) >= 1);
    assert.equal(blocked.headers['ratelimit-limit'], '2');

    // Another client is not affected.
    const other = fakeResponse();
    let otherCalled = false;
    limiter({ ip: '10.0.0.2' }, other, () => { otherCalled = true; });
    assert.equal(otherCalled, true);

    // After the window resets, the first client is allowed again.
    clock += 60_001;
    const afterReset = fakeResponse();
    let resetCalled = false;
    limiter(req, afterReset, () => { resetCalled = true; });
    assert.equal(resetCalled, true);
  } finally {
    limiter.stop();
  }
});
