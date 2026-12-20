import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import {
  SourceLanguageSchema,
  TargetLanguageSchema,
  type SourceLanguageCode,
  type TargetLanguageCode,
} from "../../shared/translation";

const HISTORY_STORAGE_KEY = "translate_app.history.v1";
const RECENT_LANGS_STORAGE_KEY = "translate_app.recent_langs.v1";
const MAX_HISTORY_ITEMS = 50;
const MAX_RECENT_LANGS = 5;

const HistoryItemSchema = z.object({
  id: z.string(),
  sourceLang: SourceLanguageSchema,
  targetLang: TargetLanguageSchema,
  detectedSourceLang: TargetLanguageSchema.optional(),
  sourceText: z.string().min(1).max(500),
  translatedText: z.string().min(1).max(1000),
  saved: z.boolean(),
  createdAt: z.number().int().positive(),
});

export type TranslationHistoryItem = z.infer<typeof HistoryItemSchema>;

const HistoryListSchema = z.array(HistoryItemSchema).max(MAX_HISTORY_ITEMS);
const RecentLangsSchema = z.array(TargetLanguageSchema).max(MAX_RECENT_LANGS);

function readStorageJson<T>(key: string, schema: z.ZodType<T>, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : fallback;
  } catch {
    return fallback;
  }
}

function writeStorageJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function useTranslationHistory() {
  const [items, setItems] = useState<TranslationHistoryItem[]>(() =>
    typeof window !== "undefined" ? readStorageJson(HISTORY_STORAGE_KEY, HistoryListSchema, []) : [],
  );

  const [recentLanguages, setRecentLanguages] = useState<TargetLanguageCode[]>(() =>
    typeof window !== "undefined"
      ? readStorageJson(RECENT_LANGS_STORAGE_KEY, RecentLangsSchema, ["en", "fr", "es"])
      : ["en", "fr", "es"],
  );

  useEffect(() => {
    writeStorageJson(HISTORY_STORAGE_KEY, items);
  }, [items]);

  useEffect(() => {
    writeStorageJson(RECENT_LANGS_STORAGE_KEY, recentLanguages);
  }, [recentLanguages]);

  const recordRecentLanguage = useCallback((code: SourceLanguageCode) => {
    if (code === "auto") return;
    setRecentLanguages((prev) => [code, ...prev.filter((c) => c !== code)].slice(0, MAX_RECENT_LANGS));
  }, []);

  const recordTranslation = useCallback(
    (entry: {
      sourceLang: SourceLanguageCode;
      targetLang: TargetLanguageCode;
      detectedSourceLang?: TargetLanguageCode;
      sourceText: string;
      translatedText: string;
    }) => {
      const trimmedSource = entry.sourceText.trim();
      const trimmedTarget = entry.translatedText.trim();
      if (!trimmedSource || !trimmedTarget) return;

      setItems((prev) => {
        const existingIndex = prev.findIndex(
          (item) =>
            item.sourceLang === entry.sourceLang &&
            item.targetLang === entry.targetLang &&
            item.sourceText === trimmedSource,
        );

        const existingSaved = existingIndex >= 0 ? (prev[existingIndex]?.saved ?? false) : false;
        const nextItem: TranslationHistoryItem = {
          id:
            existingIndex >= 0 && prev[existingIndex]
              ? prev[existingIndex].id
              : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          sourceLang: entry.sourceLang,
          targetLang: entry.targetLang,
          ...(entry.detectedSourceLang ? { detectedSourceLang: entry.detectedSourceLang } : {}),
          sourceText: trimmedSource,
          translatedText: trimmedTarget,
          saved: existingSaved,
          createdAt: Date.now(),
        };

        const filtered = prev.filter((_, idx) => idx !== existingIndex);
        const combined = [nextItem, ...filtered];

        // Keep all bookmarked entries when trimming oldest unbookmarked history
        if (combined.length <= MAX_HISTORY_ITEMS) {
          return combined;
        }
        const kept: TranslationHistoryItem[] = [];
        for (const item of combined) {
          if (kept.length < MAX_HISTORY_ITEMS || item.saved) {
            kept.push(item);
          }
        }
        return kept.slice(0, MAX_HISTORY_ITEMS);
      });
    },
    [],
  );

  const toggleSavePhrase = useCallback(
    (entry: {
      sourceLang: SourceLanguageCode;
      targetLang: TargetLanguageCode;
      detectedSourceLang?: TargetLanguageCode;
      sourceText: string;
      translatedText: string;
    }): boolean => {
      const trimmedSource = entry.sourceText.trim();
      const trimmedTarget = entry.translatedText.trim();
      if (!trimmedSource || !trimmedTarget) return false;

      let nextSaved = true;
      setItems((prev) => {
        const existingIndex = prev.findIndex(
          (item) =>
            item.sourceLang === entry.sourceLang &&
            item.targetLang === entry.targetLang &&
            item.sourceText === trimmedSource,
        );

        if (existingIndex >= 0 && prev[existingIndex]) {
          const existing = prev[existingIndex];
          nextSaved = !existing.saved;
          const updated = [...prev];
          updated[existingIndex] = { ...existing, saved: nextSaved };
          return updated;
        }

        const newItem: TranslationHistoryItem = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          sourceLang: entry.sourceLang,
          targetLang: entry.targetLang,
          ...(entry.detectedSourceLang ? { detectedSourceLang: entry.detectedSourceLang } : {}),
          sourceText: trimmedSource,
          translatedText: trimmedTarget,
          saved: true,
          createdAt: Date.now(),
        };
        return [newItem, ...prev].slice(0, MAX_HISTORY_ITEMS);
      });
      return nextSaved;
    },
    [],
  );

  const toggleSaveById = useCallback((id: string) => {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, saved: !item.saved } : item)),
    );
  }, []);

  const removeItem = useCallback((id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearUnsavedHistory = useCallback(() => {
    setItems((prev) => prev.filter((item) => item.saved));
  }, []);

  const isPhraseSaved = useCallback(
    (sourceLang: SourceLanguageCode, targetLang: TargetLanguageCode, sourceText: string) => {
      const trimmed = sourceText.trim();
      if (!trimmed) return false;
      return items.some(
        (item) =>
          item.saved &&
          item.sourceLang === sourceLang &&
          item.targetLang === targetLang &&
          item.sourceText === trimmed,
      );
    },
    [items],
  );

  return {
    items,
    recentLanguages,
    recordRecentLanguage,
    recordTranslation,
    toggleSavePhrase,
    toggleSaveById,
    removeItem,
    clearUnsavedHistory,
    isPhraseSaved,
  };
}
