---
date: 2026-07-06
topic: frontend-cdn-split
---

# Frontend CDN Split — Requirements

## Summary

Extract LibreChat's React frontend into a standalone SPA we own, hosted on a CDN at `app.example.com` and rewired to a new backend (built separately) at `api.example.com` on the same registrable domain. v1 ships core chat only; all other UI stays in the codebase, gated off by a static client-side config file until the backend implements each feature. Customizations live in thin adapter layers so we can keep rebasing LibreChat upstream.

## Problem Frame

LibreChat is architected as a same-origin SPA: the Node backend serves `index.html` and mutates it per request, the data layer builds every API URL from `<base href>` as a relative path, auth rides an `httpOnly` `sameSite:strict` refresh cookie that only travels same-origin, and inline `<img src="/images/...">` auth depends on that same cookie. None of this works if the SPA moves to a different origin than the API.

We are rebuilding the backend and auth ourselves, so we are not constrained by LibreChat's API or auth design — only by its frontend's assumptions about them. We want the frontend on our own CDN/S3 for edge delivery and build-once portability, and we want to keep merging LibreChat upstream for fixes and features rather than freeze a fork. The tension is that every customization we make to upstream files conflicts on rebase, so the remediation shape has to minimize the divergence surface.

## Key Decisions

**Hybrid data layer.** Keep `packages/data-provider`'s TypeScript types and React-Query hook signatures intact so the ~715 call sites barely move; swap only the transport (absolute API origin + `withCredentials`), the endpoint URLs, and the auth plumbing to the new backend. Chosen over mirroring LibreChat's full `/api/*` contract (which we'd inherit and be stuck with) or a clean-slate data-layer rewrite (which would touch every call site).

**httpOnly session cookie, `sameSite=Lax`, host-only on `api.example.com`.** No bearer token in JS; the cookie authenticates XHR, SSE, and `<img>` uniformly. Because `app.example.com` and `api.example.com` are same-site, `Lax` carries the cookie on credentialed same-site requests AND blocks cross-site CSRF by default, while a host-only scope keeps the CDN's static requests cookie-free for clean edge caching. Chosen over bearer-in-storage (XSS exposure of the refresh token) and over `.example.com` + `sameSite=None` (CDN cache pollution + lost default CSRF guard).

**Track upstream via adapter layers.** Keep the monorepo structure and all UI intact; confine every customization to thin shims at the seams (config loader, transport, auth, i18n registration) so periodic rebases stay clean. Keep the backend dirs (`api/`, `packages/api/`, `packages/data-schemas/`) and all 40 non-en locale dirs *unused* in the bundle rather than deleting them — slimming the repo now would conflict on every upstream change to those dirs.

**Static client-side `config.json` replaces `GET /api/config`.** The full `TStartupConfig` shape (appTitle, modelSpecs, interface, social-login flags, balance, cloudFront, webSearch, etc.) becomes a JSON file shipped on the CDN, loaded at boot. Toggling a feature = edit the JSON + redeploy to the CDN, no rebuild. The new backend need not implement `/api/config` at all — it only serves data endpoints. Chosen over build-time `VITE_*` flags (no per-env rebuild flexibility) and over a backend `/api/config` fetch (reintroduces a runtime backend dependency at boot).

**i18n: keep i18next, en-only.** Edit `client/src/locales/i18n.ts` to register only English (already statically imported); leave the 40 non-en locale dirs in place so upstream locale updates merge cleanly — they tree-shake out of the bundle. Drop the locale-chunk splitting rule and the SW runtime-caching for locale chunks; bake `<html lang="en">` into the static `index.html`. The 553 `useLocalize`/`t` call sites stay untouched.

**Full `TStartupConfig` public on the CDN.** The complete config shape ships in the public `config.json` — no field is treated as secret, including post-login-only fields like `modelSpecs` and `balance`. LibreChat already sends this shape to browsers via `/api/config`, so by definition nothing in it is secret. Chosen over splitting pre-login (public) vs post-login (authenticated) fields, which would reintroduce a backend dependency at boot.

**Backend dirs kept unused.** `api/`, `packages/api/`, and `packages/data-schemas/` stay in the repo but unused by the frontend. Since we track upstream (periodic rebase), keeping these dirs avoids rebase conflicts on every upstream change to them; deleting now would force manual conflict resolution each rebase. The dirs sit idle with no build cost — verified that `client/` does not import them.

**All UI retained; non-core gated off for v1.** No component, route, or feature directory is deleted. Non-core clusters (Agents/MCP, Artifacts, Code Interpreter, Image gen, Web search, Speech, Admin panel, presets/prompts/projects/memories/shared links) are hidden via the static config's `interface`/`modelSpecs` gating (LibreChat's existing pattern) until the new backend implements each cluster.

