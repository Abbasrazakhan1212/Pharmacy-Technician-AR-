import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import { GoogleGenAI, Type } from '@google/genai';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';

const PORT = Number(process.env.PORT || 3000);
const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB limit
const BOOTSTRAPPED_ADMIN_EMAIL = 'zmehak226@gmail.com';
const GEMINI_MODEL = 'gemini-4-hydrogen';

if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf-8');
  return JSON.parse(raw) as FirebaseAppletConfig;
}

const firebaseConfig = loadFirebaseConfig();
const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_KEY_MISSING: GEMINI_API_KEY is not configured in Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function withRetryAndTimeout<T>(
  fn: () => Promise<T>,
  timeoutMs = 60000,
  maxAttempts = 2,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const result = await Promise.race([
        fn(),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error('AI_TIMEOUT: Gemini API took too long to respond. Please retry.')),
            timeoutMs,
          ),
        ),
      ]);
      return result;
    } catch (err: unknown) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('ECONNRESET') ||
        msg.includes('ETIMEDOUT');
      if (!isTransient || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 700 * attempt));
    }
  }
  throw lastError;
}

function mapGeminiError(err: unknown): { status: number; error: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('GEMINI_KEY_MISSING')) {
    return {
      status: 503,
      error: 'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (msg.includes('AI_TIMEOUT')) {
    return {
      status: 504,
      error: 'The AI request timed out. Please retry with a smaller file or shorter prompt.',
    };
  }
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
    return {
      status: 403,
      error: 'Gemini API key is invalid or unauthorized. Please verify GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (msg.includes('NOT_FOUND') || msg.includes('404')) {
    return {
      status: 404,
      error: `Requested Gemini model (${GEMINI_MODEL}) was not found or is unavailable.`,
    };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return {
      status: 429,
      error: 'Gemini API rate limit or quota reached. Please wait a moment and try again.',
    };
  }
  return {
    status: 500,
    error: `Zarha AI error: ${msg}`,
  };
}

interface AuthenticatedRequest extends Request {
  user?: DecodedIdToken;
  idToken?: string;
}

async function checkIsAdmin(decoded: DecodedIdToken, idToken: string): Promise<boolean> {
  if (!decoded.email_verified) return false;
  if (decoded.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
    return true;
  }
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/admins/${encodeURIComponent(decoded.uid)}`;
  try {
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    return resp.ok;
  } catch {
    return false;
  }
}

async function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({
        success: false,
        error: 'Authentication required. Please sign in as Admin.',
      });
      return;
    }
    const idToken = authHeader.slice('Bearer '.length).trim();
    if (!idToken) {
      res.status(401).json({ success: false, error: 'Missing authentication token.' });
      return;
    }
    const decoded = await adminAuth.verifyIdToken(idToken);
    const isAdmin = await checkIsAdmin(decoded, idToken);
    if (!isAdmin) {
      res.status(403).json({
        success: false,
        error: 'Admin privileges required for this action.',
      });
      return;
    }
    req.user = decoded;
    req.idToken = idToken;
    next();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid token';
    res.status(401).json({
      success: false,
      error: `Authentication failed: ${message}`,
    });
  }
}

const ALLOWED_EXTENSIONS = new Set([
  '.pdf', '.png', '.jpg', '.jpeg', '.webp', '.txt', '.md', '.csv', '.doc', '.docx',
]);

const MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

const GEMINI_SUPPORTED_MIME = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'text/markdown',
  'text/csv',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

function sanitizeExt(originalName: string): string {
  const ext = path.extname(originalName).toLowerCase();
  return ALLOWED_EXTENSIONS.has(ext) ? ext : '';
}

function inferMimeType(originalName: string, providedMime?: string): string {
  const ext = path.extname(originalName).toLowerCase();
  if (ext && MIME_BY_EXT[ext]) {
    return MIME_BY_EXT[ext].split(';')[0].trim();
  }
  const cleanProvided = (providedMime || '').split(';')[0].trim().toLowerCase();
  if (cleanProvided && cleanProvided !== 'application/octet-stream') {
    return cleanProvided;
  }
  return 'application/octet-stream';
}

function sanitizeDownloadFilename(rawName: string, fallback: string): string {
  const base = path.basename(String(rawName || '')).replace(/[\r\n"\\/\0<>:|?*]/g, '_').trim();
  return (base || fallback).slice(0, 200);
}

function buildContentDisposition(disposition: 'inline' | 'attachment', filename: string): string {
  const clean = sanitizeDownloadFilename(filename, 'document.pdf');
  const asciiFallback = clean.replace(/[^\x20-\x7E]/g, '_');
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(clean)}`;
}

