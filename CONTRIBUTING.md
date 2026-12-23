# Contributing to ltcgen

Thanks for helping improve ltcgen! Issues, bug reports, and pull requests are welcome.

## Ground rules

- **Clean-room only.** Do not copy code from GPL-licensed `ltc-tools` or LGPL-licensed `libltc` into this repository. They may be used as black-box test oracles only (see [docs/INTEROP.md](docs/INTEROP.md)).
- **Keep the core dependency-free.** `packages/ltcgen` has zero runtime dependencies and must run in Node.js and browsers/Web Workers.
- **Keep coverage at 100%.** CI enforces 100% statements, branches, functions, and lines for `packages/ltcgen/src` and `worker/index.ts`. `src/cli.ts` is a thin excluded entrypoint; logic lives in `src/cli-main.ts`.
- **Deterministic output.** No randomness or dithering; identical options must produce byte-identical WAV files.
- Be kind and follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Development setup

Requirements: Node.js >= 22 (24 recommended; see `.nvmrc`) and npm.

```sh
npm install
npm run typecheck
npm test
npm run test:coverage
npm run build
npm run licenses:check
```

Optional interoperability oracle (macOS/Linux): `brew install ltc-tools` or `sudo apt-get install ltc-tools`, then `npm run interop` after building.

## Project layout

| Path | Purpose |
| --- | --- |
| `packages/ltcgen/src/timecode.ts` | Frame rates, timecode parsing/formatting, drop-frame math |
| `packages/ltcgen/src/frame.ts` | 80-bit frame builder/parser, user bits, parity/field bit |
| `packages/ltcgen/src/biphase.ts` | Sample clock, biphase waveform rendering, Hann smoothing |
| `packages/ltcgen/src/encode.ts` | Streaming encoder (`generateLtc`, `createLtcStream`) |
| `packages/ltcgen/src/wav.ts` | WAV header and PCM/float encoding |
| `packages/ltcgen/src/decode.ts` | Clean-signal decoder for verification |
| `packages/ltcgen/src/options.ts` | Option types, defaults, validation |
| `packages/ltcgen/src/cli-main.ts` / `cli.ts` | Testable CLI logic / entrypoint |
| `apps/web/` | Svelte 5 + Vite web UI (static, client-side generation) |
| `worker/index.ts` | Cloudflare Worker: rate limiter + security headers + assets |
| `scripts/` | Interop runner, license check, post-build fixups |
| `docs/` | Technical spec, deployment guide, interoperability notes |

## Changing behavior

1. Open an issue or describe the motivation in the PR.
2. Add or update tests first — coverage must stay at 100% for all four metrics.
3. Update `docs/SPEC.md` for any semantic change, the README options table if an option is added or renamed, and `CHANGELOG.md`.
4. For encoder/decoder changes, run `npm run interop` if you can install `ltc-tools`, and note what was verified in the PR checklist.
5. Keep CLI flags, `LtcOptions`, URL-hash keys (`apps/web`), and manifest fields in sync — `resolveOptions` is the single source of truth for validation.

## Commit and PR conventions

- Small, focused commits with clear messages are appreciated (e.g. `feat: add 48 fps frame-pair test`, `fix(cli): quote timecodes with semicolons`).
- PRs must pass CI (`typecheck`, `licenses:check`, `test:coverage`, `build`, CLI smoke test) on Node 22 and 24. The interop workflow is advisory.
- Do not commit generated files (`dist/`, `coverage/`, `.wrangler/`, `node_modules/`).
- Do not bump versions in feature PRs unless asked; releases are tagged by a maintainer.

## Reporting bugs

Use the issue templates. For decoder/hardware issues, include the exact options
or URL hash, the ltcgen version, the decoder name/version, and — if possible — a
short WAV file or the decoded output you saw. For security issues, follow
[SECURITY.md](SECURITY.md) instead of opening a public issue.
