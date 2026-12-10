/**
 * Lazy Firebase Admin access. Importing this file never loads firebase-admin, so the API can boot
 * (and /api/health can answer) even when credentials are missing. Tests inject fakes via __setForTests.
 */
let override = null
export function __setForTests(value) { override = value }

let appPromise = null
async function adminApp() {
  if (!process.env.FIREBASE_PROJECT_ID) return null
  if (!appPromise) {
    appPromise = (async () => {
      const { applicationDefault, getApps, initializeApp } = await import('firebase-admin/app')
      return getApps()[0] ?? initializeApp({ credential: applicationDefault(), projectId: process.env.FIREBASE_PROJECT_ID })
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
  return getFirestore(app)
}

export async function fieldValue() {
  if (override?.FieldValue) return override.FieldValue
  const { FieldValue } = await import('firebase-admin/firestore')
  return FieldValue
}

export const isFirebaseConfigured = () => Boolean(override ? override.db : process.env.FIREBASE_PROJECT_ID)
