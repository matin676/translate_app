import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  CORS_ALLOWED_ORIGINS: z.string().default(""),
  TRUST_PROXY: z
    .enum(["true", "false", "1", "0", ""])
    .default("false")
    .transform((v) => v === "true" || v === "1"),
  TRANSLATION_PROVIDER: z.enum(["mymemory", "libretranslate"]).default("mymemory"),
  MYMEMORY_EMAIL: z.string().trim().email().optional().or(z.literal("")),
  MYMEMORY_API_KEY: z.string().trim().optional().or(z.literal("")),
  LIBRETRANSLATE_URL: z.string().trim().url().optional().or(z.literal("")),
  LIBRETRANSLATE_API_KEY: z.string().trim().optional().or(z.literal("")),
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(8000),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3600000).default(60000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().min(1).max(5000).default(60),
  MAX_CONCURRENT_TRANSLATIONS: z.coerce.number().int().min(1).max(200).default(20),
});

export interface ServerConfig {
  port: number;
  nodeEnv: "development" | "production" | "test";
  isProd: boolean;
  allowedOrigins: Set<string>;
  trustProxy: boolean;
  provider: "mymemory" | "libretranslate";
  mymemoryEmail?: string;
  mymemoryApiKey?: string;
  libretranslateUrl?: string;
  libretranslateApiKey?: string;
  upstreamTimeoutMs: number;
  rateLimitWindowMs: number;
  rateLimitMaxRequests: number;
  maxConcurrentTranslations: number;
}

export function loadLocalEnvFile(envPath = path.resolve(process.cwd(), ".env")): void {
  if (fs.existsSync(envPath) && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envPath);
  }
}

export function loadConfig(rawEnv: NodeJS.ProcessEnv = process.env): ServerConfig {
  const parsed = EnvSchema.parse(rawEnv);

  const defaultDevOrigins = ["http://localhost:5173", "http://localhost:3001"];
  const rawOrigins = parsed.CORS_ALLOWED_ORIGINS.split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const allowedOrigins = new Set(
    rawOrigins.length > 0
      ? rawOrigins
      : parsed.NODE_ENV === "production"
        ? []
        : defaultDevOrigins,
  );

  if (parsed.TRANSLATION_PROVIDER === "libretranslate" && !parsed.LIBRETRANSLATE_URL) {
    throw new Error("LIBRETRANSLATE_URL must be configured when TRANSLATION_PROVIDER=libretranslate");
  }

  return {
    port: parsed.PORT,
    nodeEnv: parsed.NODE_ENV,
    isProd: parsed.NODE_ENV === "production",
    allowedOrigins,
    trustProxy: parsed.TRUST_PROXY,
    provider: parsed.TRANSLATION_PROVIDER,
    mymemoryEmail: parsed.MYMEMORY_EMAIL || undefined,
    mymemoryApiKey: parsed.MYMEMORY_API_KEY || undefined,
    libretranslateUrl: parsed.LIBRETRANSLATE_URL || undefined,
    libretranslateApiKey: parsed.LIBRETRANSLATE_API_KEY || undefined,
    upstreamTimeoutMs: parsed.UPSTREAM_TIMEOUT_MS,
    rateLimitWindowMs: parsed.RATE_LIMIT_WINDOW_MS,
    rateLimitMaxRequests: parsed.RATE_LIMIT_MAX_REQUESTS,
    maxConcurrentTranslations: parsed.MAX_CONCURRENT_TRANSLATIONS,
  };
}