```mermaid
flowchart TB
  subgraph same["registrable domain: example.com (same-site)"]
    CDN["CDN origin<br/>app.example.com"]:::static
    API["API origin<br/>api.example.com"]:::backend
  end
  User([Browser]) -->|GET index.html + assets| CDN
  CDN -.serves static bundle.-> User
  User -->|XHR + SSE + img<br/>withCredentials: include<br/>sameSite=Lax cookie| API
  API -->|Set-Cookie<br/>httpOnly host-only| User
  CDN -.no cookie on static reqs.-> User
  classDef static fill:#e0f2fe,stroke:#0369a1
  classDef backend fill:#fef3c7,stroke:#92400e
```

## Requirements

### Topology and origins

- R1. The built SPA is hosted on a CDN at `app.example.com` and served as static files; no Node process serves the frontend in production.
- R2. The SPA talks to the new backend at `api.example.com` over HTTPS; the two origins share the registrable domain `example.com` (same-site).
- R3. Static asset requests to the CDN never carry the session cookie (host-only cookie scope on `api.example.com`); the CDN cache is not keyed per-user.
- R4. The bundle is build-once per `VITE_API_ORIGIN` value; the same `client/dist` works across non-prod and prod when the origin var is set per environment at build time.

### API contract and transport

- R5. A transport adapter in `packages/data-provider` sets the API base to an absolute origin resolved from `import.meta.env.VITE_API_ORIGIN`, replacing the `<base href>` derivation at `packages/data-provider/src/api-endpoints.ts:14`.
- R6. The adapter preserves the existing endpoint-factory signatures and the `apiBaseUrl()` export so call sites in `client/` do not change.
- R7. The data layer's TypeScript types and React-Query hook signatures stay intact; only endpoint URLs, the transport config, and auth headers change to match the new backend.
- R8. Axios sends credentials on every request (`withCredentials: true`); SSE and `fetch` calls pass `credentials: 'include'`.
- R9. The new backend's CORS allows origin `https://app.example.com` with `Access-Control-Allow-Credentials: true` and reflects the `Authorization`-free header set the SPA sends.

### Auth

