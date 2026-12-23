# LTCgen technical specification

This document describes exactly what `ltcgen` generates and how the encoder,
decoder and WAV writer behave. It matches the implementation in
`packages/ltcgen/src` and is the reference for tests.

## 1. Timecode model

A timecode value is `{ hours, minutes, seconds, frames, dropFrame }` in a 24-hour
day. Frame numbers count from `00:00:00:00` = 0.

### 1.1 Frame rates

| Label | Exact rate | Nominal fps | Drop frame |
| --- | --- | --- | --- |
| `23.976` | 24000/1001 | 24 | no |
| `24` | 24/1 | 24 | no |
| `25` | 25/1 | 25 | no |
| `29.97` | 30000/1001 | 30 | **yes** |
| `30` | 30/1 | 30 | no |
| `47.952` | 48000/1001 | 48 | no |
| `48` | 48/1 | 48 | no |
| `50` | 50/1 | 50 | no |
| `59.94` | 60000/1001 | 60 | **yes** |
| `60` | 60/1 | 60 | no |

Custom rational rates (`"num/den"`, `{ num, den }`) are accepted for
`1 <= num/den <= 60` after reduction by GCD; they never allow drop-frame.
Rates that reduce to a built-in rate resolve to that built-in rate
(`"60000/2002"` → `29.97`). Frame rates above 60 fps are rejected with
`RATE_NOT_SUPPORTED`: LTC audio stops at 60 fps; 72–120 fps timecode is SMPTE
ST 12-3 ancillary data, not LTC.

`nominal` is the integer used for BCD counting (`Math.round(num/den)` for
custom rates, fixed for built-ins).

### 1.2 Drop-frame arithmetic

Drop-frame is defined only for 29.97 (`d = 2` dropped labels) and 59.94
(`d = 4`), where `N = nominal` (30 or 60).

- Labels with `seconds == 0 && frames < d` are illegal unless
  `minutes % 10 === 0`. Example: `00:01:00;00` and `00:01:00;01` do not exist at
  29.97; `01:00:00;00` and `01:10:00;00` do exist.
- `timecodeToFrames` (DF):
  `nominal = ((HH*3600 + MM*60 + SS) * N) + FF`;
  `frames = nominal - d * (totalMinutes - floor(totalMinutes / 10))`
  where `totalMinutes = 60*HH + MM`.
- `framesToTimecode` (DF): with `F10 = 600*N - 9*d`,
  `FM = 60*N - d`, `blocks = floor(f / F10)`, `rem = f mod F10`:
  - if `rem < 60*N`: `nominal = blocks*600*N + rem`
  - otherwise with `r = rem - 60*N`, `m = floor(r / FM)`, `left = r mod FM`:
    `nominal = blocks*600*N + (m + 1)*60*N + d + left`
  - then `HH/MM/SS/FF` are read from `nominal` in base `N`.
- Frames per 24 hours: NDF `86400 * N`; DF `144 * (600*N - 9*d)`.
  29.97 DF = 2,589,408; 59.94 DF = 5,178,816; 25 fps = 2,160,000.
- `framesToTimecode` wraps modulo the 24-hour frame count (negative values wrap
  backwards). `timecodeToFrames` accepts only values inside the 24-hour day.

### 1.3 Duration and frame counts

- `durationSeconds` → `frames = round(seconds * num / den)` (must be >= 1).
  Examples: 10 s @ 25 → 250; 10 s @ 29.97 → 300; 10 s @ 23.976 → 240;
  10 s @ 59.94 → 599 (599.4 rounds down).
- `durationFrames` → exact whole frames (integer >= 1).
- `end` → exclusive timecode on the same day: `frames = endFrame - startFrame`
  must be > 0. Midnight wrap is not applied to `end`.
- `lastTimecode` = `framesToTimecode(startFrame + frames - 1)`; `endFrameExclusive`
  = `startFrame + frames`.

### 1.4 Timecode strings

`HH:MM:SS:FF` (non-drop) or `HH:MM:SS;FF` (drop). Parsing accepts 1–2 digits
per field and trims whitespace. A `;` before frames means drop-frame; passing
`dropFrame: false` together with a `;` string is an error, as is a `;` string at
a rate that cannot drop frames. Formatting always zero-pads to two digits and
uses `;` for drop-frame.

## 2. 80-bit LTC frame

Bits are numbered 0–79 in transmission order; multi-bit fields are LSB-first
except the sync word.

