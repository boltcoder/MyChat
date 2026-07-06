---
date: 2026-07-06
topic: frontend-cdn-split
origin: docs/brainstorms/2026-07-06-frontend-cdn-split-requirements.md
type: refactor
---

# Plan: Frontend CDN Split

## Summary

Extract LibreChat's React frontend into a standalone SPA hosted on a CDN at `app.example.com`, rewired to a new backend at `api.example.com` via thin adapter layers at five seams. Customizations stay minimal so periodic rebases against LibreChat upstream remain clean. v1 ships core chat only; all other UI is gated off by a static client-side config file.

## Problem Frame

LibreChat is a same-origin SPA: the backend serves and mutates `index.html` per request, the data layer derives the API base from `<base href>`, auth rides a same-site cookie, and inline `<img>` auth depends on that cookie. None of this works cross-origin. We are rebuilding the backend and auth ourselves and want the frontend on our own CDN, while keeping the option to rebase LibreChat upstream for fixes and features. The tension: every customization to upstream files conflicts on rebase, so the remediation shape must minimize the divergence surface. (See origin: `docs/brainstorms/2026-07-06-frontend-cdn-split-requirements.md`.)

## Requirements

Traceability to the brainstorm's R-IDs. Each requirement below carries its origin R-ID in parens.

- R1. (R1) The built SPA is hosted on a CDN at `app.example.com` and served as static files; no Node process serves the frontend in production.
- R2. (R5) A transport adapter in `packages/data-provider` sets the API base to an absolute origin from `import.meta.env.VITE_API_ORIGIN`, replacing the `<base href>` derivation.
- R3. (R6, R7) The adapter preserves endpoint-factory signatures and the `apiBaseUrl()` export so call sites in `client/` do not change.
- R4. (R8) Axios sends `withCredentials: true`; SSE and `fetch` calls pass `credentials: 'include'`.
- R5. (R10, R11) Auth is an httpOnly session cookie; the existing `silentRefresh` / bearer-interceptor machinery is replaced by a cookie-session adapter.
- R6. (R12) A 401 redirects to the login route; there is no in-memory token to refresh.
- R7. (R14, R15) A static `config.json` shaped like `TStartupConfig` ships on the CDN and is loaded at boot, replacing the `GET /api/config` fetch; `useGetStartupConfig` is rewired to read it.
- R8. (R16, R17) For v1, the static config enables only core chat and disables every other feature cluster via the existing `interface` / `modelSpecs` gating. Toggling a feature requires editing `config.json` and redeploying to the CDN; no SPA rebuild.
- R9. (R18, R21) Only English is registered at runtime; `index.html` ships with `<html lang="en">` baked in.
- R10. (R19, R20) The 40 non-en locale dirs stay in the repo but are not bundled; the Vite locale-chunk splitting rule and SW runtime-caching for locale chunks are removed.
- R11. (R22) `index.html` is fully static: `<base href="/">` and `<html lang="en">` baked in; no server-side mutation.
- R12. (R23) Hashed assets serve with long `max-age`; `index.html`, `sw.js`, `sw-heal.js`, `*.webmanifest` serve with `no-cache`.
- R13. (R25) A new CI workflow builds `client` and uploads `client/dist/` to the S3 bucket fronted by the CDN.
- R14. (R26, R27, R28) Customizations confined to adapter seams; backend dirs (`api/`, `packages/api/`, `packages/data-schemas/`) and the 40 non-en locale dirs kept unused for clean upstream rebases.
- R15. (R29) The complete `TStartupConfig` shape ships in the public `config.json`; no field is held back.

## Key Technical Decisions

**KTD1. Adapter layers, not in-place edits.** Confine every customization to thin seams (transport, config loader, auth, `i18n.ts`, `index.html` head). Where an upstream file must change, keep edits to single-line substitutions so rebase conflicts are mechanical to resolve. Chosen over new override files (import-chain changes are harder to rebase than single-line edits) and over broad in-place rewrites.

**KTD2. `config.json` loaded via fetch at boot.** A `fetch('/config.json')` in the config adapter returns the static `TStartupConfig`; the build stays environment-agnostic (no config baked into the bundle). One CDN round-trip is negligible against the bundle load. Chosen over inlining config into `index.html` (couples config to the build, defeats build-once portability) and over a backend `/api/config` fetch (reintroduces a runtime backend dependency at boot).

