import React, {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  MAX_TEXT_LENGTH,
  QUICK_LANGUAGE_CODES,
  getLanguageDirection,
  getLanguageLabel,
  getLanguageMeta,
  parseDeepLinkParams,
  type SourceLanguageCode,
  type TargetLanguageCode,
} from "../../shared/translation";
import { useDebounce } from "../hooks/useDebounce";
import { useOnlineStatus } from "../hooks/useOnlineStatus";
import {
  useTranslationHistory,
  type TranslationHistoryItem,
} from "../hooks/useTranslationHistory";
import {
  TranslateClientError,
  translateText,
} from "../services/translateClient";
import {
  BookmarkIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  CopyIcon,
  HistoryIcon,
  PasteIcon,
  ShareIcon,
  SwapIcon,
  TranslateGlyphIcon,
  VolumeIcon,
} from "./Icons";
import ToastRegion, { type ToastMessage } from "./ToastRegion";

const LanguagePicker = lazy(() => import("./LanguagePicker"));
const HistoryDrawer = lazy(() => import("./HistoryDrawer"));

const DEFAULT_TEXT = "Hello, how are you?";

interface BannerState {
  kind: "error" | "quota" | "offline";
  message: string;
}

export interface ContainerProps {
  historyOpenExternal?: boolean;
  onHistoryOpenChange?: (open: boolean) => void;
  onHistoryCountChange?: (count: number) => void;
}

