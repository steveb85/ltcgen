# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Planned

- `apps/web`: Svelte 5 + Vite web UI (single validated timecode input,
  client-side generation in a Web Worker, URL-hash shareable settings, decoded
  readout and waveform preview) deployed through Workers Builds.
- Workers Builds connection for branch-based production/preview deployments and
  final live-demo URL in the README.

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

[Unreleased]: https://github.com/steveb85/ltcgen/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/steveb85/ltcgen/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/steveb85/ltcgen/releases/tag/v0.1.0
