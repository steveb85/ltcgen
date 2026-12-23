# ltcgen

**Generate SMPTE Linear Timecode (LTC) WAV files.** Pure TypeScript, zero runtime dependencies, runs in Node.js and in the browser.

[![CI](https://github.com/steveb85/ltcgen/actions/workflows/ci.yml/badge.svg)](https://github.com/steveb85/ltcgen/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/ltcgen.svg)](https://www.npmjs.com/package/ltcgen)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![coverage](https://img.shields.io/badge/coverage-100%25-brightgreen.svg)](https://github.com/steveb85/ltcgen/actions/workflows/ci.yml)

**Live demo (web UI):** https://ltcgen.&lt;subdomain&gt;.workers.dev — runs entirely in your browser; nothing is uploaded. *(Replace `&lt;subdomain&gt;` once Workers Builds is connected — see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).)*

```sh
npx ltcgen                                  # 10 s at 25 fps / 48 kHz / 16-bit, from 01:00:00:00
npx ltcgen -f 29.97 --df -s '01:00:00;00' -d 30 -b 24 -l -6 -o take1.wav
npx ltcgen -f 23.976 --waveform rounded --verify -o clip.wav
npx ltcgen -f 25 -u date --color-frame --frames 250 --verify
```

---

## Features

- **Every LTC frame rate** from SMPTE ST 12-1: 23.976, 24, 25, 29.97, 30, 47.952, 48, 50, 59.94 and 60 fps, plus custom rational rates (`"30000/1001"`, `1`–`60` fps).
- **Drop frame where it exists**: 29.97 and 59.94 fps; ND/DF selected with a flag, a `;` in the timecode, or a toggle in the web UI.
- **Single timecode input**: one field formatted `HH:MM:SS:FF` (or `HH:MM:SS;FF` for DF) with validation, not four separate number boxes.
- **Full audio control**: 8 kHz–384 kHz sample rates, 16/24/32-bit PCM or 32-bit float WAV, mono or dual-mono stereo, level in dBFS, DC offset, polarity invert, silent lead-in/tail, edge fades.
- **Waveform shaping**: ideal `square`, phase-continuous `sine`, or `rounded` (Hann-smoothed edges, default 0.05 ms).
- **Frame flags & user bits**: static 8-hex-digit user bits, SMPTE date mode (UTC, libltc-compatible layout, sets BGF2), colour-frame flag, correct even parity / frame-pair field bit per ST 12-1.
- **Exact, drift-free timing**: transitions are placed with integer/rational math (BigInt where needed); 1 hour at 23.976 fps is still sample-exact.
- **Built-in decoder** for round-trip verification (`--verify`, and the web UI's "Verified" readout).
- **Streaming API**: generate multi-hour files without holding them in memory; the CLI writes WAV directly to disk or stdout (`-o -`).
- **Zero runtime dependencies**, ESM only, Node.js >= 22 and all modern browsers / Web Workers.
- **Web UI** (`apps/web`, Svelte 5 + Vite) deployed as a static site on Cloudflare Workers with a per-client rate limiter ([worker/index.ts](worker/index.ts)): one validated timecode field, drop-frame toggle only where legal, presets, live summary, waveform preview, round-trip verification readout, streaming “Save to disk…”, and URL-hash links that reproduce the full configuration with no backend.

---

## Install

```sh
npm install ltcgen          # library + CLI
npx ltcgen --help           # run without installing
```

The package requires Node.js >= 22 for the CLI; the library itself also runs in browsers and Web Workers.

---

## CLI

```
ltcgen [options] [output.wav]
ltcgen [options] -o - > output.wav
```

| Flag | Description | Default |
| --- | --- | --- |
| `-f, --fps <rate>` | `23.976`, `24`, `25`, `29.97`, `30`, `47.952`, `48`, `50`, `59.94`, `60` or a rational such as `30000/1001` | `25` |
| `--drop-frame`, `--df` | Use drop-frame numbering (29.97 / 59.94 only) | off |
| `--ndf` | Force non-drop-frame | off |
| `-s, --start <tc>` | Start timecode `HH:MM:SS:FF` or `HH:MM:SS;FF` | `01:00:00:00` |
| `-d, --duration <sec>` | Duration in seconds | `10` |
| `--frames <n>` | Duration in whole frames | — |
| `--end <tc>` | End timecode (exclusive, must be after start on the same 24 h day) | — |
| `-r, --sample-rate <hz>` | 8000–384000 (needs >= 2 samples per half-bit cell) | `48000` |
| `-b, --bit-depth <bits>` | `16`, `24`, `32` (PCM) or `32f` (IEEE float) | `16` |
| `-c, --channels <1\|2>` | Mono or dual-mono stereo | `1` |
| `-l, --level <dbfs>` | Peak level, −60 to 0 dBFS | `-6` |
| `-w, --waveform <shape>` | `square`, `sine`, `rounded` | `square` |
| `--rise-time <ms>` | Transition time for `rounded` (max half a half-bit cell) | `0.05` |
| `--dc-offset <n>` | DC offset as a fraction of full scale (−0.25 to 0.25) | `0` |
| `--invert` | Invert signal polarity | off |
| `--lead-in <sec>` / `--tail <sec>` | Silent padding | `0` |
| `--fade <ms>` | Fade the LTC signal edges in and out | `0` |
| `-u, --user-bits <v>` | 8 hex digits (first digit = user bits field 1) or `date` | `00000000` |
| `--date <YYYY-MM-DD>` | Encode this UTC date into user bits (implies `--user-bits date`) | now |
| `--color-frame` | Set the colour-frame flag (bit 11) | off |
| `-o, --out <file\|->` | Output file, or `-` for WAV bytes on stdout | `ltc_<fps>fps_<start>.wav` |
| `--verify` | Decode the generated audio and check first/last frame and frame count | off |
| `--json` | Print a machine-readable summary to stdout | off |
| `-q, --quiet` | Suppress the human-readable summary | off |
| `-h, --help`, `-V, --version` | Help / version | — |

Notes:

- Drop-frame can be selected with `--df`, or implied by a `;` in `--start` (e.g. `'01:00:00;00'`; quote it in shells). Passing `--ndf` together with a `;` timecode is an error.
- `--duration`/`--frames`/`--end` are mutually exclusive. `--end` does not wrap past midnight; use `--duration` or `--frames` for durations that cross 24:00:00:00.
- `--rise-time` is validated only for `rounded`; it is ignored for `square` and `sine`.
- `--level 0` plus a non-zero `--dc-offset` is rejected when the signal would exceed full scale.
- When writing to stdout (`-o -`), the human summary goes to stderr; `--json` cannot be combined with `-o -`.
- `--verify` generates the clip in memory once to decode it; for multi-hour verification prefer a shorter test clip or the library API.

Examples:

```sh
# PAL 25 fps, 24-bit, rounded edges, verified
ltcgen -f 25 -s 10:00:00:00 -d 60 -b 24 -w rounded --verify -o pal.wav

# NTSC 29.97 drop-frame across a minute boundary
ltcgen -f 29.97 --df -s '00:59:55;00' -d 10 --verify -o ntsc_df.wav

# 23.976 with SMPTE date in user bits and a 0.5 s lead-in
ltcgen -f 23.976 --user-bits date --date 2026-12-23 --lead-in 0.5 --frames 240 -o film.wav

# 59.94 DF, 96 kHz, 32-bit float stereo, JSON summary
ltcgen -f 59.94 --df --start '01:00:00;00' --duration 5 -r 96000 -b 32f -c 2 --json -o take.raw.wav

# Pipe raw WAV to another tool
ltcgen -f 25 --frames 250 -q -o - | ffplay -autoexit -
```

---

## Library API

```ts
import {
  generateLtc, createLtcStream, renderWav, createWavStream, wavInfo, decodeLtc,
  resolveOptions, framesToTimecode, timecodeToFrames, formatTimecodeValue,
} from 'ltcgen';

// One-shot: Float32Array of mono samples in [-1, 1]
const samples = generateLtc({ fps: '29.97', dropFrame: true, start: '01:00:00;00', durationSeconds: 10 });

// Complete WAV file as a Uint8Array (or stream it in chunks)
const wav = renderWav({ fps: '25', durationFrames: 250, bitDepth: 24, waveform: 'rounded' });
for (const chunk of createWavStream({ fps: '25', durationSeconds: 3600 })) {
  // write chunk to disk / network
}

// Verify: decode the generated audio back to frames
const info = wavInfo({ durationFrames: 5 });
const decoded = decodeLtc(samples, { sampleRate: 48000 });
console.log(decoded.rate?.label, decoded.frames.map((f) => formatTimecodeValue(f.timecode)));

// Timecode helpers
const tc = framesToTimecode(107892, resolveOptions({ fps: '29.97' }).rate, true); // 01:00:00;00
formatTimecodeValue(tc); // "01:00:00;00"
```

### `LtcOptions`

All fields are optional; defaults match the CLI.

| Option | Type | Default | Notes |
| --- | --- | --- | --- |
| `fps` | `FrameRateId \| number \| string \| { num, den }` | `'25'` | Built-in ids, numbers (`29.97`), rationals (`'30000/1001'`) or custom `{ num, den }` (1–60 fps) |
| `dropFrame` | `boolean` | `false` | Legal only at 29.97 / 59.94; a `;` in `start`/`end` also enables it |
| `start` | `string` | `'01:00:00:00'` | `HH:MM:SS:FF` or `HH:MM:SS;FF` |
| `durationSeconds` | `number` | `10` | Rounded to the nearest whole frame |
| `durationFrames` | `number` | — | Whole frames >= 1 |
| `end` | `string` | — | Exclusive end timecode on the same 24 h day |
| `sampleRate` | `number` | `48000` | Integer 8000–384000; >= 2 samples per half-bit cell |
| `bitDepth` | `16 \| 24 \| 32 \| '32f'` | `16` | `'32f'` writes IEEE float WAV |
| `channels` | `1 \| 2` | `1` | 2 = dual-mono (identical channels) |
| `levelDb` | `number` | `-6` | Peak level, −60 to 0 dBFS |
| `waveform` | `'square' \| 'sine' \| 'rounded'` | `'square'` | `rounded` uses a short Hann FIR on the square wave |
| `riseTimeMs` | `number` | `0.05` | For `rounded` only; <= half a half-bit cell |
| `dcOffset` | `number` | `0` | −0.25 to 0.25 of full scale |
| `invert` | `boolean` | `false` | Polarity inversion |
| `leadInSeconds` / `tailSeconds` | `number` | `0` | Silent padding |
| `fadeMs` | `number` | `0` | Linear fade-in/out applied to the LTC signal edges |
| `userBits` | `string` | `'00000000'` | 8 hex digits (first = field 1) or `'date'` |
| `userBitsDate` | `string \| Date` | now (UTC) | Used with `userBits: 'date'`; `YYYY-MM-DD` is parsed as UTC |
| `colorFrame` | `boolean` | `false` | Sets bit 11 |

### Other exports

- `resolveOptions(options)` → validated/derived settings (rate, start frame, sample counts, amplitude, BGF flags, …).
- `createLtcStream(options)` → generator of `Float32Array` chunks (16 384 samples, partial last chunk).
- `createWavStream(options)` / `renderWav(options)` / `wavInfo(options)` / `createWavHeader(resolved)` / `encodePcmChunk(samples, bitDepth, channels)`.
- `decodeLtc(samples, { sampleRate, fps?, threshold? })` → `{ rate, dropFrame, frames, halfBitSamples }`; clean-signal decoder with frame-rate auto-detection.
- Timecode: `resolveFrameRate`, `frameRateValue`, `isPairedRate`, `usesPalLayout`, `assertDropFrameAllowed`, `parseTimecode`, `framesPer24Hours`, `timecodeToFrames`, `framesToTimecode`, `formatTimecode`, `formatTimecodeValue`, `framesForDuration`, `FRAME_RATES`, `FRAME_RATE_IDS`.
- Frames: `buildFrameBits`, `parseFrameBits`, `frameBitsToBytes`, `frameBytesToBits`, `parseUserBitsHex`, `userBitsToHex`, `dateToUserBits`, `SYNC_WORD`, `FRAME_BITS`.
- `LtcError` with `code`: `INVALID_TIMECODE`, `DROPPED_FRAME`, `DF_NOT_SUPPORTED`, `INVALID_OPTION`, `RATE_NOT_SUPPORTED`, `WAV_TOO_LARGE`, `VERIFY_FAILED`, `IO_ERROR`.

### Frame rates and timecode semantics

- **Standard rates**: 23.976 (24000/1001), 24, 25, 29.97 (30000/1001), 30, 50, 59.94 (60000/1001), 60.
- **Additional ST 12-1 rates**: 47.952 (48000/1001) and 48.
- **Custom rational rates**: any `num/den` with 1 ≤ fps ≤ 60 (for example `40/1`, `22/3`); drop-frame is not available for custom rates.
- **Above 30 fps** (`47.952`, `48`, `50`, `59.94`, `60`, custom > 30): frame-pair encoding per ST 12-1:2014 §12.1 — the BCD frame field holds `floor(frame/2)` and the polarity-correction bit position carries the least-significant bit of the frame number.
- **Above 60 fps** is not offered: LTC as an audio-band signal stops at 60 fps; 72–120 fps timecode lives in SMPTE ST 12-3 ancillary data, not in LTC audio.
- **Drop frame** exists only for 29.97 and 59.94 fps; the `;` separator is canonical in DF mode. Dropped labels (`00:01:00;00` at 29.97, `00:01:00;00`–`;03` at 59.94, except every 10th minute) are rejected with a clear error.
- **PAL bit layout** (25 and 50 fps): bit 27 = BGF0, bit 43 = BGF2, bit 58 = BGF1, bit 59 = polarity/field. All other rates: bit 27 = polarity/field, bit 43 = BGF0, bit 58 = BGF1, bit 59 = BGF2.
- **Parity**: at ≤ 30 fps the polarity bit is chosen so the 80-bit word has even parity (an even number of transitions per frame).
- **User bits**: `userBits` is 8 hex digits, most significant (first) digit = user bits field 1 (transmitted first). `'date'` uses the SMPTE 309M date/timezone layout used by libltc: day units/tens, month units/tens, 2-digit year units/tens, timezone code split over fields 7–8 (UTC = `0x00`), and sets BGF2.
- **24-hour wrap**: timecode rolls over at `24:00:00:00` (2 589 408 frames per day at 29.97 DF, 5 178 816 at 59.94 DF, `86400 × nominal` otherwise).
- **Signal timing**: half-bit cell length is `sampleRate × den / (160 × num)` samples; boundaries are rounded half-up with exact integer math (incremental for streams, BigInt for total lengths). Total LTC samples = boundary at `160 × frames + 1`: the extra half-bit cell carries a terminating transition after the last frame so decoders (including `ltcdump` and hardware readers) emit the final frame rather than dropping it.
- **Fades/padding**: `leadInSeconds`/`tailSeconds` round to the nearest sample; `fadeMs` applies to the LTC signal itself (not the silent padding), and the fade-in + fade-out must fit within the LTC signal.
- **WAV output**: canonical 44-byte RIFF header; integer formats are scaled to ±(2^(bits-1) − 1) with clamping and NaN → 0; no dithering (deterministic output). Files above the 4 GiB RIFF limit fail with `WAV_TOO_LARGE`; use `createLtcStream` for raw samples beyond that.

Full details and edge cases are in [docs/SPEC.md](docs/SPEC.md).

**Interoperability:** verified both ways against `ltc-tools` (`ltcdump` / `ltcgen` 0.7, libltc 1.3) — see [docs/INTEROP.md](docs/INTEROP.md). Covered: all waveforms and ≤ 30 fps rates, 29.97 DF minute and tenth-minute boundaries, PAL/NTSC user-bit layouts, and SMPTE date user bits (`ltcdump -d` reads back `2026-12-23 +0000`). Above 30 fps, libltc does not implement ST 12-1 frame pairs, so those rates are covered by the spec-derived round-trip tests in `packages/ltcgen` instead.

---

## Web UI

`apps/web` is a static Svelte 5 + Vite single-page app deployed on Cloudflare Workers (static assets + rate-limiting gate; see [wrangler.jsonc](wrangler.jsonc) and [worker/index.ts](worker/index.ts)):

- Generates WAV files entirely in the browser with the same `ltcgen` core published to npm, inside a Web Worker (no server compute, no uploads).
- **Single masked timecode field** for start, end and duration timecodes: digits group into `HH:MM:SS:FF`, typing `;` switches drop-frame on, a complete `HH:MM:SS:FF` switches it off, frames are validated live (including dropped-frame labels like `00:01:00;00` at 29.97 DF), and Enter/blur normalises the text.
- **Drop-frame checkbox appears only for 29.97 and 59.94 fps**; leaving those rates or choosing a custom rational rate turns it off with a visible notice. Presets switch DF state and rewrite the separators consistently.
- All library options are editable: frame rate (including custom rational inputs), duration modes (seconds / frames / timecode / end TC), sample rate, bit depth, channels, level, waveform, rise time, user bits (hex or SMPTE date), colour-frame flag, DC offset, invert, lead-in/tail, fade.
- Live summary (TC range, frame count, duration, WAV size, filename) validated by the core. Invalid settings show the core's error and disable generation.
- **Generate & download** collects chunks into a Blob and triggers a download; **Save to disk…** uses the File System Access API to stream chunks straight to a chosen file (shown when supported). Cancel terminates the worker immediately.
- **Round-trip verification** panel decodes the generated clip in the worker (skipped for clips over ~500 s) and shows frame count and first/last timecode; a canvas waveform preview is drawn from min/max peaks collected during generation.
- Presets: PAL 25, NTSC 29.97 DF, 23.976, 24, 30, 50, 59.94 DF, 60, and a minimal 1 s test clip.

### URL hash settings

The current configuration is mirrored to the URL hash (defaults omitted), so bookmarks and shared links reproduce the settings. Invalid or unknown values fall back to defaults with an inline notice.

| Key | Meaning | Example |
| --- | --- | --- |
| `fps` | Frame rate id or canonical rational | `fps=29.97`, `fps=40/1` |
| `df` | Drop-frame on (`1`) | `df=1` |
| `start`, `durtc`, `end` | Timecode digits (`HHMMSSFF`) | `start=01000000` |
| `dur`, `frames` | Duration in seconds / frames | `dur=0.5`, `frames=250` |
| `sr`, `bd`, `ch` | Sample rate, bit depth (`16`/`24`/`32`/`32f`), channels | `sr=96000&bd=24&ch=2` |
| `level`, `dc`, `inv` | Peak dBFS, DC offset, invert (`1`) | `level=-12&inv=1` |
| `wave`, `rise` | Waveform and rise time (when rounded) | `wave=rounded&rise=0.05` |
| `lead`, `tail`, `fade` | Padding and fade in seconds / ms | `lead=0.25&fade=2` |
| `ub`, `date` | User bits: 8 hex digits, or `date` + `YYYY-MM-DD` | `ub=A1B2C3D4`, `ub=date&date=2026-12-23` |
| `cf` | Colour-frame flag (`1`) | `cf=1` |

Implementation lives in `apps/web/src/lib` (`config.ts` for options/hash/presets, `timecode-input.ts` for the mask and validation, `peaks.ts`, `fs-access.ts`, `format.ts`) with unit tests alongside (part of the 100% coverage target).

---

## Development

```sh
npm install
npm run typecheck        # core, web (svelte-check), root worker and web worker
npm test                 # vitest (257 tests)
npm run test:coverage    # 100% statements/branches/functions/lines thresholds
npm run build            # packages/ltcgen -> dist, apps/web -> apps/web/dist
npm run dev              # Vite dev server for the web UI (http://localhost:5173)
npm run licenses:check   # permissive-license allowlist for prod/bundled dependencies
npm run interop          # optional differential tests vs ltc-tools (if installed)
```

Layout:

```
packages/ltcgen/   npm package `ltcgen`: core encoder, decoder, WAV writer, CLI
apps/web/          Svelte 5 + Vite web UI (static, client-side generation in a Web Worker)
worker/            Cloudflare Worker: rate limiter + security headers + static asset gate
scripts/           license check, interop scripts, post-build fixups
docs/              SPEC.md, DEPLOYMENT.md, INTEROP.md
```

The web app imports the core from source (`packages/ltcgen/src`) via a Vite alias, so `npm run build -w @ltcgen/web` works without building `packages/ltcgen` first; `npm run build` at the root builds both. The Svelte UI was smoke-tested in headless Chrome against the production build: preset → typed DF start timecode → rounded 29.97 DF clip → download → `✓ Round-trip verified`, with the downloaded WAV independently decoded by `scripts/interop-decode.mjs`.

See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines and [docs/INTEROP.md](docs/INTEROP.md) for interoperability testing.

---

## Deployment

- **Web UI / Worker**: connect the GitHub repository to Cloudflare Workers Builds (`main` → production, other branches → preview builds with PR comments). The build command `npm run build` builds both the `ltcgen` package and `apps/web` into `apps/web/dist`; no manual `wrangler deploy` is required. Step-by-step instructions and the rate-limiter configuration are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). `npx wrangler deploy --dry-run` has been verified locally (reads 9 assets from `apps/web/dist`, binds `RATE_LIMITER` 120 requests/60 s and `ASSETS`).
- **npm**: push a `v*` tag; GitHub Actions publishes `ltcgen` with provenance via npm trusted publishing (OIDC). No long-lived npm token is stored.

---

## License & trademarks

- Code: [MIT](LICENSE) © 2026 Stephen Bartlett.
- The encoder and decoder are clean-room implementations written from the public SMPTE ST 12-1 timecode format (80-bit frame layout, biphase-mark modulation, drop-frame numbering, frame-pair encoding), without copying code from GPL-licensed `ltc-tools` or LGPL-licensed `libltc`. `ltc-tools` is used only as an optional external test oracle and is never bundled or linked. See [docs/INTEROP.md](docs/INTEROP.md).
- SMPTE is a registered trademark of the Society of Motion Picture and Television Engineers. This project is not affiliated with or endorsed by SMPTE.
- "LTC" here means Linear Timecode, not Litecoin.
