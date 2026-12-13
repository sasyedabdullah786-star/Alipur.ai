import { initializeApp, getApps } from 'firebase/app'
import { getAuth } from 'firebase/auth'
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore'
import appletConfig from '../../firebase-applet-config.json'

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || appletConfig.apiKey,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || appletConfig.authDomain,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || appletConfig.projectId,
  appId: import.meta.env.VITE_FIREBASE_APP_ID || appletConfig.appId,
}

const databaseId = appletConfig.firestoreDatabaseId
const hasPlaceholders = !config.projectId || config.projectId === 'remixed-project-id'

export const firebaseConfigured = Boolean(
  !hasPlaceholders && config.apiKey && config.authDomain && config.projectId && config.appId,
)

export const firebaseApp = firebaseConfigured
  ? (getApps()[0] ?? initializeApp(config))
  : null

export const firebaseAuth = firebaseApp ? getAuth(firebaseApp) : null
export const firebaseDb = firebaseApp
  ? (databaseId && databaseId !== '(default)' ? getFirestore(firebaseApp, databaseId) : getFirestore(firebaseApp))
  : null

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string
  operationType: OperationType
  path: string | null
  authInfo: {
    userId?: string | null
    email?: string | null
    emailVerified?: boolean | null
    isAnonymous?: boolean | null
    tenantId?: string | null
    providerInfo?: {
      providerId?: string | null
      email?: string | null
    }[]
  }
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const user = firebaseAuth?.currentUser
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: user?.uid,
      email: user?.email,
      emailVerified: user?.emailVerified,
      isAnonymous: user?.isAnonymous,
      tenantId: user?.tenantId,
      providerInfo: user?.providerData?.map((provider) => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || [],
    },
    operationType,
    path,
  }
  console.error('Firestore Error: ', JSON.stringify(errInfo))
  throw new Error(JSON.stringify(errInfo))
}

async function testConnection() {
  if (!firebaseDb) return
  try {
    await getDocFromServer(doc(firebaseDb, 'test', 'connection'))
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.')
    }
  }
}

void testConnection()
