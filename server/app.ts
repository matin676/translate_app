import fs from "node:fs";
import path from "node:path";
import express from "express";
import {
  BatchTranslateRequestSchema,
  SUPPORTED_LANGUAGES,
  TranslateRequestSchema,
} from "../shared/translation.js";
import type { ServerConfig } from "./config.js";
import {
  AppError,
  buildErrorPayload,
  buildHelmetMiddleware,
  ConcurrencyLimiter,
  createCorsMiddleware,
  createRateLimiter,
  enforceApiPostGuards,
  errorHandler,
} from "./security.js";
import { TranslationService, type FetchLike } from "./translator.js";

export interface AppDependencies {
  config: ServerConfig;
  fetchFn?: FetchLike;
  staticDir?: string;
}

export function createApp(deps: AppDependencies) {
  const { config } = deps;
  const app = express();

  app.disable("x-powered-by");
  if (config.trustProxy) {
    app.set("trust proxy", 1);
  }

  app.use(buildHelmetMiddleware());
  app.use("/api", createCorsMiddleware(config.allowedOrigins));
  app.use("/api", enforceApiPostGuards(config.allowedOrigins));
  app.use(express.json({ limit: "16kb", strict: true }));

  const rateLimiter = createRateLimiter({
    windowMs: config.rateLimitWindowMs,
    maxRequests: config.rateLimitMaxRequests,
  });
  const concurrencyLimiter = new ConcurrencyLimiter(config.maxConcurrentTranslations);
  const translator = new TranslationService({
    config,
    fetchFn: deps.fetchFn,
  });

  app.get("/api/health", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({
      status: "ok",
      provider: config.provider,
    });
  });

  app.get("/api/languages", (_req, res) => {
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.json({
      languages: SUPPORTED_LANGUAGES,
    });
  });

  app.post("/api/translate", rateLimiter, async (req, res, next) => {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const abortController = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    let release: (() => void) | undefined;
    try {
      const parsed = TranslateRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new AppError(400, "INVALID_REQUEST", issue?.message ?? "Invalid translation request");
      }

      release = concurrencyLimiter.acquire(ip);
      const { text, sourceLang, targetLang } = parsed.data;
      const result = await translator.translate(
        text,
        sourceLang,
        targetLang,
        abortController.signal,
      );

      if (!res.writableEnded) {
        res.setHeader("Cache-Control", "private, max-age=300");
        res.json(result);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        if (!res.writableEnded) {
          res.status(499).end();
        }
        return;
      }
      next(err);
    } finally {
      release?.();
    }
  });

  app.post("/api/translate/batch", rateLimiter, async (req, res, next) => {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const abortController = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    let release: (() => void) | undefined;
    try {
      const parsed = BatchTranslateRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new AppError(400, "INVALID_REQUEST", issue?.message ?? "Invalid batch request");
      }

      release = concurrencyLimiter.acquire(ip);
      const { segments, sourceLang, targetLang } = parsed.data;
      const translations = await translator.translateBatch(
        segments,
        sourceLang,
        targetLang,
        abortController.signal,
      );

      if (!res.writableEnded) {
        res.setHeader("Cache-Control", "private, max-age=300");
        res.json({
          translations: translations.map((t) => ({
            translatedText: t.translatedText,
            ...(t.detectedSourceLang ? { detectedSourceLang: t.detectedSourceLang } : {}),
            ...(t.cached !== undefined ? { cached: t.cached } : {}),
          })),
          sourceLang,
          targetLang,
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        if (!res.writableEnded) {
          res.status(499).end();
        }
        return;
      }
      next(err);
    } finally {
      release?.();
    }
  });

  app.use("/api", (_req, res) => {
    res.status(404).json(buildErrorPayload("INVALID_REQUEST", "API endpoint not found"));
  });

  const staticDir = deps.staticDir ?? path.resolve(process.cwd(), "dist");
  if (fs.existsSync(staticDir)) {
    app.use(
      express.static(staticDir, {
        index: false,
        maxAge: "1y",
        immutable: true,
        setHeaders(res, filePath) {
          if (filePath.endsWith(".html")) {
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      }),
    );

    const indexHtml = path.join(staticDir, "index.html");
    if (fs.existsSync(indexHtml)) {
      app.get(["/", "/{*splat}"], (_req, res) => {
        res.setHeader("Cache-Control", "no-cache");
        res.sendFile(indexHtml);
      });
    }
  }

  app.use(errorHandler);
  return app;
}
