import { initializeApp, getApps } from 'firebase/app'
import { getAuth } from 'firebase/auth'

const required = ['VITE_FIREBASE_API_KEY','VITE_FIREBASE_AUTH_DOMAIN','VITE_FIREBASE_PROJECT_ID','VITE_FIREBASE_APP_ID'] as const
const missing = required.filter(key => !import.meta.env[key])
const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}

export const firebaseConfigured = missing.length === 0
export const firebaseApp = firebaseConfigured
  ? (getApps()[0] ?? initializeApp(config))
  : null
export const firebaseAuth = firebaseApp ? getAuth(firebaseApp) : null
