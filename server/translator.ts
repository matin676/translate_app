import { z } from "zod";
import {
  isSupportedTargetLanguage,
  type SourceLanguageCode,
  type TargetLanguageCode,
  type TranslateResponse,
} from "../shared/translation.js";
import type { ServerConfig } from "./config.js";
import { LruTtlCache, SingleFlight } from "./cache.js";
import { AppError } from "./security.js";

const MyMemoryPayloadSchema = z.object({
  responseData: z
    .object({
      translatedText: z.string().nullable().optional(),
      match: z.number().optional(),
      detectedLanguage: z.string().optional(),
    })
    .optional(),
  responseStatus: z.union([z.number(), z.string()]).optional(),
  responseDetails: z.string().optional(),
  quotaFinished: z.boolean().optional(),
});

const LibreTranslatePayloadSchema = z.object({
  translatedText: z.string(),
  detectedLanguage: z
    .object({
      language: z.string(),
      confidence: z.number().optional(),
    })
    .optional(),
});

export type FetchLike = typeof fetch;

export interface TranslatorDependencies {
  config: ServerConfig;
  fetchFn?: FetchLike;
  cache?: LruTtlCache<TranslateResponse>;
}

const MAX_RETRIES = 2;
const BASE_RETRY_DELAY_MS = 250;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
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

function computeJitterDelay(attempt: number, retryAfterHeader?: string | null): number {
  if (retryAfterHeader) {
    const parsedSec = Number(retryAfterHeader);
    if (Number.isFinite(parsedSec) && parsedSec > 0 && parsedSec <= 10) {
      return parsedSec * 1000;
    }
  }
  const ceiling = BASE_RETRY_DELAY_MS * 2 ** attempt;
  return Math.floor(Math.random() * ceiling) + 100;
}

function normalizeDetectedLang(raw?: string): TargetLanguageCode | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (isSupportedTargetLanguage(trimmed)) {
    return trimmed;
  }
  const base = trimmed.split("-")[0];
  if (base && isSupportedTargetLanguage(base)) {
    return base;
  }
  return undefined;
}

export class TranslationService {
  private readonly config: ServerConfig;
  private readonly fetchFn: FetchLike;
  private readonly cache: LruTtlCache<TranslateResponse>;
  private readonly singleFlight = new SingleFlight<TranslateResponse>();

  constructor(deps: TranslatorDependencies) {
    this.config = deps.config;
    this.fetchFn = deps.fetchFn ?? fetch;
    this.cache = deps.cache ?? new LruTtlCache<TranslateResponse>(500, 10 * 60 * 1000);
  }

  async translate(
    text: string,
    sourceLang: SourceLanguageCode,
    targetLang: TargetLanguageCode,
    clientSignal?: AbortSignal,
  ): Promise<TranslateResponse> {
    if (sourceLang !== "auto" && sourceLang === targetLang) {
      return {
        translatedText: text,
        sourceLang,
        targetLang,
        cached: false,
      };
    }

    const cacheKey = `${this.config.provider}:${sourceLang}|${targetLang}|${text}`;
    const cached = this.cache.get(cacheKey);
    if (cached) {
      return { ...cached, cached: true };
    }

    const result = await this.singleFlight.run(cacheKey, async () => {
      const fresh = await this.translateWithRetry(text, sourceLang, targetLang, clientSignal);
      this.cache.set(cacheKey, fresh);
      return fresh;
    });

    return { ...result, cached: false };
  }

  async translateBatch(
    segments: readonly string[],
    sourceLang: SourceLanguageCode,
    targetLang: TargetLanguageCode,
    clientSignal?: AbortSignal,
  ): Promise<TranslateResponse[]> {
    // Bounded concurrency for batch items (3 at a time) to stay polite to upstream quotas
    const results: TranslateResponse[] = new Array(segments.length);
    const batchConcurrency = 3;
    let cursor = 0;

    const worker = async () => {
      while (cursor < segments.length) {
        const index = cursor;
        cursor += 1;
        const segment = segments[index];
        if (segment === undefined) continue;
        results[index] = await this.translate(segment, sourceLang, targetLang, clientSignal);
      }
    };

    const workers = Array.from({ length: Math.min(batchConcurrency, segments.length) }, () =>
      worker(),
    );
    await Promise.all(workers);
    return results;
  }

  private async translateWithRetry(
    text: string,
    sourceLang: SourceLanguageCode,
    targetLang: TargetLanguageCode,
    clientSignal?: AbortSignal,
  ): Promise<TranslateResponse> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      if (clientSignal?.aborted) {
        throw new DOMException("Request cancelled", "AbortError");
      }

