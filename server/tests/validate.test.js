import test from 'node:test'
import assert from 'node:assert/strict'
import { httpsUrl, int, isPrivateHost, oneOf, str } from '../lib/validate.js'
import { createRateLimiter } from '../lib/rateLimit.js'

test('httpsUrl accepts public https only', () => {
  assert.ok(httpsUrl('https://alipur.info/x'))
  for (const bad of ['http://alipur.info', 'https://localhost/x', 'https://127.0.0.1/', 'https://10.0.0.5/', 'https://169.254.169.254/', 'javascript:alert(1)', 'not a url', 'https://user:pw@example.org/'])
    assert.ok(!httpsUrl(bad), bad)
})
test('isPrivateHost', () => { assert.ok(isPrivateHost('192.168.1.1')); assert.ok(!isPrivateHost('example.org')) })
test('str/int/oneOf clamp input', () => {
  assert.equal(str('  hi  ', { max: 10 }), 'hi'); assert.equal(str(5), ''); assert.equal(str('x'.repeat(50), { max: 5 }).length, 5)
  assert.equal(int('999', 5, 1, 20), 20); assert.equal(int('abc', 5, 1, 20), 5); assert.equal(oneOf('z', ['a'], 'a'), 'a')
})
test('rate limiter blocks after max and resets after the window', () => {
  let t = 0
  const lim = createRateLimiter({ windowMs: 1000, max: 2, now: () => t })
  const mk = () => { const r = { headers: {}, code: 200, setHeader(k, v) { this.headers[k] = v }, status(c) { this.code = c; return this }, json() { return this } }; return r }
  const call = () => { const res = mk(); let passed = false; lim({ ip: '1.1.1.1' }, res, () => { passed = true }); return { passed, res } }
  assert.ok(call().passed); assert.ok(call().passed)
  const blocked = call(); assert.ok(!blocked.passed); assert.equal(blocked.res.code, 429); assert.ok(blocked.res.headers['Retry-After'])
  t = 1500; assert.ok(call().passed)
  lim.stop()
})