function hasPdfSignature(buffer: Buffer): boolean {
  if (buffer.length < 5) return false;
  return buffer.subarray(0, 1024).includes('%PDF-');
}

function looksLikeHtmlBuffer(buffer: Buffer): boolean {
  const head = buffer.subarray(0, 512).toString('utf8').trimStart().toLowerCase();
  return (
    head.startsWith('<!doctype') ||
    head.startsWith('<html') ||
    head.startsWith('<head') ||
    head.startsWith('<body')
  );
}

function resolveSafeUploadPath(filename: string): string | null {
  if (!/^[a-zA-Z0-9._-]+$/.test(filename) || filename.endsWith('.meta.json')) {
    return null;
  }
  const resolved = path.resolve(UPLOADS_DIR, filename);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function isAllowedFirebaseStorageUrl(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;

  const allowedBuckets = new Set<string>();
  if (firebaseConfig.storageBucket) {
    allowedBuckets.add(firebaseConfig.storageBucket);
  }
  if (firebaseConfig.projectId) {
    allowedBuckets.add(`${firebaseConfig.projectId}.firebasestorage.app`);
    allowedBuckets.add(`${firebaseConfig.projectId}.appspot.com`);
  }

  if (parsed.hostname === 'firebasestorage.googleapis.com') {
    for (const bucket of allowedBuckets) {
      if (parsed.pathname.startsWith(`/v0/b/${bucket}/`)) {
        return parsed;
      }
    }
    return null;
  }

  if (parsed.hostname === 'storage.googleapis.com') {
    for (const bucket of allowedBuckets) {
      if (parsed.pathname.startsWith(`/${bucket}/`)) {
        return parsed;
      }
    }
    return null;
  }

  return null;
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '5mb' }));

// Official ads.txt route (serves valid publisher record only when configured)
app.get('/ads.txt', (_req: Request, res: Response) => {
  const rawId = (
    process.env.ADSENSE_PUBLISHER_ID ||
    process.env.VITE_ADSENSE_PUBLISHER_ID ||
    ''
  ).trim();
  const match = /^ca-(pub-\d{16})$/.exec(rawId);
  if (!match) {
    res
      .status(404)
      .type('text/plain')
      .send('# Google AdSense publisher ID is not configured yet.\n');
    return;
  }
  res
    .type('text/plain')
    .send(`google.com, ${match[1]}, DIRECT, f08c47fec0942fa0\n`);
});

// Health & server capability check
app.get('/api/health', (_req: Request, res: Response) => {
  const rawKey = process.env.GEMINI_API_KEY?.trim();
  const geminiConfigured = Boolean(rawKey && rawKey !== 'MY_GEMINI_API_KEY');
  let uploadsCount = 0;
  try {
    uploadsCount = fs
      .readdirSync(UPLOADS_DIR)
      .filter((f) => !f.endsWith('.meta.json')).length;
  } catch {
    uploadsCount = 0;
  }
  res.json({
    success: true,
    ok: true,
    service: 'pharmacy-technician-ar-portal',
    geminiConfigured,
    model: GEMINI_MODEL,
    storageBucket: firebaseConfig.storageBucket || '',
    uploadsCount,
  });
});