**KTD3. `VITE_API_ORIGIN` as the single build-time env var.** The transport adapter reads `import.meta.env.VITE_API_ORIGIN` (added to `client/src/vite-env.d.ts`); the bundle is built once per environment by varying only this var. All other config is runtime via `config.json`. The existing `VITE_ENABLE_LOGGER` / `VITE_LOGGER_FILTER` remain.

**KTD4. Cookie-session via host-only `sameSite=Lax` on `api.example.com`.** Since `app.example.com` and `api.example.com` are same-site, `Lax` carries the cookie on credentialed same-site requests AND blocks cross-site CSRF by default; a host-only scope keeps the CDN's static requests cookie-free for clean edge caching. The SPA adds `withCredentials: true` (currently absent repo-wide) and `credentials: 'include'` on SSE/fetch. Chosen over bearer-in-storage (XSS exposure) and over `.example.com` + `sameSite=None` (CDN cache pollution + lost default CSRF guard).

**KTD5. Keep backend dirs and 40 locale dirs unused, not deleted.** `api/`, `packages/api/`, `packages/data-schemas/` and the 40 non-en locale dirs stay in the repo. Verified `client/` does not import the backend dirs (only comment references); `packages/data-schemas` is NOT a transitive dependency of `packages/data-provider` (no package.json or source-level dependency); the locale dirs tree-shake out of the bundle once `i18n.ts` stops registering them. The CI workflow uses the trimmed `frontend:ci` build pattern (skips `build:api` and `build:data-schemas`). Deletion would force manual conflict resolution on every upstream change to those dirs.

## High-Level Technical Design

```mermaid
flowchart TB
  subgraph build["Build (Vite, per-environment)"]
    BUNDLE["client/dist\nVITE_API_ORIGIN baked"]
  end
  subgraph cdn["CDN origin: app.example.com"]
    STATIC["Static assets\nlong max-age"]
    INDEX["index.html\nno-cache"]
    CFG["config.json\nTStartupConfig"]
  end
  subgraph api["API origin: api.example.com"]
    BACKEND["New backend\n(built separately)"]
  end
  BUNDLE -->|upload| STATIC
  BUNDLE -->|upload| INDEX
  BUNDLE -->|upload| CFG
  BROWSER([Browser]) -->|GET /| INDEX
  BROWSER -->|fetch config.json| CFG
  BROWSER -->|GET assets/*| STATIC
  BROWSER -->|XHR + SSE + img\nwithCredentials\nsameSite=Lax cookie| BACKEND
  BACKEND -->|Set-Cookie\nhttpOnly host-only| BROWSER
  BROWSER -.no cookie on static.-> STATIC
```

```mermaid
flowchart LR
  subgraph seams["Adapter seams (divergence surface)"]
    T["Transport adapter\napi-endpoints.ts:14"]
    A["Auth adapter\nAuthContext.tsx + request.ts"]
    C["Config adapter\nconfig.json + queries.ts:55"]
    I["i18n.ts registration"]
    H["index.html head"]
  end
  UP[LibreChat upstream files] -.rebase.-> seams
  seams -.minimal conflicts.-> UP
```

## Implementation Units

### U1. Transport adapter — absolute API origin + withCredentials