| Bits | Content |
| --- | --- |
| 0–3 | Frame units (BCD, 0–9) |
| 4–7 | User bits field 1 |
| 8–9 | Frame tens (2 bits, stored frames 0–29) |
| 10 | Drop-frame flag |
| 11 | Colour-frame flag |
| 12–15 | User bits field 2 |
| 16–19 | Seconds units |
| 20–23 | User bits field 3 |
| 24–26 | Seconds tens (0–5) |
| 27 | Rate-dependent flag (see below) |
| 28–31 | User bits field 4 |
| 32–35 | Minutes units |
| 36–39 | User bits field 5 |
| 40–42 | Minutes tens (0–5) |
| 43 | Rate-dependent flag |
| 44–47 | User bits field 6 |
| 48–51 | Hours units |
| 52–55 | User bits field 7 |
| 56–57 | Hours tens (0–2) |
| 58 | Binary group flag BGF1 |
| 59 | Rate-dependent flag |
| 60–63 | User bits field 8 |
| 64–79 | Sync word `0011 1111 1111 1101` |

### 2.1 Rate-dependent bits 27, 43, 59

| Rate family | Bit 27 | Bit 43 | Bit 59 |
| --- | --- | --- | --- |
| PAL layout: 25 and 50 fps | BGF0 | BGF2 | polarity / field |
| All other rates (23.976, 24, 29.97, 30, 47.952, 48, 59.94, 60, custom) | polarity / field | BGF0 | BGF2 |

Bit 58 is always BGF1 (not exposed as an option; always 0).

- **Rates up to 30 fps**: the polarity bit is set so the 80-bit word has an even
  number of 1 bits (even parity), which gives an even number of biphase
  transitions per frame and keeps frame phase constant.
- **Rates above 30 fps** (frame-pair encoding, ST 12-1:2014 §12.1): the BCD
  frame field stores `floor(frames/2)` and the polarity/field bit stores
  `frames & 1`. Parity is not applied. A 50 fps stream therefore encodes frames
  0..49 as stored values 0..24 with alternating field bits; 59.94 DF uses stored
  values 0..29 plus field bits for frames 0..59.

### 2.2 User bits

- `userBits` is 8 hex digits: first character = field 1 (first transmitted),
  last character = field 8. `parseUserBitsHex` accepts optional `0x` prefix and
  lower/upper case. Internally each character becomes one 4-bit group.
- `userBits: 'date'` uses the SMPTE 309M date/timezone layout (UTC timezone code
  `0x00` by default):
  field 1 = day units, 2 = day tens, 3 = month units, 4 = month tens,
  5 = 2-digit year units, 6 = year tens, 7 = timezone code low nibble,
  8 = timezone code high nibble. Example: 2026-12-23 → nibbles
  `3,2,2,1,6,2,0,0` → `"32216200"`. Date mode sets BGF2 = 1.
  The date is computed in UTC (`getUTCDate`, `getUTCMonth`, `getUTCFullYear`);
  `userBitsDate` accepts a `Date`, `YYYY-MM-DD` (UTC midnight) or any string
  accepted by `new Date()`. Without `userBitsDate`, the current time is used.
- Static hex mode leaves BGF0, BGF1, BGF2 = 0.

## 3. Biphase-mark modulation

- 80 bits per frame × 2 half-bit cells = 160 cells per frame.
- Transitions occur at every even cell (0, 2, … 158: bit boundaries) and at odd
  cell `2b + 1` whenever bit `b` is 1 (mid-bit transition).
- Cell boundaries are `round(k * sampleRate * den / (160 * num))` samples
  (half-up rounding), computed with exact integer arithmetic:
  incremental remainder tracking for streaming, BigInt for total lengths.
- `frames` frames cover cells `0 .. 160*frames`, plus one extra terminating cell
  `160*frames .. 160*frames + 1`.
- **Total LTC samples** = `boundary(160*frames + 1)`.

### 3.1 Terminating transition

After the last frame, the level toggles at the boundary after cell
`160*frames - 1` (the frame-end boundary) and is held for one half-bit cell.
This mirrors libltc's `ltc_encoder_end_encode`: decoders need an edge after the
final sync word to close the last bit and emit the final frame. Without it,
`ltcdump` decodes all but the last frame.

### 3.2 Waveforms

- `square`: ideal square at ±`amplitude`; level toggles at every transition.
- `sine`: each segment between consecutive transitions is a half sine cycle
  from 0 to ±`amplitude` and back to 0, with alternating sign. Zero crossings
  fall exactly on transitions; peak value is the requested amplitude.
