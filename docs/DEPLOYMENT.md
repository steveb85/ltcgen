# Deployment guide

Two things deploy independently:

| What | How | Trigger |
| --- | --- | --- |
| **Web UI + Worker** (`https://ltcgen.<subdomain>.workers.dev`) | Cloudflare Workers Builds, connected to the GitHub repo | Push to `main` → production. Push to any other branch / open a PR → preview build with its own Preview URL and PR comment |
| **npm package `ltcgen`** | GitHub Actions workflow `.github/workflows/publish.yml` | Push a `v*` tag, e.g. `v0.1.0` |

No manual `wrangler deploy` is needed for normal work. The old `npm run deploy`
/ `npx wrangler deploy` commands still work for maintainers who want to ship
from a laptop.

## Repository layout that the builds rely on

- `wrangler.jsonc` (repo root) — Worker name `ltcgen`, entrypoint
  `worker/index.ts`, static assets from `apps/web/dist`, bindings
  `ASSETS` + `RATE_LIMITER`, `run_worker_first: true`, `workers_dev: true`,
  `preview_urls: true`.
- `worker/index.ts` — rate limiter + security headers, then `env.ASSETS.fetch`.
- `apps/web/` — Svelte 5 + Vite app (static, client-side generation in a Web Worker). `npm run build` at the root builds the `ltcgen` package and then the web app into `apps/web/dist` (9 files: HTML, CSS, main JS, worker JS, source maps, favicon, robots.txt).
- Svelte (`svelte`) is the only bundled runtime dependency of the web app and is MIT licensed; `scripts/check-licenses.mjs` verifies it from the lockfile along with every workspace's production dependencies.
- `package-lock.json` — committed so Workers Builds runs `npm ci`.
- `.nvmrc` — Node 24 (Workers Builds respects it; `NODE_VERSION=24` as a build
  variable is a belt-and-braces alternative).
- Wrangler is pinned in root `devDependencies` (must be >= 4.135.0 so
  `npx wrangler preview` supports Worker Previews). Workers Builds uses that
  pinned version.

## One-time: connect the repo to Workers Builds

These settings live in Cloudflare (dashboard, the `cf` CLI, or the Builds API),
**not** in `wrangler.jsonc`.

1. Push this repository to GitHub (`github.com/steveb85/ltcgen`, branch `main`).
2. Cloudflare dashboard → **Workers & Pages** → **Create** → **Import a
   repository** (Workers Builds) → connect GitHub → choose `steveb85/ltcgen` →
   Worker name **`ltcgen`**.
3. Build settings:

   | Setting | Value |
   | --- | --- |
   | Production branch | `main` |
   | Build command | `npm run build` |
   | Deploy command | `npx wrangler deploy` (default) |
   | Preview command | `npx wrangler preview` (default for new Workers) |
   | Root directory | `/` (repo root) |
   | Build watch paths | optional: `apps/**`, `packages/**`, `worker/**`, `wrangler.jsonc`, `package*.json` |
   | Build variables | optional `NODE_VERSION=24` |

4. **Settings → Build → Branch control**: keep **Enable Preview Builds**
   enabled. Preview builds run the build command and then the Preview command
   for every branch that is not `main`, creating an isolated Preview (not
   promoted to production) and — for GitHub repos — posting the Preview URL as
   a PR comment.
5. Trigger the first build (push to `main` or click **Deploy** in the
   dashboard). The output shows the production URL,
   `https://ltcgen.<your-subdomain>.workers.dev`.
6. Paste that URL into:
   - `README.md` (live demo link near the top; replace `https://ltcgen.&lt;subdomain&gt;.workers.dev`)
   - `packages/ltcgen/package.json` → `homepage` (and root `package.json` if desired)
   - GitHub repo **About → Website**
   - optionally `docs/INTEROP.md` / release notes

### What happens on each push

| Git action | Workers Builds behaviour |
| --- | --- |
| Push / merge to `main` | Production build → `ltcgen.<subdomain>.workers.dev` |
| Push to a feature branch, or open/update a PR | Preview build via `npx wrangler preview` → Preview URL + PR comment. Never promoted to production. |
| Fork / manual deploy from laptop | `npm run build && npx wrangler deploy` (maintainer only) |

### If Worker Previews misbehave for an assets-only Worker

Worker Previews are newer than the legacy preview model. If preview builds
fail at the preview step (for example a `wrangler preview` error about the
Worker name or CI match tag), set **Preview command** to:

```
npx wrangler versions upload
```

That uploads an immutable Worker version and prints a Version URL instead.
Keep the pinned Wrangler version up to date (`npm update wrangler`) if you see
preview-related issues.

### Local development

