import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  getFirestore,
  Firestore,
  CACHE_SIZE_UNLIMITED,
} from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { getAnalytics, isSupported } from 'firebase/analytics';

// Firebase web config. These values are public by design (access is enforced by
// firestore.rules); VITE_FIREBASE_* environment variables override them (see .env.example).
const env = import.meta.env;
const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || 'AIzaSyDuRXRbI8Qwj7rYllCwhVEJOeqEm3cqnro',
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || 'zuhaia-lengawi.firebaseapp.com',
  projectId: env.VITE_FIREBASE_PROJECT_ID || 'zuhaia-lengawi',
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || 'zuhaia-lengawi.firebasestorage.app',
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || '926937604159',
  appId: env.VITE_FIREBASE_APP_ID || '1:926937604159:web:56bfbcf376e7d6a8cd988a',
  measurementId: env.VITE_FIREBASE_MEASUREMENT_ID || 'G-TDRM5SJJ25',
};

export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

// Firestore with a persistent multi-tab IndexedDB cache to minimise reads across tabs & reloads.
let firestoreDb: Firestore;
try {
  firestoreDb = initializeFirestore(app, {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager(),
      cacheSizeBytes: CACHE_SIZE_UNLIMITED,
    }),
    experimentalAutoDetectLongPolling: true,
  });
} catch {
  // Fallback for restricted browser sandboxes / private browsing.
  firestoreDb = getFirestore(app);
}

export const db = firestoreDb;
export const auth = getAuth(app);

// Google Analytics (browser-only, guarded by isSupported).
if (firebaseConfig.measurementId) {
  isSupported()
    .then((supported) => {
      if (supported) getAnalytics(app);
    })
    .catch(() => undefined);
}