- **Goal:** Make the data layer talk to an absolute API origin and send credentials, without changing call sites.
- **Requirements:** R2, R3, R4 (advances R5's transport groundwork). Realizes origin flow F3 (inline image rendering — the image URL builders at `Image.tsx:51` and `MarkdownComponents.tsx:217` prepend the new absolute origin automatically once `apiBaseUrl()` returns it).
- **Dependencies:** none (first unit; everything else builds on the configurable origin).
- **Files:**
  - `packages/data-provider/src/api-endpoints.ts` — replace the `<base>` derivation with `import.meta.env.VITE_API_ORIGIN`.
  - `packages/data-provider/src/request.ts` — set `withCredentials: true` on axios defaults.
  - `client/src/vite-env.d.ts` — add `VITE_API_ORIGIN` to `ImportMetaEnv`.
  - `client/.env.example` (new, client-local) or root `.env.example` — document `VITE_API_ORIGIN=https://api.example.com`.
- **Approach:** At `packages/data-provider/src/api-endpoints.ts:14`, replace the `document.querySelector('base')` block with `const API_ORIGIN = import.meta.env.VITE_API_ORIGIN || '';` and set `BASE_URL = API_ORIGIN`. The existing `${BASE_URL}/api/...` endpoint factories continue to work because they concatenate the absolute origin with the relative path. Keep the `apiBaseUrl()` export unchanged. In `request.ts`, add `axios.defaults.withCredentials = true;` near the existing `axios.defaults.headers.common` setup. The SSE hook (`client/src/hooks/SSE/useResumableSSE.ts:642`) builds URLs from `apiBaseUrl()`, so it picks up the new origin automatically. Note: `StreamAudio.tsx:97` uses a hardcoded relative `/api/files/speech/tts` path that bypasses the transport adapter; since TTS is gated off for v1 (per R8/U3), this is deferred to the Speech re-enable phase. Verify no other absolute-URL or hardcoded-path construction exists in core-chat code paths (see Open Questions).
- **Patterns to follow:** The existing `import.meta.env.VITE_ENABLE_LOGGER` read in `client/src/utils/logger.ts:2` is the pattern for reading a `VITE_*` var.
- **Test scenarios:**
  - Happy path: an axios call to `/api/conversations` resolves to `${VITE_API_ORIGIN}/api/conversations` and sends the session cookie (withCredentials).
  - Edge: when `VITE_API_ORIGIN` is unset (dev), `BASE_URL` is empty string, so URLs stay relative and the Vite dev proxy still works.
  - Integration: the SSE stream URL built at `useResumableSSE.ts:642` points at the absolute origin; `<img>` paths built at `Image.tsx:51` and `MarkdownComponents.tsx:217` prepend the absolute origin.

### U2. Auth adapter — cookie-session replacing silentRefresh

- **Goal:** Replace bearer-token + silent-refresh auth with cookie-session auth that relies on the httpOnly cookie traveling with credentialed requests.
- **Requirements:** R5, R6. Realizes origin flows F2 (authenticated request — the cookie travels with credentialed same-site requests) and F4 (token expiry — a 401 redirects to login, no silent refresh). Enforces acceptance example AE2 (expired cookie → 401 → login redirect, no refresh attempted).
- **Dependencies:** U1 (transport must send credentials before auth can rely on the cookie).
- **Files:**
  - `client/src/hooks/AuthContext.tsx` — remove the in-memory `token` state, `silentRefresh`, and the `setTokenHeader` calls; replace with a session-check that hits the backend's session endpoint and sets `isAuthenticated` from the response.
  - `packages/data-provider/src/request.ts` — remove the bearer-token request/response interceptors that call `startAuthRecovery`; replace the 401 handler with a redirect to the login route.
  - `packages/data-provider/src/headers-helpers.ts` — remove `setTokenHeader` (or make it a no-op) since the cookie carries auth.
- **Approach:** The current flow holds a JWT in React state and refreshes it via `/api/auth/refresh` on load and on 401. The new flow: on app boot, call the backend's session endpoint (e.g., `GET /api/auth/session` — exact path defined by the backend project); if it returns 200, set `isAuthenticated=true`; if 401, redirect to login. Remove all `Authorization: Bearer` header setting — the cookie travels automatically with `withCredentials`. Keep the `useGetStartupConfig` call (rewired in U3) so the post-login app shell still gets config. The login form's submit handler changes to POST to the backend's login endpoint, which sets the cookie; on success, the app re-checks session and renders the shell.
- **Patterns to follow:** The existing `AuthContext` provider shape (context value, `useAuthContext` hook) stays so consumers don't change.
- **Test scenarios:**
  - Happy path: app boot with a valid session cookie → session endpoint returns 200 → app renders authenticated shell.
  - Edge: app boot with no/expired cookie → session endpoint returns 401 → redirect to login route.
  - Error: a 401 on any XHR after login → the request interceptor redirects to login (no silent refresh attempted).
  - Integration: login form POST succeeds → backend sets cookie → next XHR sends cookie automatically (withCredentials).

### U3. Config adapter — static config.json replacing /api/config

- **Goal:** Ship the full `TStartupConfig` as a static `config.json` on the CDN and load it at boot, so the new backend need not implement `/api/config`.
- **Requirements:** R7, R8, R15. Realizes origin flow F1 (boot — CDN serves static index.html, SPA loads config.json, initializes i18n, mounts the chat shell with no backend dependency at boot). Enforces acceptance example AE1 (config gating — agents hidden when disabled in config.json, re-exposed on config edit + CDN redeploy without SPA rebuild).
- **Dependencies:** U1 (transport adapter) for the API origin; can proceed in parallel with U2.
- **Files:**
  - `client/public/config.json` (new) — a JSON file shaped like `TStartupConfig` (see `packages/data-provider/src/config.ts:1452`), with v1 values: `appTitle`, `interface` (core-chat features enabled, all others disabled), `modelSpecs` (core-chat models only), `registrationEnabled`, `emailLoginEnabled`, etc.
  - `client/src/data-provider/Endpoints/queries.ts` — change `useGetStartupConfig` to fetch `/config.json` (relative to the SPA origin) instead of calling `dataService.getStartupConfig()`; keep the same return type and query key shape so consumers don't change.
  - `packages/data-provider/src/data-service.ts` — `getStartupConfig` either becomes a fetch of the static JSON or is removed if the query hook no longer calls it.
- **Approach:** The query hook at `queries.ts:55` currently calls `dataService.getStartupConfig()` which hits `${BASE_URL}/api/config`. Replace the query function with a `fetch('/config.json')` that returns the parsed JSON. Since `config.json` lives at the SPA root on the CDN, the relative URL resolves to `app.example.com/config.json` (no API origin needed — config is a static asset, not a backend endpoint). Keep `staleTime: Infinity` and the existing query key (`startupConfigKey`) so React-Query caches it once. The v1 `config.json` content: set `interface` flags to disable Agents, Artifacts, Code Interpreter, Image gen, Web search, Speech, Projects, Prompts, Skills, Memories, Shared links, Admin; enable Conversations, Messages, Endpoints, Presets. Set `modelSpecs` to the core-chat models the new backend supports.
- **Patterns to follow:** The existing `useGetStartupConfig` hook signature and return type stay; only the underlying fetcher changes.
- **Test scenarios:**
  - Happy path: app boot → `useGetStartupConfig` fetches `/config.json` → returns `TStartupConfig` → app shell renders with v1-enabled features.
  - Edge: `config.json` 404 → the query errors → app shows a config-missing error (no fallback to a backend fetch).
  - Gating: with `interface.agents` disabled, the Agents nav entry is hidden and `/agents` shows the chat shell.
  - Gating: with `interface.agents` enabled in a future `config.json` edit + CDN redeploy, the Agents nav entry appears without an SPA rebuild.

### U4. i18n trim — register English only

- **Goal:** Stop bundling the 40 non-en locales while keeping their directories for clean upstream rebases.
- **Requirements:** R9, R10.
- **Dependencies:** none (independent; can run in parallel with U1-U3).
- **Files:**
  - `client/src/locales/i18n.ts` — edit the `localeLoaders` map (around line 59-103) to register only `en`; the 40 other entries are removed from the map (the directory files stay). The `supportedLocales` array (around line 8-50) is reduced to `['en']`.
  - `client/vite.config.ts` — remove the locale-chunk splitting rule (around line 363-369) that matches `src/locales/<code>/translation.json` and returns `locale-<code>`; en is statically imported so no lazy chunk is needed. Remove the SW runtime-caching rule for `assets/locale-*.js` (around line 121-136).
- **Approach:** English is already statically imported at `i18n.ts:4`; the 40 lazy `localeLoaders` entries produce per-locale chunks. Removing the 40 entries from the map means Vite no longer generates those chunks; the directories stay in the repo but are unreferenced. `detectInitialLanguage` (around line 218) can stay but will always resolve to `en` since no other locale is registered; optionally simplify it to return `'en'` directly to remove dead code. The `ensureLocale` function (around line 224) becomes a no-op for en since it's already loaded.
- **Patterns to follow:** The existing `i18n.ts` structure stays; only the loader map and supported-locales array shrink.
- **Test scenarios:**
  - Happy path: app boots → `initializeI18n` resolves `en` → UI renders in English.
  - Build: `client/dist` contains no `assets/locale-*.js` chunks (en is in the main bundle).
  - Upstream: a rebase that updates a non-en `translation.json` merges without conflict (the file is untouched by our change).

### U5. Static index.html — bake base href and lang

- **Goal:** Make `index.html` a fully static file with no server-side mutation.
- **Requirements:** R9 (lang), R11. Enforces acceptance example AE4 (built index.html has `<html lang="en">` static, no per-request mutation, English renders).
- **Dependencies:** U4 (i18n) for the `lang="en"` decision; can run in parallel otherwise.
- **Files:**
  - `client/index.html` — confirm `<base href="/" />` (line 5) and set `<html lang="en">` (the template currently has `lang="en-US"`; change to `en`). The inline stale-asset recovery script (lines 51-135) stays — it's client-side and origin-agnostic.
- **Approach:** The per-request mutation at `api/server/index.js:148-163` (base href from `DOMAIN_CLIENT`, `<html lang>` from cookie/Accept-Language, devtools bootstrap) is backend code we're not running. The static `index.html` ships with `<base href="/" />` and `<html lang="en">` baked in. If a future deployment needs a subpath, set `<base href="/subpath/">` at build time via a small Vite `transformIndexHtml` plugin or a CI sed step — not blocking for v1 root-host deployment. The devtools bootstrap injection (`maybeInjectQueryDevtoolsBootstrap`) is a dev-only convenience; if needed, it can be re-added as a Vite plugin that injects the script in dev mode only.
- **Patterns to follow:** None — this is removing a server-side behavior, not following an existing pattern.
- **Test scenarios:**
  - Happy path: `index.html` served from the CDN has `<base href="/" />` and `<html lang="en">` with no per-request mutation.
  - Build: the built `client/dist/index.html` contains the static head; no templating placeholders.
  - Upstream: a rebase that changes `api/server/index.js`'s mutation logic merges without conflict (we don't edit that file).

