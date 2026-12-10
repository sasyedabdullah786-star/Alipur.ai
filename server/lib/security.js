import { createHash, randomBytes } from 'node:crypto'

/** Attach a request id (reused from a sane inbound header, otherwise generated). */
export function requestId(req, res, next) {
  const inbound = req.headers['x-request-id']
  req.id = typeof inbound === 'string' && /^[\w.-]{8,64}$/.test(inbound) ? inbound : randomBytes(8).toString('hex')
  res.setHeader('X-Request-Id', req.id)
  next()
}

/** SHA-256 hashes of inline <script> blocks, so the CSP can allow the theme bootstrap without 'unsafe-inline'. */
export function inlineScriptHashes(html) {
  const hashes = []
  const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi
  let match
  while ((match = re.exec(html))) {
    if (match[1].trim()) hashes.push(`'sha256-${createHash('sha256').update(match[1]).digest('base64')}'`)
  }
  return hashes
}

export function buildCsp({ scriptHashes = [] } = {}) {
  return [
    "default-src 'self'",
    `script-src 'self' https://apis.google.com https://www.gstatic.com ${scriptHashes.join(' ')}`.trim(),
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com",
    "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ')
}

/**
 * Baseline security headers. CSP_MODE: "report-only" (default — observe in the browser console
 * before enforcing), "enforce", or "off". COOP stays `same-origin-allow-popups` so Google sign-in
 * popups keep working.
 */
export function securityHeaders({ csp, mode = process.env.CSP_MODE || 'report-only', production = process.env.NODE_ENV === 'production' } = {}) {
  return (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()')
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups')
    res.setHeader('X-DNS-Prefetch-Control', 'off')
    res.removeHeader?.('X-Powered-By')
    if (production && (req.secure || req.headers['x-forwarded-proto'] === 'https')) {
      res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains')
    }
    if (csp && mode !== 'off') {
      res.setHeader(mode === 'enforce' ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only', csp)
    }
    next()
  }
}
