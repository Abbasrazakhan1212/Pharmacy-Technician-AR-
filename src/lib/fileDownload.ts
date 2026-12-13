import { looksLikeHtml } from './apiClient';
import type { Material } from '../types';

export interface ResolvedFileSource {
  fetchUrl: string;
  openTabUrl: string;
  downloadName: string;
  isPdf: boolean;
}

function inferExtensionFromMaterial(
  fileUrl?: string,
  fileName?: string,
  fileType?: string,
): string {
  const fromName = (fileName || '').match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  if (fromName) return `.${fromName}`;

  const fromUrl = (fileUrl || '').split('?')[0].match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  if (fromUrl) return `.${fromUrl}`;

  const ct = (fileType || '').toLowerCase();
  if (ct.includes('pdf')) return '.pdf';
  if (ct.includes('png')) return '.png';
  if (ct.includes('jpeg') || ct.includes('jpg')) return '.jpg';
  if (ct.includes('webp')) return '.webp';
  if (ct.includes('plain')) return '.txt';
  return '.pdf';
}

export function isPdfMaterial(
  fileUrl?: string,
  fileName?: string,
  fileType?: string,
): boolean {
  const ct = (fileType || '').toLowerCase();
  const fn = (fileName || '').toLowerCase();
  const url = (fileUrl || '').split('?')[0].toLowerCase();
  return ct.includes('pdf') || fn.endsWith('.pdf') || url.endsWith('.pdf');
}

export function resolveMaterialFileUrls(
  fileUrl: string,
  fileName?: string,
  fileType?: string,
  fallbackTitle = 'document',
): ResolvedFileSource {
  const isPdf = isPdfMaterial(fileUrl, fileName, fileType);
  const ext = inferExtensionFromMaterial(fileUrl, fileName, fileType);
  const safeBase = (fileName || fallbackTitle)
    .replace(/[\r\n"\\/\0<>:|?*]/g, '_')
    .trim();
  const downloadName = safeBase.includes('.') ? safeBase : `${safeBase || 'document'}${ext}`;

  // Server-stored file (/api/files/<filename>)
  if (fileUrl.startsWith('/api/files/')) {
    const cleanPath = fileUrl.split('?')[0];
    const encodedName = encodeURIComponent(downloadName);
    return {
      fetchUrl: `${cleanPath}?name=${encodedName}`,
      openTabUrl: `${cleanPath}?name=${encodedName}`,
      downloadName,
      isPdf,
    };
  }

  // Firebase Storage / GCS external URL -> route through same-origin proxy to avoid CORS & preserve filename
  if (
    fileUrl.startsWith('https://firebasestorage.googleapis.com/') ||
    fileUrl.startsWith('https://storage.googleapis.com/')
  ) {
    const proxyUrl = `/api/files/proxy?url=${encodeURIComponent(fileUrl)}&name=${encodeURIComponent(downloadName)}`;
    return {
      fetchUrl: proxyUrl,
      openTabUrl: proxyUrl,
      downloadName,
      isPdf,
    };
  }

  return {
    fetchUrl: fileUrl,
    openTabUrl: fileUrl,
    downloadName,
    isPdf,
  };
}

async function extractFetchErrorMessage(resp: Response): Promise<string> {
  const status = resp.status;
  try {
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    const text = await resp.text();
    if (ct.includes('application/json') || text.trim().startsWith('{')) {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed.error) return parsed.error;
    }
    if (looksLikeHtml(text, ct)) {
      return status === 404
        ? 'The requested file could not be found on the server (404).'
        : `Server returned an HTML error page instead of the file (HTTP ${status}).`;
    }
  } catch {
    // ignore parse failures
  }

  if (status === 404) return 'File not found. It may have been deleted or moved.';
  if (status === 401 || status === 403 || status === 410) {
    return 'File URL has expired or lacks permission to download.';
  }
  return `Failed to retrieve file (HTTP ${status}).`;
}

function hasPdfMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 5) return false;
  const headerSlice = bytes.subarray(0, Math.min(1024, bytes.length));
  const decoded = new TextDecoder('latin1').decode(headerSlice);
  return decoded.includes('%PDF-');
}

