import { z } from "zod";

export const MAX_TEXT_LENGTH = 500;
export const MAX_BATCH_SEGMENTS = 20;
export const MAX_BATCH_TOTAL_CHARS = 5000;

export interface LanguageOption {
  readonly code: TargetLanguageCode;
  readonly label: string;
  readonly nativeLabel: string;
  readonly speechLang: string;
  readonly dir: "ltr" | "rtl";
}

export const SUPPORTED_LANGUAGES = [
  { code: "en", label: "English", nativeLabel: "English", speechLang: "en-US", dir: "ltr" },
  { code: "fr", label: "French", nativeLabel: "Français", speechLang: "fr-FR", dir: "ltr" },
  { code: "es", label: "Spanish", nativeLabel: "Español", speechLang: "es-ES", dir: "ltr" },
  { code: "de", label: "German", nativeLabel: "Deutsch", speechLang: "de-DE", dir: "ltr" },
  { code: "it", label: "Italian", nativeLabel: "Italiano", speechLang: "it-IT", dir: "ltr" },
  { code: "pt", label: "Portuguese", nativeLabel: "Português", speechLang: "pt-PT", dir: "ltr" },
  { code: "nl", label: "Dutch", nativeLabel: "Nederlands", speechLang: "nl-NL", dir: "ltr" },
  { code: "pl", label: "Polish", nativeLabel: "Polski", speechLang: "pl-PL", dir: "ltr" },
  { code: "ru", label: "Russian", nativeLabel: "Русский", speechLang: "ru-RU", dir: "ltr" },
  { code: "uk", label: "Ukrainian", nativeLabel: "Українська", speechLang: "uk-UA", dir: "ltr" },
  { code: "tr", label: "Turkish", nativeLabel: "Türkçe", speechLang: "tr-TR", dir: "ltr" },
  { code: "ar", label: "Arabic", nativeLabel: "العربية", speechLang: "ar-SA", dir: "rtl" },
  { code: "he", label: "Hebrew", nativeLabel: "עברית", speechLang: "he-IL", dir: "rtl" },
  { code: "fa", label: "Persian", nativeLabel: "فارسی", speechLang: "fa-IR", dir: "rtl" },
  { code: "ur", label: "Urdu", nativeLabel: "اردو", speechLang: "ur-PK", dir: "rtl" },
  { code: "hi", label: "Hindi", nativeLabel: "हिन्दी", speechLang: "hi-IN", dir: "ltr" },
  { code: "gu", label: "Gujarati", nativeLabel: "ગુજરાતી", speechLang: "gu-IN", dir: "ltr" },
  { code: "ja", label: "Japanese", nativeLabel: "日本語", speechLang: "ja-JP", dir: "ltr" },
  { code: "ko", label: "Korean", nativeLabel: "한국어", speechLang: "ko-KR", dir: "ltr" },
  { code: "zh-CN", label: "Chinese (Simplified)", nativeLabel: "简体中文", speechLang: "zh-CN", dir: "ltr" },
  { code: "vi", label: "Vietnamese", nativeLabel: "Tiếng Việt", speechLang: "vi-VN", dir: "ltr" },
] as const;

export type TargetLanguageCode = (typeof SUPPORTED_LANGUAGES)[number]["code"];
export type SourceLanguageCode = "auto" | TargetLanguageCode;

export const QUICK_LANGUAGE_CODES: readonly TargetLanguageCode[] = ["en", "fr", "es"] as const;

const TARGET_LANGUAGE_CODES = SUPPORTED_LANGUAGES.map((l) => l.code) as [
  TargetLanguageCode,
  ...TargetLanguageCode[],
];

const LANGUAGE_MAP = new Map<string, (typeof SUPPORTED_LANGUAGES)[number]>(
  SUPPORTED_LANGUAGES.map((lang) => [lang.code, lang]),
);

export function isSupportedTargetLanguage(code: string): code is TargetLanguageCode {
  return LANGUAGE_MAP.has(code);
}

export function isSupportedSourceLanguage(code: string): code is SourceLanguageCode {
  return code === "auto" || LANGUAGE_MAP.has(code);
}

export function getLanguageMeta(code: string): (typeof SUPPORTED_LANGUAGES)[number] | undefined {
  return LANGUAGE_MAP.get(code);
}

export function getLanguageLabel(code: SourceLanguageCode): string {
  if (code === "auto") {
    return "Detect language";
  }
  return LANGUAGE_MAP.get(code)?.label ?? code;
}

