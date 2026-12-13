import { useEffect, useState } from 'react';
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { auth, db, OperationType, type FirestoreErrorInfo } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import type {
  AIReviewItem,
  AdminUser,
  Chapter,
  Material,
  MCQItem,
  Subject,
  TestPaper,
  UserAttempt,
} from '../types';

export interface PortalDataState {
  subjects: Subject[];
  chapters: Chapter[];
  materials: Material[];
  mcqs: MCQItem[];
  tests: TestPaper[];
  aiReviews: AIReviewItem[];
  admins: AdminUser[];
  attempts: UserAttempt[];
  loading: boolean;
  dataError: string | null;
}

const LOCAL_ATTEMPTS_KEY = 'pt2y_guest_attempts';

function toTimestampMillis(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'object' && value !== null) {
    const maybeTs = value as { toMillis?: () => number; seconds?: number };
    if (typeof maybeTs.toMillis === 'function') {
      return maybeTs.toMillis();
    }
    if (typeof maybeTs.seconds === 'number') {
      return maybeTs.seconds * 1000;
    }
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const ms = new Date(value).getTime();
    return Number.isNaN(ms) ? 0 : ms;
  }
  return 0;
}

function sortByCreatedAtDesc<T extends { createdAt?: unknown }>(items: T[]): T[] {
  return [...items].sort(
    (a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt),
  );
}

