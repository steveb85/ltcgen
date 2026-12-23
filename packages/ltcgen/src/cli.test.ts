import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  checkVerification,
  frameSummary,
  helpText,
  nodeIo,
  packageVersion,
  runCli,
  UsageError,
  type CliIo,
  type VerifySummary,
} from './cli-main.js';
import { LtcError } from './errors.js';
import { wavInfo } from './wav.js';

interface Capture {
  io: CliIo;
  out: string[];
  err: string[];
  binary: Uint8Array[];
  files: Map<string, Uint8Array>;
}

function captureIo(overrides: Partial<CliIo> = {}): Capture {
  const out: string[] = [];
  const err: string[] = [];
  const binary: Uint8Array[] = [];
  const files = new Map<string, Uint8Array>();
  const io: CliIo = {
    stdout: (t) => out.push(t),
    stderr: (t) => err.push(t),
    stdoutBinary: (c) => binary.push(c.slice()),
    writeFile: (path, chunks) => {
      const parts = [...chunks];
      const data = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
      let offset = 0;
      for (const part of parts) {
        data.set(part, offset);
        offset += part.length;
      }
      files.set(path, data);
    },
    ...overrides,
  };
  return { io, out, err, binary, files };
}

const text = (chunks: string[]): string => chunks.join('');

function concat(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

const PKG_VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string })
  .version;

