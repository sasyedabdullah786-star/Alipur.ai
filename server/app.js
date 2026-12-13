import express from 'express'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { AppError } from './lib/errors.js'
import { logger, recordError } from './lib/logger.js'
import { buildCsp, inlineScriptHashes, requestId, securityHeaders } from './lib/security.js'
import { renderPage, requireSiteAccess } from './lib/siteAccess.js'
import { healthRouter } from './routes/health.js'
import { chatRouter } from './routes/chat.js'
import { knowledgeRouter } from './routes/knowledge.js'
import { adminRouter } from './routes/admin.js'
import { publicRouter } from './routes/public.js'
import { feedbackRouter } from './routes/feedback.js'
import { recordApiSample } from './services/resourceMonitor.js'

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
    const rawPath = req.originalUrl?.split('?')[0] || req.path
    if (!rawPath.startsWith('/api/') || rawPath === '/api/health' || rawPath === '/api/admin/errors') return next()
    const started = process.hrtime.bigint()
    res.on('finish', () => {
      const ms = Math.round(Number(process.hrtime.bigint() - started) / 1e6)
      recordApiSample({ status: res.statusCode, durationMs: ms })
      logger.info('request', { id: req.id, method: req.method, path: rawPath, status: res.statusCode, ms })
    })
    return next()
  })
  app.use('/api', (req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next() })

  // Chat and feedback routes only ever receive small JSON; backup endpoints accept up to 5mb JSON for admin bundles.
  app.use('/api/chat', express.json({ limit: '32kb' }))
  app.use('/api/feedback', express.json({ limit: '16kb' }))
  app.use('/api/admin/backup', express.json({ limit: '5mb' }))
  app.use('/api', express.json({ limit: '512kb' }))

  app.use('/api/health', healthRouter)
  app.use('/api/chat', requireSiteAccess, chatRouter)
  app.use('/api/feedback', feedbackRouter)
  app.use('/api/knowledge', knowledgeRouter)
  app.use('/api/admin', adminRouter)
  app.use('/api', publicRouter)
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.', code: 'NOT_FOUND' }))

  const DEFAULT_SITE_ORIGIN = 'https://alipur.ai.studio'
  const PUBLIC_SITEMAP_ROUTES = [
    { path: '/', changefreq: 'weekly', priority: '1.0' },
    { path: '/chat', changefreq: 'weekly', priority: '0.9' },
    { path: '/about', changefreq: 'monthly', priority: '0.8' },
    { path: '/knowledge', changefreq: 'monthly', priority: '0.8' },
    { path: '/sources', changefreq: 'weekly', priority: '0.8' },
    { path: '/project', changefreq: 'monthly', priority: '0.7' },
    { path: '/abdi', changefreq: 'monthly', priority: '0.7' },
    { path: '/abdi-x-code', changefreq: 'monthly', priority: '0.6' },
    { path: '/faq', changefreq: 'monthly', priority: '0.7' },
    { path: '/contact', changefreq: 'monthly', priority: '0.6' },
    { path: '/privacy', changefreq: 'yearly', priority: '0.5' },
  ]
  const resolveSiteOrigin = (req) => {
    const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim()
    if (
      /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(rawHost) &&
      !rawHost.startsWith('127.0.0.1') &&
      !rawHost.startsWith('localhost') &&
      !/\.run\.app(?::\d+)?$/i.test(rawHost)
    ) {
      const proto = req.headers['x-forwarded-proto'] === 'http' ? 'http' : 'https'
      return `${proto}://${rawHost}`
    }
    const envUrl = String(process.env.APP_URL || '').trim().replace(/\/+$/, '')
    if (/^https?:\/\/[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(envUrl) && !/\.run\.app(?::\d+)?$/i.test(envUrl)) {
      return envUrl
    }
    return DEFAULT_SITE_ORIGIN
  }

  app.get('/robots.txt', (req, res) => {
    const origin = resolveSiteOrigin(req)
    res.type('text/plain; charset=utf-8').send([
      'User-agent: *',
      'Allow: /',
      'Disallow: /api/',
      'Disallow: /admin',
      'Disallow: /auth',
      'Disallow: /login',
      'Disallow: /settings',
      '',
      `Sitemap: ${origin}/sitemap.xml`,
      '',
    ].join('\n'))
  })

  app.get('/sitemap.xml', (req, res) => {
    const origin = resolveSiteOrigin(req)
    const urls = PUBLIC_SITEMAP_ROUTES.map(
      (r) => `  <url>\n    <loc>${origin}${r.path}</loc>\n    <changefreq>${r.changefreq}</changefreq>\n    <priority>${r.priority}</priority>\n  </url>`,
    ).join('\n')
    res.type('application/xml; charset=utf-8').send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
    )
  })

  if (hasBuild) {
    app.use('/assets', express.static(path.join(distDir, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }))
    app.use(express.static(distDir, { index: false, maxAge: '1h' }))
    app.get('*', async (req, res, next) => {
      try {
        res.setHeader('Cache-Control', 'no-cache')
        res.type('html').send(await renderPage(indexHtml, req.path, resolveSiteOrigin(req)))
      } catch (error) {
        next(error)
      }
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
      const fullPath = req.originalUrl?.split('?')[0] || req.path
      logger.error('request_failed', { id: req.id, path: fullPath, code, message: err.message })
      recordError({ id: req.id, method: req.method, path: fullPath, status, code, message: err.message })
    }
    res.status(status).json({ error: message, code, request_id: req.id })
  })
  return app
}