// Upload file to server storage (Admin only)
app.post('/api/files/upload', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  upload.single('file')(req, res, (multerErr: unknown) => {
    if (multerErr) {
      const msg = multerErr instanceof Error ? multerErr.message : 'File upload failed';
      const isTooLarge = msg.includes('File too large');
      res.status(isTooLarge ? 413 : 400).json({
        success: false,
        error: isTooLarge ? 'File exceeds the 20 MB upload limit.' : msg,
      });
      return;
    }
    const file = req.file;
    if (!file || file.size === 0) {
      res.status(400).json({ success: false, error: 'Please select a non-empty file to upload.' });
      return;
    }
    const ext = sanitizeExt(file.originalname);
    if (!ext) {
      res.status(400).json({
        success: false,
        error: 'Unsupported file format. Allowed: PDF, PNG, JPG, WEBP, TXT, MD, CSV, DOC, DOCX.',
      });
      return;
    }
    if (ext === '.pdf' && !hasPdfSignature(file.buffer)) {
      res.status(400).json({
        success: false,
        error: 'The selected file does not appear to be a valid PDF document (missing %PDF header).',
      });
      return;
    }
    const safeFilename = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}${ext}`;
    const targetPath = resolveSafeUploadPath(safeFilename);
    if (!targetPath) {
      res.status(400).json({ success: false, error: 'Invalid filename.' });
      return;
    }
    const originalCleanName = sanitizeDownloadFilename(file.originalname, safeFilename);
    const mimeType = inferMimeType(file.originalname, file.mimetype);
    fs.writeFileSync(targetPath, file.buffer);
    fs.writeFileSync(
      `${targetPath}.meta.json`,
      JSON.stringify({
        originalName: originalCleanName,
        mimeType,
        size: file.size,
        uploadedAt: new Date().toISOString(),
        uploadedBy: req.user?.uid || '',
      }),
    );
    res.json({
      success: true,
      fileUrl: `/api/files/${safeFilename}`,
      storedFilename: safeFilename,
      fileName: originalCleanName,
      fileType: mimeType,
      fileSize: file.size,
      storageProvider: 'server',
    });
  });
});

// Secure Firebase Storage proxy (prevents CORS issues in PDF.js & ensures valid downloads on Android Chrome)
app.all('/api/files/proxy', async (req: Request, res: Response) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).json({ success: false, error: 'Method not allowed.' });
    return;
  }

  const rawUrl = String(req.query.url || '').trim();
  const parsedUrl = isAllowedFirebaseStorageUrl(rawUrl);
  if (!parsedUrl) {
    res.status(403).json({
      success: false,
      error: 'Invalid or unauthorized storage URL.',
    });
    return;
  }

  const requestedName = String(req.query.name || '').trim();
  const isDownload = req.query.download === '1';

  try {
    const upstream = await fetch(parsedUrl.toString(), {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      signal: AbortSignal.timeout(45000),
    });

    if (!upstream.ok) {
      const errorMsg =
        upstream.status === 404
          ? 'File was not found in Firebase Storage (404).'
          : upstream.status === 401 || upstream.status === 403 || upstream.status === 410
            ? `Storage file URL expired or access denied (HTTP ${upstream.status}).`
            : `Storage returned HTTP ${upstream.status}.`;
      res.status(upstream.status).json({ success: false, error: errorMsg });
      return;
    }

    const upstreamCt = (upstream.headers.get('content-type') || '').toLowerCase();
    if (upstreamCt.includes('text/html')) {
      res.status(502).json({
        success: false,
        error: 'Storage returned an HTML error page instead of the requested document.',
      });
      return;
    }

    const urlFallbackName = decodeURIComponent(
      parsedUrl.pathname.split('/').pop()?.split('?')[0] || 'document.pdf',
    );
    const finalName = sanitizeDownloadFilename(requestedName || urlFallbackName, 'document.pdf');

    if (req.method === 'HEAD') {
      const contentLen = upstream.headers.get('content-length');
      let resolvedCt = upstreamCt.split(';')[0].trim() || 'application/octet-stream';
      if (resolvedCt === 'application/octet-stream' && finalName.toLowerCase().endsWith('.pdf')) {
        resolvedCt = 'application/pdf';
      }
      res.setHeader('Content-Type', resolvedCt);
      if (contentLen) res.setHeader('Content-Length', contentLen);
      res.setHeader(
        'Content-Disposition',
        buildContentDisposition(isDownload ? 'attachment' : 'inline', finalName),
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.status(200).end();
      return;
    }

    const arrayBuf = await upstream.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    if (buffer.length === 0) {
      res.status(502).json({ success: false, error: 'Storage returned an empty file.' });
      return;
    }
    if (looksLikeHtmlBuffer(buffer)) {
      res.status(502).json({
        success: false,
        error: 'Storage returned an HTML page instead of a valid file.',
      });
      return;
    }

    let resolvedCt = upstreamCt.split(';')[0].trim() || 'application/octet-stream';
    if (
      hasPdfSignature(buffer) ||
      (resolvedCt === 'application/octet-stream' && finalName.toLowerCase().endsWith('.pdf'))
    ) {
      resolvedCt = 'application/pdf';
    } else if (resolvedCt === 'application/octet-stream') {
      resolvedCt = inferMimeType(finalName);
    }

    res.setHeader('Content-Type', resolvedCt);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader(
      'Content-Disposition',
      buildContentDisposition(isDownload ? 'attachment' : 'inline', finalName),
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.status(200).send(buffer);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to fetch storage file.';
    res.status(504).json({ success: false, error: `Could not load file from storage: ${msg}` });
  }
});

// Serve uploaded file inline or as attachment, supporting Range requests and HEAD
app.all('/api/files/:filename', (req: Request, res: Response) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).json({ success: false, error: 'Method not allowed.' });
    return;
  }

  const filename = String(req.params.filename || '');
  const safePath = resolveSafeUploadPath(filename);
  if (!safePath || !fs.existsSync(safePath)) {
    res.status(404).json({ success: false, error: 'File not found on server.' });
    return;
  }

  const stat = fs.statSync(safePath);
  if (!stat.isFile() || stat.size === 0) {
    res.status(404).json({ success: false, error: 'File is empty or unavailable.' });
    return;
  }

  let originalName = filename;
  const metaPath = `${safePath}.meta.json`;
  if (fs.existsSync(metaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as { originalName?: string };
      if (meta.originalName) {
        originalName = meta.originalName;
      }
    } catch {
      // ignore invalid meta
    }
  }
  const requestedName = String(req.query.name || '').trim();
  const downloadName = sanitizeDownloadFilename(requestedName || originalName, filename);

  const ext = path.extname(filename).toLowerCase();
  const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';
  const disposition = req.query.download === '1' ? 'attachment' : 'inline';

  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', buildContentDisposition(disposition, downloadName));
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=3600');

  if (req.method === 'HEAD') {
    res.setHeader('Content-Length', String(stat.size));
    res.status(200).end();
    return;
  }

  const rangeHeader = req.headers.range;
  if (rangeHeader && /^bytes=\d*-\d*$/.test(rangeHeader)) {
    const [startStr, endStr] = rangeHeader.replace('bytes=', '').split('-');
    const start = startStr ? Number(startStr) : 0;
    const end = endStr ? Math.min(Number(endStr), stat.size - 1) : stat.size - 1;
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= stat.size) {
      res.status(416).setHeader('Content-Range', `bytes */${stat.size}`).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
    res.setHeader('Content-Length', String(end - start + 1));
    fs.createReadStream(safePath, { start, end }).pipe(res);
    return;
  }

  res.setHeader('Content-Length', String(stat.size));
  fs.createReadStream(safePath).pipe(res);
});

// Delete server-stored file (Admin only)
app.delete('/api/files/:filename', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  const filename = String(req.params.filename || '');
  const safePath = resolveSafeUploadPath(filename);
  if (!safePath) {
    res.status(400).json({ success: false, error: 'Invalid file path.' });
    return;
  }
  if (fs.existsSync(safePath)) {
    fs.unlinkSync(safePath);
  }
  const metaPath = `${safePath}.meta.json`;
  if (fs.existsSync(metaPath)) {
    fs.unlinkSync(metaPath);
  }
  res.json({ success: true, deleted: true });
});

// Zarha AI: Analyze uploaded document & extract structured content (Admin only)
app.post('/api/zarha/analyze', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  upload.single('file')(req, res, async (multerErr: unknown) => {
    if (multerErr) {
      const msg = multerErr instanceof Error ? multerErr.message : 'Upload error';
      const isTooLarge = msg.includes('File too large');
      res.status(isTooLarge ? 413 : 400).json({
        success: false,
        error: isTooLarge ? 'File exceeds 20 MB limit for AI analysis.' : msg,
      });
      return;
    }

    try {
      const instruction = String(req.body?.instruction || '').trim();
      const existingSubjectsRaw = String(req.body?.subjectsJson || '[]');
      const existingChaptersRaw = String(req.body?.chaptersJson || '[]');
      const storedFilename = String(req.body?.storedFilename || '').trim();

      let fileBuffer: Buffer | null = null;
      let fileName = 'document';
      let normalizedMime = 'application/pdf';

      if (req.file) {
        fileBuffer = req.file.buffer;
        fileName = req.file.originalname;
        normalizedMime = inferMimeType(req.file.originalname, req.file.mimetype);
      } else if (storedFilename) {
        const safePath = resolveSafeUploadPath(storedFilename);
        if (!safePath || !fs.existsSync(safePath)) {
          res.status(404).json({ success: false, error: 'Stored file not found for analysis.' });
          return;
        }
        fileBuffer = fs.readFileSync(safePath);
        fileName = storedFilename;
        normalizedMime = inferMimeType(storedFilename);
      }

      if (!fileBuffer || fileBuffer.length === 0) {
        res.status(400).json({
          success: false,
          error: 'Please upload a PDF, image, or text document for Zarha AI to analyze.',
        });
        return;
      }

      if (!GEMINI_SUPPORTED_MIME.has(normalizedMime)) {
        res.status(400).json({
          success: false,
          error: `Format "${normalizedMime}" cannot be analyzed directly by Gemini multimodal vision. Please upload PDF, PNG, JPG, WEBP, TXT, or MD for AI extraction.`,
        });
        return;
      }

      const ai = getGeminiClient();
      const base64Data = fileBuffer.toString('base64');

      const systemInstruction = `You are ZARHA AI STUDY ASSISTANT for the "PHARMACY TECHNICIAN 2ND YEAR (AR)" educational portal.
You understand English, Urdu (اردو), and Roman Urdu fluently (for example: "Ye PDF MCQs section mein add kar do", "Is file ko Pharmacology Chapter 2 mein save karo", "Is PDF mein short questions aur long questions alag kar do").

Your job is to analyze the uploaded educational file alongside the admin's instruction and produce a structured classification and extraction preview for Admin confirmation.

CRITICAL RULES:
1. NEVER invent, guess, or fabricate correct answers for MCQs.
   - If an MCQ's correct answer is explicitly indicated in the document (e.g., answer key, bolded/marked answer, or unmistakable Pharmacy textbook fact explicitly verified in the file), set correctIndex (0, 1, 2, or 3) and answerStatus = "verified".
   - If the correct answer is NOT explicitly provided or is uncertain/ambiguous, you MUST set correctIndex = -1 and answerStatus = "needs_review", and note "Answer key not provided in source — marked for admin review" in explanation.
2. Identify detectedCategory accurately:
   - "book": textbook, reference book, comprehensive chapter book
   - "note": lecture notes, study summary, handwritten/typed notes, revision sheet
   - "mcq": collection of multiple-choice questions
   - "test": exam paper or quiz combining MCQs, short questions, and/or long questions
   - "past_paper": previous year board/annual examination paper (extract examYear like "2024" if visible)
   - "uncertain": if the content type cannot be determined reliably
3. Identify detectedSubject (match one of the existing portal subjects if applicable, such as Pharmacology, Pharmaceutics II, Pharmacognosy, Microbiology, Biochemistry, Hospital & Clinical Pharmacy, Forensic Pharmacy, etc.) and detectedChapter (e.g. "Chapter 2: Autonomic Nervous System").
4. If the subject, chapter, or category is uncertain, set confidence to "low" or "medium" and clearly explain why in uncertaintyReason so the admin knows to select it manually.
5. In assistantReply, respond warmly and concisely in the same language style as the admin's instruction (English, Urdu, or Roman Urdu), summarizing what you found and asking the admin to confirm before publishing.`;

      const promptText = `Admin Instruction: ${instruction || 'Analyze this document, classify its category, identify subject & chapter, and extract any questions.'}
File Name: ${fileName}
Existing Subjects in Portal: ${existingSubjectsRaw}
Existing Chapters in Portal: ${existingChaptersRaw}

Analyze the attached document carefully and return structured JSON matching the schema.`;

      const response = await withRetryAndTimeout(
        () =>
          ai.models.generateContent({
            model: GEMINI_MODEL,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: normalizedMime,
                    data: base64Data,
                  },
                },
                { text: promptText },
              ],
            },
            config: {
              systemInstruction,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  detectedTitle: {
                    type: Type.STRING,
                    description: 'Clean, descriptive display title for the uploaded file.',
                  },
                  detectedCategory: {
                    type: Type.STRING,
                    description: 'One of: book, note, mcq, test, past_paper, uncertain',
                  },
                  detectedSubject: {
                    type: Type.STRING,
                    description: 'Subject name detected from the file or instruction.',
                  },
                  detectedChapter: {
                    type: Type.STRING,
                    description: 'Chapter title or number detected, or empty string if whole subject/uncertain.',
                  },
                  detectedYear: {
                    type: Type.STRING,
                    description: 'Exam year if past_paper, e.g. 2024, otherwise empty string.',
                  },
                  confidence: {
                    type: Type.STRING,
                    description: 'One of: high, medium, low',
                  },
                  uncertaintyReason: {
                    type: Type.STRING,
                    description: 'Reason if category, subject, or chapter is uncertain.',
                  },
                  summary: {
                    type: Type.STRING,
                    description: 'Concise educational summary of the uploaded content.',
                  },
                  assistantReply: {
                    type: Type.STRING,
                    description: 'Conversational summary in English, Urdu, or Roman Urdu matching the admin prompt, asking for confirmation.',
                  },
                  extractedMcqs: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        question: { type: Type.STRING },
                        options: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                          description: 'Exactly 4 options A, B, C, D.',
                        },
                        correctIndex: {
                          type: Type.INTEGER,
                          description: '0-3 if explicitly verified in document, -1 if uncertain.',
                        },
                        answerStatus: {
                          type: Type.STRING,
                          description: 'verified or needs_review',
                        },
                        explanation: { type: Type.STRING },
                        suggestedChapter: { type: Type.STRING },
                      },
                      required: ['question', 'options', 'correctIndex', 'answerStatus', 'explanation'],
                    },
                  },
                  extractedShortQuestions: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        question: { type: Type.STRING },
                        marks: { type: Type.INTEGER },
                        sampleAnswer: { type: Type.STRING },
                      },
                      required: ['question', 'marks'],
                    },
                  },
                  extractedLongQuestions: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        question: { type: Type.STRING },
                        marks: { type: Type.INTEGER },
                        sampleAnswer: { type: Type.STRING },
                      },
                      required: ['question', 'marks'],
                    },
                  },
                },
                required: [
                  'detectedCategory',
                  'detectedSubject',
                  'detectedChapter',
                  'confidence',
                  'summary',
                  'assistantReply',
                  'extractedMcqs',
                  'extractedShortQuestions',
                  'extractedLongQuestions',
                ],
              },
            },
          }),
        110000,
      );

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({
          success: false,
          error: 'Gemini returned an empty response for this document. Please try again.',
        });
        return;
      }

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        res.status(502).json({
          success: false,
          error: 'Zarha AI returned malformed JSON while extracting content. Please retry.',
        });
        return;
      }

      res.json({
        success: true,
        ...parsed,
      });
    } catch (err: unknown) {
      const mapped = mapGeminiError(err);
      res.status(mapped.status).json({ success: false, error: mapped.error });
    }
  });
});