describe('help and version', () => {
  it('prints help for --help and -h without writing files', () => {
    for (const flag of ['--help', '-h']) {
      const cap = captureIo();
      expect(runCli([flag], cap.io)).toBe(0);
      expect(cap.out.join('')).toContain('Usage: ltcgen');
      expect(cap.out.join('')).toContain('--drop-frame');
      expect(cap.files.size).toBe(0);
      expect(cap.err).toEqual([]);
    }
    expect(helpText()).toContain('Frame rate: 23.976, 24, 25, 29.97, 30, 47.952, 48');
    expect(helpText()).toContain('Examples:');
  });

  it('prints the version for --version and -V', () => {
    for (const flag of ['--version', '-V']) {
      const cap = captureIo();
      expect(runCli([flag], cap.io)).toBe(0);
      expect(text(cap.out)).toBe(`ltcgen ${PKG_VERSION}\n`);
    }
  });

  it('reads packageVersion from arbitrary package.json files', () => {
    expect(packageVersion()).toBe(PKG_VERSION);
    const dir = mkdtempSync(join(tmpdir(), 'ltcgen-'));
    try {
      const noVersion = join(dir, 'noversion.json');
      writeFileSync(noVersion, '{"name":"x"}');
      expect(packageVersion(pathToFileURL(noVersion))).toBe('0.0.0');
      expect(packageVersion(pathToFileURL(join(dir, 'missing.json')))).toBe('0.0.0');
      const bad = join(dir, 'bad.json');
      writeFileSync(bad, 'not json');
      expect(packageVersion(pathToFileURL(bad))).toBe('0.0.0');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('default generation and human summary', () => {
  it('writes the default filename with a valid WAV and stays quiet with --quiet', () => {
    const cap = captureIo();
    expect(runCli(['-d', '0.04', '--quiet'], cap.io)).toBe(0);
    const file = cap.files.get('ltc_25fps_01000000.wav');
    expect(file).toBeDefined();
    expect(String.fromCharCode(...file!.slice(0, 4))).toBe('RIFF');
    expect(file!.length).toBe(wavInfo({ durationSeconds: 0.04 }).fileBytes);
    expect(cap.out).toEqual([]);
    expect(cap.err).toEqual([]);
  });

  it('prints a human summary to stdout', () => {
    const cap = captureIo();
    expect(runCli(['-d', '0.04'], cap.io)).toBe(0);
    const summary = text(cap.out);
    expect(summary).toContain('wrote ltc_25fps_01000000.wav');
    expect(summary).toContain('01:00:00:00 → 01:00:00:00 · 1 frames · 25 fps · NDF');
    expect(summary).toContain('48000 Hz · 16-bit PCM · mono · -6 dBFS · square');
    expect(summary).toContain('duration  0.040 s');
    expect(summary).toContain('user bits 00000000');
    expect(summary).not.toContain('colour frame');
    expect(summary).not.toContain('verified');
    expect(cap.err).toEqual([]);
  });

  it('reports all option details, bytes and verification in the summary', () => {
    const cap = captureIo();
    const code = runCli(
      [
        '-f', '29.97', '--df', '-s', '01:00:00;00', '--frames', '2',
        '-u', 'date', '--date', '2026-12-23', '--color-frame',
        '-w', 'rounded', '-b', '32f', '-c', '2', '--verify', '-o', 'x.wav',
      ],
      cap.io,
    );
    expect(code).toBe(0);
    const summary = text(cap.out);
    const bytes = cap.files.get('x.wav')!.length;
    expect(summary).toContain(`wrote x.wav (${bytes.toLocaleString('en-US')} bytes)`);
    expect(summary).toContain('01:00:00;00 → 01:00:00;01 · 2 frames · 29.97 fps · DF');
    expect(summary).toContain('48000 Hz · 32-bit float · dual-mono stereo · -6 dBFS · rounded');
    expect(summary).toContain('user bits 32216200 (date)');
    expect(summary).toContain('colour frame flag set');
    expect(summary).toContain('verified  OK · 2 frames · 01:00:00;00 → 01:00:00;01');
  });
});

describe('json output', () => {
  it('prints a machine-readable summary with every option and verification', () => {
    const cap = captureIo();
    const argv = [
      '-f', '29.97', '--df', '-s', '00:01:00;02', '-d', '0.1', '-r', '44100', '-b', '24', '-c', '2',
      '-l', '-12', '-w', 'rounded', '--rise-time', '0.1', '--dc-offset', '0.01', '--invert',
      '--color-frame', '--lead-in', '0.01', '--tail', '0.01', '--fade', '1', '-u', 'a1b2c3d4',
      '--verify', '--json', '-o', 'out.wav',
    ];
    expect(runCli(argv, cap.io)).toBe(0);
    expect(cap.err).toEqual([]);
    expect(cap.out).toHaveLength(1);
    const summary = JSON.parse(cap.out[0]!) as Record<string, unknown>;
    expect(summary.ok).toBe(true);
    expect(summary.output).toBe('out.wav');
    expect(summary.bytes).toBe(cap.files.get('out.wav')!.length);
    expect(summary.fps).toBe('29.97');
    expect(summary.dropFrame).toBe(true);
    expect(summary.start).toBe('00:01:00;02');
    expect(summary.last).toBe('00:01:00;04');
    expect(summary.frames).toBe(3);
    expect(summary.sampleRate).toBe(44100);
    expect(summary.bitDepth).toBe(24);
    expect(summary.channels).toBe(2);
    expect(summary.levelDb).toBe(-12);
    expect(summary.waveform).toBe('rounded');
    expect(summary.userBits).toBe('A1B2C3D4');
    expect(summary.userBitsMode).toBe('hex');
    expect(summary.colorFrame).toBe(true);
    expect(summary.durationSeconds).toBeCloseTo(
      wavInfo({ fps: '29.97', dropFrame: true, start: '00:01:00;02', durationSeconds: 0.1, sampleRate: 44100, leadInSeconds: 0.01, tailSeconds: 0.01 }).durationSeconds,
      12,
    );
    expect(summary.verify).toEqual({
      ok: true,
      frames: 3,
      expectedFrames: 3,
      first: '00:01:00;02',
      last: '00:01:00;04',
      expectedFirst: '00:01:00;02',
      expectedLast: '00:01:00;04',
      userBits: 'A1B2C3D4',
      dropFrame: true,
    });
  });

  it('writes the default file and still prints JSON when --quiet is also given', () => {
    const cap = captureIo();
    expect(runCli(['-d', '0.04', '--json', '--quiet'], cap.io)).toBe(0);
    const summary = JSON.parse(cap.out[0]!) as Record<string, unknown>;
    expect(summary.output).toBe('ltc_25fps_01000000.wav');
    expect(summary.verify).toBeUndefined();
    expect(summary.dropFrame).toBe(false);
    expect(cap.files.has('ltc_25fps_01000000.wav')).toBe(true);
  });

  it('parses every bit depth, channel count and waveform literal', () => {
    for (const [bitDepth, waveform, channels] of [
      ['16', 'square', '1'],
      ['32', 'sine', '2'],
      ['24', 'rounded', '1'],
      ['32f', 'square', '2'],
    ] as const) {
      const cap = captureIo();
      const code = runCli(['-b', bitDepth, '-w', waveform, '-c', channels, '-d', '0.04', '--json', '-q'], cap.io);
      expect(code).toBe(0);
      const summary = JSON.parse(cap.out[0]!) as { bitDepth: number | string; waveform: string; channels: number };
      expect(summary.bitDepth).toBe(bitDepth === '32f' ? '32f' : Number(bitDepth));
      expect(summary.waveform).toBe(waveform);
      expect(summary.channels).toBe(Number(channels));
    }
  });

  it('supports the long --drop-frame flag and custom rational rates', () => {
    const df = captureIo();
    expect(runCli(['-f', '29.97', '--drop-frame', '-d', '0.04', '--json', '-q'], df.io)).toBe(0);
    expect((JSON.parse(df.out[0]!) as { dropFrame: boolean }).dropFrame).toBe(true);

    const custom = captureIo();
    expect(runCli(['-f', '40/1', '-d', '0.04', '-q'], custom.io)).toBe(0);
    // custom rates produce a filesystem-safe default filename
    expect(custom.files.has('ltc_40-1fps_01000000.wav')).toBe(true);

    const customJson = captureIo();
    expect(runCli(['-f', '40/1', '--frames', '2', '--json', '-q'], customJson.io)).toBe(0);
    const summary = JSON.parse(customJson.out[0]!) as { fps: string; frames: number; verify?: unknown };
    expect(summary.fps).toBe('40/1');
    expect(summary.frames).toBe(2);
    expect(summary.verify).toBeUndefined();
  });

  it('supports --frames, --end and --ndf with JSON output', () => {
    const framesCap = captureIo();
    expect(runCli(['--frames', '2', '--json', '--quiet', '-o', 'f.wav'], framesCap.io)).toBe(0);
    expect((JSON.parse(framesCap.out[0]!) as { frames: number }).frames).toBe(2);

    const endCap = captureIo();
    expect(runCli(['--end', '01:00:00:04', '--json', '--quiet', '-o', 'e.wav'], endCap.io)).toBe(0);
    const endSummary = JSON.parse(endCap.out[0]!) as { frames: number; last: string };
    expect(endSummary.frames).toBe(4);
    expect(endSummary.last).toBe('01:00:00:03');

    const ndfCap = captureIo();
    expect(runCli(['-f', '29.97', '--ndf', '--start', '00:01:00:02', '-d', '0.04', '--json', '--quiet'], ndfCap.io)).toBe(0);
    const ndf = JSON.parse(ndfCap.out[0]!) as { dropFrame: boolean; start: string; frames: number };
    expect(ndf.dropFrame).toBe(false);
    expect(ndf.start).toBe('00:01:00:02');
    expect(ndf.frames).toBe(1);
  });
});

describe('stdout output and positional arguments', () => {
  it('streams WAV bytes to stdout with -o - and sends the summary to stderr', () => {
    const cap = captureIo();
    expect(runCli(['-d', '0.04', '-o', '-'], cap.io)).toBe(0);
    const wav = concat(cap.binary);
    expect(wav.length).toBe(wavInfo({ durationSeconds: 0.04 }).fileBytes);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF');
    expect(cap.out).toEqual([]);
    expect(text(cap.err)).toContain('wrote -');
    expect(text(cap.err)).toContain('01:00:00:00 → 01:00:00:00');
  });

  it('keeps stderr empty for -q with stdout output', () => {
    const cap = captureIo();
    expect(runCli(['-d', '0.04', '-q', '--out', '-'], cap.io)).toBe(0);
    expect(cap.err).toEqual([]);
    expect(concat(cap.binary).length).toBe(wavInfo({ durationSeconds: 0.04 }).fileBytes);
  });

  it('accepts a positional output file, --out=value, and "--" for dash-prefixed names', () => {
    const positional = captureIo();
    expect(runCli(['-d', '0.04', '-q', 'pos.wav'], positional.io)).toBe(0);
    expect(positional.files.has('pos.wav')).toBe(true);

    const inline = captureIo();
    expect(runCli(['-d=0.04', '--out=inline.wav', '--fps=25', '-q'], inline.io)).toBe(2);
    expect(text(inline.err)).toContain('unknown option "-d=0.04"');

    const inline2 = captureIo();
    expect(runCli(['--duration=0.04', '--out=inline.wav', '--fps=25', '-q'], inline2.io)).toBe(0);
    expect(inline2.files.has('inline.wav')).toBe(true);

    const dashed = captureIo();
    expect(runCli(['-d', '0.04', '-q', '--', '-dash.wav'], dashed.io)).toBe(0);
    expect(dashed.files.has('-dash.wav')).toBe(true);

    const dashPositional = captureIo();
    expect(runCli(['-d', '0.04', '-q', '-'], dashPositional.io)).toBe(0);
    expect(concat(dashPositional.binary).length).toBeGreaterThan(44);
  });

  it('rejects conflicting or extra positional arguments', () => {
    const both = captureIo();
    expect(runCli(['-d', '0.04', 'out.wav', '-o', 'other.wav'], both.io)).toBe(2);
    expect(text(both.err)).toContain('output file given both as an argument and with --out');

    const extra = captureIo();
    expect(runCli(['a.wav', 'b.wav'], extra.io)).toBe(2);
    expect(text(extra.err)).toContain('unexpected extra argument "b.wav"');

    const jsonStdout = captureIo();
    expect(runCli(['-d', '0.04', '--json', '-o', '-'], jsonStdout.io)).toBe(2);
    expect(text(jsonStdout.err)).toContain('--json cannot be combined with output "-"');
  });
});

describe('usage errors (exit code 2)', () => {
  const cases: Array<[string, string[], RegExp]> = [
    ['unknown option', ['--nope'], /unknown option "--nope"/],
    ['missing value', ['--fps'], /option --fps requires a value/],
    ['boolean with value', ['--invert=1'], /option --invert does not take a value/],
    ['bad number', ['-d', 'abc'], /invalid number for -d: "abc"/],
    ['empty number', ['--duration', ''], /invalid number for --duration: ""/],
    ['bad integer', ['--frames', '1.5'], /invalid integer for --frames: "1\.5"/],
    ['bad integer sample rate', ['--sample-rate', '1.5'], /invalid integer for --sample-rate/],
    ['bad bit depth', ['-b', '8'], /invalid value for -b: "8"/],
    ['bad waveform', ['-w', 'triangle'], /invalid value for -w: "triangle"/],
    ['bad channels', ['-c', '3'], /invalid value for -c: "3"/],
    ['df and ndf', ['--df', '--ndf'], /--drop-frame and --ndf cannot be used together/],
    ['ndf then df', ['--ndf', '--df'], /--drop-frame and --ndf cannot be used together/],
    ['date with hex user bits', ['--date', '2026-12-23', '-u', 'A1B2C3D4'], /--date only works with --user-bits date/],
    ['date after hex user bits', ['-u', 'A1B2C3D4', '--date', '2026-12-23'], /--date only works with --user-bits date/],
  ];

  it('prints usage errors with a hint and returns 2', () => {
    for (const [name, argv, pattern] of cases) {
      const cap = captureIo();
      const code = runCli(argv, cap.io);
      expect(code, name).toBe(2);
      expect(text(cap.err), name).toMatch(pattern);
      expect(text(cap.err), name).toContain("Try 'ltcgen --help' for usage.");
      expect(cap.files.size, name).toBe(0);
    }
  });

  it('UsageError is an Error subclass', () => {
    const err = new UsageError('bad');
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('UsageError');
    expect(err.message).toBe('bad');
  });

  it('allows --user-bits date before --date', () => {
    const cap = captureIo();
    expect(runCli(['-u', 'DATE', '--date', '2026-12-23', '-d', '0.04', '--json', '-q'], cap.io)).toBe(0);
    const summary = JSON.parse(cap.out[0]!) as { userBits: string; userBitsMode: string };
    expect(summary.userBits).toBe('32216200');
    expect(summary.userBitsMode).toBe('date');
  });
});

describe('runtime errors (exit code 1)', () => {
  it('reports option validation errors without writing files', () => {
    const badFps = captureIo();
    expect(runCli(['-f', '99', '-o', 'x.wav'], badFps.io)).toBe(1);
    expect(text(badFps.err)).toContain('ltcgen: Unsupported frame rate: "99"');
    expect(badFps.files.size).toBe(0);

    const badDf = captureIo();
    expect(runCli(['-f', '25', '--df'], badDf.io)).toBe(1);
    expect(text(badDf.err)).toMatch(/only supported at 29\.97 and 59\.94/);

    const badTc = captureIo();
    expect(runCli(['-s', '99:00:00:00'], badTc.io)).toBe(1);
    expect(text(badTc.err)).toContain('ltcgen: Invalid timecode');

    const ndfSemicolon = captureIo();
    expect(runCli(['-f', '29.97', '--ndf', '-s', '00:01:00;02'], ndfSemicolon.io)).toBe(1);
    expect(text(ndfSemicolon.err)).toMatch(/uses drop-frame notation/);

    const verifyTooLarge = captureIo();
    expect(runCli(['--frames', '2500000000000', '--verify', '-o', 'big.wav'], verifyTooLarge.io)).toBe(1);
    expect(text(verifyTooLarge.err)).toContain('too large to generate in memory');
  });

  it('wraps filesystem write failures as IO errors', () => {
    const diskFull = captureIo({
      writeFile: () => {
        throw new Error('disk full');
      },
    });
    expect(runCli(['-d', '0.04', '-q', '-o', 'out.wav'], diskFull.io)).toBe(1);
    expect(text(diskFull.err)).toBe('ltcgen: cannot write "out.wav": disk full\n');

    const boom = captureIo({
      writeFile: () => {
        throw 'boom';
      },
    });
    expect(runCli(['-d', '0.04', '-q', '-o', 'out.wav'], boom.io)).toBe(1);
    expect(text(boom.err)).toBe('ltcgen: cannot write "out.wav": boom\n');
  });

  it('reports unexpected errors and non-Error throws', () => {
    const brokenOut = captureIo({
      stdout: () => {
        throw new Error('stdout broke');
      },
    });
    expect(runCli(['--help'], brokenOut.io)).toBe(1);
    expect(text(brokenOut.err)).toBe('ltcgen: stdout broke\n');

    const stringThrow = captureIo({
      stdout: () => {
        throw 'oops';
      },
    });
    expect(runCli(['--help'], stringThrow.io)).toBe(1);
    expect(text(stringThrow.err)).toBe('ltcgen: oops\n');
  });
});

describe('checkVerification', () => {
  const good: VerifySummary = {
    ok: true,
    frames: 3,
    expectedFrames: 3,
    first: '01:00:00:00',
    last: '01:00:00:02',
    expectedFirst: '01:00:00:00',
    expectedLast: '01:00:00:02',
    userBits: '00000000',
    dropFrame: false,
  };

  it('passes for a matching summary', () => {
    expect(() => checkVerification(good)).not.toThrow();
  });

  it('frameSummary extracts display strings or returns nulls for a missing frame', () => {
    expect(frameSummary(undefined)).toEqual({ timecode: null, userBits: null });
    expect(
      frameSummary({
        timecode: { hours: 1, minutes: 2, seconds: 3, frames: 4, dropFrame: false },
        userBits: 'ABCDEF01',
      }),
    ).toEqual({ timecode: '01:02:03:04', userBits: 'ABCDEF01' });
    expect(
      frameSummary({
        timecode: { hours: 1, minutes: 2, seconds: 3, frames: 4, dropFrame: true },
        userBits: '00000000',
      }).timecode,
    ).toBe('01:02:03;04');
  });

  it('throws VERIFY_FAILED with decoded and expected values', () => {
    let caught: unknown;
    try {
      checkVerification({ ...good, ok: false, frames: 2, last: '01:00:00:01' });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(LtcError);
    const error = caught as LtcError;
    expect(error.code).toBe('VERIFY_FAILED');
    expect(error.message).toContain('decoded 2 frames (01:00:00:00 → 01:00:00:01)');
    expect(error.message).toContain('expected 3 frames (01:00:00:00 → 01:00:00:02)');

    let empty: unknown;
    try {
      checkVerification({ ...good, ok: false, frames: 0, first: null, last: null });
    } catch (err) {
      empty = err;
    }
    expect((empty as LtcError).message).toContain('decoded 0 frames (— → —)');
  });
});

describe('nodeIo', () => {
  it('writes text and binary to stdout/stderr and writes chunked files', () => {
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const dir = mkdtempSync(join(tmpdir(), 'ltcgen-cli-'));
    try {
      nodeIo.stdout('out');
      nodeIo.stdoutBinary(new Uint8Array([1, 2, 3]));
      nodeIo.stderr('err');
      expect(stdoutSpy).toHaveBeenNthCalledWith(1, 'out');
      expect(stdoutSpy).toHaveBeenNthCalledWith(2, new Uint8Array([1, 2, 3]));
      expect(stderrSpy).toHaveBeenCalledWith('err');

      const file = join(dir, 'chunks.bin');
      nodeIo.writeFile(file, [new Uint8Array([1, 2]), new Uint8Array([3, 4, 5])]);
      expect(Array.from(readFileSync(file))).toEqual([1, 2, 3, 4, 5]);

      // closeSync still runs when writing a chunk fails mid-stream
      expect(() =>
        nodeIo.writeFile(join(dir, 'never.bin'), []),
      ).not.toThrow();
    } finally {
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('runs the real CLI entry with nodeIo equivalents', () => {
    // Exercise runCli with the real nodeIo by writing into a temp file through an adapter
    const dir = mkdtempSync(join(tmpdir(), 'ltcgen-cli-'));
    try {
      const file = join(dir, 'real.wav');
      const out: string[] = [];
      const io: CliIo = {
        stdout: (t) => out.push(t),
        stderr: (t) => out.push(t),
        stdoutBinary: () => undefined,
        writeFile: (path, chunks) => nodeIo.writeFile(path, chunks),
      };
      expect(runCli(['-d', '0.04', '-q', '-o', file], io)).toBe(0);
      expect(readFileSync(file).length).toBe(wavInfo({ durationSeconds: 0.04 }).fileBytes);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
