# Translate.io

A modern, privacy-aware multilingual translation web application built with **React 19**, **TypeScript**, **Vite**, **Tailwind CSS v4**, and a hardened **Express 5** API proxy. Designed around a calm, archival-paper editorial interface with light-first and warm-dark themes, bidirectional/RTL script support, offline awareness, and a local phrasebook.

## Architecture Overview

```
Browser (React 19 + Vite + Tailwind v4)
  ├── Debounced composer (350 ms) + AbortController cancellation
  ├── Client LRU+TTL cache & in-flight request deduplication
  ├── Lazy-loaded LanguagePicker (21 languages) & HistoryDrawer (localStorage)
  └── Calls same-origin /api/translate (or VITE_API_BASE_URL)
         │
         ▼
Express 5 Proxy (server/)
  ├── Helmet 9 security headers (CSP, X-Content-Type-Options, Referrer-Policy, X-Frame-Options)
  ├── Strict CORS allowlist + JSON Content-Type & Sec-Fetch-Site POST checks
  ├── Zod v4 request/response validation & strict 21-language allowlist (max 500 chars)
  ├── Sliding-window per-IP rate limiter + global/per-IP concurrency caps
  ├── Server LRU+TTL cache & SingleFlight coalescing
  └── Upstream adapter (MyMemory or LibreTranslate) with timeout + exponential backoff + jitter
```

### Supported Scripts & Languages

Supports 21 languages across Latin, Cyrillic (`ru`, `uk`), Arabic/Persian/Urdu/Hebrew RTL (`ar`, `fa`, `ur`, `he`), Devanagari (`hi`), Gujarati (`gu`), and CJK (`ja`, `ko`, `zh-CN`), plus `auto` language detection.

---

## Requirements

- **Node.js:** `^20.19.0 || >=22.18.0` (pinned in [.nvmrc](.nvmrc) as `22.19`).  
  _Note:_ ESLint 10 transitive packages declare `>=22.18` / `>=22.13`; running on Node `22.12.x` works cleanly for `typecheck`, `lint`, `test`, and `build` (npm emits `EBADENGINE` warnings unless `engine-strict` is enabled).
- **npm:** `10+` or `11+`

---

## Local Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Create a local environment file from [.env.example](.env.example):
   ```bash
   cp .env.example .env
   ```
   No API key is required out of the box-the default `mymemory` provider works anonymously (5,000 chars/day upstream limit). Adding `MYMEMORY_EMAIL` raises the free MyMemory daily quota to 50,000 chars/day.
3. Start both the Vite dev server (`http://localhost:5173`) and the Express proxy (`http://localhost:3001`):
   ```bash
   npm run dev
   ```

---

## Environment Variables

All provider keys and contact emails are **server-only** and must never be prefixed with `VITE_`.

| Variable                      | Scope  | Default                                                                       | Purpose                                                                         |
| ----------------------------- | ------ | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `PORT`                        | Server | `3001`                                                                        | HTTP port for the Express server                                                |
| `NODE_ENV`                    | Server | `development`                                                                 | `development`, `production`, or `test`                                          |
| `CORS_ALLOWED_ORIGINS`        | Server | `http://localhost:5173,http://localhost:3001` (dev), empty/same-origin (prod) | Comma-separated allowed browser origins                                         |
| `TRUST_PROXY`                 | Server | `false`                                                                       | Set `true` behind a trusted reverse proxy (Render, Cloud Run, Nginx, Fly, etc.) |
| `TRANSLATION_PROVIDER`        | Server | `mymemory`                                                                    | `mymemory` or `libretranslate`                                                  |
| `MYMEMORY_EMAIL`              | Server | _(unset)_                                                                     | Optional MyMemory contact email (`de` param) for higher free quota              |
| `MYMEMORY_API_KEY`            | Server | _(unset)_                                                                     | Optional MyMemory private TM key                                                |
| `LIBRETRANSLATE_URL`          | Server | _(unset)_                                                                     | Required when `TRANSLATION_PROVIDER=libretranslate`                             |
| `LIBRETRANSLATE_API_KEY`      | Server | _(unset)_                                                                     | Optional LibreTranslate API key                                                 |
| `UPSTREAM_TIMEOUT_MS`         | Server | `8000`                                                                        | Upstream fetch abort timeout (`1000`–`30000` ms)                                |
| `RATE_LIMIT_WINDOW_MS`        | Server | `60000`                                                                       | Per-IP rate-limit window in ms                                                  |
| `RATE_LIMIT_MAX_REQUESTS`     | Server | `60`                                                                          | Max translation requests per IP per window                                      |
| `MAX_CONCURRENT_TRANSLATIONS` | Server | `20`                                                                          | Global concurrent upstream request cap                                          |
| `VITE_API_BASE_URL`           | Client | _(empty = same-origin)_                                                       | Set only when frontend and backend are hosted on separate origins               |
| `VITE_BASE_PATH`              | Build  | `/`                                                                           | Public base path if served under a subpath (e.g. `/translate_app/`)             |

---

## Scripts & Verification

```bash
npm run typecheck   # Strict TypeScript checks for client, shared, and server
npm run lint        # ESLint 10 flat config (React 19 hooks + TypeScript rules)
npm test            # Vitest unit & integration test suite
npm run build       # Production client (dist/) + server (dist-server/) builds
npm start           # Run compiled Node production server
npm run audit:deps  # Check dependency advisories (moderate+)
```

---

## Production Deployment

### Option A: Node / Docker (Recommended)

The repository includes a multi-stage [Dockerfile](Dockerfile) running as non-root `node` with a built-in `/api/health` healthcheck:

```bash
docker build -t translate-app .
docker run -p 3001:3001 \
  -e NODE_ENV=production \
  -e TRUST_PROXY=true \
  -e MYMEMORY_EMAIL=you@example.com \
  translate-app
```

Or on any Node 22+ host (Render, Railway, Fly.io, Cloud Run, VPS):

- **Build command:** `npm ci && npm run build`
- **Start command:** `npm start`
- **Health check path:** `/api/health`

### Option B: Split Frontend (Vercel / Netlify / Cloudflare Pages) + Backend Proxy

Deploy the `server/` Node service with `CORS_ALLOWED_ORIGINS=https://your-frontend.example`, then build the static frontend with `VITE_API_BASE_URL=https://your-api.example`.

---

## Security & Limitations

- **Secret isolation:** Upstream credentials stay exclusively in `server/config.ts` and are never embedded in the Vite client bundle.
- **Input & XSS hygiene:** Requests are validated against strict language-code allowlists (`shared/translation.ts`), 500-char caps, and control-character filters; React renders all translations as plain text without `dangerouslySetInnerHTML`.
- **Rate limits & quota errors:** `server/translator.ts` explicitly intercepts MyMemory `MYMEMORY WARNING` quota strings and upstream `429` responses, returning sanitized `QUOTA_EXCEEDED` errors rather than displaying warning text as a translation.
- **In-memory state:** Rate-limiter buckets and LRU caches are per-process in memory. For multi-instance horizontal scaling, back rate limiting and caching with a shared Redis store.

## License

Licensed under the [GNU General Public License v3.0](LICENSE).