### U6. CDN publish CI workflow

- **Goal:** Build `client` and upload `client/dist/` to S3 fronted by the CDN, per environment.
- **Requirements:** R1, R12, R13. Enforces acceptance example AE3 (two authenticated users both receive the CDN-cached copy of hashed assets — the session cookie is host-only on `api.example.com` and never sent to the CDN, so static asset cache is not keyed per-user).
- **Dependencies:** U1-U5 (the build must be correct before publishing).
- **Files:**
  - `.github/workflows/deploy-frontend.yml` (new) — a workflow that, on push to the appropriate branch, installs deps, builds the workspace packages and client with `VITE_API_ORIGIN` set per environment, and syncs `client/dist/` to the S3 bucket.
  - `.github/workflows/deploy-frontend.dev.yml` (new, optional) — a non-prod variant with a different `VITE_API_ORIGIN` and bucket.
- **Approach:** The workflow runs `npm run build:data-provider && npm run build:client-package && cd client && npm run build` (the trimmed `frontend:ci` pattern at `package.json:54`, which skips `build:api` and `build:data-schemas` since the frontend does not import them) with `VITE_API_ORIGIN` in the env. Then `aws s3 sync client/dist/ s3://<bucket>/ --delete` with content-type and cache headers: `index.html`, `sw.js`, `sw-heal.js`, `*.webmanifest`, `config.json` get `Cache-Control: no-cache`; everything under `assets/` gets `Cache-Control: public, max-age=31536000, immutable` (Vite hashes asset filenames). CloudFront invalidation for `index.html`, the SW files, and `config.json` on each deploy.
- **Patterns to follow:** Check `.github/workflows/` for existing AWS/S3 patterns; the repo has `deploy-dev.yml` (SSH deploy) and image workflows as reference for CI structure.
- **Test scenarios:**
  - Happy path: workflow runs on merge → `client/dist` builds → syncs to S3 → CloudFront invalidates → CDN serves the new bundle.
  - Cache: `assets/index.<hash>.js` has `max-age=31536000`; `index.html` has `no-cache`.
  - Env: the dev workflow bakes `VITE_API_ORIGIN=https://api.dev.example.com`; prod bakes the prod origin.
  - Failure: a build failure stops the workflow before any S3 sync (no partial deploy).

