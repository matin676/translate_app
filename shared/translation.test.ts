// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  BatchTranslateRequestSchema,
  MAX_TEXT_LENGTH,
  TranslateRequestSchema,
  getLanguageDirection,
  parseDeepLinkParams,
} from "./translation.js";

describe("shared translation schemas and helpers", () => {
  it("validates valid translation requests including auto-detect and UTF-8", () => {
    const parsed = TranslateRequestSchema.safeParse({
      text: "مرحبا بالعالم 🌍",
      sourceLang: "auto",
      targetLang: "en",
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects unsupported languages, empty text, oversized text, and control characters", () => {
    expect(
      TranslateRequestSchema.safeParse({
        text: "Hello",
        sourceLang: "xx",
        targetLang: "fr",
      }).success,
    ).toBe(false);

    expect(
      TranslateRequestSchema.safeParse({
        text: "Hello",
        sourceLang: "en",
        targetLang: "auto",
      }).success,
    ).toBe(false);

    expect(
      TranslateRequestSchema.safeParse({
        text: "   ",
        sourceLang: "en",
        targetLang: "fr",
      }).success,
    ).toBe(false);

    expect(
      TranslateRequestSchema.safeParse({
        text: "a".repeat(MAX_TEXT_LENGTH + 1),
        sourceLang: "en",
        targetLang: "fr",
      }).success,
    ).toBe(false);

    expect(
      TranslateRequestSchema.safeParse({
        text: "Hello\u0000World",
        sourceLang: "en",
        targetLang: "fr",
      }).success,
    ).toBe(false);
  });

  it("enforces batch total character limits", () => {
    const tooLargeBatch = Array.from({ length: 11 }, () => "a".repeat(500));
    expect(
      BatchTranslateRequestSchema.safeParse({
        segments: tooLargeBatch,
        sourceLang: "en",
        targetLang: "fr",
      }).success,
    ).toBe(false);
  });

  it("returns rtl direction for RTL languages", () => {
    expect(getLanguageDirection("ar")).toBe("rtl");
    expect(getLanguageDirection("he")).toBe("rtl");
    expect(getLanguageDirection("en")).toBe("ltr");
    expect(getLanguageDirection("auto")).toBe("ltr");
  });

  it("safely parses deep link params and drops invalid values", () => {
    expect(parseDeepLinkParams("?sl=en&tl=ar&text=Hello")).toEqual({
      sourceLang: "en",
      targetLang: "ar",
      text: "Hello",
    });

    expect(parseDeepLinkParams("?sl=bad&tl=auto&text=" + "x".repeat(600))).toEqual({});
    expect(parseDeepLinkParams("?sl=en&tl=fr&text=hi%00there")).toEqual({
      sourceLang: "en",
      targetLang: "fr",
    });
  });
});
