import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  SUPPORTED_LANGUAGES,
  getLanguageMeta,
  type SourceLanguageCode,
  type TargetLanguageCode,
} from "../../shared/translation";
import { CheckIcon, CloseIcon, SearchIcon } from "./Icons";

interface LanguagePickerProps {
  isOpen: boolean;
  includeAuto?: boolean;
  selected: SourceLanguageCode;
  recentLanguages?: readonly TargetLanguageCode[];
  onSelect: (code: SourceLanguageCode) => void;
  onClose: () => void;
  title: string;
}

export default function LanguagePicker({
  isOpen,
  includeAuto = false,
  selected,
  recentLanguages = [],
  onSelect,
  onClose,
  title,
}: LanguagePickerProps) {
  const [query, setQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    const previousFocus = document.activeElement as HTMLElement | null;
    const timer = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 0);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "Tab" && panelRef.current) {
        const focusables = panelRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first && last) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last && first) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    const handlePointerDown = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handlePointerDown);
      previousFocus?.focus?.();
    };
  }, [isOpen, onClose]);

  const normalizedQuery = query.trim().toLowerCase();

  const recentOptions = useMemo(() => {
    if (normalizedQuery) return [];
    return recentLanguages
      .map((code) => getLanguageMeta(code))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [normalizedQuery, recentLanguages]);

  const filteredLanguages = useMemo(() => {
    return SUPPORTED_LANGUAGES.filter((lang) => {
      if (!normalizedQuery) return true;
      return (
        lang.label.toLowerCase().includes(normalizedQuery) ||
        lang.nativeLabel.toLowerCase().includes(normalizedQuery) ||
        lang.code.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [normalizedQuery]);

  if (!isOpen) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/25 p-3 sm:absolute sm:inset-auto sm:left-0 sm:top-12 sm:block sm:bg-transparent sm:p-0">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-md rounded-2xl border border-border-subtle bg-surface-elevated p-3.5 text-ink-primary shadow-popover sm:w-80"
      >
        <div className="mb-2.5 flex items-center justify-between">
          <span className="text-xs font-semibold tracking-wider text-ink-muted uppercase">
            {title}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close language picker"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-surface-pill focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary sm:min-h-8 sm:min-w-8"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="relative mb-2.5">
          <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <input
            ref={searchInputRef}
            type="search"
            value={query}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value)}
            placeholder="Search language or code..."
            aria-label="Search languages"
            className="min-h-11 w-full rounded-xl border border-border-subtle bg-surface-composer py-2 pl-9 pr-3 text-sm text-ink-primary placeholder:text-ink-muted focus:border-accent-primary focus:outline-none"
          />
        </div>

        <div className="max-h-72 overflow-y-auto pr-1">
          {includeAuto &&
            (!normalizedQuery || "detect language auto".includes(normalizedQuery)) && (
              <div className="mb-2">
                <button
                  type="button"
                  onClick={() => {
                    onSelect("auto");
                    onClose();
                  }}
                  className={`flex min-h-11 w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm transition-colors ${
                    selected === "auto"
                      ? "bg-accent-soft font-semibold text-accent-ink"
                      : "text-ink-primary hover:bg-surface-pill"
                  }`}
                >
                  <span>Detect language</span>
                  <span className="flex items-center gap-1.5 text-xs text-ink-muted">
                    <span>auto</span>
                    {selected === "auto" && <CheckIcon className="h-4 w-4 text-accent-ink" />}
                  </span>
                </button>
              </div>
            )}

          {recentOptions.length > 0 && (
            <div className="mb-2.5">
              <p className="px-2 pb-1 text-xs font-semibold tracking-wider text-ink-muted uppercase">
                Recent
              </p>
              <div className="flex flex-wrap gap-1.5 px-1">
                {recentOptions.map((lang) => {
                  const isSelected = selected === lang.code;
                  return (
                    <button
                      key={`recent-${lang.code}`}
                      type="button"
                      onClick={() => {
                        onSelect(lang.code);
                        onClose();
                      }}
                      className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                        isSelected
                          ? "border-accent-primary bg-accent-soft text-accent-ink"
                          : "border-border-subtle bg-surface-composer text-ink-secondary hover:bg-surface-pill"
                      }`}
                    >
                      <span>{lang.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <p className="px-2 pb-1 text-xs font-semibold tracking-wider text-ink-muted uppercase">
            {normalizedQuery ? "Matches" : "All languages"}
          </p>
          <ul role="listbox" aria-label={title} className="space-y-0.5 text-sm">
            {filteredLanguages.length === 0 ? (
              <li className="px-3 py-5 text-center text-xs text-ink-muted">
                No matching languages for &ldquo;{query.trim()}&rdquo;
              </li>
            ) : (
              filteredLanguages.map((lang) => {
                const isSelected = selected === lang.code;
                return (
                  <li key={lang.code} role="option" aria-selected={isSelected}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(lang.code as TargetLanguageCode);
                        onClose();
                      }}
                      className={`flex min-h-11 w-full items-center justify-between rounded-xl px-3 py-2 text-left transition-colors ${
                        isSelected
                          ? "bg-accent-soft font-semibold text-accent-ink"
                          : "text-ink-primary hover:bg-surface-pill"
                      }`}
                    >
                      <span className="flex flex-col">
                        <span>{lang.label}</span>
                        <span className="text-xs text-ink-muted">{lang.nativeLabel}</span>
                      </span>
                      <span className="flex items-center gap-2 text-xs text-ink-muted">
                        {lang.dir === "rtl" && (
                          <span className="rounded-md border border-border-subtle px-1.5 py-0.5 text-xs font-medium">
                            RTL
                          </span>
                        )}
                        <span className="tabular-nums">{lang.code}</span>
                        {isSelected && <CheckIcon className="h-4 w-4 text-accent-ink" />}
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      </div>
    </div>
  );
}