// Zarha AI: Study Chat (supports English, Urdu, Roman Urdu, and optional file attachment)
app.post('/api/zarha/chat', (req: Request, res: Response) => {
  upload.single('file')(req, res, async (multerErr: unknown) => {
    if (multerErr) {
      const msg = multerErr instanceof Error ? multerErr.message : 'File upload error';
      const isTooLarge = msg.includes('File too large');
      res.status(isTooLarge ? 413 : 400).json({
        success: false,
        error: isTooLarge ? 'Attached file exceeds 20 MB limit.' : msg,
      });
      return;
    }

    try {
      const bodyMessage =
        typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      const historyRaw =
        typeof req.body?.historyJson === 'string' ? req.body.historyJson : '[]';
      const isAdminFlag = String(req.body?.isAdmin || 'false') === 'true';

      if (!bodyMessage && !req.file) {
        res.status(400).json({
          success: false,
          error: 'Please enter a message or attach a study file.',
        });
        return;
      }

      const ai = getGeminiClient();
      const systemInstruction = `You are ZARHA AI STUDY ASSISTANT for the "PHARMACY TECHNICIAN 2ND YEAR (AR)" AI Learning Portal.
You fluently understand and reply in English, Urdu (اردو), and Roman Urdu depending on the user's language.
You help Pharmacy Technician 2nd Year students master Pharmacology, Pharmaceutics II, Pharmacognosy, Microbiology & Public Health, Biochemistry, Hospital & Clinical Pharmacy, and Forensic Pharmacy.
When a user greets you ("Hi", "Hello", "Salam"), respond warmly and briefly explain how you can help with 2nd Year Pharmacy Technician studies or uploaded PDFs/images.
When a user attaches a PDF, image, or text document, analyze its contents thoroughly: summarize topics, explain concepts, extract MCQs (never invent uncertain answer keys—mark uncertain answers for review), separate short/long questions, identify the subject and chapter, and recommend the appropriate website section (Books, Notes, MCQs, Tests, or Past Papers).
${isAdminFlag ? 'The current user is an Admin. Remind them they can also use the "AI Upload & Classify" tab to save analyzed files directly into Firestore after preview confirmation.' : 'The current user is a student. Provide clear, accurate pharmacy explanations, drug classifications, mechanisms, exam tips, and mnemonic aids.'}
Be concise, well-structured, and academically accurate. Never invent fake medical facts.`;

      let history: Array<{ role: 'user' | 'model'; text: string }> = [];
      try {
        const parsedHistory = JSON.parse(historyRaw);
        if (Array.isArray(parsedHistory)) {
          history = parsedHistory.slice(-10);
        }
      } catch {
        history = [];
      }

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      if (req.file) {
        const normalizedMime = inferMimeType(req.file.originalname, req.file.mimetype);
        if (!GEMINI_SUPPORTED_MIME.has(normalizedMime)) {
          res.status(400).json({
            success: false,
            error: `Unsupported attachment format "${normalizedMime}". Please attach PDF, PNG, JPG, WEBP, TXT, or MD.`,
          });
          return;
        }
        parts.push({
          inlineData: {
            mimeType: normalizedMime,
            data: req.file.buffer.toString('base64'),
          },
        });
      }

      const conversationContext = history.length
        ? `Previous context:\n${history.map((m) => `${m.role === 'user' ? 'User' : 'Zarha'}: ${m.text}`).join('\n')}\n\n`
        : '';

      parts.push({
        text: `${conversationContext}User: ${bodyMessage || 'Please explain and classify the attached pharmacy document.'}`,
      });

      const response = await withRetryAndTimeout(
        () =>
          ai.models.generateContent({
            model: GEMINI_MODEL,
            contents: { parts },
            config: { systemInstruction },
          }),
        60000,
      );

      const replyText = response.text?.trim();
      if (!replyText) {
        res.status(502).json({
          success: false,
          error: 'Zarha AI received an empty response from Gemini. Please try again.',
        });
        return;
      }

      res.json({
        success: true,
        reply: replyText,
      });
    } catch (err: unknown) {
      const mapped = mapGeminiError(err);
      res.status(mapped.status).json({ success: false, error: mapped.error });
    }
  });
});

// Explicit JSON 404 for unknown /api/* routes so HTML SPA fallback never intercepts API calls
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    error: 'API endpoint not found.',
  });
});

// Global Express JSON error handler for API errors (e.g. malformed JSON body)
app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (req.path.startsWith('/api')) {
    const msg = err instanceof Error ? err.message : 'Unexpected server error';
    res.status(400).json({ success: false, error: msg });
    return;
  }
  next(err);
});

async function startServer() {
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
