import { CheckIcon, CloseIcon } from "./Icons";

export interface ToastMessage {
  id: number;
  text: string;
  tone: "neutral" | "success" | "error";
}

interface ToastRegionProps {
  toasts: readonly ToastMessage[];
  onDismiss: (id: number) => void;
}

export default function ToastRegion({ toasts, onDismiss }: ToastRegionProps) {
  if (toasts.length === 0) {
    return null;
  }

  return (
    <div
      aria-live="polite"
      aria-atomic="true"
      className="pointer-events-none fixed bottom-20 left-1/2 z-40 flex w-full max-w-sm -translate-x-1/2 flex-col gap-2 px-4 sm:bottom-5 sm:left-auto sm:right-5 sm:translate-x-0"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className={`pointer-events-auto flex items-center justify-between gap-2.5 rounded-full border px-4 py-2.5 text-sm shadow-popover ${
            toast.tone === "success"
              ? "border-status-success-border bg-status-success-bg text-status-success-ink"
              : toast.tone === "error"
                ? "border-status-error-border bg-status-error-bg text-status-error-ink"
                : "border-border-subtle bg-surface-elevated text-ink-primary"
          }`}
        >
          <span className="flex items-center gap-2 font-medium">
            {toast.tone === "success" && <CheckIcon className="h-4 w-4 shrink-0" />}
            <span>{toast.text}</span>
          </span>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss notification"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full opacity-75 hover:opacity-100"
          >
            <CloseIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