export function getLanguageDirection(code: SourceLanguageCode | undefined): "ltr" | "rtl" {
  if (!code || code === "auto") {
    return "ltr";
  }
  return LANGUAGE_MAP.get(code)?.dir ?? "ltr";
}

// Disallow ASCII C0 control characters (except \t, \n, \r) and DEL (\u007F)
// eslint-disable-next-line no-control-regex
const FORBIDDEN_CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export const TargetLanguageSchema = z.enum(TARGET_LANGUAGE_CODES);
export const SourceLanguageSchema = z.union([z.literal("auto"), TargetLanguageSchema]);

export const TranslationTextSchema = z
  .string()
  .max(MAX_TEXT_LENGTH, `Text must be ${MAX_TEXT_LENGTH} characters or fewer`)
  .refine((val) => val.trim().length > 0, "Text cannot be empty")
  .refine((val) => !FORBIDDEN_CONTROL_CHARS.test(val), "Text contains unsupported control characters");

export const TranslateRequestSchema = z.object({
  text: TranslationTextSchema,
  sourceLang: SourceLanguageSchema,
  targetLang: TargetLanguageSchema,
});

export type TranslateRequest = z.infer<typeof TranslateRequestSchema>;

export const BatchTranslateRequestSchema = z
  .object({
    segments: z.array(TranslationTextSchema).min(1).max(MAX_BATCH_SEGMENTS),
    sourceLang: SourceLanguageSchema,
    targetLang: TargetLanguageSchema,
  })
  .refine(
    (data) => data.segments.reduce((sum, s) => sum + s.length, 0) <= MAX_BATCH_TOTAL_CHARS,
    `Total batch length cannot exceed ${MAX_BATCH_TOTAL_CHARS} characters`,
  );

export type BatchTranslateRequest = z.infer<typeof BatchTranslateRequestSchema>;

export const TranslateResponseSchema = z.object({
  translatedText: z.string(),
  sourceLang: SourceLanguageSchema,
  targetLang: TargetLanguageSchema,
  detectedSourceLang: TargetLanguageSchema.optional(),
  cached: z.boolean().optional(),
});

export type TranslateResponse = z.infer<typeof TranslateResponseSchema>;

export const BatchTranslateResponseSchema = z.object({
  translations: z.array(
    z.object({
      translatedText: z.string(),
      detectedSourceLang: TargetLanguageSchema.optional(),
      cached: z.boolean().optional(),
    }),
  ),
  sourceLang: SourceLanguageSchema,
  targetLang: TargetLanguageSchema,
});

export type BatchTranslateResponse = z.infer<typeof BatchTranslateResponseSchema>;

export const ApiErrorCodeSchema = z.enum([
  "INVALID_REQUEST",
  "UNSUPPORTED_LANGUAGE",
  "PAYLOAD_TOO_LARGE",
  "ORIGIN_NOT_ALLOWED",
  "RATE_LIMITED",
  "QUOTA_EXCEEDED",
  "CONCURRENCY_LIMIT",
  "UPSTREAM_TIMEOUT",
  "UPSTREAM_UNAVAILABLE",
  "INTERNAL_ERROR",
]);

export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

export const ApiErrorResponseSchema = z.object({
  error: z.object({
    code: ApiErrorCodeSchema,
    message: z.string(),
    retryAfterSec: z.number().int().positive().optional(),
  }),
});

export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;

export interface DeepLinkState {
  sourceLang?: SourceLanguageCode;
  targetLang?: TargetLanguageCode;
  text?: string;
}

/**
 * Safely parses URL search query parameters (?sl=en&tl=fr&text=...) using strict allowlists.
 * Invalid, oversized, or control-character-containing parameters are discarded.
 */
export function parseDeepLinkParams(search: string): DeepLinkState {
  if (!search || search.length > 2048) {
    return {};
  }

  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search);
  } catch {
    return {};
  }

  const result: DeepLinkState = {};
  const sl = params.get("sl");
  const tl = params.get("tl");
  const text = params.get("text");

  if (sl !== null && isSupportedSourceLanguage(sl)) {
    result.sourceLang = sl;
  }
  if (tl !== null && isSupportedTargetLanguage(tl)) {
    result.targetLang = tl;
  }
  if (
    text !== null &&
    text.length > 0 &&
    text.length <= MAX_TEXT_LENGTH &&
    !FORBIDDEN_CONTROL_CHARS.test(text)
  ) {
    result.text = text;
  }

  return result;
}
