import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import Container from "./Container";
import { clearTranslationClientCache } from "../services/translateClient";

describe("Container translator UI", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearTranslationClientCache();
    window.localStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("translates initial text, supports swapping languages, and copies the right panel text", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        text: string;
        sourceLang: string;
        targetLang: string;
      };
      return new Response(
        JSON.stringify({
          translatedText:
            body.targetLang === "fr" ? "Bonjour, comment allez-vous?" : "Hello, how are you?",
          sourceLang: body.sourceLang,
          targetLang: body.targetLang,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    globalThis.fetch = fetchMock;

    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    render(<Container />);

    const targetBox = screen.getByLabelText("Translated text") as HTMLTextAreaElement;
    await waitFor(() => {
      expect(targetBox.value).toBe("Bonjour, comment allez-vous?");
    });

    await user.click(screen.getByRole("button", { name: "Copy source text" }));
    expect(writeText).toHaveBeenLastCalledWith("Hello, how are you?");

    await user.click(screen.getByRole("button", { name: "Copy translated text" }));
    expect(writeText).toHaveBeenLastCalledWith("Bonjour, comment allez-vous?");

    await user.click(screen.getByRole("button", { name: "Swap source and target languages" }));
    const sourceBox = screen.getByLabelText("Text to translate") as HTMLTextAreaElement;
    expect(sourceBox.value).toBe("Bonjour, comment allez-vous?");
    await waitFor(() => {
      expect(targetBox.value).toBe("Hello, how are you?");
    });
  });

  it("opens lazy language picker and applies RTL direction for Arabic", async () => {
    globalThis.fetch = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { targetLang: string; sourceLang: string };
      return new Response(
        JSON.stringify({
          translatedText: body.targetLang === "ar" ? "مرحبا" : "Bonjour",
          sourceLang: body.sourceLang,
          targetLang: body.targetLang,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const user = userEvent.setup();
    render(<Container />);

    const targetBox = screen.getByLabelText("Translated text") as HTMLTextAreaElement;
    await waitFor(() => {
      expect(targetBox.value).toBe("Bonjour");
    });

    const spanishButtons = screen.getAllByRole("button", { name: /Spanish/i });
    await user.click(spanishButtons[1]!);

    const searchInput = await screen.findByLabelText("Search languages");
    await user.type(searchInput, "Arabic");
    await user.click(screen.getByRole("button", { name: /Arabic/i }));

    expect(targetBox.getAttribute("dir")).toBe("rtl");
    await waitFor(() => {
      expect(targetBox.value).toBe("مرحبا");
    });
  });

  it("supports clearing to empty state, bookmarking phrases, and viewing them in HistoryDrawer", async () => {
    globalThis.fetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          translatedText: "Bonjour, comment allez-vous?",
          sourceLang: "en",
          targetLang: "fr",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const user = userEvent.setup();
    render(<App />);

    const targetBox = screen.getByLabelText("Translated text") as HTMLTextAreaElement;
    await waitFor(() => {
      expect(targetBox.value).toBe("Bonjour, comment allez-vous?");
    });

    // Save current phrase to phrasebook
    await user.click(screen.getByRole("button", { name: "Save to phrasebook" }));
    expect(screen.getByRole("button", { name: "Remove from phrasebook" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Clear composer -> shows empty readout state
    await user.click(screen.getByRole("button", { name: "Clear source text" }));
    expect(
      screen.getByPlaceholderText("Enter text on the left to read its translation here."),
    ).toBeInTheDocument();

    // Open Phrasebook drawer and filter to Saved tab
    await user.click(screen.getByRole("button", { name: /Open phrasebook and history/i }));
    const savedTab = await screen.findByRole("tab", { name: /Saved \(1\)/i });
    await user.click(savedTab);
    expect(screen.getByText("Bonjour, comment allez-vous?")).toBeInTheDocument();

    // Theme cycle toggles data-theme
    await user.click(screen.getByRole("button", { name: "Close history drawer" }));
    await user.click(screen.getByRole("button", { name: /Switch theme/i }));
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("displays sanitized quota banner on HTTP 429 without alert()", async () => {
    globalThis.fetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "QUOTA_EXCEEDED",
            message: "Daily free translation quota reached. Please try again later.",
            retryAfterSec: 60,
          },
        }),
        { status: 429, headers: { "Content-Type": "application/json" } },
      ),
    );

    render(<Container />);
    expect(
      await screen.findByText(/Daily free translation quota reached.*Retry in ~60s/i),
    ).toBeInTheDocument();
  });
});