      try {
        return await this.callProvider(text, sourceLang, targetLang, clientSignal);
      } catch (err) {
        lastError = err;

        if (err instanceof DOMException && err.name === "AbortError") {
          throw err;
        }
        if (err instanceof AppError) {
          // Never retry quota exhaustion or validation errors
          if (err.code === "QUOTA_EXCEEDED" || err.statusCode < 500) {
            throw err;
          }
        }

        if (attempt < MAX_RETRIES) {
          const delayMs = computeJitterDelay(attempt);
          await sleep(delayMs, clientSignal);
        }
      }
    }

    if (lastError instanceof AppError) {
      throw lastError;
    }
    console.error("[translator] Upstream failed after retries:", lastError);
    throw new AppError(502, "UPSTREAM_UNAVAILABLE", "Translation provider is currently unavailable");
  }

  private async callProvider(
    text: string,
    sourceLang: SourceLanguageCode,
    targetLang: TargetLanguageCode,
    clientSignal?: AbortSignal,
  ): Promise<TranslateResponse> {
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort(new AppError(504, "UPSTREAM_TIMEOUT", "Translation request timed out"));
    }, this.config.upstreamTimeoutMs);

    const onClientAbort = () => {
      controller.abort(new DOMException("Client aborted", "AbortError"));
    };
    clientSignal?.addEventListener("abort", onClientAbort, { once: true });

    try {
      if (this.config.provider === "libretranslate") {
        return await this.callLibreTranslate(text, sourceLang, targetLang, controller.signal);
      }
      return await this.callMyMemory(text, sourceLang, targetLang, controller.signal);
    } catch (err) {
      if (err instanceof AppError) {
        throw err;
      }
      if (controller.signal.aborted && controller.signal.reason instanceof AppError) {
        throw controller.signal.reason;
      }
      if (err instanceof DOMException && err.name === "AbortError") {
        if (clientSignal?.aborted) {
          throw err;
        }
        throw new AppError(504, "UPSTREAM_TIMEOUT", "Translation request timed out");
      }
      throw new AppError(502, "UPSTREAM_UNAVAILABLE", "Failed to reach translation provider");
    } finally {
      clearTimeout(timeout);
      clientSignal?.removeEventListener("abort", onClientAbort);
    }
  }

  private async callMyMemory(
    text: string,
    sourceLang: SourceLanguageCode,
    targetLang: TargetLanguageCode,
    signal: AbortSignal,
  ): Promise<TranslateResponse> {
    const upstreamSource = sourceLang === "auto" ? "autodetect" : sourceLang;
    const url = new URL("https://api.mymemory.translated.net/get");
    url.searchParams.set("q", text);
    url.searchParams.set("langpair", `${upstreamSource}|${targetLang}`);
    if (this.config.mymemoryEmail) {
      url.searchParams.set("de", this.config.mymemoryEmail);
    }
    if (this.config.mymemoryApiKey) {
      url.searchParams.set("key", this.config.mymemoryApiKey);
    }

    const response = await this.fetchFn(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal,
    });

    if (response.status === 429) {
      const retryAfter = Number(response.headers.get("Retry-After") ?? "30");
      throw new AppError(
        429,
        "QUOTA_EXCEEDED",
        "Translation quota temporarily reached. Please try again shortly.",
        Number.isFinite(retryAfter) && retryAfter > 0 ? Math.ceil(retryAfter) : 30,
      );
    }

    if (response.status >= 500) {
      throw new AppError(502, "UPSTREAM_UNAVAILABLE", "Translation provider returned an error");
    }

    if (!response.ok) {
      throw new AppError(400, "INVALID_REQUEST", "Translation request rejected by provider");
    }

    const rawJson: unknown = await response.json();
    const parsed = MyMemoryPayloadSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new AppError(502, "UPSTREAM_UNAVAILABLE", "Malformed response from translation provider");
    }

    const data = parsed.data;
    const numericStatus = Number(data.responseStatus ?? 200);
    const translated = data.responseData?.translatedText ?? "";

    if (
      data.quotaFinished ||
      numericStatus === 429 ||
      translated.toUpperCase().includes("MYMEMORY WARNING")
    ) {
      console.warn("[translator] MyMemory quota exhausted:", data.responseDetails ?? translated);
      throw new AppError(
        429,
        "QUOTA_EXCEEDED",
        "Daily free translation quota reached. Please try again later.",
        60,
      );
    }

    if (numericStatus !== 200 || !translated) {
      console.warn("[translator] MyMemory error status:", numericStatus, data.responseDetails);
      throw new AppError(502, "UPSTREAM_UNAVAILABLE", "Unable to translate text right now");
    }

    const detectedSourceLang = normalizeDetectedLang(data.responseData?.detectedLanguage);

    return {
      translatedText: translated,
      sourceLang,
      targetLang,
      ...(detectedSourceLang ? { detectedSourceLang } : {}),
    };
  }

  private async callLibreTranslate(
    text: string,
    sourceLang: SourceLanguageCode,
    targetLang: TargetLanguageCode,
    signal: AbortSignal,
  ): Promise<TranslateResponse> {
    if (!this.config.libretranslateUrl) {
      throw new AppError(500, "INTERNAL_ERROR", "Translation provider not configured");
    }

    const base = this.config.libretranslateUrl.replace(/\/+$/, "");
    const body: Record<string, string> = {
      q: text,
      source: sourceLang,
      target: targetLang,
      format: "text",
    };
    if (this.config.libretranslateApiKey) {
      body.api_key = this.config.libretranslateApiKey;
    }

    const response = await this.fetchFn(`${base}/translate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
      signal,
    });

    if (response.status === 429) {
      throw new AppError(
        429,
        "QUOTA_EXCEEDED",
        "Translation quota temporarily reached. Please try again shortly.",
        30,
      );
    }
    if (response.status >= 500) {
      throw new AppError(502, "UPSTREAM_UNAVAILABLE", "Translation provider returned an error");
    }
    if (!response.ok) {
      throw new AppError(400, "INVALID_REQUEST", "Translation request rejected by provider");
    }

    const rawJson: unknown = await response.json();
    const parsed = LibreTranslatePayloadSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new AppError(502, "UPSTREAM_UNAVAILABLE", "Malformed response from translation provider");
    }

    const detectedSourceLang = normalizeDetectedLang(parsed.data.detectedLanguage?.language);

    return {
      translatedText: parsed.data.translatedText,
      sourceLang,
      targetLang,
      ...(detectedSourceLang ? { detectedSourceLang } : {}),
    };
  }
}