## Scope Boundaries

### Deferred for later

- Rewiring the auth UI (login, register, 2FA, OAuth buttons, password reset) to the new backend's auth endpoints — the components stay; the endpoint rewire is a later phase alongside the backend's auth build.
- Enabling non-core feature clusters (Agents/MCP, Artifacts, Code Interpreter, Image gen, Web search, Speech, Admin, presets/prompts/projects/memories/shared links) — UI retained, gated off by `config.json`; phased in as the new backend implements each cluster.
- Media on a dedicated CDN subdomain with edge auth (Lambda@Edge / CloudFront signed cookies) — `api.example.com` cookie-auth media is the v1 path.

### Outside this product's identity

- The new backend itself — built separately; this plan covers only the frontend's contract with it.
- Redesigning the chat UI or navigation/IA — the UI surface is inherited from LibreChat unchanged.
- Replacing the data layer's types or React-Query hook signatures — intentionally frozen to keep call sites stable.

### Deferred to follow-up work

- Subpath hosting (`<base href="/subpath/">`) — v1 deploys at the domain root; subpath support is a follow-up if a future deployment needs it.
- Devtools bootstrap injection in dev mode — the server-side injection is removed; if the devtools gate (`QueryDevtoolsGate`) is wanted in dev, re-add it as a Vite plugin.

