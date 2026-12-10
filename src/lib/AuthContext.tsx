import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  GoogleAuthProvider, createUserWithEmailAndPassword, onAuthStateChanged, sendPasswordResetEmail, signInWithEmailAndPassword, signInWithPopup, signOut, type User,
} from 'firebase/auth'
import { firebaseAuth, firebaseConfigured } from './firebase'

type AuthValue = {
  user: User | null
  loading: boolean
  configured: boolean
  signIn: (email: string, password: string) => Promise<void>
  signUp: (email: string, password: string) => Promise<void>
  googleSignIn: () => Promise<void>
  resetPassword: (email: string) => Promise<void>
  logout: () => Promise<void>
  /** Fresh ID token for calling the admin API; null when signed out. */
  getIdToken: () => Promise<string | null>
}
const AuthContext = createContext<AuthValue | null>(null)

const needAuth = () => {
  if (!firebaseAuth) throw new Error('Sign-in is not set up on this deployment yet.')
  return firebaseAuth
}

/** Friendly messages for the Firebase error codes people actually hit. */
export function authMessage(error: unknown): string {
  const code = (error as { code?: string })?.code || ''
  const map: Record<string, string> = {
    'auth/invalid-credential': 'That email and password do not match. Check them and try again.',
    'auth/wrong-password': 'That email and password do not match. Check them and try again.',
    'auth/user-not-found': 'That email and password do not match. Check them and try again.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/email-already-in-use': 'An account with this email already exists. Try signing in instead.',
    'auth/weak-password': 'Choose a password with at least 6 characters.',
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
    'auth/network-request-failed': 'No connection. Check your internet and try again.',
    'auth/popup-closed-by-user': 'The Google window was closed before finishing.',
    'auth/cancelled-popup-request': 'The Google window was closed before finishing.',
    'auth/popup-blocked': 'Your browser blocked the Google window. Allow pop-ups for this site and try again.',
    'auth/user-disabled': 'This account has been disabled. Contact the project team.',
    'auth/unauthorized-domain': 'This website address is not authorised for sign-in yet.',
  }
  return map[code] || (error instanceof Error && !code ? error.message : 'Something went wrong. Please try again.')
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    if (!firebaseAuth) { setLoading(false); return }
    return onAuthStateChanged(firebaseAuth, (value) => { setUser(value); setLoading(false) })
  }, [])
  const value = useMemo<AuthValue>(() => ({
    user, loading, configured: firebaseConfigured,
    signIn: async (email, password) => { await signInWithEmailAndPassword(needAuth(), email, password) },
    signUp: async (email, password) => { await createUserWithEmailAndPassword(needAuth(), email, password) },
    googleSignIn: async () => { await signInWithPopup(needAuth(), new GoogleAuthProvider()) },
    resetPassword: async (email) => { await sendPasswordResetEmail(needAuth(), email) },
    logout: async () => { if (firebaseAuth) await signOut(firebaseAuth) },
    getIdToken: async () => (user ? user.getIdToken() : null),
  }), [user, loading])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside AuthProvider')
  return value
}
