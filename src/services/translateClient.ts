import {
  ApiErrorResponseSchema,
  TranslateRequestSchema,
  TranslateResponseSchema,
  type ApiErrorCode,
  type SourceLanguageCode,
  type TargetLanguageCode,
  type TranslateResponse,
} from "../../shared/translation";

export type ClientErrorCode = ApiErrorCode | "NETWORK_ERROR" | "OFFLINE" | "INVALID_RESPONSE";

export class TranslateClientError extends Error {
  readonly code: ClientErrorCode;
  readonly retryAfterSec?: number;

  constructor(code: ClientErrorCode, message: string, retryAfterSec?: number) {
    super(message);
    this.name = "TranslateClientError";
    this.code = code;
    this.retryAfterSec = retryAfterSec;
  }
}

interface CacheItem {
  value: TranslateResponse;
  expiresAt: number;
}

const CLIENT_CACHE_LIMIT = 100;
const CLIENT_CACHE_TTL_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_TRANSIENT_RETRIES = 2;

const clientCache = new Map<string, CacheItem>();
const inflightRequests = new Map<string, Promise<TranslateResponse>>();

export function clearTranslationClientCache(): void {
  clientCache.clear();
  inflightRequests.clear();
}

function getCached(key: string): TranslateResponse | undefined {
  const item = clientCache.get(key);
  if (!item) return undefined;
  if (Date.now() > item.expiresAt) {
    clientCache.delete(key);
    return undefined;
  }
  clientCache.delete(key);
  clientCache.set(key, item);
  return item.value;
}

function setCached(key: string, value: TranslateResponse): void {
  if (clientCache.has(key)) {
    clientCache.delete(key);
  } else if (clientCache.size >= CLIENT_CACHE_LIMIT) {
    const oldest = clientCache.keys().next().value;
    if (oldest !== undefined) {
      clientCache.delete(oldest);
    }
  }
  clientCache.set(key, { value, expiresAt: Date.now() + CLIENT_CACHE_TTL_MS });
}

function resolveApiUrl(path: string): string {
  const base = import.meta.env.VITE_API_BASE_URL?.trim();
  if (!base) {
    return path;
  }
  return `${base.replace(/\/+$/, "")}${path}`;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function fetchTranslateOnce(
  payload: { text: string; sourceLang: SourceLanguageCode; targetLang: TargetLanguageCode },
  externalSignal?: AbortSignal,
): Promise<TranslateResponse> {
  const controller = new AbortController();
  let timedOut = false;

  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    const response = await fetch(resolveApiUrl("/api/translate"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!response.ok) {
      let parsedError: ReturnType<typeof ApiErrorResponseSchema.safeParse> | undefined;
      try {
        const rawErr: unknown = await response.json();
        parsedError = ApiErrorResponseSchema.safeParse(rawErr);
      } catch {
        // Ignore non-JSON error body
      }

      if (parsedError?.success) {
        const { code, message, retryAfterSec } = parsedError.data.error;
        throw new TranslateClientError(code, message, retryAfterSec);
      }

      if (response.status === 429) {
        const retryHeader = Number(response.headers.get("Retry-After") ?? "10");
        throw new TranslateClientError(
          "RATE_LIMITED",
          "Too many requests. Please wait a moment.",
          Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : 10,
        );
      }

      if (response.status >= 500) {
        throw new TranslateClientError(
          "UPSTREAM_UNAVAILABLE",
          "Translation service is temporarily unavailable.",
        );
      }

      throw new TranslateClientError("INVALID_REQUEST", "Translation request could not be processed.");
    }

    const rawJson: unknown = await response.json();
    const parsed = TranslateResponseSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new TranslateClientError(
        "INVALID_RESPONSE",
        "Received an unexpected response from the server.",
      );
    }

    return parsed.data;
  } catch (err) {
    if (err instanceof TranslateClientError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === "AbortError") {
      if (timedOut && !externalSignal?.aborted) {
        throw new TranslateClientError("UPSTREAM_TIMEOUT", "Translation request timed out.");
      }
      throw err;
    }
    throw new TranslateClientError(
      "NETWORK_ERROR",
      "Unable to reach the translation server. Check your connection.",
    );
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

export async function translateText(
  params: { text: string; sourceLang: SourceLanguageCode; targetLang: TargetLanguageCode },
  signal?: AbortSignal,
): Promise<TranslateResponse> {
  const validated = TranslateRequestSchema.safeParse(params);
  if (!validated.success) {
    throw new TranslateClientError(
      "INVALID_REQUEST",
      validated.error.issues[0]?.message ?? "Invalid translation input",
    );
  }

  const { text, sourceLang, targetLang } = validated.data;

  if (sourceLang !== "auto" && sourceLang === targetLang) {
    return {
      translatedText: text,
      sourceLang,
      targetLang,
      cached: true,
    };
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new TranslateClientError(
      "OFFLINE",
      "You appear to be offline. Reconnect to translate new text.",
    );
  }

  const key = `${sourceLang}|${targetLang}|${text}`;
  const cached = getCached(key);
  if (cached) {
    return { ...cached, cached: true };
  }

  const execute = async (): Promise<TranslateResponse> => {
    let lastErr: unknown;
    for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt += 1) {
      if (signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      try {
        const result = await fetchTranslateOnce({ text, sourceLang, targetLang }, signal);
        setCached(key, result);
        return result;
      } catch (err) {
        lastErr = err;
        if (err instanceof DOMException && err.name === "AbortError") {
          throw err;
        }
        const retryable =
          err instanceof TranslateClientError &&
          (err.code === "NETWORK_ERROR" ||
            err.code === "UPSTREAM_UNAVAILABLE" ||
            err.code === "UPSTREAM_TIMEOUT");
        if (!retryable || attempt === MAX_TRANSIENT_RETRIES) {
          throw err;
        }
        const jitterMs = Math.floor(Math.random() * 250 * 2 ** attempt) + 150;
        await sleepWithAbort(jitterMs, signal);
      }
    }
    throw lastErr;
  };

  // Coalesce identical in-flight requests when no caller-specific signal is attached,
  // or attach to shared promise while still letting caller abort their own wait.
  let sharedPromise = inflightRequests.get(key);
  if (!sharedPromise) {
    sharedPromise = execute().finally(() => {
      inflightRequests.delete(key);
    });
    inflightRequests.set(key, sharedPromise);
  }

  if (!signal) {
    return sharedPromise;
  }

  return new Promise<TranslateResponse>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const onAbort = () => {
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });

    sharedPromise.then(
      (res) => {
        signal.removeEventListener("abort", onAbort);
        resolve(res);
      },
      (err: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}
