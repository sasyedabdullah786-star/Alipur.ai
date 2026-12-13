import { Router } from 'express'
import { buildPublicHealthSummary } from '../services/resourceMonitor.js'

export const healthRouter = Router()
const started = Date.now()

healthRouter.get('/', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.json(buildPublicHealthSummary({ uptimeSeconds: Math.round((Date.now() - started) / 1000) }))
})
