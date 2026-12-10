import { createApp } from './app.js'
import { logger } from './lib/logger.js'

const port = Number(process.env.PORT || 3000)
const server = createApp().listen(port, '0.0.0.0', () => logger.info('server_listening', { port, env: process.env.NODE_ENV || 'development' }))

function shutdown(signal) {
  logger.info('server_shutdown', { signal })
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(1), 10_000).unref()
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('unhandledRejection', (reason) => logger.error('unhandled_rejection', { message: reason?.message || String(reason) }))
