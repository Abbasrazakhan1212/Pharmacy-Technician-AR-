import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import { ApiClientError, parseRawResponseText } from './apiClient';
import { auth, firebaseConfig, storage } from './firebase';

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

export const DEFAULT_ALLOWED_EXTENSIONS = [
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.txt',
  '.md',
  '.csv',
  '.doc',
  '.docx',
] as const;

const MIME_BY_EXTENSION: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export interface UploadedFileResult {
  fileUrl: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  storageProvider: 'firebase' | 'server';
  storedFilename?: string;
}

export interface UploadFileOptions {
  onProgress?: (percent: number) => void;
  allowedExtensions?: readonly string[];
  timeoutMs?: number;
}

export function inferUploadMimeType(file: File): string {
  const dotIdx = file.name.lastIndexOf('.');
  const ext = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : '';
  if (ext && MIME_BY_EXTENSION[ext]) {
    return MIME_BY_EXTENSION[ext];
  }
  if (file.type && file.type !== 'application/octet-stream') {
    return file.type;
  }
  return 'application/octet-stream';
}

/**
 * Validates file existence, non-empty size, max size (20 MB), and extension.
 * Returns null if valid, or a readable error message.
 */
export function validateUploadFile(
  file: File | null | undefined,
  allowedExtensions: readonly string[] = DEFAULT_ALLOWED_EXTENSIONS,
): string | null {
  if (!file) {
    return 'Please select a file to upload.';
  }
  if (file.size === 0) {
    return `"${file.name}" is empty (0 bytes). Please choose a valid file.`;
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    const sizeMb = (file.size / 1024 / 1024).toFixed(1);
    return `"${file.name}" is ${sizeMb} MB, which exceeds the 20 MB upload limit.`;
  }
  const dotIdx = file.name.lastIndexOf('.');
  const ext = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : '';
  if (!ext || !allowedExtensions.includes(ext)) {
    return `Unsupported file format "${ext || 'unknown'}". Allowed formats: ${allowedExtensions.join(', ')}.`;
  }
  return null;
}

/**
 * Verifies PDF files actually begin with a %PDF- signature before uploading.
 */
async function validatePdfContentIfApplicable(file: File): Promise<void> {
  if (!file.name.toLowerCase().endsWith('.pdf')) return;
  const slice = file.slice(0, Math.min(1024, file.size));
  const text = await slice.text();
  if (!text.includes('%PDF-')) {
    throw new Error(
      `"${file.name}" is not a valid PDF document (missing %PDF header). Please check the file and try again.`,
    );
  }
}

let cachedBucketEnabled: boolean | null = null;

async function isFirebaseStorageBucketInitialized(): Promise<boolean> {
  if (cachedBucketEnabled !== null) return cachedBucketEnabled;
  if (!firebaseConfig.storageBucket) {
    cachedBucketEnabled = false;
    return false;
  }
  try {
    const resp = await fetch(
      `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(firebaseConfig.storageBucket)}/o?maxResults=1`,
      { signal: AbortSignal.timeout(2500) },
    );
    // 404 means the Storage bucket has not been initialized in Firebase Console yet.
    // 200 or 401/403 means the bucket exists and rules control access.
    cachedBucketEnabled = resp.status !== 404;
    return cachedBucketEnabled;
  } catch {
    return false;
  }
}

