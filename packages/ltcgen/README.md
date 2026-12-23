# ltcgen

Generate **SMPTE Linear Timecode (LTC)** audio and WAV files. Pure TypeScript,
zero runtime dependencies, runs in Node.js (>= 22) and in browsers / Web Workers.

```sh
npx ltcgen                                    # 10 s at 25 fps / 48 kHz / 16-bit from 01:00:00:00
npx ltcgen -f 29.97 --df -s '01:00:00;00' -d 30 -b 24 -l -6 -o take1.wav
npx ltcgen -f 23.976 --waveform rounded --user-bits date --verify -o clip.wav
```

- Frame rates: 23.976, 24, 25, 29.97, 30, 47.952, 48, 50, 59.94, 60 fps and
  custom rational rates from 1 to 60 fps (LTC audio stops at 60 fps).
- Drop-frame numbering for 29.97 and 59.94 fps (flag, `;` in the timecode, or
  `dropFrame: true`). Frame-pair encoding above 30 fps per ST 12-1:2014 §12.1.
- Waveforms: `square`, `sine`, `rounded` (Hann-smoothed edges).
- WAV: 8 kHz–384 kHz, 16/24/32-bit PCM or 32-bit float, mono or dual-mono
  stereo, level in dBFS, DC offset, polarity invert, lead-in/tail silence, fades.
- User bits: 8 hex digits or SMPTE date mode (UTC). Colour-frame flag. Exact
  parity and PAL/NTSC bit layouts.
- 100% test coverage, drift-free rational timing, streaming API, and a
  round-trip decoder for `--verify`.

## Library

```ts
import { generateLtc, renderWav, createWavStream, decodeLtc } from 'ltcgen';

const samples = generateLtc({ fps: '29.97', dropFrame: true, start: '01:00:00;00', durationSeconds: 10 });
const wav = renderWav({ fps: '25', durationFrames: 250, bitDepth: 24, waveform: 'rounded' });
const decoded = decodeLtc(samples, { sampleRate: 48000 });
console.log(decoded.rate?.label, decoded.frames.length);
```

Options: `fps`, `dropFrame`, `start`, `durationSeconds` | `durationFrames` |
`end`, `sampleRate`, `bitDepth`, `channels`, `levelDb`, `waveform`,
`riseTimeMs`, `dcOffset`, `invert`, `leadInSeconds`, `tailSeconds`, `fadeMs`,
`userBits`, `userBitsDate`, `colorFrame`. See the
[full documentation](https://github.com/steveb85/ltcgen#readme) and
[technical specification](https://github.com/steveb85/ltcgen/blob/main/docs/SPEC.md).

CLI: `npx ltcgen --help`. Web UI: **https://ltcgen.sb-consult.workers.dev**
(runs entirely in your browser; see the
[repository README](https://github.com/steveb85/ltcgen#readme)).

## License

MIT © 2026 Stephen Bartlett. Clean-room implementation from SMPTE ST 12-1;
not affiliated with or endorsed by SMPTE. SMPTE is a registered trademark of
the Society of Motion Picture and Television Engineers.
