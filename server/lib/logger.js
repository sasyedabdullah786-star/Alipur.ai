/**
 * Structured JSON logs (one line per event). Request bodies, questions and tokens are never logged:
 * only event names, ids, status codes and durations. Fields whose names look secret are redacted.
 */
const SECRET = /key|token|secret|authorization|password|cookie|credential/i
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 }

function redact(value, depth = 0) {
  if (value == null || typeof value !== 'object' || depth > 3) return value
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1))
  const out = {}
  for (const [k, v] of Object.entries(value)) out[k] = SECRET.test(k) ? '[redacted]' : redact(v, depth + 1)
  return out
}

export function log(level, event, fields = {}) {
  const threshold = LEVELS[process.env.LOG_LEVEL || 'info'] ?? LEVELS.info
  if (LEVELS[level] < threshold) return
  const line = JSON.stringify({ t: new Date().toISOString(), level, event, ...redact(fields) })
  if (level === 'error' || level === 'warn') console.error(line)
  else console.log(line)
}
export const logger = {
  debug: (event, fields) => log('debug', event, fields),
  info: (event, fields) => log('info', event, fields),
  warn: (event, fields) => log('warn', event, fields),
  error: (event, fields) => log('error', event, fields),
}

// Recent server-side errors for the admin "Activity" view. In memory: resets on restart / per instance.
const ring = []
export function recordError(entry) {
  ring.unshift({ at: new Date().toISOString(), ...redact(entry) })
  if (ring.length > 100) ring.pop()
}
export const recentErrors = () => ring.slice()
export const clearRecentErrors = () => { ring.length = 0 }