function reportListenerError(
  error: unknown,
  operationType: OperationType,
  path: string,
  setDataError: (msg: string) => void,
): void {
  const errMsg = error instanceof Error ? error.message : String(error);
  const errInfo: FirestoreErrorInfo = {
    error: errMsg,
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
  setDataError(`Unable to load ${path}: ${errMsg}`);
}

export function getLocalAttempts(): UserAttempt[] {
  try {
    const raw = localStorage.getItem(LOCAL_ATTEMPTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalAttempt(attempt: UserAttempt): void {
  try {
    const existing = getLocalAttempts();
    const updated = [attempt, ...existing].slice(0, 50);
    localStorage.setItem(LOCAL_ATTEMPTS_KEY, JSON.stringify(updated));
  } catch {
    // ignore storage limits
  }
}

export function usePortalData(): PortalDataState & {
  refreshLocalAttempts: () => void;
} {
  const { user, authReady, isAdmin } = useAuth();
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [mcqs, setMcqs] = useState<MCQItem[]>([]);
  const [tests, setTests] = useState<TestPaper[]>([]);
  const [aiReviews, setAiReviews] = useState<AIReviewItem[]>([]);
  const [admins, setAdmins] = useState<AdminUser[]>([]);
  const [attempts, setAttempts] = useState<UserAttempt[]>(() => getLocalAttempts());
  const [loading, setLoading] = useState(true);
  const [dataError, setDataError] = useState<string | null>(null);

  const refreshLocalAttempts = () => {
    if (!user) {
      setAttempts(getLocalAttempts());
    }
  };

  useEffect(() => {
    if (!authReady) return;

    setDataError(null);
    const unsubscribers: Array<() => void> = [];
    const resolvedListeners = new Set<string>();
    const markResolved = (key: string) => {
      resolvedListeners.add(key);
      if (resolvedListeners.size >= 5) {
        setLoading(false);
      }
    };

    // 1. Subjects (public read)
    const subjQuery = query(collection(db, 'subjects'), orderBy('order', 'asc'), limit(100));
    unsubscribers.push(
      onSnapshot(
        subjQuery,
        (snap) => {
          setSubjects(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Subject)));
          markResolved('subjects');
        },
        (error) => {
          reportListenerError(error, OperationType.LIST, 'subjects', setDataError);
          markResolved('subjects');
        },
      ),
    );

    // 2. Chapters (public read)
    const chapQuery = query(collection(db, 'chapters'), orderBy('chapterNumber', 'asc'), limit(200));
    unsubscribers.push(
      onSnapshot(
        chapQuery,
        (snap) => {
          setChapters(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Chapter)));
          markResolved('chapters');
        },
        (error) => {
          reportListenerError(error, OperationType.LIST, 'chapters', setDataError);
          markResolved('chapters');
        },
      ),
    );

    // 3. Materials (Books, Notes, Past Papers)
    // Non-admin query omits compound orderBy('createdAt') to avoid requiring a composite Firestore index; sorted client-side below.
    const matQuery = isAdmin
      ? query(collection(db, 'materials'), orderBy('createdAt', 'desc'), limit(200))
      : query(
          collection(db, 'materials'),
          where('status', '==', 'published'),
          limit(200),
        );
    unsubscribers.push(
      onSnapshot(
        matQuery,
        (snap) => {
          const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Material));
          setMaterials(sortByCreatedAtDesc(rows));
          markResolved('materials');
        },
        (error) => {
          reportListenerError(error, OperationType.LIST, 'materials', setDataError);
          markResolved('materials');
        },
      ),
    );

    // 4. MCQs
    const mcqQuery = isAdmin
      ? query(collection(db, 'mcqs'), orderBy('createdAt', 'desc'), limit(300))
      : query(
          collection(db, 'mcqs'),
          where('status', '==', 'published'),
          limit(300),
        );
    unsubscribers.push(
      onSnapshot(
        mcqQuery,
        (snap) => {
          const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() } as MCQItem));
          setMcqs(sortByCreatedAtDesc(rows));
          markResolved('mcqs');
        },
        (error) => {
          reportListenerError(error, OperationType.LIST, 'mcqs', setDataError);
          markResolved('mcqs');
        },
      ),
    );

    // 5. Tests
    const testQuery = isAdmin
      ? query(collection(db, 'tests'), orderBy('createdAt', 'desc'), limit(100))
      : query(
          collection(db, 'tests'),
          where('status', '==', 'published'),
          limit(100),
        );
    unsubscribers.push(
      onSnapshot(
        testQuery,
        (snap) => {
          const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() } as TestPaper));
          setTests(sortByCreatedAtDesc(rows));
          markResolved('tests');
        },
        (error) => {
          reportListenerError(error, OperationType.LIST, 'tests', setDataError);
          markResolved('tests');
        },
      ),
    );

    // 6. Admin-only collections
    if (isAdmin) {
      const reviewQuery = query(
        collection(db, 'aiReviews'),
        orderBy('createdAt', 'desc'),
        limit(100),
      );
      unsubscribers.push(
        onSnapshot(
          reviewQuery,
          (snap) => {
            setAiReviews(snap.docs.map((d) => ({ id: d.id, ...d.data() } as AIReviewItem)));
          },
          (error) => {
            reportListenerError(error, OperationType.LIST, 'aiReviews', setDataError);
          },
        ),
      );

      const adminsQuery = query(collection(db, 'admins'), limit(50));
      unsubscribers.push(
        onSnapshot(
          adminsQuery,
          (snap) => {
            setAdmins(snap.docs.map((d) => ({ id: d.id, ...d.data() } as AdminUser)));
          },
          (error) => {
            reportListenerError(error, OperationType.LIST, 'admins', setDataError);
          },
        ),
      );
    } else {
      setAiReviews([]);
      setAdmins([]);
    }

    // 7. User test/quiz history
    if (user) {
      const attPath = `users/${user.uid}/attempts`;
      const attQuery = query(
        collection(db, attPath),
        orderBy('createdAt', 'desc'),
        limit(50),
      );
      unsubscribers.push(
        onSnapshot(
          attQuery,
          (snap) => {
            setAttempts(snap.docs.map((d) => ({ id: d.id, ...d.data() } as UserAttempt)));
          },
          (error) => {
            reportListenerError(error, OperationType.LIST, attPath, setDataError);
          },
        ),
      );
    } else {
      setAttempts(getLocalAttempts());
    }

    return () => {
      unsubscribers.forEach((unsub) => unsub());
    };
  }, [authReady, isAdmin, user]);

  return {
    subjects,
    chapters,
    materials,
    mcqs,
    tests,
    aiReviews,
    admins,
    attempts,
    loading,
    dataError,
    refreshLocalAttempts,
  };
}