```sh
npm run build          # core package + web app (apps/web/dist)
npx wrangler dev       # emulates the Worker, assets and the rate limiter locally
npm run test           # includes worker/index.test.ts
```

`wrangler dev` runs the TypeScript Worker entry directly; the rate-limit
binding is emulated locally (recent Wrangler versions).

## Rate limiter and security headers

`wrangler.jsonc` declares a native Workers Rate Limiting binding:

```jsonc
"ratelimits": [
  {
    "name": "RATE_LIMITER",
    "namespace_id": "1001",
    "simple": { "limit": 120, "period": 60 }
  }
]
```

`worker/index.ts`:

- keys the limiter per client IP (`ip:<CF-Connecting-IP>`, or `ip:unknown` if
  the header is absent, e.g. in local dev) and calls
  `env.RATE_LIMITER.limit({ key })` before touching assets;
- returns **429** with `Retry-After: 60`, `Cache-Control: no-store` and a short
  plain-text body when the limit is exceeded — assets are never fetched;
- otherwise serves through the `ASSETS` binding and adds
  `X-Content-Type-Options: nosniff`, `Referrer-Policy:
  strict-origin-when-cross-origin` and `X-Frame-Options: DENY`.

Notes:

- The Workers Rate Limiting API is approximate and counted per Cloudflare
  location; that is appropriate for an abuse guard on a static site.
- 120 requests / minute / IP is generous for humans (a page load is roughly
  5–10 asset requests) while capping scripted hammering. Adjust `limit` in
  `wrangler.jsonc` if needed; changing `namespace_id` resets counters.
- The same binding and handler are suitable for a future `/api/*` route: give
  expensive routes a higher `delta` (weight) and keep the static site's limit
  separate if you add one.
- Rate-limited requests are visible in Workers Logs / observability as 429s.

## Optional: custom domain

Add a route to `wrangler.jsonc` and point the hostname at Cloudflare:

```jsonc
"routes": [
  { "pattern": "ltcgen.example.com", "custom_domain": true }
]
```

Then update the README/homepage links. No code changes are needed.

## One-time: npm trusted publishing (for releases)

The `publish.yml` workflow publishes `ltcgen` with `--provenance` using npm
trusted publishing (GitHub OIDC) — no long-lived token is stored.

1. Create the `ltcgen` package on npm (first publish can be done manually from
   a maintainer machine: `npm login && npm publish --workspace ltcgen --access public`).
2. On npmjs.com → package **ltcgen** → **Settings → Trusted publishing** →
   GitHub Actions → repository `steveb85/ltcgen`, workflow filename
   `publish.yml` (no environment).
3. Release:

   ```sh
   # bump version in packages/ltcgen/package.json and CHANGELOG.md, commit, then:
   git tag v0.1.0
   git push origin v0.1.0
   ```

   The workflow runs typecheck, coverage, build and
   `npm publish --workspace ltcgen --provenance --access public`.

Fallback if trusted publishing is unavailable: add an `NPM_TOKEN` automation
token as a repository secret and set `NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}`
on the publish step.

## GitHub repository settings (recommended)

- Description: "Generate SMPTE Linear Timecode (LTC) WAV files — pure TypeScript CLI, library and web UI".
- Website: the production Worker URL.
- Topics: `ltc`, `timecode`, `smpte`, `linear-timecode`, `wav`, `biphase`, `broadcast`, `cloudflare-workers`, `svelte`.
- Protect `main` (require CI, optionally require PR review), enable Dependabot
  alerts and CodeQL default setup.
- Switch the repository from private to public when ready; the Workers Builds
  connection and npm trusted publisher continue to work.

## Connected production deployment (current)

- Production URL: **https://ltcgen.sb-consult.workers.dev** (Worker `ltcgen`, Cloudflare account `Steve.bartlett@mac.com's Account`, workers.dev subdomain `sb-consult`).
- Verified live: `index.html` references the same hashed assets as the local build (`index-CnHe-pSj.js`, `index-ClVCqrjh.css`); responses carry `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`; SPA fallback serves `index.html`; `favicon.svg` and `robots.txt` are served from the bundle; a headless Chrome run generated, downloaded and verified a 59.94 DF clip with SMPTE date user bits (file re-decoded independently by `scripts/interop-decode.mjs`).
- Rate limiter verified live: sustained sequential requests to `robots.txt` were blocked with **429**, `Retry-After: 60`, `Cache-Control: no-store` and the plain-text body from `tooManyRequests()` after ~237 requests in ~10 s (the native Workers Rate Limiting binding is intentionally approximate and distributed, so bursts can exceed the nominal 120/min before counters converge; normal page loads are ~6 asset requests).
- The Workers Rate Limiting binding was confirmed in the deployed version (`env.RATE_LIMITER (120 requests/60s) Rate Limit`, `env.ASSETS`).
