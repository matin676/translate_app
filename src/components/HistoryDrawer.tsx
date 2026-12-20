import React, { useEffect, useMemo, useRef, useState } from "react";
import { getLanguageDirection, getLanguageLabel } from "../../shared/translation";
import type { TranslationHistoryItem } from "../hooks/useTranslationHistory";
import { BookmarkIcon, CloseIcon, SearchIcon, TrashIcon } from "./Icons";

interface HistoryDrawerProps {
  isOpen: boolean;
  items: readonly TranslationHistoryItem[];
  onClose: () => void;
  onRestore: (item: TranslationHistoryItem) => void;
  onToggleSave: (id: string) => void;
  onDelete: (id: string) => void;
  onClearUnsaved: () => void;
}

function formatRelativeTime(timestampMs: number): string {
  const diffSec = Math.max(1, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(timestampMs).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export default function HistoryDrawer({
  isOpen,
  items,
  onClose,
  onRestore,
  onToggleSave,
  onDelete,
  onClearUnsaved,
}: HistoryDrawerProps) {
  const [tab, setTab] = useState<"all" | "saved">("all");
  const [query, setQuery] = useState("");
  const drawerRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    const previousFocus = document.activeElement as HTMLElement | null;
    const timer = setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 0);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "Tab" && drawerRef.current) {
        const focusables = drawerRef.current.querySelectorAll<HTMLElement>(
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

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", handleKeyDown);
      previousFocus?.focus?.();
    };
  }, [isOpen, onClose]);

  const savedCount = useMemo(() => items.filter((i) => i.saved).length, [items]);
  const unsavedCount = items.length - savedCount;

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (tab === "saved" && !item.saved) return false;
      if (!q) return true;
      return (
        item.sourceText.toLowerCase().includes(q) ||
        item.translatedText.toLowerCase().includes(q) ||
        getLanguageLabel(item.sourceLang).toLowerCase().includes(q) ||
        getLanguageLabel(item.targetLang).toLowerCase().includes(q)
      );
    });
  }, [items, tab, query]);

  if (!isOpen) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30">
      <div
        className="fixed inset-0"
        aria-hidden="true"
        onClick={onClose}
      />
      <aside
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-label="Translation history and saved phrases"
        className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-border-subtle bg-surface-canvas text-ink-primary shadow-popover"
      >
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
          <div>
            <h2 className="font-serif text-lg font-medium tracking-tight">Phrasebook &amp; History</h2>
            <p className="text-xs text-ink-muted">Stored locally on this device</p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close history drawer"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-border-subtle bg-surface-composer text-ink-secondary hover:bg-surface-pill focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 border-b border-border-subtle px-5 py-3">
          <div className="flex items-center justify-between gap-2">
            <div role="tablist" aria-label="Filter history" className="inline-flex rounded-full bg-surface-container p-1">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "all"}
                onClick={() => setTab("all")}
                className={`min-h-9 rounded-full px-3.5 text-xs font-semibold tabular-nums transition-colors ${
                  tab === "all"
                    ? "bg-surface-elevated text-ink-primary shadow-xs"
                    : "text-ink-secondary hover:text-ink-primary"
                }`}
              >
                Recent ({items.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "saved"}
                onClick={() => setTab("saved")}
                className={`min-h-9 rounded-full px-3.5 text-xs font-semibold tabular-nums transition-colors ${
                  tab === "saved"
                    ? "bg-surface-elevated text-ink-primary shadow-xs"
                    : "text-ink-secondary hover:text-ink-primary"
                }`}
              >
                Saved ({savedCount})
              </button>
            </div>

            {unsavedCount > 0 && tab === "all" && (
              <button
                type="button"
                onClick={onClearUnsaved}
                className="min-h-9 rounded-full px-3 text-xs font-medium text-ink-muted transition-colors hover:bg-surface-pill hover:text-ink-primary"
              >
                Clear unsaved
              </button>
            )}
          </div>

          <div className="relative">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
            <input
              type="search"
              value={query}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value)}
              placeholder="Search phrases..."
              aria-label="Search history"
              className="min-h-11 w-full rounded-xl border border-border-subtle bg-surface-composer py-2 pl-9 pr-3 text-sm text-ink-primary placeholder:text-ink-muted focus:border-accent-primary focus:outline-none"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {filteredItems.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border-subtle bg-surface-readout px-5 py-10 text-center">
              <p className="text-sm font-medium text-ink-primary">
                {tab === "saved" ? "No saved phrases yet" : "No translations recorded yet"}
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                {tab === "saved"
                  ? "Use the bookmark button on any translation to keep it in your phrasebook."
                  : "Translated phrases will appear here automatically for quick recall."}
              </p>
            </div>
          ) : (
            <ul className="space-y-3">
              {filteredItems.map((item) => {
                const srcDir = getLanguageDirection(
                  item.sourceLang === "auto" ? item.detectedSourceLang : item.sourceLang,
                );
                const tgtDir = getLanguageDirection(item.targetLang);
                const srcLabel = getLanguageLabel(item.detectedSourceLang ?? item.sourceLang);
                const tgtLabel = getLanguageLabel(item.targetLang);

                return (
                  <li
                    key={item.id}
                    className="rounded-2xl border border-border-subtle bg-surface-composer p-3.5 transition-colors hover:border-border-strong"
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-accent-ink">
                        {srcLabel} &rarr; {tgtLabel}
                      </span>
                      <span className="text-xs text-ink-muted tabular-nums">
                        {formatRelativeTime(item.createdAt)}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        onRestore(item);
                        onClose();
                      }}
                      className="block w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
                    >
                      <p
                        dir={srcDir}
                        className="bidi-plaintext line-clamp-2 text-sm text-ink-secondary"
                      >
                        {item.sourceText}
                      </p>
                      <p
                        dir={tgtDir}
                        className="bidi-plaintext mt-1 line-clamp-2 text-sm font-medium text-ink-primary"
                      >
                        {item.translatedText}
                      </p>
                    </button>

                    <div className="mt-2.5 flex items-center justify-end gap-1 border-t border-border-subtle pt-2">
                      <button
                        type="button"
                        onClick={() => onToggleSave(item.id)}
                        aria-label={item.saved ? "Remove bookmark" : "Save phrase"}
                        aria-pressed={item.saved}
                        className={`inline-flex min-h-10 min-w-10 items-center justify-center rounded-full transition-colors ${
                          item.saved
                            ? "bg-accent-soft text-accent-ink"
                            : "text-ink-muted hover:bg-surface-pill hover:text-ink-primary"
                        }`}
                      >
                        <BookmarkIcon filled={item.saved} className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDelete(item.id)}
                        aria-label="Delete history entry"
                        className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-status-error-bg hover:text-status-error-ink"
                      >
                        <TrashIcon className="h-4 w-4" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}
