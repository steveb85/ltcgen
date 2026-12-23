# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.2.0] - 2026-12-23

### Added

- Live web UI deployed on Cloudflare Workers: **https://ltcgen.sb-consult.workers.dev** (static Svelte 5 build behind the rate-limiting Worker gate; verified end to end including a browser-generated, downloaded and decoded clip and live 429 responses).
- `apps/web`: Svelte 5 + Vite web UI for generating LTC WAV files in the browser:
  - Single masked timecode input (`HH:MM:SS:FF`, `;` toggles drop frame) with live validation, dropped-frame detection and normalisation on blur; used for start, duration timecode and end timecode.
  - Drop-frame checkbox shown only for 29.97 / 59.94 fps; turns off with a notice when leaving those rates; custom rational frame rate controls (1–60 fps).
  - All audio/signal options: sample rate (presets or custom), bit depth, channels, level slider, waveform, rise time, user bits (hex or SMPTE date with preview), colour frame, DC offset, invert, lead-in/tail, fade.
  - Presets (PAL 25, NTSC 29.97 DF, 23.976, 24, 30, 50, 59.94 DF, 60, minimal test clip), live validated summary (TC range, frames, duration, WAV size, filename).
  - Web Worker generation streaming WAV chunks, progress bar and cancel; Blob download plus File System Access streaming “Save to disk…”; waveform preview peaks; round-trip verification panel (skipped for clips > 500 s).
  - URL-hash configuration (defaults omitted) for shareable links, with fallback notices for invalid values; “Copy link” and “Reset”.
  - `apps/web/src/lib` unit tests (config, URL hash, timecode mask/validation, peaks, formatting, File System Access helper) bringing the suite to 257 tests at 100% statements/branches/functions/lines across core, worker and web lib.
  - Headless Chrome smoke test of the production build: generate 29.97 DF rounded clip → download → verified → decoded independently by the interop decoder.

### Fixed

- Web UI typing: mask-inserted colons no longer switch drop-frame off while typing digits into a DF timecode field.
- CI license check: production dependency closure now comes from `package-lock.json` per workspace (works on npm 10 and npm 11, ignores root dev tooling such as Wrangler's `sharp`, checks the bundled Svelte dependencies); workflow actions upgraded to v7 and publish builds disable package-manager caching.

## [0.1.1] - 2026-12-23

### Fixed

- Normalized the `bin` path to `dist/cli.js` so npm keeps the `ltcgen`
  executable in the published package (`0.1.0` went out with the bin entry
  auto-removed by npm and without provenance; `0.1.1` is the first release
  published through npm trusted publishing with a provenance attestation).

## [0.1.0] - 2026-12-23

### Added

- `ltcgen` core package (zero runtime dependencies, ESM, Node.js >= 22 and browsers):
  - SMPTE ST 12-1 LTC encoder for 23.976, 24, 25, 29.97, 30, 47.952, 48, 50,
    59.94 and 60 fps plus custom rational rates (1–60 fps).
  - Drop-frame numbering for 29.97 and 59.94 fps (selectable by flag, by a `;`
    in the timecode, or a toggle in the web UI).
  - Frame-pair encoding above 30 fps (ST 12-1:2014 §12.1) and correct
    polarity/parity and BGF bit positions for NTSC and PAL layouts.
  - 80-bit frame builder/parser, static hex user bits, SMPTE 309M date mode
    (UTC, libltc-compatible), colour-frame flag.
  - Exact rational sample timing with a terminating half-bit transition cell so
    decoders emit the final frame.
  - Waveforms: square, sine, rounded (Hann-smoothed edges).
  - Audio options: 8 kHz–384 kHz, 16/24/32-bit PCM and 32-bit float WAV,
    mono or dual-mono stereo, level in dBFS, DC offset, polarity invert,
    lead-in/tail silence, edge fades.
  - Streaming encoder (`createLtcStream`, `createWavStream`), full WAV renderer
    (`renderWav`), WAV info/header helpers, and 4 GiB RIFF guard.
  - Clean-signal decoder (`decodeLtc`) with frame-rate auto-detection for
    verification and tests.
- `ltcgen` CLI (`npx ltcgen`): all options as flags, JSON summary, `--verify`
  round trip, streaming output to files or stdout (`-o -`), human-readable
  summary, usage errors on exit code 2.
- Tests: 185 Vitest tests with 100% statements/branches/functions/lines coverage
  thresholds; optional differential interop suite against `ltc-tools`
  (24 checks; forward and reverse, including DF boundaries and date user bits).
- Cloudflare Worker (`worker/index.ts`): per-client IP rate limit via the
  native Workers Rate Limiting binding (120 requests / 60 s, `Retry-After: 60`),
  baseline security headers, static asset gate with `run_worker_first`.
- CI workflow (Node 22/24: typecheck, license check, coverage, build, CLI
  smoke), advisory interop workflow, and npm publish workflow with provenance.
- Documentation: README, `docs/SPEC.md`, `docs/DEPLOYMENT.md` (Workers Builds
  branch/preview setup), `docs/INTEROP.md`, contributing, code of conduct,
  security policy, third-party notices.

[Unreleased]: https://github.com/steveb85/ltcgen/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/steveb85/ltcgen/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/steveb85/ltcgen/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/steveb85/ltcgen/releases/tag/v0.1.0
