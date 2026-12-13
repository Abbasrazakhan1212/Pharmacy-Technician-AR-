import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  KeyRound,
  Megaphone,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useAdSense } from '../context/AdSenseContext';
import { apiFetchJson } from '../lib/apiClient';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  checkFirebaseHealth,
  firebaseConfig,
  type FirebaseHealthReport,
} from '../lib/firebase';

interface ServerHealthState {
  checked: boolean;
  ok: boolean;
  geminiConfigured: boolean;
  uploadsCount?: number;
  model?: string;
  error?: string;
}

export function SetupGuideView() {
  const { settings, isAdSenseActive, isValidPublisherId } = useAdSense();
  const [fbHealth, setFbHealth] = useState<FirebaseHealthReport | null>(null);
  const [storageBucketReady, setStorageBucketReady] = useState<boolean | null>(null);
  const [serverHealth, setServerHealth] = useState<ServerHealthState>({
    checked: false,
    ok: false,
    geminiConfigured: false,
  });
  const [checking, setChecking] = useState(false);

  const runDiagnostics = useCallback(async () => {
    setChecking(true);
    try {
      const bucketProbe = firebaseConfig.storageBucket
        ? fetch(
            `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(firebaseConfig.storageBucket)}/o?maxResults=1`,
            { method: 'GET' },
          )
            .then((r) => r.status !== 404)
            .catch(() => false)
        : Promise.resolve(false);

      const [fb, srv, bucketOk] = await Promise.all([
        checkFirebaseHealth(),
        apiFetchJson<{
          success: boolean;
          ok: boolean;
          geminiConfigured: boolean;
          uploadsCount?: number;
          model?: string;
        }>('/api/health', { timeoutMs: 12000, retries: 0 }).catch((err) => ({
          success: false,
          ok: false,
          geminiConfigured: false,
          uploadsCount: undefined,
          model: undefined,
          error: err instanceof Error ? err.message : 'Server health check failed',
        })),
        bucketProbe,
      ]);
      setFbHealth(fb);
      setStorageBucketReady(bucketOk);
      setServerHealth({
        checked: true,
        ok: Boolean(srv.ok),
        geminiConfigured: Boolean(srv.geminiConfigured),
        uploadsCount: srv.uploadsCount,
        model: srv.model,
        error: 'error' in srv ? srv.error : undefined,
      });
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    runDiagnostics();
  }, [runDiagnostics]);

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
            Firebase, Gemini AI &amp; AdSense Setup
          </h1>
          <p className="text-sm text-slate-500 dark:text-violet-300/75">
            Live connection diagnostics, storage architecture, and Google AdSense checklist
          </p>
        </div>
        <button
          type="button"
          disabled={checking}
          onClick={runDiagnostics}
          className="btn-outline-animated inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
          <span>{checking ? 'Checking...' : 'Run Diagnostics'}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <section className="glass-card rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2.5 text-violet-500">
            <Database className="w-5 h-5" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              1. Cloud Firestore, Auth &amp; Storage
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-violet-200/80 leading-relaxed">
            Firebase Firestore and Google Authentication are wired through <code className="font-mono text-xs">firebase-applet-config.json</code> with deployed security rules.
          </p>
          <div className="p-3 rounded-xl bg-slate-100 dark:bg-[#0D0A1A] text-xs font-mono space-y-1">
            <p>Project ID: {firebaseConfig.projectId}</p>
            <p>Database ID: {firebaseConfig.firestoreDatabaseId}</p>
            <p>Storage Bucket: {firebaseConfig.storageBucket}</p>
          </div>
          <div className="space-y-1.5 text-xs">
            <p className="flex items-center gap-1.5 font-medium">
              {fbHealth?.authInitialized ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-500" />
              )}
              <span>Firebase Authentication: {fbHealth?.authInitialized ? 'Initialized' : 'Pending'}</span>
            </p>
            <p className="flex items-center gap-1.5 font-medium">
              {fbHealth?.firestoreConnected ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-500" />
              )}
              <span>
                Firestore Connection:{' '}
                {fbHealth
                  ? fbHealth.firestoreConnected
                    ? 'Connected & Security Rules Active'
                    : fbHealth.error || 'Offline'
                  : 'Checking...'}
              </span>
            </p>
            <p className="flex items-center gap-1.5 font-medium">
              {storageBucketReady ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-500" />
              )}
              <span>
                Firebase Storage Bucket:{' '}
                {storageBucketReady === null
                  ? 'Checking...'
                  : storageBucketReady
                    ? 'Initialized'
                    : 'Not initialized in Firebase Console (Using Server Storage)'}
              </span>
            </p>
          </div>
        </section>

        <section className="glass-card rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2.5 text-violet-500">
            <KeyRound className="w-5 h-5" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              2. Zarha AI Server Integration
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-violet-200/80 leading-relaxed">
            Zarha AI executes securely on the Express backend via <code className="font-mono text-xs">@google/genai</code> so your Gemini API key never leaves the server.
          </p>
          <div className="p-3 rounded-xl bg-slate-100 dark:bg-[#0D0A1A] text-xs font-mono space-y-1">
            <p>Backend API: {serverHealth.checked ? (serverHealth.ok ? 'Online (/api/zarha/*)' : 'Error') : 'Checking...'}</p>
            <p>Gemini Key: {serverHealth.checked ? (serverHealth.geminiConfigured ? 'Configured on Server' : 'Missing GEMINI_API_KEY') : 'Checking...'}</p>
            {typeof serverHealth.uploadsCount === 'number' && (
              <p>Server Files Stored: {serverHealth.uploadsCount}</p>
            )}
            {serverHealth.model && <p>Model: {serverHealth.model}</p>}
          </div>
          {serverHealth.error && (
            <p className="text-xs text-rose-500 font-medium">{serverHealth.error}</p>
          )}
          <ol className="text-xs text-slate-600 dark:text-violet-200/80 space-y-1 list-decimal list-inside">
            <li>Open <strong>Settings &gt; Secrets</strong> in AI Studio to manage <code className="font-mono">GEMINI_API_KEY</code>.</li>
            <li>All chat and PDF analysis calls return validated JSON envelopes (<code className="font-mono">/api/zarha/*</code>).</li>
          </ol>
        </section>

        <section className="glass-card rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2.5 text-violet-500">
            <ShieldCheck className="w-5 h-5" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              3. File Storage &amp; Admin Access
            </h2>
          </div>
          <div className="space-y-2 text-xs sm:text-sm text-slate-600 dark:text-violet-200/80">
            <p>
              File uploads validate PDF/image signatures &amp; size (20 MB max), report live progress, try Firebase Storage (<code className="font-mono text-xs">{firebaseConfig.storageBucket}</code>), and store files via authenticated server routes (<code className="font-mono text-xs">/api/files/*</code>) with Range &amp; proxy support if the Firebase Storage bucket is not yet enabled.
            </p>
            <p>
              Primary Admin: <code className="font-mono text-xs">{BOOTSTRAPPED_ADMIN_EMAIL}</code>. Co-admins can be authorized by UID in <strong>Admin Panel &gt; Admins</strong>.
            </p>
          </div>
        </section>

        <section className="glass-card rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2.5 text-violet-500">
            <Megaphone className="w-5 h-5" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              4. Google AdSense &amp; ads.txt
            </h2>
          </div>
          <div className="p-3 rounded-xl bg-slate-100 dark:bg-[#0D0A1A] text-xs font-mono space-y-1">
            <p>Publisher ID: {settings.publisherId || 'Not configured'}</p>
            <p>ID Format Valid: {isValidPublisherId ? 'Yes' : 'No (needs ca-pub-16digits)'}</p>
            <p>AdSense Approved: {isAdSenseActive ? 'Active' : 'Disabled (Waiting for Google approval)'}</p>
          </div>
          <ol className="text-xs text-slate-600 dark:text-violet-200/80 space-y-1 list-decimal list-inside">
            <li>Configure <code className="font-mono">ADSENSE_PUBLISHER_ID</code> in server secrets to serve <code className="font-mono">/ads.txt</code> automatically.</li>
            <li>Create responsive ad units in AdSense and paste their Slot IDs in <strong>Admin Panel &gt; Google AdSense</strong>.</li>
            <li>Only check the approval toggle after Google approves your domain.</li>
          </ol>
        </section>
      </div>
    </div>
  );
}