function bufferLooksLikeHtml(bytes: Uint8Array): boolean {
  const sample = new TextDecoder('utf-8', { fatal: false })
    .decode(bytes.subarray(0, Math.min(512, bytes.length)))
    .trimStart()
    .toLowerCase();
  return (
    sample.startsWith('<!doctype') ||
    sample.startsWith('<html') ||
    sample.startsWith('<head') ||
    sample.startsWith('<body')
  );
}

/**
 * Fetches a file as Uint8Array and validates that it is a real document
 * (not an HTML error page or JSON error payload).
 */
export async function fetchVerifiedFileBytes(
  fileUrl: string,
  fileName?: string,
  fileType?: string,
  fallbackTitle = 'document',
  signal?: AbortSignal,
): Promise<{ bytes: Uint8Array; mimeType: string; downloadName: string; isPdf: boolean }> {
  if (!fileUrl || !fileUrl.trim()) {
    throw new Error('This item does not have a valid file URL.');
  }

  const resolved = resolveMaterialFileUrls(fileUrl, fileName, fileType, fallbackTitle);
  let resp: Response;
  try {
    resp = await fetch(resolved.fetchUrl, {
      method: 'GET',
      cache: 'no-cache',
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new Error('Network error while loading file. Check your connection and retry.');
  }

  if (!resp.ok) {
    throw new Error(await extractFetchErrorMessage(resp));
  }

  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) {
    throw new Error('Server returned an HTML error page instead of the file.');
  }
  if (contentType.includes('application/json')) {
    const errMsg = await extractFetchErrorMessage(resp);
    throw new Error(errMsg);
  }

  const buffer = await resp.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (bytes.length === 0) {
    throw new Error('The downloaded file is empty (0 bytes).');
  }
  if (bufferLooksLikeHtml(bytes)) {
    throw new Error('Received an HTML error page instead of a valid document.');
  }

  const detectedPdf = resolved.isPdf || contentType.includes('application/pdf') || hasPdfMagicBytes(bytes);
  if (resolved.isPdf && !hasPdfMagicBytes(bytes)) {
    throw new Error('The file is not a valid PDF document (corrupted or invalid PDF header).');
  }

  const mimeType = detectedPdf
    ? 'application/pdf'
    : contentType.split(';')[0].trim() || fileType || 'application/octet-stream';

  return {
    bytes,
    mimeType,
    downloadName: resolved.downloadName,
    isPdf: detectedPdf,
  };
}

/**
 * Downloads a material file (or written note text) reliably on desktop and Android Chrome,
 * verifying the file exists and is not an HTML error page while preserving the original filename.
 */
export async function downloadMaterialFile(material: Material): Promise<string> {
  if (!material.fileUrl) {
    if (material.contentText) {
      const safeName = `${material.title.replace(/[^a-zA-Z0-9_-]/g, '_') || 'study_note'}.txt`;
      const blob = new Blob([material.contentText], { type: 'text/plain;charset=utf-8' });
      triggerBlobDownload(blob, safeName);
      return safeName;
    }
    throw new Error('No downloadable file is attached to this item.');
  }

  return downloadFileByUrl(
    material.fileUrl,
    material.fileName || material.title,
    material.fileType,
    material.title,
  );
}

export async function downloadFileByUrl(
  fileUrl: string,
  fileName?: string,
  fileType?: string,
  fallbackTitle = 'document',
): Promise<string> {
  const { bytes, mimeType, downloadName } = await fetchVerifiedFileBytes(
    fileUrl,
    fileName,
    fileType,
    fallbackTitle,
  );

  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mimeType });
  triggerBlobDownload(blob, downloadName);
  return downloadName;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const blobUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Delay revocation so Android Chrome has time to start the download from the blob URL
  window.setTimeout(() => {
    URL.revokeObjectURL(blobUrl);
  }, 15000);
}
