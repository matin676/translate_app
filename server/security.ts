import type { NextFunction, Request, Response } from "express";
import helmet from "helmet";
import type { ApiErrorCode, ApiErrorResponse } from "../shared/translation.js";

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: ApiErrorCode;
  readonly retryAfterSec?: number;

  constructor(statusCode: number, code: ApiErrorCode, message: string, retryAfterSec?: number) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.retryAfterSec = retryAfterSec;
  }
}

export function buildErrorPayload(
  code: ApiErrorCode,
  message: string,
  retryAfterSec?: number,
): ApiErrorResponse {
  return {
    error: {
      code,
      message,
      ...(retryAfterSec !== undefined ? { retryAfterSec } : {}),
    },
  };
}

export function buildHelmetMiddleware() {
  return helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        imgSrc: ["'self'", "data:"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    crossOriginOpenerPolicy: { policy: "same-origin" },
    crossOriginResourcePolicy: { policy: "same-origin" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    xContentTypeOptions: true,
    xFrameOptions: { action: "deny" },
  });
}

export function createCorsMiddleware(allowedOrigins: ReadonlySet<string>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = req.headers.origin;
    if (!origin) {
      next();
      return;
    }

    // Same-origin requests where Origin matches Host are always permitted
    const host = req.headers.host;
    const sameOriginCandidates = host ? [`http://${host}`, `https://${host}`] : [];
    const isAllowed = allowedOrigins.has(origin) || sameOriginCandidates.includes(origin);

    if (!isAllowed) {
      res.status(403).json(buildErrorPayload("ORIGIN_NOT_ALLOWED", "Cross-origin request blocked"));
      return;
    }

    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Max-Age", "600");

    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }

    next();
  };
}

/**
 * Enforces JSON Content-Type and rejects cross-site browser POSTs lacking an allowed Origin
 * or same-origin Sec-Fetch-Site metadata.
 */
export function enforceApiPostGuards(allowedOrigins: ReadonlySet<string>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.method !== "POST") {
      next();
      return;
    }

    if (!req.is("application/json")) {
      res
        .status(415)
        .json(buildErrorPayload("INVALID_REQUEST", "Content-Type must be application/json"));
      return;
    }

    const secFetchSite = req.headers["sec-fetch-site"];
    if (
      typeof secFetchSite === "string" &&
      secFetchSite === "cross-site" &&
      (!req.headers.origin || !allowedOrigins.has(req.headers.origin))
    ) {
      res.status(403).json(buildErrorPayload("ORIGIN_NOT_ALLOWED", "Cross-site POST rejected"));
      return;
    }

    next();
  };
}

interface RateBucket {
  timestamps: number[];
}

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  maxTrackedClients?: number;
}

/**
 * Bounded per-IP sliding-window rate limiter.
 */
export function createRateLimiter(options: RateLimiterOptions) {
  const buckets = new Map<string, RateBucket>();
  const maxTracked = options.maxTrackedClients ?? 10_000;

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const windowStart = now - options.windowMs;
    const ip = req.ip || req.socket.remoteAddress || "unknown";

    let bucket = buckets.get(ip);
    if (!bucket) {
      if (buckets.size >= maxTracked) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) {
          buckets.delete(oldestKey);
        }
      }
      bucket = { timestamps: [] };
      buckets.set(ip, bucket);
    }

    bucket.timestamps = bucket.timestamps.filter((t) => t > windowStart);

    const remaining = Math.max(0, options.maxRequests - bucket.timestamps.length - 1);
    const resetUnixSec = Math.ceil((now + options.windowMs) / 1000);

    res.setHeader("X-RateLimit-Limit", String(options.maxRequests));
    res.setHeader("X-RateLimit-Remaining", String(remaining));
    res.setHeader("X-RateLimit-Reset", String(resetUnixSec));

    if (bucket.timestamps.length >= options.maxRequests) {
      const oldestInWindow = bucket.timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldestInWindow + options.windowMs - now) / 1000));
      res.setHeader("Retry-After", String(retryAfterSec));
      res
        .status(429)
        .json(
          buildErrorPayload(
            "RATE_LIMITED",
            "Too many translation requests. Please slow down and try again.",
            retryAfterSec,
          ),
        );
      return;
    }

    bucket.timestamps.push(now);
    next();
  };
}

/**
 * Caps global and per-IP concurrent translation executions to prevent resource exhaustion.
 */
export class ConcurrencyLimiter {
  private activeGlobal = 0;
  private readonly activeByIp = new Map<string, number>();
  private readonly maxGlobal: number;
  private readonly maxPerIp: number;

  constructor(maxGlobal: number, maxPerIp = 6) {
    this.maxGlobal = maxGlobal;
    this.maxPerIp = maxPerIp;
  }

  acquire(ip: string): () => void {
    const perIpCount = this.activeByIp.get(ip) ?? 0;
    if (this.activeGlobal >= this.maxGlobal || perIpCount >= this.maxPerIp) {
      throw new AppError(
        429,
        "CONCURRENCY_LIMIT",
        "Translation service is busy. Please retry shortly.",
        2,
      );
    }

    this.activeGlobal += 1;
    this.activeByIp.set(ip, perIpCount + 1);

    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.activeGlobal = Math.max(0, this.activeGlobal - 1);
      const current = (this.activeByIp.get(ip) ?? 1) - 1;
      if (current <= 0) {
        this.activeByIp.delete(ip);
      } else {
        this.activeByIp.set(ip, current);
      }
    };
  }
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    if (err.retryAfterSec !== undefined) {
      res.setHeader("Retry-After", String(err.retryAfterSec));
    }
    res.status(err.statusCode).json(buildErrorPayload(err.code, err.message, err.retryAfterSec));
    return;
  }

  // Handle Express body-parser / JSON syntax and size errors cleanly
  if (typeof err === "object" && err !== null) {
    const status = (err as { status?: unknown; type?: unknown }).status;
    const type = (err as { type?: unknown }).type;
    if (type === "entity.too.large" || status === 413) {
      res.status(413).json(buildErrorPayload("PAYLOAD_TOO_LARGE", "Request payload exceeds limit"));
      return;
    }
    if (type === "entity.parse.failed" || status === 400) {
      res.status(400).json(buildErrorPayload("INVALID_REQUEST", "Malformed JSON request body"));
      return;
    }
  }

  // Log full details only on the server; never expose internals to clients
  console.error("[server] Unhandled error:", err);
  res
    .status(500)
    .json(buildErrorPayload("INTERNAL_ERROR", "An unexpected server error occurred"));
}
