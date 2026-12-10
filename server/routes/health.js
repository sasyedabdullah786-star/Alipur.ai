import { Router } from 'express'

export const healthRouter = Router()
const started = Date.now()
healthRouter.get('/', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.json({ ok: true, service: 'alipur-ai-api', version: process.env.npm_package_version || '0.11.0', uptime_s: Math.round((Date.now() - started) / 1000) })
})