## Open Questions

### Deferred to implementation

- Exact session-endpoint path on the new backend (e.g., `GET /api/auth/session`) — defined by the backend project; the auth adapter (U2) calls whatever path the backend exposes.
- Whether the dev Vite proxy needs updating for the new backend's auth endpoints — `client/vite.config.ts:54-63` currently proxies `/api` and `/oauth`; the new backend's paths may need adding. Also, `secure=true` cookies won't set on HTTP localhost — either run the Vite dev server over HTTPS (mkcert / `@vitejs/plugin-basic-ssl`) or have the backend emit `secure=false` for localhost origins.
- Whether the `sse.js` library (v2.8.0) supports `withCredentials` / `credentials: 'include'` on its underlying XHR — if not, the SSE transport must be replaced (fetch ReadableStream or EventSource) for cookie-only auth.
- A repo-wide audit for any remaining `fetch(` calls hitting api.example.com URLs or carrying `Authorization: Bearer ${token}` headers beyond the enumerated sites (SSE hooks, Image.tsx:69, DialogImage.tsx:60/70, useEventHandlers.ts:1046).

## System-Wide Impact

- **Auth boundary:** moves from same-origin cookie + in-memory JWT to cross-subdomain cookie-session. Affects every authenticated request in the SPA (XHR, SSE, `<img>`, file downloads). The new backend must set the cookie with `httpOnly`, `sameSite=Lax`, `secure=true`, host-only to `api.example.com`, and implement credentialed CORS for `https://app.example.com`.
- **Build and deploy:** the frontend build no longer depends on the backend; the same `client/dist` runs against any backend by varying `VITE_API_ORIGIN`. CI shifts from a bundled-image build to a static-asset upload.
- **Upstream tracking:** the divergence surface is confined to the five seams documented in the implementation units; rebases should produce conflicts only there.

## Risks & Dependencies

- **Dependency: new backend availability.** U2 (auth) and U3 (config) cannot be fully verified end-to-end until the new backend's auth and data endpoints exist. The plan builds the frontend adapters against the agreed contract; integration verification is a follow-up once the backend is up.
- **Dependency: credentialed CORS on the backend.** The SPA sends `withCredentials: true`; the backend must respond with `Access-Control-Allow-Credentials: true` and a specific `Access-Control-Allow-Origin: https://app.example.com` (not `*`). Backend-side concern, flagged here.
- **Risk: rebase conflict surface.** Even with single-line edits, frequent upstream changes to `api-endpoints.ts:14`, `request.ts`, `AuthContext.tsx`, or `i18n.ts` will conflict. Mitigation: the adapter seams are documented (KTD1); rebases resolve mechanically.
- **Risk: `withCredentials` changing cached-error behavior.** Adding `withCredentials: true` to axios defaults affects every request; verify no test or dev tooling assumes credential-less requests.
- **Risk: `config.json` cache staleness.** If `config.json` is served with long `max-age`, feature toggles lag. Mitigation: serve `config.json` with `no-cache` (like `index.html`) so toggles propagate on next load.

## Sources & Research

- Grounding dossier (frontend surface, API contract, auth flow, i18n footprint, index.html mutation, build-vs-runtime config split, PWA): `/tmp/compound-engineering/ce-brainstorm/mychat-frontend-cdn/grounding.md`
- Origin requirements doc: `docs/brainstorms/2026-07-06-frontend-cdn-split-requirements.md`
- Verified claims (from brainstorm's Phase 2.6 verifier): `withCredentials` absent repo-wide; 553 `useLocalize`/`t` call sites; 41 locales (40 non-en + en); `BASE_URL` from `<base>` at `packages/data-provider/src/api-endpoints.ts:14`; per-request mutation at `api/server/index.js:148-163`; `base: ''` and `envPrefix` at `client/vite.config.ts:47, 67`; only `VITE_ENABLE_LOGGER`/`VITE_LOGGER_FILTER` read in client; `useGetStartupConfig` at `client/src/data-provider/Endpoints/queries.ts:55`; `TStartupConfig` at `packages/data-provider/src/config.ts:1452`; `librechat-data-provider` imported by 715 files, `@librechat/client` by 455; image URL builders at `Image.tsx:51` and `MarkdownComponents.tsx:217`; SSE URL at `useResumableSSE.ts:642`; `navigateFallback: null` and `sw-heal.js` emit at `client/vite.config.ts:78-86, 116`.
