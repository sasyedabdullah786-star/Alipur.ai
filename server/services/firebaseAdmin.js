import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Lazy Firebase Admin access. Importing this file never loads firebase-admin, so the API can boot
 * (and /api/health can answer) even when credentials are missing. Tests inject fakes via __setForTests.
 */
let override = null
export function __setForTests(value) { override = value }

const configPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../firebase-applet-config.json')
function readAppletConfig() {
  if (!existsSync(configPath)) return null
  try {
    const parsed = JSON.parse(readFileSync(configPath, 'utf8'))
    if (!parsed?.projectId || parsed.projectId === 'remixed-project-id') return null
    return parsed
  } catch {
    return null
  }
}

function resolveFirebaseTarget() {
  const cfg = readAppletConfig()
  const projectId = process.env.FIREBASE_PROJECT_ID || cfg?.projectId || null
  const databaseId = process.env.FIRESTORE_DATABASE_ID || cfg?.firestoreDatabaseId || null
  return { projectId, databaseId }
}

let appPromise = null
async function adminApp() {
  const { projectId } = resolveFirebaseTarget()
  if (!projectId) return null
  if (!appPromise) {
    appPromise = (async () => {
      const { applicationDefault, getApps, initializeApp } = await import('firebase-admin/app')
      const existing = getApps()[0]
      if (existing) return existing
      try {
        return initializeApp({ credential: applicationDefault(), projectId })
      } catch {
        return initializeApp({ projectId })
      }
    })()
  }
  return appPromise
}

export async function getAdminAuth() {
  if (override && 'auth' in override) return override.auth
  const app = await adminApp()
  if (!app) return null
  const { getAuth } = await import('firebase-admin/auth')
  return getAuth(app)
}

export async function getKnowledgeDb() {
  if (override && 'db' in override) return override.db
  const app = await adminApp()
  if (!app) return null
  const { getFirestore } = await import('firebase-admin/firestore')
  const { databaseId } = resolveFirebaseTarget()
  return databaseId && databaseId !== '(default)' ? getFirestore(app, databaseId) : getFirestore(app)
}

export async function fieldValue() {
  if (override?.FieldValue) return override.FieldValue
  const { FieldValue } = await import('firebase-admin/firestore')
  return FieldValue
}

export const isFirebaseConfigured = () => Boolean(override ? override.db : resolveFirebaseTarget().projectId)
