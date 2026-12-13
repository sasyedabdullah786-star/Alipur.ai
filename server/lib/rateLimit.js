export function clientIp(req) {
  // req.ip honours the `trust proxy` setting (see index.js), so it is the real client behind a proxy.
  return req.ip || req.socket?.remoteAddress || 'unknown'
}

/**
 * Fixed-window, in-memory limiter. Per instance: if you run several instances behind a load
 * balancer, put a shared limiter (or the platform's) in front. Sends standard RateLimit-* headers.
 */
export function createRateLimiter({ windowMs = 60_000, max = 30, message = 'Too many requests. Please wait a moment and try again.', code = 'RATE_LIMITED', key = clientIp, now = Date.now } = {}) {
  const hits = new Map()
  const sweeper = setInterval(() => {
    const t = now()
    for (const [k, v] of hits) if (t - v.start >= windowMs) hits.delete(k)
  }, Math.max(windowMs, 30_000))
  sweeper.unref?.()

  function limiter(req, res, next) {
    const id = String(key(req))
    const t = now()
    if (hits.size > 50_000) hits.clear() // hard memory cap against key-flooding
    let entry = hits.get(id)
    if (!entry || t - entry.start >= windowMs) {
      entry = { start: t, count: 0 }
      hits.set(id, entry)
    }
    entry.count += 1
    const limit = typeof max === 'function' ? max() : max
    res.setHeader('RateLimit-Limit', String(limit))
    res.setHeader('RateLimit-Remaining', String(Math.max(0, limit - entry.count)))
    if (entry.count > limit) {
      const retry = Math.max(1, Math.ceil((entry.start + windowMs - t) / 1000))
      res.setHeader('Retry-After', String(retry))
      return res.status(429).json({ error: message, code, retry_after: retry })
    }
    return next()
  }
  limiter.size = () => hits.size
  limiter.stop = () => clearInterval(sweeper)
  return limiter
}
