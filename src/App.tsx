import { useState } from "react";
import Container from "./components/Container";
import {
  HistoryIcon,
  MonitorIcon,
  MoonIcon,
  SunIcon,
  TranslateGlyphIcon,
} from "./components/Icons";
import { useTheme } from "./hooks/useTheme";

export default function App() {
  const { preference, cycleTheme } = useTheme();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyCount, setHistoryCount] = useState(0);

  const themeLabel =
    preference === "light"
      ? "Paper Light"
      : preference === "dark"
        ? "Evening Ink"
        : "System";

  return (
    <div className="min-h-screen w-full bg-surface-canvas text-ink-primary">
      <header className="border-b border-border-subtle bg-surface-canvas">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-2xl border border-border-subtle bg-surface-composer text-accent-primary shadow-xs">
              <TranslateGlyphIcon className="h-5 w-5" />
            </span>
            <div>
              <h1 className="font-serif text-xl font-semibold tracking-tight text-ink-primary">
                Translate.io
              </h1>
              <p className="hidden text-xs text-ink-muted sm:block">
                Bilingual desk edition
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              aria-label={`Open phrasebook and history (${historyCount} entries)`}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-border-subtle bg-surface-composer px-4 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-pill focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
            >
              <HistoryIcon className="h-4 w-4 text-ink-secondary" />
              <span className="hidden sm:inline">Phrasebook</span>
              {historyCount > 0 && (
                <span className="rounded-full bg-surface-container px-2 py-0.5 text-xs font-semibold text-ink-secondary tabular-nums">
                  {historyCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={cycleTheme}
              aria-label={`Switch theme (current: ${themeLabel})`}
              title={`Theme: ${themeLabel}`}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-border-subtle bg-surface-composer px-3.5 text-sm font-medium text-ink-secondary transition-colors hover:bg-surface-pill hover:text-ink-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
            >
              {preference === "light" ? (
                <SunIcon className="h-4 w-4" />
              ) : preference === "dark" ? (
                <MoonIcon className="h-4 w-4" />
              ) : (
                <MonitorIcon className="h-4 w-4" />
              )}
              <span className="hidden md:inline">{themeLabel}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="pt-4 sm:pt-6">
        <Container
          historyOpenExternal={historyOpen}
          onHistoryOpenChange={setHistoryOpen}
          onHistoryCountChange={setHistoryCount}
        />
      </main>
    </div>
  );
}
