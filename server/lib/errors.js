/** Application error with a safe, user-facing message and a stable machine code. */
export class AppError extends Error {
  constructor(message, { status = 500, code = 'ERROR', detail } = {}) {
    super(message)
    this.name = 'AppError'
    this.status = status
    this.code = code
    this.detail = detail
  }
}

export const notConfigured = (what, code) => new AppError(`${what} is not configured on the server.`, { status: 503, code })

/** Wrap async route handlers so rejected promises reach the error middleware. */
export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)