- R10. Auth is an httpOnly session cookie set by `api.example.com`, scoped host-only to `api.example.com`, with `sameSite=Lax` and `secure=true`. The SPA never reads or stores the token in JS.
- R11. The frontend's existing `silentRefresh` / bearer-interceptor machinery in `client/src/hooks/AuthContext.tsx` and `packages/data-provider/src/request.ts` is replaced by a cookie-session adapter that relies on the cookie traveling with credentialed requests.
- R12. A 401 on any request triggers a redirect to the login route (or the new backend's auth entry); there is no in-memory token to refresh.
- R13. The new backend's auth endpoints (login, logout, session) are defined by the backend project; the SPA's auth UI (login, register, 2FA, OAuth buttons, password reset) stays in the codebase and is rewired to those endpoints in a later phase.

### Config and feature gating

- R14. A static `config.json` shaped like `TStartupConfig` (see `packages/data-provider/src/config.ts:1452`) is shipped on the CDN and loaded at boot, replacing the `GET /api/config` fetch.
- R15. The existing `useGetStartupConfig` hook (`client/src/data-provider/Endpoints/queries.ts:55`) is rewired to read the static JSON (or a thin adapter returns the JSON in the same hook signature) so its consumers do not change.
- R16. For v1, the static config enables only core chat (conversations, messages, streaming, model/endpoint selection, presets) and disables every other feature cluster via the `interface` and `modelSpecs` fields, using LibreChat's existing gating so non-core UI is hidden.
- R17. Toggling a feature on or off requires editing `config.json` and redeploying to the CDN; no SPA rebuild.

### i18n

- R18. Only English is registered at runtime; `client/src/locales/i18n.ts` is edited to register en (already statically imported) and drop the 40 lazy `localeLoaders` entries.
- R19. The 40 non-en locale directories under `client/src/locales/` remain in the repo (for clean upstream merges) but are not bundled.
- R20. The Vite locale-chunk splitting rule and the service-worker runtime-caching rule for `assets/locale-*.js` are removed.
- R21. `index.html` ships with `<html lang="en">` baked in; the server-side per-request `<html lang>` mutation is no longer relied on.

### Static index.html and CDN publishing

- R22. `index.html` is a fully static file: `<base href="/">` (or the chosen subpath) and `<html lang="en">` are baked in; no server-side templating or per-request mutation.
- R23. Hashed assets under `assets/**` are served from the CDN with long-lived `max-age`; `index.html`, `sw.js`, `sw-heal.js`, and `*.webmanifest` are served with `no-cache` so deploys propagate.
- R24. The service worker keeps `navigateFallback: null` (the SPA shell is static, but keeping the existing behavior avoids SW-shell staleness across deploys).
- R25. A new CI workflow builds `client` (after the workspace packages) and uploads `client/dist/` to the S3 bucket fronted by the CDN; the workflow runs per environment to bake the correct `VITE_API_ORIGIN`.

### Upstream tracking

- R26. Customizations are confined to adapter/shim files at the seams; edits to upstream files are minimized and, where unavoidable, kept to single-line changes.
- R27. The backend dirs (`api/`, `packages/api/`, `packages/data-schemas/`) and the 40 non-en locale dirs are kept in the repo even though the frontend does not use them, so upstream changes to those dirs merge without conflict.
- R28. Periodic rebases against LibreChat upstream are expected; the adapter seams are the documented divergence surface.
- R29. The complete `TStartupConfig` shape ships in the public `config.json` on the CDN; no field is held back as authenticated, including `modelSpecs` and `balance`.
- R30. The backend dirs (`api/`, `packages/api/`, `packages/data-schemas/`) remain in the repo and unused by the frontend, even after the split, to keep upstream rebases conflict-free on those dirs.

## Key Flows

- F1. Boot
  - **Trigger:** Browser navigates to `app.example.com`.
  - **Actors:** CDN, SPA, static `config.json`
  - **Steps:** CDN serves static `index.html` (no-cache) and hashed assets (long max-age); SPA boots; loads `config.json`; initializes i18n (en only); mounts the chat shell gated to v1-enabled features.
  - **Outcome:** SPA is ready with no backend dependency at boot.
- F2. Authenticated request
  - **Trigger:** Any XHR or SSE call to the new backend.
  - **Actors:** SPA, `api.example.com`, session cookie
  - **Steps:** Axios/fetch sends the request with `withCredentials` / `credentials: 'include'`; the `sameSite=Lax` host-only cookie travels because app↔api are same-site; the backend validates the session and responds.
  - **Outcome:** Request is authenticated by the cookie alone; no JS-side token.
- F3. Inline image rendering
  - **Trigger:** A chat message contains an image at `https://api.example.com/images/<userId>/<file>`.
  - **Actors:** SPA, `<img>`, `api.example.com`
  - **Steps:** The image URL builder prepends the absolute API origin (via `apiBaseUrl()` after R5); the browser sends the `<img>` request with the session cookie (same-site, `Lax`); the backend authorizes via the cookie.
  - **Outcome:** Inline images render cross-origin without bearer headers or signed URLs.
- F4. Token expiry
  - **Trigger:** A request returns 401.
  - **Actors:** SPA, login route
  - **Steps:** The transport adapter intercepts the 401 and redirects to the login route; there is no silent refresh (no in-memory token to refresh).
  - **Outcome:** User re-authenticates at the new backend's login flow.

## Acceptance Examples

- AE1. **Covers R16, R17.** Given `config.json` has `agents` disabled in `interface`; when the SPA boots and renders the sidebar; then the Agents entry is hidden, and navigating to `/agents` shows the chat shell without the agents view. Toggling `agents` to enabled in `config.json` and redeploying to the CDN re-exposes the Agents UI without an SPA rebuild.
- AE2. **Covers R10, R12.** Given a logged-in user whose session cookie has expired; when the SPA sends any XHR to `api.example.com`; then the backend returns 401 and the SPA redirects to the login route; no silent refresh is attempted.
- AE3. **Covers R3, R23.** Given two different authenticated users; when each loads `app.example.com/assets/index.<hash>.js`; then both receive the CDN-cached copy (no `Set-Cookie`, no per-user cache key) because the session cookie is host-only on `api.example.com` and never sent to the CDN.
- AE4. **Covers R18, R21.** Given the built bundle; when `index.html` is served from the CDN; then `<html lang="en">` is present in the static file, no per-request mutation occurs, and only English strings render in the UI.

## Success Criteria

- The same `client/dist` artifact runs against the new backend in non-prod and prod by varying only `VITE_API_ORIGIN` at build time.
- A clean `git rebase` against LibreChat upstream produces conflicts only inside the documented adapter seams (transport, config loader, auth, `i18n.ts`, `index.html` head).
- The CDN serves hashed assets with a hit ratio unaffected by authenticated traffic.
- v1 core chat works end-to-end: login, conversation list, new conversation, streaming responses, edit/resubmit, model selection — all against the new backend at `api.example.com`.

## Scope Boundaries

### Deferred for later

- Non-core feature clusters (Agents/MCP, Artifacts, Code Interpreter, Image gen, Web search, Speech, Admin panel, presets/prompts/projects/memories/shared links) — UI retained, gated off for v1; phased in as the new backend implements each cluster's endpoints in the kept `packages/data-provider` shapes.
- The auth UI's rewire to the new backend's auth endpoints (login, register, 2FA, OAuth, password reset) — the components stay; the endpoint rewire is a later phase alongside the backend's auth build.
- Media on a dedicated CDN subdomain with edge auth (Lambda@Edge / CloudFront signed cookies) — `api.example.com` cookie-auth media is the v1 path; the dedicated-media-CDN path is a later optimization.

### Outside this product's identity

- The new backend itself — built separately; this doc covers only the frontend's contract with it, not the backend's design.
- Redesigning the chat UI or the navigation/IA — the UI surface is inherited from LibreChat unchanged.
- Replacing the data layer's types or React-Query hook signatures — those are intentionally frozen to keep call sites stable.

## Dependencies / Assumptions

- The new backend at `api.example.com` sets the session cookie with `httpOnly`, `sameSite=Lax`, `secure=true`, host-only to `api.example.com`, and implements credentialed CORS for `https://app.example.com`.
- The new backend implements the core-chat endpoint cluster (auth session, conversations, messages, files/images) in shapes compatible with the kept `packages/data-provider` types.
- `VITE_API_ORIGIN` is the only build-time env var the SPA needs per environment; all other config is runtime via `config.json`.
- LibreChat upstream continues to ship the monorepo structure (`api/`, `packages/*`, `client/`) so the kept dirs remain merge-friendly.

## Outstanding Questions

### Resolve before planning

None — all blocking questions resolved.

### Deferred to planning

- Exact adapter file locations (new files vs. thin edits to existing upstream files) — the seam strategy is fixed here, the file layout is ce-plan's job.
- The precise CORS header set and preflight handling on the new backend — a backend-side concern, settled during backend planning.
- Whether the static `config.json` is loaded via `fetch` at boot or inlined into `index.html` as a script-injected global — a planning-time perf tradeoff.

## Sources / Research

- Grounding dossier (frontend surface, `api-endpoints.ts` contract, auth flow, i18n footprint, `index.html` mutation, build-vs-runtime config split, PWA): `/tmp/compound-engineering/ce-brainstorm/mychat-frontend-cdn/grounding.md`
- Same-origin assumptions (verified): `packages/data-provider/src/api-endpoints.ts:14` (BASE_URL from `<base>`); `api/server/services/AuthService.js:673` (sameSite:strict cookie); `api/server/middleware/validateImageRequest.js` (cookie-auth `<img>`); `withCredentials` absent repo-wide.
- Per-request `index.html` mutation: `api/server/index.js:148-163`.
- Vite config (build, base, envPrefix, PWA, locale chunks, SW): `client/vite.config.ts:47, 67, 116, 363-369`.
- i18n registration: `client/src/locales/i18n.ts:4, 59-103` (553 call sites use `useLocalize`/`t`).
- Runtime config contract: `api/server/routes/config.js:206` (`GET /api/config`); `client/src/data-provider/Endpoints/queries.ts:55` (`useGetStartupConfig`); `packages/data-provider/src/config.ts:1452` (`TStartupConfig`).
- Import counts (verified): `librechat-data-provider` imported by 715 files; `@librechat/client` by 455 files — both must stay for the frontend to compile.
- Image/SSE URL builders (verified): `client/src/components/Chat/Messages/Content/Image.tsx:51`; `client/src/components/Chat/Messages/Content/MarkdownComponents.tsx:217`; `client/src/hooks/SSE/useResumableSSE.ts:642`.
