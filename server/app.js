import express from 'express'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { AppError } from './lib/errors.js'
import { logger, recordError } from './lib/logger.js'
import { buildCsp, inlineScriptHashes, requestId, securityHeaders } from './lib/security.js'
import { healthRouter } from './routes/health.js'
import { chatRouter } from './routes/chat.js'
import { knowledgeRouter } from './routes/knowledge.js'
import { adminRouter } from './routes/admin.js'
import { publicRouter } from './routes/public.js'

const here = path.dirname(fileURLToPath(import.meta.url))

export function createApp({ distDir = path.resolve(here, '../dist') } = {}) {
  const app = express()
  app.disable('x-powered-by')
  // Behind a platform proxy (Render, Fly, Cloud Run, nginx…) set TRUST_PROXY=1 so req.ip is the real client.
  const trust = process.env.TRUST_PROXY ?? (process.env.NODE_ENV === 'production' ? '1' : 'false')
  app.set('trust proxy', trust === 'true' ? true : trust === 'false' ? false : Number.isNaN(Number(trust)) ? trust : Number(trust))

  const hasBuild = existsSync(path.join(distDir, 'index.html'))
  const indexHtml = hasBuild ? readFileSync(path.join(distDir, 'index.html'), 'utf8') : ''
  const csp = hasBuild ? buildCsp({ scriptHashes: inlineScriptHashes(indexHtml) }) : null

  app.use(requestId)
  app.use(securityHeaders({ csp }))
  app.use((req, res, next) => {
    if (!req.path.startsWith('/api/') || req.path === '/api/health') return next()
    const started = process.hrtime.bigint()
    res.on('finish', () => logger.info('request', { id: req.id, method: req.method, path: req.path, status: res.statusCode, ms: Math.round(Number(process.hrtime.bigint() - started) / 1e6) }))
    return next()
  })
  app.use('/api', (req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next() })

  // Chat and public routes only ever receive small JSON; ingestion/admin may carry larger payloads.
  app.use('/api/chat', express.json({ limit: '32kb' }))
  app.use('/api', express.json({ limit: '512kb' }))

  app.use('/api/health', healthRouter)
  app.use('/api/chat', chatRouter)
  app.use('/api/knowledge', knowledgeRouter)
  app.use('/api/admin', adminRouter)
  app.use('/api', publicRouter)
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.', code: 'NOT_FOUND' }))

  if (hasBuild) {
    app.use('/assets', express.static(path.join(distDir, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }))
    app.use(express.static(distDir, { index: false, maxAge: '1h' }))
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache')
      res.sendFile(path.join(distDir, 'index.html'))
    })
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err)
    let status = Number.isInteger(err.status) ? err.status : 500
    let message = err instanceof AppError || status < 500 ? err.message : 'Something went wrong. Please try again.'
    let code = err.code || (status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST')
    if (typeof err.type === 'string' && err.type.startsWith('entity.')) {
      status = err.type === 'entity.too.large' ? 413 : 400
      message = status === 413 ? 'That request is too large.' : 'The request could not be read.'
      code = status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON'
    }
    if (status >= 500) {
      logger.error('request_failed', { id: req.id, path: req.path, code, message: err.message })
      recordError({ id: req.id, method: req.method, path: req.path, status, code, message: err.message })
    }
    res.status(status).json({ error: message, code, request_id: req.id })
  })
  return app
}
