import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-config.json';

// Set VITE_USE_EMULATORS=true to run against a practice database on this computer.
const useEmulators = import.meta.env.VITE_USE_EMULATORS === 'true';

export const isConfigured = useEmulators || Boolean(firebaseConfig.projectId);

const app = initializeApp(
  isConfigured && !useEmulators ? firebaseConfig : { projectId: 'demo-service-timer', apiKey: 'demo' }
);
export const db = getFirestore(app);
export const auth = getAuth(app);

if (useEmulators) {
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
}
