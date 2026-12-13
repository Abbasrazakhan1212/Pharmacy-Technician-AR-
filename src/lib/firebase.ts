import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);
storage.maxUploadRetryTime = 5000;

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const BOOTSTRAPPED_ADMIN_EMAIL = 'zmehak226@gmail.com';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration. Client is offline.');
    }
  }
}

testConnection();

export interface FirebaseHealthReport {
  authInitialized: boolean;
  firestoreConnected: boolean;
  storageConfigured: boolean;
  projectId: string;
  firestoreDatabaseId: string;
  storageBucket: string;
  error?: string;
}

export async function checkFirebaseHealth(): Promise<FirebaseHealthReport> {
  const baseReport: FirebaseHealthReport = {
    authInitialized: Boolean(auth && auth.app),
    firestoreConnected: false,
    storageConfigured: Boolean(firebaseConfig.storageBucket),
    projectId: firebaseConfig.projectId,
    firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
    storageBucket: firebaseConfig.storageBucket,
  };

  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { ...baseReport, firestoreConnected: true };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    // A permission-denied response proves Firestore responded online and security rules are active.
    if (
      msg.toLowerCase().includes('permission-denied') ||
      msg.toLowerCase().includes('missing or insufficient permissions')
    ) {
      return { ...baseReport, firestoreConnected: true };
    }
    return {
      ...baseReport,
      firestoreConnected: false,
      error: msg.includes('offline')
        ? 'Firestore client is offline or unreachable.'
        : msg,
    };
  }
}

export { firebaseConfig };
