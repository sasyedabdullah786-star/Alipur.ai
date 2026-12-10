import { getKnowledgeDb, fieldValue } from './firebaseAdmin.js'
import { logger } from '../lib/logger.js'

const COLLECTION = 'alipur_audit_log'

/** Record an administrative action. Best effort: a failed audit write never blocks the action itself. */
export async function audit({ actor, action, target = null, detail = {} }) {
  logger.info('admin_action', { actor, action, target })
  try {
    const db = await getKnowledgeDb()
    if (!db) return
    const FV = await fieldValue()
    await db.collection(COLLECTION).add({ actor, action, target, detail, at: new Date().toISOString(), ts: FV.serverTimestamp() })
  } catch (error) {
    logger.warn('audit_write_failed', { message: error?.message })
  }
}

export async function listAudit(limit = 50) {
  const db = await getKnowledgeDb()
  if (!db) return []
  const snap = await db.collection(COLLECTION).orderBy('at', 'desc').limit(Math.min(200, Math.max(1, limit))).get()
  return snap.docs.map((doc) => ({ id: doc.id, ...doc.data(), ts: undefined }))
}
