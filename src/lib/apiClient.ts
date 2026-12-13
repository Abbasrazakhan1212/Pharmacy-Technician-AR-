export interface ApiEnvelope {
  success?: boolean;
  error?: string;
  [key: string]: unknown;
}

export class ApiClientError extends Error {
  status: number;
  isHtmlResponse: boolean;
  isTimeout: boolean;
  isNetworkError: boolean;
  retryable: boolean;

  constructor(
    message: string,
    opts?: {
      status?: number;
      isHtmlResponse?: boolean;
      isTimeout?: boolean;
      isNetworkError?: boolean;
      retryable?: boolean;
    },
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = opts?.status ?? 0;
    this.isHtmlResponse = opts?.isHtmlResponse ?? false;
    this.isTimeout = opts?.isTimeout ?? false;
    this.isNetworkError = opts?.isNetworkError ?? false;
    this.retryable = opts?.retryable ?? false;
  }
}

function mapHttpStatusMessage(status: number): { message: string; retryable: boolean } {
  switch (status) {
    case 400:
      return { message: 'Invalid request parameters (400). Please check your input or file.', retryable: false };
    case 401:
      return { message: 'Authentication required (401). Please sign in as Admin.', retryable: false };
    case 403:
      return { message: 'Access forbidden or API authorization failed (403).', retryable: false };
    case 404:
      return { message: 'Requested API route or model was not found (404).', retryable: false };
    case 413:
      return { message: 'Uploaded file exceeds the 20 MB limit (413).', retryable: false };
    case 429:
      return { message: 'Too many requests / rate limit reached (429). Please retry in a moment.', retryable: true };
    case 500:
      return { message: 'Internal server error (500). Please try again.', retryable: true };
    case 502:
    case 503:
      return { message: 'Server or AI service temporarily unavailable. Please retry.', retryable: true };
    case 504:
      return { message: 'Server gateway timed out (504). Try a smaller file or retry.', retryable: true };
    default:
      return { message: `Server returned HTTP ${status}.`, retryable: status >= 500 };
  }
}

export function looksLikeHtml(text: string, contentType?: string | null): boolean {
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('text/html')) return true;
  const trimmed = text.trimStart().toLowerCase();
  return (
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<head') ||
    trimmed.startsWith('<body')
  );
}

/**
 * Safely parses raw HTTP response text without blindly invoking JSON.parse.
 * Detects HTML error pages (e.g. "<!doctype html...") and translates HTTP codes
 * into clear, actionable error messages.
 */
export function parseRawResponseText<T extends ApiEnvelope = ApiEnvelope>(
  status: number,
  contentType: string | null,
  rawText: string,
): T {
  const ct = (contentType || '').toLowerCase();
  const isOk = status >= 200 && status < 300;
  const fallback = mapHttpStatusMessage(status);

  if (looksLikeHtml(rawText, contentType)) {
    throw new ApiClientError(
      `The server returned an HTML page instead of JSON (HTTP ${status || 'unknown'}). Make sure the Express backend is running and handling /api/* routes.`,
      {
        status,
        isHtmlResponse: true,
        retryable: status === 0 || status >= 500,
      },
    );
  }

  if (!rawText.trim()) {
    if (!isOk) {
      throw new ApiClientError(fallback.message, { status, retryable: fallback.retryable });
    }
    throw new ApiClientError('Server returned an empty response instead of JSON.', {
      status,
      retryable: true,
    });
  }

  let parsed: T;
  try {
    parsed = JSON.parse(rawText) as T;
  } catch {
    const snippet = rawText.trim().slice(0, 140);
    throw new ApiClientError(
      isOk
        ? `Expected JSON from server (${ct || 'unknown content-type'}), received: "${snippet}"`
        : `${fallback.message} (${snippet})`,
      {
        status,
        retryable: fallback.retryable,
      },
    );
  }

  if (!isOk || parsed.success === false) {
    const serverMsg =
      typeof parsed.error === 'string' && parsed.error.trim()
        ? parsed.error.trim()
        : fallback.message;
    throw new ApiClientError(serverMsg, {
      status,
      retryable: fallback.retryable,
    });
  }

  return parsed;
}

export async function parseApiResponse<T extends ApiEnvelope = ApiEnvelope>(
  resp: Response,
): Promise<T> {
  const rawText = await resp.text();
  return parseRawResponseText<T>(resp.status, resp.headers.get('content-type'), rawText);
}

export interface ApiFetchOptions extends RequestInit {
  timeoutMs?: number;
  retries?: number;
}

/**
 * Fetches JSON from `/api/*` with AbortController timeout, HTML detection,
 * HTTP status verification, and automatic retries for transient failures.
 */
export async function apiFetchJson<T extends ApiEnvelope = ApiEnvelope>(
  url: string,
  options: ApiFetchOptions = {},
): Promise<T> {
  const { timeoutMs = 65000, retries = 1, ...fetchInit } = options;
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);

    try {
      const resp = await fetch(url, {
        ...fetchInit,
        signal: controller.signal,
      });
      window.clearTimeout(timer);
      return await parseApiResponse<T>(resp);
    } catch (err: unknown) {
      window.clearTimeout(timer);
      let normalized: ApiClientError;

      if (err instanceof ApiClientError) {
        normalized = err;
      } else if (err instanceof DOMException && err.name === 'AbortError') {
        normalized = new ApiClientError(
          'Request timed out while waiting for the server. Please check your connection and retry.',
          { isTimeout: true, retryable: true },
        );
      } else if (err instanceof TypeError) {
        normalized = new ApiClientError(
          'Network error: Could not reach the server. Please check your internet connection and retry.',
          { isNetworkError: true, retryable: true },
        );
      } else {
        normalized = new ApiClientError(
          err instanceof Error ? err.message : 'Unexpected network failure.',
          { retryable: true },
        );
      }

      lastError = normalized;
      if (!normalized.retryable || attempt === retries) {
        throw normalized;
      }
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }

  throw lastError;
}
