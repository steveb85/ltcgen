# Interoperability testing

`ltcgen` is a clean-room implementation of the LTC format from SMPTE ST 12-1
(80-bit frame layout, biphase-mark modulation, drop-frame numbering, frame-pair
encoding). To catch mistakes in any single implementation, it is tested
differentially against [x42/ltc-tools](https://github.com/x42/ltc-tools)
(`ltcgen` + `ltcdump`, built on libltc), which is used **only as an external
oracle**. No ltc-tools or libltc code is copied, linked, or bundled.

## Running the differential tests

Install the oracle (optional; the script skips cleanly if it is missing):

```sh
brew install ltc-tools                 # macOS (installs ltcgen, ltcdump, libltc)
sudo apt-get install ltc-tools         # Debian/Ubuntu
```

Then:

```sh
npm run build
npm run interop
```

`scripts/interop.mjs` runs two directions:

### Forward: our CLI → `ltcdump`

Generates WAV files with `ltcgen` (ours) and decodes them with `ltcdump -F`:

- 25 fps square, rounded (24-bit) and sine waveforms;
- 23.976, 24 and 30 fps;
- 29.97 NDF across a second boundary;
- 29.97 DF across a dropped minute boundary (`01:00:59;28` → `01:01:00;02`) and
  across a tenth-minute boundary where no labels are dropped;
- user bits `A1B2C3D4` at 30 fps (NTSC layout) and 25 fps (PAL layout),
  confirming the bit-position difference between the two layouts — `ltcdump`
  prints user bits field 8 first (`4d3c2b1a`);
- SMPTE date mode (`-u date --date 2026-12-23` and `2000-01-05`) verified with
  `ltcdump -d`, which prints `2026-12-23 +0000` and the matching user bits;
- first-frame smoke checks at 48, 50, 59.94 DF and 60 fps.

Our output includes a final terminating half-bit cell after the last frame
(like libltc's `ltc_encoder_end_encode`) so `ltcdump` decodes **all** frames,
including the last one. Before that was added, `ltcdump` emitted every frame
except the final one.

### Reverse: `ltcgen` (x42) → our decoder

Generates reference WAVs with the oracle and compares `ltcdump`'s frame list
with our decoder (`scripts/interop-decode.mjs` reads the 16-bit WAV and calls
`decodeLtc`):

- 25, 24, 30, 23.976, 29.97 NDF and 29.97 DF (`30000/1001df`);
- user bits via `ltcgen -u 12345678` (nibble order checked against `ltcdump`).

### Known oracle limitation above 30 fps

ltc-tools 0.7 / libltc 1.3 predate ST 12-1:2014 §12.1 frame-pair encoding: they
ignore the field bit and treat the stored frame field as the real frame number.
For 48, 50, 59.94 and 60 fps the oracle therefore reports pair indices rather
than real frames (and collapses duplicates). The interop script only checks the
first frame at those rates; full frame-pair round trips are covered by
`packages/ltcgen/src/decode.test.ts` against the spec-derived layout, and the
frame-pair layout itself matches FFmpeg's `av_timecode_get_smpte` behavior.

## Manual hardware / software checklist (pre-release)

Run through this with a fresh build before tagging a release. Record decoder
name and version in the PR. Not every item is needed for every release — focus
on what changed.

| Decoder | What to check |
| --- | --- |
| `ltcdump -F` / `ltcdump -F -d` | Covered automatically by `npm run interop` |
| DaVinci Resolve (fairlight page, LTC reader) | 23.976, 24, 25, 29.97 DF/NDF, 50, 59.94 DF, 60; user bits readout; last frame not dropped |
| QLab 5 (Timecode listener) | 25, 29.97 DF, 30; start/end timecodes; DF display |
| Tentacle Sync / Timecode Systems | 25 and 29.97 DF jam; direction/field bit at 50/59.94 if supported |
| Sound Devices / Zoom / Tascam recorder LTC input | Square and rounded waveforms at −6 and −18 dBFS; 48 kHz / 24-bit |
| Pro Tools / Logic / Reaper (audio track playback) | File plays cleanly, waveform readable, last frame decodes |
| Web UI URL-hash round trip | Share a link, regenerate, compare decoded readout |

Also check WAV playback in a plain audio player (no clicks at start/end when
`fadeMs > 0`; rounded/sine are gentler than square).

## Clean-room notes

- Implementation references: SMPTE ST 12-1 bit layout and rules as publicly
  described (frame/sync/user-bit positions, BGF assignments per rate family,
  parity rule, frame-pair field bit in ST 12-1:2014 §12.1, drop-frame counting),
  plus observed behavior of independent tools (FFmpeg timecode code and
  `ltcdump` output) used as black-box checks.
- libltc and ltc-tools sources were read only to understand interoperability
  behavior (for example the terminating transition and the SMPTE 309M date
  layout) and to write the differential tests. No code was copied; ideas and
  algorithms in `packages/ltcgen/src` are independently written.
- `scripts/interop*.mjs` invoke the installed binaries as subprocesses. They do
  not import, link, or redistribute any GPL/LGPL code.
