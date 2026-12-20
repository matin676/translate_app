// @vitest-environment node
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import type { ServerConfig } from "./config.js";

function makeTestConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    port: 0,
    nodeEnv: "test",
    isProd: false,
    allowedOrigins: new Set(["http://localhost:5173"]),
    trustProxy: false,
    provider: "mymemory",
    mymemoryEmail: "proxy-owner@example.com",
    mymemoryApiKey: "secret-server-key",
    upstreamTimeoutMs: 2000,
    rateLimitWindowMs: 60_000,
    rateLimitMaxRequests: 20,
    maxConcurrentTranslations: 10,
    ...overrides,
  };
}

async function startTestServer(
  config: ServerConfig,
  fetchFn: typeof fetch,
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const app = createApp({ config, fetchFn });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

describe("hardened translation proxy server", () => {
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (closers.length > 0) {
      const close = closers.pop();
      if (close) await close();
    }
  });

  it("sets security headers and keeps server secrets out of responses", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          responseData: { translatedText: "Bonjour", detectedLanguage: "en" },
          responseStatus: 200,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const srv = await startTestServer(makeTestConfig(), fetchMock);
    closers.push(srv.close);

    const res = await fetch(`${srv.baseUrl}/api/translate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
      },
      body: JSON.stringify({
        text: "Hello",
        sourceLang: "auto",
        targetLang: "fr",
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");

    const body = (await res.json()) as { translatedText: string; detectedSourceLang?: string };
    expect(body.translatedText).toBe("Bonjour");
    expect(body.detectedSourceLang).toBe("en");

    // Verify upstream URL included autodetect + server-side credentials
    const calledUrl = String(fetchMock.mock.calls[0]?.[0]);
    expect(calledUrl).toContain("langpair=autodetect%7Cfr");
    expect(calledUrl).toContain("de=proxy-owner%40example.com");
    expect(calledUrl).toContain("key=secret-server-key");
  });

  it("blocks disallowed CORS origins", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const srv = await startTestServer(makeTestConfig(), fetchMock);
    closers.push(srv.close);

    const res = await fetch(`${srv.baseUrl}/api/translate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ text: "Hello", sourceLang: "en", targetLang: "fr" }),
    });

    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("ORIGIN_NOT_ALLOWED");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("coalesces and caches identical translations", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            responseData: { translatedText: "Hola" },
            responseStatus: 200,
          }),
          { status: 200 },
        ),
    );

    const srv = await startTestServer(makeTestConfig(), fetchMock);
    closers.push(srv.close);

    const payload = JSON.stringify({ text: "Hello", sourceLang: "en", targetLang: "es" });
    const reqInit: RequestInit = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
    };

    const [r1, r2] = await Promise.all([
      fetch(`${srv.baseUrl}/api/translate`, reqInit),
      fetch(`${srv.baseUrl}/api/translate`, reqInit),
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const r3 = await fetch(`${srv.baseUrl}/api/translate`, reqInit);
    expect(r3.status).toBe(200);
    const b3 = (await r3.json()) as { cached?: boolean };
    expect(b3.cached).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("detects MyMemory quota warnings and returns sanitized 429 QUOTA_EXCEEDED", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          responseData: {
            translatedText: "MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY.",
          },
          responseStatus: 200,
        }),
        { status: 200 },
      ),
    );

    const srv = await startTestServer(makeTestConfig(), fetchMock);
    closers.push(srv.close);

    const res = await fetch(`${srv.baseUrl}/api/translate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Hello", sourceLang: "en", targetLang: "fr" }),
    });

    expect(res.status).toBe(429);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("QUOTA_EXCEEDED");
    expect(body.error.message).not.toContain("MYMEMORY WARNING");
  });

  it("enforces per-IP rate limiting", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          responseData: { translatedText: "Salut" },
          responseStatus: 200,
        }),
        { status: 200 },
      ),
    );

    const srv = await startTestServer(makeTestConfig({ rateLimitMaxRequests: 2 }), fetchMock);
    closers.push(srv.close);

    const send = () =>
      fetch(`${srv.baseUrl}/api/translate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "Hi", sourceLang: "en", targetLang: "fr" }),
      });

    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(200);

    const limited = await send();
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();
    const body = (await limited.json()) as { error: { code: string } };
    expect(body.error.code).toBe("RATE_LIMITED");
  });

  it("retries transient 502 upstream errors", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("Bad Gateway", { status: 502 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            responseData: { translatedText: "Hallo" },
            responseStatus: 200,
          }),
          { status: 200 },
        ),
      );

    const srv = await startTestServer(makeTestConfig(), fetchMock);
    closers.push(srv.close);

    const res = await fetch(`${srv.baseUrl}/api/translate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Hello", sourceLang: "en", targetLang: "de" }),
    });

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const body = (await res.json()) as { translatedText: string };
    expect(body.translatedText).toBe("Hallo");
  });

  it("supports batch translations", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(String(input));
      const q = url.searchParams.get("q");
      return new Response(
        JSON.stringify({
          responseData: { translatedText: `fr:${q}` },
          responseStatus: 200,
        }),
        { status: 200 },
      );
    });

    const srv = await startTestServer(makeTestConfig(), fetchMock);
    closers.push(srv.close);

    const res = await fetch(`${srv.baseUrl}/api/translate/batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        segments: ["One", "Two"],
        sourceLang: "en",
        targetLang: "fr",
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { translations: Array<{ translatedText: string }> };
    expect(body.translations.map((t) => t.translatedText)).toEqual(["fr:One", "fr:Two"]);
  });
});