export default function Container({
  historyOpenExternal,
  onHistoryOpenChange,
  onHistoryCountChange,
}: ContainerProps = {}) {
  const initialDeepLink = useMemo(
    () =>
      typeof window !== "undefined"
        ? parseDeepLinkParams(window.location.search)
        : {},
    [],
  );

  const [inputText, setInputText] = useState<string>(
    initialDeepLink.text ?? DEFAULT_TEXT,
  );
  const [translatedText, setTranslatedText] = useState<string>("");
  const [sourceLanguage, setSourceLanguage] = useState<SourceLanguageCode>(
    initialDeepLink.sourceLang ?? "en",
  );
  const [targetLanguage, setTargetLanguage] = useState<TargetLanguageCode>(
    initialDeepLink.targetLang ?? "fr",
  );
  const [detectedLanguage, setDetectedLanguage] = useState<
    TargetLanguageCode | undefined
  >(undefined);
  const [wasCached, setWasCached] = useState<boolean>(false);

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [banner, setBanner] = useState<BannerState | null>(null);
  const [copiedSide, setCopiedSide] = useState<"source" | "target" | null>(
    null,
  );
  const [speakingSide, setSpeakingSide] = useState<"source" | "target" | null>(
    null,
  );
  const [openPicker, setOpenPicker] = useState<"source" | "target" | null>(
    null,
  );
  const [swapSpin, setSwapSpin] = useState<boolean>(false);
  const [internalHistoryOpen, setInternalHistoryOpen] =
    useState<boolean>(false);
  const [manualTrigger, setManualTrigger] = useState<number>(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const isHistoryOpen = historyOpenExternal ?? internalHistoryOpen;
  const setHistoryOpen = useCallback(
    (open: boolean) => {
      if (onHistoryOpenChange) {
        onHistoryOpenChange(open);
      } else {
        setInternalHistoryOpen(open);
      }
    },
    [onHistoryOpenChange],
  );

  const {
    items: historyItems,
    recentLanguages,
    recordRecentLanguage,
    recordTranslation,
    toggleSavePhrase,
    toggleSaveById,
    removeItem,
    clearUnsavedHistory,
    isPhraseSaved,
  } = useTranslationHistory();

  useEffect(() => {
    onHistoryCountChange?.(historyItems.length);
  }, [historyItems.length, onHistoryCountChange]);

  const isOnline = useOnlineStatus();
  const debouncedText = useDebounce(inputText, 350);
  const activeRequestRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastIdRef = useRef<number>(1);
  const sourceInputRef = useRef<HTMLTextAreaElement>(null);

  const pushToast = useCallback(
    (text: string, tone: ToastMessage["tone"] = "neutral") => {
      const id = toastIdRef.current++;
      setToasts((prev) => [...prev.slice(-2), { id, text, tone }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 2600);
    },
    [],
  );

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const applyTranslationSuccess = useCallback(
    (
      res: {
        translatedText: string;
        detectedSourceLang?: TargetLanguageCode;
        cached?: boolean;
      },
      requestMeta: {
        text: string;
        sourceLang: SourceLanguageCode;
        targetLang: TargetLanguageCode;
      },
    ) => {
      setTranslatedText(res.translatedText);
      setDetectedLanguage(res.detectedSourceLang);
      setWasCached(Boolean(res.cached));
      setBanner(null);
      recordTranslation({
        sourceLang: requestMeta.sourceLang,
        targetLang: requestMeta.targetLang,
        detectedSourceLang: res.detectedSourceLang,
        sourceText: requestMeta.text,
        translatedText: res.translatedText,
      });
    },
    [recordTranslation],
  );

  const applyTranslationError = useCallback((err: unknown) => {
    if (err instanceof DOMException && err.name === "AbortError") {
      return;
    }
    if (err instanceof TranslateClientError) {
      if (err.code === "OFFLINE") {
        setBanner({ kind: "offline", message: err.message });
      } else if (err.code === "RATE_LIMITED" || err.code === "QUOTA_EXCEEDED") {
        const retrySuffix =
          err.retryAfterSec !== undefined
            ? ` Retry in ~${err.retryAfterSec}s.`
            : "";
        setBanner({ kind: "quota", message: `${err.message}${retrySuffix}` });
      } else {
        setBanner({ kind: "error", message: err.message });
      }
      return;
    }
    setBanner({
      kind: "error",
      message: "Unable to translate text right now. Please try again.",
    });
  }, []);

  useEffect(() => {
    if (!debouncedText.trim()) {
      return;
    }

    activeRequestRef.current?.abort();
    const controller = new AbortController();
    activeRequestRef.current = controller;

    let active = true;
    queueMicrotask(() => {
      if (active && !controller.signal.aborted) {
        setIsLoading(true);
        setBanner(null);
      }
    });

    translateText(
      {
        text: debouncedText,
        sourceLang: sourceLanguage,
        targetLang: targetLanguage,
      },
      controller.signal,
    )
      .then((res) => {
        if (active && !controller.signal.aborted) {
          applyTranslationSuccess(res, {
            text: debouncedText,
            sourceLang: sourceLanguage,
            targetLang: targetLanguage,
          });
        }
      })
      .catch((err: unknown) => {
        if (active && !controller.signal.aborted) {
          applyTranslationError(err);
        }
      })
      .finally(() => {
        if (active && activeRequestRef.current === controller) {
          setIsLoading(false);
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    debouncedText,
    sourceLanguage,
    targetLanguage,
    manualTrigger,
    applyTranslationSuccess,
    applyTranslationError,
  ]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const selectSourceLanguage = useCallback(
    (code: SourceLanguageCode) => {
      setSourceLanguage(code);
      recordRecentLanguage(code);
    },
    [recordRecentLanguage],
  );

  const selectTargetLanguage = useCallback(
    (code: TargetLanguageCode) => {
      setTargetLanguage(code);
      recordRecentLanguage(code);
    },
    [recordRecentLanguage],
  );

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const next = e.target.value.slice(0, MAX_TEXT_LENGTH);
    setInputText(next);
    if (!next.trim()) {
      activeRequestRef.current?.abort();
      setTranslatedText("");
      setDetectedLanguage(undefined);
      setWasCached(false);
      setBanner(null);
      setIsLoading(false);
    }
  };

  const handleClear = () => {
    activeRequestRef.current?.abort();
    setInputText("");
    setTranslatedText("");
    setDetectedLanguage(undefined);
    setWasCached(false);
    setBanner(null);
    setIsLoading(false);
    sourceInputRef.current?.focus();
  };

  const handlePaste = async () => {
    if (
      typeof navigator === "undefined" ||
      !navigator.clipboard ||
      typeof navigator.clipboard.readText !== "function"
    ) {
      pushToast("Clipboard paste is unavailable in this browser", "error");
      return;
    }
    try {
      const clipText = await navigator.clipboard.readText();
      if (!clipText) {
        pushToast("Clipboard is empty");
        return;
      }
      const next = clipText.slice(0, MAX_TEXT_LENGTH);
      setInputText(next);
      sourceInputRef.current?.focus();
      if (clipText.length > MAX_TEXT_LENGTH) {
        pushToast(`Pasted first ${MAX_TEXT_LENGTH} characters`);
      }
    } catch {
      pushToast(
        "Clipboard permission denied - paste directly into the box",
        "error",
      );
    }
  };

  const handleManualTranslate = useCallback(() => {
    if (!inputText.trim()) {
      return;
    }
    if (inputText === debouncedText) {
      setManualTrigger((n) => n + 1);
      return;
    }

    activeRequestRef.current?.abort();
    const controller = new AbortController();
    activeRequestRef.current = controller;
    setIsLoading(true);
    setBanner(null);

    void translateText(
      {
        text: inputText,
        sourceLang: sourceLanguage,
        targetLang: targetLanguage,
      },
      controller.signal,
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          applyTranslationSuccess(res, {
            text: inputText,
            sourceLang: sourceLanguage,
            targetLang: targetLanguage,
          });
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          applyTranslationError(err);
        }
      })
      .finally(() => {
        if (activeRequestRef.current === controller) {
          setIsLoading(false);
        }
      });
  }, [
    inputText,
    debouncedText,
    sourceLanguage,
    targetLanguage,
    applyTranslationSuccess,
    applyTranslationError,
  ]);

  const handleCopy = async (side: "source" | "target") => {
    const textToCopy = side === "source" ? inputText : translatedText;
    if (
      !textToCopy.trim() ||
      typeof navigator === "undefined" ||
      !navigator.clipboard
    ) {
      return;
    }
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedSide(side);
      pushToast(
        side === "source" ? "Source text copied" : "Translation copied",
        "success",
      );
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        setCopiedSide(null);
      }, 2000);
    } catch {
      pushToast("Clipboard permission denied - copy text manually", "error");
    }
  };

  const handleShareLink = async () => {
    if (
      !inputText.trim() ||
      typeof window === "undefined" ||
      !navigator.clipboard
    ) {
      return;
    }
    try {
      const shareUrl = new URL(window.location.href);
      shareUrl.search = "";
      shareUrl.searchParams.set("sl", sourceLanguage);
      shareUrl.searchParams.set("tl", targetLanguage);
      shareUrl.searchParams.set("text", inputText.slice(0, MAX_TEXT_LENGTH));
      await navigator.clipboard.writeText(shareUrl.toString());
      pushToast("Shareable translation link copied", "success");
    } catch {
      pushToast("Unable to copy share link", "error");
    }
  };

  const handleSpeak = (side: "source" | "target") => {
    const textToSpeak = side === "source" ? inputText : translatedText;
    if (!textToSpeak.trim()) {
      return;
    }
    if (
      typeof window === "undefined" ||
      !("speechSynthesis" in window) ||
      typeof SpeechSynthesisUtterance === "undefined"
    ) {
      pushToast("Text-to-speech is not supported in this browser", "error");
      return;
    }

    window.speechSynthesis.cancel();
    if (speakingSide === side) {
      setSpeakingSide(null);
      return;
    }

    const langCode =
      side === "source"
        ? sourceLanguage === "auto"
          ? detectedLanguage
          : sourceLanguage
        : targetLanguage;
    const meta = langCode ? getLanguageMeta(langCode) : undefined;

    const utterance = new SpeechSynthesisUtterance(textToSpeak);
    if (meta?.speechLang) {
      utterance.lang = meta.speechLang;
    }
    utterance.onend = () => setSpeakingSide(null);
    utterance.onerror = () => setSpeakingSide(null);

    setSpeakingSide(side);
    window.speechSynthesis.speak(utterance);
  };

  const effectiveSourceForSwap: TargetLanguageCode | undefined =
    sourceLanguage === "auto" ? detectedLanguage : sourceLanguage;

  const canSwap = Boolean(effectiveSourceForSwap);

  const handleSwap = useCallback(() => {
    if (!effectiveSourceForSwap) {
      return;
    }
    const nextInput = translatedText;
    const nextTranslated = inputText;
    setSourceLanguage(targetLanguage);
    setTargetLanguage(effectiveSourceForSwap);
    setInputText(nextInput.slice(0, MAX_TEXT_LENGTH));
    setTranslatedText(nextTranslated);
    setDetectedLanguage(undefined);
    setWasCached(false);
    setSwapSpin((s) => !s);
  }, [effectiveSourceForSwap, translatedText, inputText, targetLanguage]);

  const handleRestoreFromHistory = useCallback(
    (item: TranslationHistoryItem) => {
      setSourceLanguage(item.sourceLang);
      setTargetLanguage(item.targetLang);
      setDetectedLanguage(item.detectedSourceLang);
      setInputText(item.sourceText);
      setTranslatedText(item.translatedText);
      setWasCached(true);
      setBanner(null);
    },
    [],
  );

  const handleToggleBookmark = () => {
    if (!inputText.trim() || !translatedText.trim()) return;
    const saved = toggleSavePhrase({
      sourceLang: sourceLanguage,
      targetLang: targetLanguage,
      detectedSourceLang: detectedLanguage,
      sourceText: inputText,
      translatedText,
    });
    pushToast(
      saved ? "Saved to phrasebook" : "Removed from phrasebook",
      "success",
    );
  };

  const handleTextareaKeyDown = (
    e: React.KeyboardEvent<HTMLTextAreaElement>,
  ) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      handleManualTranslate();
    } else if (
      (e.metaKey || e.ctrlKey) &&
      e.shiftKey &&
      e.key.toLowerCase() === "s"
    ) {
      e.preventDefault();
      handleSwap();
    }
  };

  const sourceExtraLang: TargetLanguageCode =
    sourceLanguage !== "auto" && !QUICK_LANGUAGE_CODES.includes(sourceLanguage)
      ? sourceLanguage
      : "es";

  const targetExtraLang: TargetLanguageCode = !QUICK_LANGUAGE_CODES.includes(
    targetLanguage,
  )
    ? targetLanguage
    : "es";

  const sourceDir = getLanguageDirection(
    sourceLanguage === "auto" ? detectedLanguage : sourceLanguage,
  );
  const targetDir = getLanguageDirection(targetLanguage);

  const wordCount = useMemo(() => {
    const trimmed = inputText.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [inputText]);

  const charRatio = inputText.length / MAX_TEXT_LENGTH;
  const savedCurrent = isPhraseSaved(sourceLanguage, targetLanguage, inputText);
  const hasPasteSupport =
    typeof navigator !== "undefined" &&
    Boolean(
      navigator.clipboard && typeof navigator.clipboard.readText === "function",
    );

  const activeBanner: BannerState | null = !isOnline
    ? {
        kind: "offline",
        message:
          "You are offline. Cached translations and your phrasebook remain available.",
      }
    : banner;

  return (
    <section
      aria-label="Language translator"
      className="mx-auto w-full max-w-6xl px-4 pb-24 pt-2 sm:px-6 sm:pb-12"
    >
      {/* Inline status / error / quota banner */}
      {activeBanner && (
        <div
          role="status"
          aria-live="polite"
          className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm ${
            activeBanner.kind === "quota"
              ? "border-status-warning-border bg-status-warning-bg text-status-warning-ink"
              : activeBanner.kind === "offline"
                ? "border-border-strong bg-surface-container text-ink-primary"
                : "border-status-error-border bg-status-error-bg text-status-error-ink"
          }`}
        >
          <span className="font-medium">{activeBanner.message}</span>
          <div className="flex shrink-0 items-center gap-2">
            {activeBanner.kind !== "offline" && (
              <button
                type="button"
                onClick={handleManualTranslate}
                className="min-h-9 rounded-full border border-current/25 px-3.5 text-xs font-semibold transition-colors hover:bg-black/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
              >
                Retry
              </button>
            )}
            {banner && (
              <button
                type="button"
                onClick={() => setBanner(null)}
                aria-label="Dismiss message"
                className="min-h-9 rounded-full px-3 text-xs font-medium opacity-80 hover:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
              >
                Dismiss
              </button>
            )}
          </div>
        </div>
      )}

      {/* Unified Language Control Rail */}
      <div className="mb-4 flex flex-col gap-2.5 rounded-2xl border border-border-subtle bg-surface-container p-2.5 lg:flex-row lg:items-center lg:justify-between">
        {/* Source language pills */}
        <div className="relative flex flex-1 flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => selectSourceLanguage("auto")}
            aria-pressed={sourceLanguage === "auto"}
            className={`min-h-11 cursor-pointer rounded-full px-3.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary ${
              sourceLanguage === "auto"
                ? "bg-accent-soft font-semibold text-accent-ink"
                : "text-ink-secondary hover:bg-surface-pill hover:text-ink-primary"
            }`}
          >
            Detect language
            {sourceLanguage === "auto" && detectedLanguage && (
              <span className="ms-1.5 text-xs opacity-80">
                &middot; {getLanguageLabel(detectedLanguage)}
              </span>
            )}
          </button>

          {(["en", "fr"] as const).map((code) => (
            <button
              key={`src-${code}`}
              type="button"
              onClick={() => selectSourceLanguage(code)}
              aria-pressed={sourceLanguage === code}
              className={`min-h-11 cursor-pointer rounded-full px-3.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary ${
                sourceLanguage === code
                  ? "bg-accent-soft font-semibold text-accent-ink"
                  : "text-ink-secondary hover:bg-surface-pill hover:text-ink-primary"
              }`}
            >
              {getLanguageLabel(code)}
            </button>
          ))}

          <button
            type="button"
            onClick={() =>
              setOpenPicker((prev) => (prev === "source" ? null : "source"))
            }
            aria-expanded={openPicker === "source"}
            aria-haspopup="dialog"
            aria-pressed={sourceLanguage === sourceExtraLang}
            className={`inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary ${
              sourceLanguage === sourceExtraLang
                ? "bg-accent-soft font-semibold text-accent-ink"
                : "text-ink-secondary hover:bg-surface-pill hover:text-ink-primary"
            }`}
          >
            <span>{getLanguageLabel(sourceExtraLang)}</span>
            <ChevronDownIcon className="h-4 w-4 opacity-75" />
          </button>

          {openPicker === "source" && (
            <Suspense fallback={null}>
              <LanguagePicker
                isOpen
                includeAuto
                selected={sourceLanguage}
                recentLanguages={recentLanguages}
                onSelect={(code) => selectSourceLanguage(code)}
                onClose={() => setOpenPicker(null)}
                title="Source language"
              />
            </Suspense>
          )}
        </div>

        {/* Tactile Swap Pill */}
        <div className="flex items-center justify-center lg:px-1">
          <button
            type="button"
            onClick={handleSwap}
            disabled={!canSwap}
            title={
              canSwap
                ? "Swap languages (Ctrl+Shift+S)"
                : "Select or detect a source language before swapping"
            }
            aria-label="Swap source and target languages"
            className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full border border-border-strong bg-surface-composer text-ink-primary shadow-xs transition-colors hover:bg-surface-pill focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary disabled:cursor-not-allowed disabled:opacity-40"
          >
            <SwapIcon
              className={`h-4 w-4 transition-transform duration-200 ease-tactile ${
                swapSpin ? "rotate-180" : "rotate-0"
              }`}
            />
          </button>
        </div>

        {/* Target language pills */}
        <div className="relative flex flex-1 flex-wrap items-center justify-start gap-1.5 lg:justify-end">
          {(["en", "fr"] as const).map((code) => (
            <button
              key={`tgt-${code}`}
              type="button"
              onClick={() => selectTargetLanguage(code)}
              aria-pressed={targetLanguage === code}
              className={`min-h-11 cursor-pointer rounded-full px-3.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary ${
                targetLanguage === code
                  ? "bg-accent-soft font-semibold text-accent-ink"
                  : "text-ink-secondary hover:bg-surface-pill hover:text-ink-primary"
              }`}
            >
              {getLanguageLabel(code)}
            </button>
          ))}

          <button
            type="button"
            onClick={() =>
              setOpenPicker((prev) => (prev === "target" ? null : "target"))
            }
            aria-expanded={openPicker === "target"}
            aria-haspopup="dialog"
            aria-pressed={targetLanguage === targetExtraLang}
            className={`inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary ${
              targetLanguage === targetExtraLang
                ? "bg-accent-soft font-semibold text-accent-ink"
                : "text-ink-secondary hover:bg-surface-pill hover:text-ink-primary"
            }`}
          >
            <span>{getLanguageLabel(targetExtraLang)}</span>
            <ChevronDownIcon className="h-4 w-4 opacity-75" />
          </button>

          {openPicker === "target" && (
            <Suspense fallback={null}>
              <LanguagePicker
                isOpen
                includeAuto={false}
                selected={targetLanguage}
                recentLanguages={recentLanguages}
                onSelect={(code) => {
                  if (code !== "auto") {
                    selectTargetLanguage(code);
                  }
                }}
                onClose={() => setOpenPicker(null)}
                title="Target language"
              />
            </Suspense>
          )}
        </div>
      </div>

      {/* Dual-Pane Editorial Composer & Readout */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Source Composer Sheet */}
        <article className="flex flex-col rounded-3xl border border-border-subtle bg-surface-composer p-5 shadow-sheet">
          <div className="mb-3 flex items-center justify-between gap-2 border-b border-border-subtle pb-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold tracking-wider text-ink-muted uppercase">
                Source
              </span>
              <span className="rounded-full bg-surface-container px-2.5 py-0.5 text-xs font-medium text-ink-secondary">
                {sourceLanguage === "auto"
                  ? detectedLanguage
                    ? `Detected: ${getLanguageLabel(detectedLanguage)}`
                    : "Auto-detect"
                  : getLanguageLabel(sourceLanguage)}
              </span>
            </div>

            <div className="flex items-center gap-1">
              {hasPasteSupport && (
                <button
                  type="button"
                  onClick={() => void handlePaste()}
                  aria-label="Paste from clipboard"
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-pill hover:text-ink-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
                >
                  <PasteIcon className="h-3.5 w-3.5" />
                  <span>Paste</span>
                </button>
              )}
              {inputText.length > 0 && (
                <button
                  type="button"
                  onClick={handleClear}
                  aria-label="Clear source text"
                  className="inline-flex min-h-10 items-center gap-1 rounded-full px-3 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-pill hover:text-ink-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
                >
                  <CloseIcon className="h-3.5 w-3.5" />
                  <span>Clear</span>
                </button>
              )}
            </div>
          </div>

          <label htmlFor="source-text-input" className="sr-only">
            Text to translate
          </label>
          <textarea
            ref={sourceInputRef}
            id="source-text-input"
            value={inputText}
            onChange={handleInputChange}
            onKeyDown={handleTextareaKeyDown}
            dir={sourceDir}
            lang={sourceLanguage === "auto" ? detectedLanguage : sourceLanguage}
            rows={7}
            maxLength={MAX_TEXT_LENGTH}
            placeholder="Write or paste a phrase, sentence, or note..."
            className="bidi-plaintext min-h-48 w-full flex-1 resize-none border-none bg-transparent text-lg leading-relaxed text-ink-primary outline-none placeholder:text-ink-muted"
          />

          {/* Subtle character & word budget */}
          <div className="mt-3 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-ink-muted tabular-nums">
              <span>
                {wordCount} {wordCount === 1 ? "word" : "words"}
              </span>
              <span
                className={
                  charRatio >= 1
                    ? "font-semibold text-status-error-ink"
                    : charRatio >= 0.9
                      ? "font-semibold text-status-warning-ink"
                      : ""
                }
              >
                {inputText.length} / {MAX_TEXT_LENGTH}
              </span>
            </div>
            <div className="h-1 w-full overflow-hidden rounded-full bg-surface-container">
              <div
                className={`h-full rounded-full transition-all duration-200 ${
                  charRatio >= 1
                    ? "bg-status-error-ink"
                    : charRatio >= 0.9
                      ? "bg-status-warning-ink"
                      : "bg-accent-primary"
                }`}
                style={{ width: `${Math.min(100, charRatio * 100)}%` }}
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleSpeak("source")}
                disabled={!inputText.trim()}
                aria-label="Listen to source text"
                aria-pressed={speakingSide === "source"}
                className={`inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary disabled:cursor-not-allowed disabled:opacity-40 ${
                  speakingSide === "source"
                    ? "border-accent-primary bg-accent-soft text-accent-ink"
                    : "border-border-subtle bg-surface-canvas text-ink-secondary hover:bg-surface-pill"
                }`}
              >
                <VolumeIcon className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => void handleCopy("source")}
                disabled={!inputText.trim()}
                aria-label="Copy source text"
                className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border border-border-subtle bg-surface-canvas px-3.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-pill focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary disabled:cursor-not-allowed disabled:opacity-40"
              >
                {copiedSide === "source" ? (
                  <>
                    <CheckIcon className="h-4 w-4 text-status-success-ink" />
                    <span className="text-status-success-ink">Copied</span>
                  </>
                ) : (
                  <>
                    <CopyIcon className="h-4 w-4" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={handleManualTranslate}
              disabled={isLoading || !inputText.trim()}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full bg-accent-primary px-5 text-sm font-semibold text-ink-on-accent transition-colors hover:bg-accent-primary-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface-composer disabled:cursor-not-allowed disabled:opacity-45"
            >
              <TranslateGlyphIcon className="h-4 w-4" />
              <span>{isLoading ? "Translating..." : "Translate"}</span>
            </button>
          </div>
        </article>

        {/* Target Readout Sheet */}
        <article className="flex flex-col rounded-3xl border border-border-subtle bg-surface-readout p-5 shadow-sheet">
          <div className="mb-3 flex items-center justify-between gap-2 border-b border-border-subtle pb-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold tracking-wider text-ink-muted uppercase">
                Translation
              </span>
              <span className="rounded-full bg-surface-composer px-2.5 py-0.5 text-xs font-medium text-ink-secondary">
                {getLanguageLabel(targetLanguage)}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {isLoading && translatedText && (
                <span className="text-xs font-medium text-ink-muted">
                  Updating&hellip;
                </span>
              )}
              {!isLoading && wasCached && translatedText && (
                <span className="rounded-full border border-border-subtle bg-surface-composer px-2 py-0.5 text-xs text-ink-muted">
                  Cached
                </span>
              )}
              {!onHistoryOpenChange && (
                <button
                  type="button"
                  onClick={() => setHistoryOpen(true)}
                  aria-label="Open translation history"
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-ink-secondary hover:bg-surface-pill"
                >
                  <HistoryIcon className="h-3.5 w-3.5" />
                  <span className="tabular-nums">{historyItems.length}</span>
                </button>
              )}
            </div>
          </div>

          <div className="relative flex-1">
            <label htmlFor="target-text-output" className="sr-only">
              Translated text
            </label>

            {isLoading && !translatedText ? (
              <div
                aria-busy="true"
                aria-label="Loading translation"
                className="space-y-3 py-1"
              >
                <div className="h-5 w-4/5 animate-pulse rounded-full bg-surface-pill" />
                <div className="h-5 w-3/5 animate-pulse rounded-full bg-surface-pill" />
                <div className="h-5 w-2/5 animate-pulse rounded-full bg-surface-pill" />
              </div>
            ) : null}

            <textarea
              id="target-text-output"
              value={translatedText}
              readOnly
              dir={targetDir}
              lang={targetLanguage}
              rows={7}
              aria-live="polite"
              placeholder={
                isLoading
                  ? ""
                  : !inputText.trim()
                    ? "Enter text on the left to read its translation here."
                    : "Translation appears here"
              }
              className={`bidi-plaintext min-h-48 w-full resize-none border-none bg-transparent text-lg leading-relaxed text-ink-primary outline-none placeholder:text-ink-muted ${
                isLoading && !translatedText
                  ? "sr-only"
                  : isLoading
                    ? "opacity-60"
                    : "opacity-100"
              }`}
            />
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleSpeak("target")}
                disabled={!translatedText.trim()}
                aria-label="Listen to translated text"
                aria-pressed={speakingSide === "target"}
                className={`inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary disabled:cursor-not-allowed disabled:opacity-40 ${
                  speakingSide === "target"
                    ? "border-accent-primary bg-accent-soft text-accent-ink"
                    : "border-border-subtle bg-surface-composer text-ink-secondary hover:bg-surface-pill"
                }`}
              >
                <VolumeIcon className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => void handleCopy("target")}
                disabled={!translatedText.trim()}
                aria-label="Copy translated text"
                className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border border-border-subtle bg-surface-composer px-4 text-xs font-semibold text-ink-primary transition-colors hover:bg-surface-pill focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary disabled:cursor-not-allowed disabled:opacity-40"
              >
                {copiedSide === "target" ? (
                  <>
                    <CheckIcon className="h-4 w-4 text-status-success-ink" />
                    <span className="text-status-success-ink">Copied</span>
                  </>
                ) : (
                  <>
                    <CopyIcon className="h-4 w-4" />
                    <span>Copy translation</span>
                  </>
                )}
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleToggleBookmark}
                disabled={!translatedText.trim() || !inputText.trim()}
                aria-label={
                  savedCurrent ? "Remove from phrasebook" : "Save to phrasebook"
                }
                aria-pressed={savedCurrent}
                className={`inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary disabled:cursor-not-allowed disabled:opacity-40 ${
                  savedCurrent
                    ? "border-accent-primary bg-accent-soft text-accent-ink"
                    : "border-border-subtle bg-surface-composer text-ink-secondary hover:bg-surface-pill"
                }`}
              >
                <BookmarkIcon filled={savedCurrent} className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => void handleShareLink()}
                disabled={!inputText.trim()}
                aria-label="Copy shareable translation link"
                className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full border border-border-subtle bg-surface-composer text-ink-secondary transition-colors hover:bg-surface-pill focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ShareIcon className="h-4 w-4" />
              </button>
            </div>
          </div>
        </article>
      </div>

      {/* Thumb-friendly sticky mobile action dock */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border-subtle bg-surface-composer/95 px-4 py-2.5 sm:hidden">
        <div className="mx-auto flex max-w-md items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleSwap}
            disabled={!canSwap}
            aria-label="Swap languages"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-border-subtle bg-surface-canvas text-ink-primary disabled:opacity-40"
          >
            <SwapIcon className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleManualTranslate}
            disabled={isLoading || !inputText.trim()}
            className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full bg-accent-primary px-4 text-sm font-semibold text-ink-on-accent disabled:opacity-45"
          >
            <TranslateGlyphIcon className="h-4 w-4" />
            <span>{isLoading ? "Translating..." : "Translate"}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopy("target")}
            disabled={!translatedText.trim()}
            aria-label="Copy result"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-border-subtle bg-surface-canvas text-ink-primary disabled:opacity-40"
          >
            {copiedSide === "target" ? (
              <CheckIcon className="h-4 w-4 text-status-success-ink" />
            ) : (
              <CopyIcon className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>

      {isHistoryOpen && (
        <Suspense fallback={null}>
          <HistoryDrawer
            isOpen={isHistoryOpen}
            items={historyItems}
            onClose={() => setHistoryOpen(false)}
            onRestore={handleRestoreFromHistory}
            onToggleSave={toggleSaveById}
            onDelete={removeItem}
            onClearUnsaved={clearUnsavedHistory}
          />
        </Suspense>
      )}

      <ToastRegion toasts={toasts} onDismiss={dismissToast} />
    </section>
  );
}