- `rounded`: the ideal square wave is passed through a causal Hann FIR of length
  `round(riseTimeSamples)` where `riseTimeSamples = riseTimeMs * sampleRate / 1000`.
  Kernel `w[k] ∝ 1 - cos(2π(k+1)/(L+1))`, normalized to sum 1; history is seeded
  with the first sample (so the stream does not fade in) and carried across
  frames and into the terminating cell. If `L < 2`, the output equals `square`.
  `riseTimeMs` must be > 0 and <= half a half-bit cell
  (`500 * den / (160 * num)` ms). The filter is causal, so edges are delayed by
  about `(L-1)/2` samples. `riseTimeMs` is ignored for other waveforms (resolved
  to 0).

### 3.3 Gain, DC, inversion, padding, fades

Order of operations per LTC sample:

1. Waveform sample (ideal or smoothed), at amplitude `10^(levelDb/20)`.
2. Fade envelope (if `fadeMs > 0`): `fadeSamples = round(fadeMs * sampleRate / 1000)`.
   For LTC sample index `j` in `0 .. ltcSamples-1`:
   - `j < fadeSamples` → multiply by `j / fadeSamples`
   - `j >= ltcSamples - fadeSamples` → multiply by `(ltcSamples - 1 - j) / fadeSamples`
   - otherwise unchanged.
   The fade covers the terminating cell too; the first and last LTC samples are
   zero. `2 * fadeSamples <= ltcSamples` is required.
3. Polarity: multiply by -1 when `invert`.
4. DC offset: add `dcOffset` (fraction of full scale, -0.25..0.25). Applied only
   to the LTC signal, not to silent padding or the logical padding outside it.
5. `leadInSeconds` → `round(leadInSeconds * sampleRate)` zero samples before
   the LTC signal; `tailSeconds` → `round(tailSeconds * sampleRate)` zero
   samples after it.
6. `totalSamples = leadSamples + ltcSamples + tailSamples`.

Validation: `|levelDb|` in 0..-60 dBFS, `amplitude + |dcOffset| <= 1`,
sample rate integer 8000–384000 and `sampleRate >= 320 * num / den`
(at least two samples per half-bit cell), safe-integer sample counts.

## 4. WAV output

- Canonical 44-byte header: `RIFF`, size `36 + dataBytes`, `WAVE`, `fmt `
  (16 bytes, format 1 PCM or 3 IEEE float for `32f`), `data`.
- `dataBytes = totalSamples * channels * bytesPerSample`; bit depths 16 (2
  bytes), 24 (3 bytes, little-endian signed), 32 (4 bytes signed), `32f`
  (4 bytes IEEE float).
- 2 channels = dual-mono (each sample duplicated).
- Sample conversion for integer formats: clamp input to [-1, 1] (NaN → 0,
  ±Infinity → ±1) and scale by `2^(bits-1) - 1`, rounded half-up via
  `Math.round`. No dithering; output is deterministic.
- Files whose data would exceed `0xFFFFFFFF - 36` bytes fail with
  `WAV_TOO_LARGE` (4 GiB RIFF limit).
- Streaming: `createWavStream` yields the 44-byte header and then PCM chunks
  matching `createLtcStream` boundaries (16,384 samples per full chunk, partial
  last chunk). Sizes are known up front, so no header patching is needed.

## 5. Decoder (`decodeLtc`)

Clean-signal decoder used for verification and tests; not an analog tape
reader.

- Requires `{ sampleRate }` (positive integer); optional `fps` to force the
  frame rate; optional `threshold` (0 < t < 1, default 0.05).
- Transitions: hysteresis threshold at `±threshold * peak`; crossing times are
  linearly interpolated between samples (`0` for sample 0). Fewer than 4
  transitions or peak < 1e-4 → empty result.
- Half-bit estimate: intervals between transitions starting from the third
  transition (the first interval is skipped because a transition at sample 0
  cannot be interpolated). Rough estimate = mean of intervals within 1.3× of
  the minimum; refined estimate = total interval length / total cell count with
  each interval rounded to 1 or 2 cells.
- Auto rate detection: `fps = sampleRate / (160 * halfBitSamples)`. The nearest
  built-in rate wins if within 0.4% relative difference. Otherwise, for
  1 <= fps <= 60, the simplest rational with denominator <= 100 that matches
  within 0.2% is used; if none fits, the closest such rational found is used.
  Detected fps below 1 or above 60 yields `rate: null`.
- Cell indices = `round((t_i - t_0) / halfBitSamples)`. Any gap outside 1..2
  cells rejects the stream.
