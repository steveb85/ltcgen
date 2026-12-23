# Security Policy

## Reporting a vulnerability

Please **do not** open a public issue for security problems. Report them
privately through GitHub:

1. Go to the repository's **Security** tab → **Report a vulnerability**
   (<https://github.com/steveb85/ltcgen/security/advisories/new>).
2. Describe the impact and, if possible, include a minimal reproduction.
   For issues in the web app or Worker, include the URL and any settings in the
   URL hash.

You can expect an initial acknowledgement within a few days. Please allow time
for a fix and release before public disclosure.

## Scope

In scope:

- `packages/ltcgen` (library and CLI): malformed input causing crashes, infinite
  loops, or excessive memory/disk use that is not covered by the documented
  `WAV_TOO_LARGE` / sample-count limits; dependency or supply-chain issues.
- `worker/index.ts` and `wrangler.jsonc`: rate-limit bypasses, header injection,
  unexpected caching of responses.
- `apps/web`: XSS (including via URL-hash configuration), unsafe HTML injection,
  unexpected outbound network requests (the app is designed to work entirely
  in the browser).
- GitHub Actions workflows: token permissions, script injection through
  untrusted input, release integrity (npm provenance).

Out of scope:

- Denial of service that consists only of sending many valid requests (mitigated
  by the Worker rate limiter and Cloudflare's platform protections). Reports of
  an ineffective rate limiter are welcome.
- Findings that require a compromised browser, extension, or Cloudflare/GitHub
  account.
- The optional external `ltc-tools` test oracle, which is not part of this
  project.

## Supported versions

The latest published `0.1.x` release and the `main` branch receive security
fixes. The project is maintained on a best-effort basis.