function uploadViaServerXhr(
  file: File,
  idToken: string,
  onProgress?: (percent: number) => void,
  timeoutMs = 90000,
): Promise<UploadedFileResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/files/upload', true);
    xhr.setRequestHeader('Authorization', `Bearer ${idToken}`);
    xhr.timeout = timeoutMs;

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        const pct = Math.min(99, Math.max(1, Math.round((event.loaded / event.total) * 100)));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      try {
        const contentType = xhr.getResponseHeader('content-type');
        const data = parseRawResponseText<{
          success: boolean;
          fileUrl: string;
          fileName?: string;
          fileType?: string;
          fileSize?: number;
          storedFilename?: string;
        }>(xhr.status, contentType, xhr.responseText);

        if (!data.fileUrl) {
          reject(new Error('Upload succeeded but server did not return a file URL.'));
          return;
        }

        onProgress?.(100);
        resolve({
          fileUrl: data.fileUrl,
          fileName: data.fileName || file.name,
          fileType: data.fileType || inferUploadMimeType(file),
          fileSize: data.fileSize ?? file.size,
          storageProvider: 'server',
          storedFilename: data.storedFilename,
        });
      } catch (err) {
        reject(err instanceof Error ? err : new ApiClientError('Upload response parsing failed.'));
      }
    };

    xhr.onerror = () => {
      reject(
        new ApiClientError(
          'Network error while uploading file. Check your connection and retry.',
          { isNetworkError: true, retryable: true },
        ),
      );
    };

    xhr.ontimeout = () => {
      reject(
        new ApiClientError(
          'File upload timed out. Please retry or check your connection.',
          { isTimeout: true, retryable: true },
        ),
      );
    };

    const formData = new FormData();
    formData.append('file', file);
    xhr.send(formData);
  });
}

/**
 * Uploads an educational file (PDF, image, or document) with client validation & progress.
 * Always preserves proper MIME type (application/pdf for PDFs) and original filename.
 * Uses Firebase Storage if initialized & permitted; otherwise uses authenticated server storage.
 */
export async function uploadEducationalFile(
  file: File,
  folder = 'materials',
  options: UploadFileOptions = {},
): Promise<UploadedFileResult> {
  const { onProgress, allowedExtensions = DEFAULT_ALLOWED_EXTENSIONS, timeoutMs = 90000 } = options;

  const user = auth.currentUser;
  if (!user) {
    throw new Error('Admin sign-in is required to upload files.');
  }

  const validationError = validateUploadFile(file, allowedExtensions);
  if (validationError) {
    throw new Error(validationError);
  }

  await validatePdfContentIfApplicable(file);

  onProgress?.(2);
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const resolvedMime = inferUploadMimeType(file);

  // 1. Try Firebase Storage only if the Storage bucket is initialized on the project
  const bucketReady = await isFirebaseStorageBucketInitialized();
  if (bucketReady) {
    try {
      const storagePath = `portal/${folder}/${Date.now()}-${safeName}`;
      const storageRef = ref(storage, storagePath);
      const task = uploadBytesResumable(storageRef, file, {
        contentType: resolvedMime,
        contentDisposition: `inline; filename="${safeName}"`,
        customMetadata: {
          originalFileName: file.name,
          uploadedBy: user.uid,
        },
      });

      const downloadUrl = await new Promise<string>((resolve, reject) => {
        const stallTimer = window.setTimeout(() => {
          try {
            task.cancel();
          } catch {
            // ignore
          }
          reject(new Error('Firebase Storage did not respond in time.'));
        }, 6500);

        task.on(
          'state_changed',
          (snapshot) => {
            if (snapshot.bytesTransferred > 0) {
              window.clearTimeout(stallTimer);
            }
            if (snapshot.totalBytes > 0 && onProgress) {
              const pct = Math.min(
                95,
                Math.max(2, Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100)),
              );
              onProgress(pct);
            }
          },
          (error) => {
            window.clearTimeout(stallTimer);
            reject(error);
          },
          async () => {
            window.clearTimeout(stallTimer);
            try {
              const url = await getDownloadURL(task.snapshot.ref);
              resolve(url);
            } catch (err) {
              reject(err);
            }
          },
        );
      });

      onProgress?.(100);
      return {
        fileUrl: downloadUrl,
        fileName: file.name,
        fileType: resolvedMime,
        fileSize: file.size,
        storageProvider: 'firebase',
      };
    } catch {
      // Storage rules may not be deployed yet -> fallback to authenticated server storage
      onProgress?.(5);
    }
  }

  // 2. Authenticated server-side upload with XHR progress
  const idToken = await user.getIdToken();
  return uploadViaServerXhr(file, idToken, onProgress, timeoutMs);
}
