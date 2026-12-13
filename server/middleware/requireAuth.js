import { getAdminAuth } from '../services/firebaseAdmin.js'

export const adminUids = () => (process.env.ALIPUR_ADMIN_UIDS || '').split(',').map((item) => item.trim()).filter(Boolean)
export const adminEmails = () => (process.env.ALIPUR_ADMIN_EMAILS ?? 's.asyedabdullah786@gmail.com').split(',').map((item) => item.trim().toLowerCase()).filter(Boolean)

/** Verifies the Firebase ID token in `Authorization: Bearer …` and sets req.user. */
export async function requireAuth(req, res, next) {
  try {
    const auth = await getAdminAuth()
    if (!auth) return res.status(503).json({ error: 'Authentication is not configured on the server.', code: 'AUTH_NOT_CONFIGURED' })
    const header = req.headers.authorization || ''
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
    if (!token) return res.status(401).json({ error: 'Please sign in to continue.', code: 'AUTH_REQUIRED' })
    try {
      req.user = await auth.verifyIdToken(token)
    } catch {
      return res.status(401).json({ error: 'Your session has expired. Please sign in again.', code: 'AUTH_EXPIRED' })
    }
    return next()
  } catch (error) {
    return next(error)
  }
}

/** Only allow-listed UIDs or verified admin emails pass. Always mount after requireAuth. */
export function requireAdmin(req, res, next) {
  const uids = adminUids()
  const emails = adminEmails()
  if (!uids.length && !emails.length) return res.status(503).json({ error: 'Knowledge administration is not enabled. Configure ALIPUR_ADMIN_UIDS on the server.', code: 'ADMIN_NOT_CONFIGURED' })
  const uidOk = Boolean(req.user?.uid && uids.includes(req.user.uid))
  const emailOk = Boolean(req.user?.email && req.user?.email_verified === true && emails.includes(String(req.user.email).toLowerCase()))
  if (!uidOk && !emailOk) return res.status(403).json({ error: 'You do not have permission to manage the knowledge library.', code: 'ADMIN_REQUIRED' })
  return next()
}