- Bits are read with boundaries at even cells and mid-bit transitions at odd
  cells. If no frames are found, a second pass assumes the stream started on
  the mid-bit transition of a 1 bit (boundaries at odd cells, leading 1 bit).
- Sync scan: every 16-bit window equal to the sync word yields a candidate
  80-bit frame (bits `pos-64 .. pos+15`), validated by `parseFrameBits`:
  sync, BCD digit ranges (units <= 9, tens limits, stored frame <= 29),
  hours <= 23, frame count in range for the rate, drop-frame flag allowed for
  the rate, and a legal drop-frame label. Valid frames consume their sync word
  and scanning continues.
- `parseFrameBits` resolves stored frames to real frames using the field bit at
  rates above 30 fps and reports `polarityOk` (even parity) for rates <= 30 fps
  (`null` above 30).
- `DecodeResult`: `{ rate, dropFrame, frames, halfBitSamples }`; `dropFrame` is
  true when every decoded frame has the DF flag set. Each frame carries
  timecode, 24-hour frame number, user bits hex string, colour-frame flag, BGF
  flags and `polarityOk`.

## 6. Errors

`LtcError` codes: `INVALID_TIMECODE`, `DROPPED_FRAME`, `DF_NOT_SUPPORTED`,
`INVALID_OPTION`, `RATE_NOT_SUPPORTED`, `WAV_TOO_LARGE`, `VERIFY_FAILED`,
`IO_ERROR`. Option validation messages name the offending option. The CLI maps
usage errors to exit code 2 and runtime errors to exit code 1.

## 7. CLI details

- Default output name: `ltc_<fps>fps_<start>.wav` where fps is the rate label
  with `/` replaced by `-` and start has its separators removed.
- `--verify` regenerates the clip in memory, decodes it with the expected rate
  and checks frame count, first timecode and last timecode; failure throws
  `VERIFY_FAILED` before any file is written.
- `--json` prints a summary (output path, bytes, fps, dropFrame, start, last,
  frames, audio settings, userBits, userBitsMode, colour frame, and `verify`
  when requested). It cannot be combined with `-o -`.
- With `-o -`, WAV bytes go to stdout and the human summary goes to stderr
  (unless `--quiet`). A closed pipe (EPIPE) exits cleanly with status 0.
- `--date` implies `--user-bits date` and conflicts with a hex `--user-bits`.

## 8. Web UI configuration (`apps/web/src/lib`)

- `UiConfig` mirrors every core option plus UI-only duration editing modes
  (`seconds`, `frames`, `tc`, `end`). `configToOptions` maps it to `LtcOptions`
  without duplicating validation logic; the duration timecode mode converts the
  offset timecode to a frame count (must be > 0). `summarizeConfig` runs the
  core `resolveOptions` + `wavInfo` and returns either preview values (TC
  range, frames, audio seconds, bytes, filename) or the core error message.
- `changeRate`, `setDropFrame` and `applyPreset` keep drop frame legal
  (`dropFrame && rate.dropFrameAllowed`, otherwise off with a notice) and
  rewrite the frames separator of `start`, `durationTc` and `endTc` to match.
- `encodeConfigHash` / `decodeConfigHash`: compact URL hash with defaults
  omitted (`fps`, `df`, `start`, `dur`/`frames`/`durtc`/`end`, `sr`, `bd`, `ch`,
  `level`, `wave`, `rise` (rounded only), `dc`, `inv`, `lead`, `tail`, `fade`,
  `ub`/`date`, `cf`). Timecodes use 8 digits (`HHMMSSFF`). Decoding validates
  every value against the same ranges as the core, falls back to defaults with
  a notice for invalid entries, gives `end` precedence over `frames` over
  `durtc` over `dur`, and normalises hex user bits to upper case.
- `maskTimecodeInput`: groups digits into pairs (`HH:MM:SS:FF`), up to 8
  digits. `;` anywhere means drop frame on; a complete `HH:MM:SS:FF` string
  means drop frame off; otherwise the current toggle value is kept (so colons
  inserted by the mask never switch drop frame off). `validateTimecodeField`
  requires a complete four-field timecode, applies the resolved drop-frame
  state and reports the core's parse/dropped-frame messages; zero is rejected
  unless `allowZero` is set.
- `PeakCollector` divides the clip into at most `maxBuckets` (default 1200)
  buckets, tracking min/max per bucket across chunks; trailing unused buckets
  copy the last used bucket (zero if none).
- `supportsFileSystemSave` / `pickWritableFile` wrap `showSaveFilePicker`
  (AbortError → null, unavailable → null, other errors rethrown).
