import { closeSync, openSync, readFileSync, writeSync } from 'node:fs';
import { decodeLtc } from './decode.js';
import { generateLtc } from './encode.js';
import { LtcError } from './errors.js';
import {
  DEFAULT_OPTIONS,
  resolveOptions,
  type BitDepth,
  type LtcOptions,
  type ResolvedOptions,
  type Waveform,
} from './options.js';
import { formatTimecodeValue, type FrameRate, type Timecode } from './timecode.js';
import { createWavStream } from './wav.js';

/** I/O abstraction so the CLI can be tested without spawning a process. */
export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
  stdoutBinary(chunk: Uint8Array): void;
  writeFile(path: string, chunks: Iterable<Uint8Array>): void;
}

/** Default I/O backed by the Node.js process and filesystem. */
export const nodeIo: CliIo = {
  stdout: (text) => {
    process.stdout.write(text);
  },
  stderr: (text) => {
    process.stderr.write(text);
  },
  stdoutBinary: (chunk) => {
    process.stdout.write(chunk);
  },
  writeFile: (path, chunks) => {
    const fd = openSync(path, 'w');
    try {
      for (const chunk of chunks) writeSync(fd, chunk);
    } finally {
      closeSync(fd);
    }
  },
};

/** Thrown for malformed command-line usage (exit code 2). */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

interface ParsedArgs {
  options: LtcOptions;
  out: string | undefined;
  verify: boolean;
  json: boolean;
  quiet: boolean;
  help: boolean;
  version: boolean;
}

const BOOLEAN_FLAGS = new Set(['--verify', '--json', '--quiet', '-q', '--help', '-h', '--version', '-V', '--invert', '--color-frame', '--drop-frame', '--df', '--ndf']);

const VALUE_FLAGS = new Set([
  '-f', '--fps', '-s', '--start', '-d', '--duration', '--frames', '--end',
  '-r', '--sample-rate', '-b', '--bit-depth', '-c', '--channels', '-l', '--level',
  '-w', '--waveform', '--rise-time', '--dc-offset', '--lead-in', '--tail', '--fade',
  '-u', '--user-bits', '--date', '-o', '--out',
]);

function numberValue(flag: string, text: string): number {
  const value = text.trim() === '' ? Number.NaN : Number(text);
  if (!Number.isFinite(value)) throw new UsageError(`invalid number for ${flag}: "${text}"`);
  return value;
}

function integerValue(flag: string, text: string): number {
  const value = numberValue(flag, text);
  if (!Number.isInteger(value)) throw new UsageError(`invalid integer for ${flag}: "${text}"`);
  return value;
}

function parseBitDepth(flag: string, text: string): BitDepth {
  if (text === '16') return 16;
  if (text === '24') return 24;
  if (text === '32') return 32;
  if (text === '32f') return '32f';
  throw new UsageError(`invalid value for ${flag}: "${text}" (expected 16, 24, 32, or 32f)`);
}

function parseWaveform(flag: string, text: string): Waveform {
  if (text === 'square' || text === 'sine' || text === 'rounded') return text;
  throw new UsageError(`invalid value for ${flag}: "${text}" (expected square, sine, or rounded)`);
}

function parseChannels(flag: string, text: string): 1 | 2 {
  if (text === '1') return 1;
  if (text === '2') return 2;
  throw new UsageError(`invalid value for ${flag}: "${text}" (expected 1 or 2)`);
}

function parseArgs(argv: string[]): ParsedArgs {
  const options: LtcOptions = {};
  const positionals: string[] = [];
  let out: string | undefined;
  let verify = false;
  let json = false;
  let quiet = false;
  let help = false;
  let version = false;
  let dropFrame: boolean | undefined;
  let dfFlag = false;
  let ndfFlag = false;
  let dateValue: string | undefined;

  let i = 0;
  while (i < argv.length) {
    const raw = argv[i]!;
    i++;
    if (raw === '--') {
      positionals.push(...argv.slice(i));
      break;
    }
    if (!raw.startsWith('-') || raw === '-') {
      positionals.push(raw);
      continue;
    }

    let flag = raw;
    let inlineValue: string | undefined;
    if (raw.startsWith('--')) {
      const eq = raw.indexOf('=');
      if (eq !== -1) {
        flag = raw.slice(0, eq);
        inlineValue = raw.slice(eq + 1);
      }
    }

    if (BOOLEAN_FLAGS.has(flag)) {
      if (inlineValue !== undefined) throw new UsageError(`option ${flag} does not take a value`);
      switch (flag) {
        case '--verify': verify = true; break;
        case '--json': json = true; break;
        case '--quiet': case '-q': quiet = true; break;
        case '--help': case '-h': help = true; break;
        case '--version': case '-V': version = true; break;
        case '--invert': options.invert = true; break;
        case '--color-frame': options.colorFrame = true; break;
        case '--drop-frame': case '--df': dfFlag = true; dropFrame = true; break;
        case '--ndf': ndfFlag = true; dropFrame = false; break;
      }
      continue;
    }

    if (!VALUE_FLAGS.has(flag)) {
      throw new UsageError(`unknown option "${flag}"`);
    }

    let value: string;
    if (inlineValue !== undefined) {
      value = inlineValue;
    } else {
      const next = argv[i];
      if (next === undefined) throw new UsageError(`option ${flag} requires a value`);
      value = next;
      i++;
    }

    switch (flag) {
      case '-f': case '--fps': options.fps = value; break;
      case '-s': case '--start': options.start = value; break;
      case '-d': case '--duration': options.durationSeconds = numberValue(flag, value); break;
      case '--frames': options.durationFrames = integerValue(flag, value); break;
      case '--end': options.end = value; break;
      case '-r': case '--sample-rate': options.sampleRate = integerValue(flag, value); break;
      case '-b': case '--bit-depth': options.bitDepth = parseBitDepth(flag, value); break;
      case '-c': case '--channels': options.channels = parseChannels(flag, value); break;
      case '-l': case '--level': options.levelDb = numberValue(flag, value); break;
      case '-w': case '--waveform': options.waveform = parseWaveform(flag, value); break;
      case '--rise-time': options.riseTimeMs = numberValue(flag, value); break;
      case '--dc-offset': options.dcOffset = numberValue(flag, value); break;
      case '--lead-in': options.leadInSeconds = numberValue(flag, value); break;
      case '--tail': options.tailSeconds = numberValue(flag, value); break;
      case '--fade': options.fadeMs = numberValue(flag, value); break;
      case '-u': case '--user-bits': options.userBits = value; break;
      case '--date': dateValue = value; break;
      case '-o': case '--out': out = value; break;
    }
  }

  if (positionals.length > 1) {
    throw new UsageError(`unexpected extra argument "${positionals[1]}"`);
  }
  if (positionals.length === 1) {
    if (out !== undefined) throw new UsageError('output file given both as an argument and with --out');
    out = positionals[0];
  }
  if (dfFlag && ndfFlag) {
    throw new UsageError('--drop-frame and --ndf cannot be used together');
  }
  if (dropFrame !== undefined) options.dropFrame = dropFrame;

  if (dateValue !== undefined) {
    if (options.userBits !== undefined && options.userBits.trim().toLowerCase() !== 'date') {
      throw new UsageError('--date only works with --user-bits date');
    }
    options.userBits = 'date';
    options.userBitsDate = dateValue;
  }

  return { options, out, verify, json, quiet, help, version };
}

function rateLabel(rate: FrameRate): string {
  return rate.id ?? `${rate.num}/${rate.den}`;
}

function defaultFilename(resolved: ResolvedOptions): string {
  const rate = rateLabel(resolved.rate).replace('/', '-');
  const start = formatTimecodeValue(resolved.startTimecode).replace(/[:;]/g, '');
  return `ltc_${rate}fps_${start}.wav`;
}

function groupDigits(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Read the package version from a package.json URL (defaults to this package's own file). */
export function packageVersion(url: URL = new URL('../package.json', import.meta.url)): string {
  try {
    const raw = readFileSync(url, 'utf8');
    const parsed = JSON.parse(raw) as { version?: unknown };
    return typeof parsed.version === 'string' ? parsed.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export function helpText(): string {
  return `ltcgen ${packageVersion()} — generate SMPTE Linear Timecode (LTC) WAV files

Usage: ltcgen [options] [output.wav]
       ltcgen [options] -o - > output.wav

Timecode:
  -f, --fps <rate>          Frame rate: 23.976, 24, 25, 29.97, 30, 47.952, 48,
                            50, 59.94, 60, or a rational like 30000/1001 (default ${DEFAULT_OPTIONS.fps})
      --drop-frame, --df    Use drop-frame numbering (29.97 and 59.94 fps only)
      --ndf                 Force non-drop-frame numbering
  -s, --start <tc>          Start timecode HH:MM:SS:FF or HH:MM:SS;FF (default ${DEFAULT_OPTIONS.start})
  -d, --duration <sec>      Duration in seconds (default ${DEFAULT_OPTIONS.durationSeconds})
      --frames <n>          Duration in whole frames
      --end <tc>            End timecode (exclusive), must be after start on the same day
      --color-frame         Set the colour-frame flag (bit 11)
  -u, --user-bits <value>   8 hex digits (first digit = user bits field 1) or "date" (default ${DEFAULT_OPTIONS.userBits})
      --date <YYYY-MM-DD>   Encode this date into user bits (implies --user-bits date, UTC)

Audio:
  -r, --sample-rate <hz>    Sample rate, 8000-384000 (default ${DEFAULT_OPTIONS.sampleRate})
  -b, --bit-depth <bits>    16, 24, 32 (PCM) or 32f (float) (default ${DEFAULT_OPTIONS.bitDepth})
  -c, --channels <1|2>      1 = mono, 2 = dual-mono stereo (default ${DEFAULT_OPTIONS.channels})
  -l, --level <dbfs>        Peak level, -60 to 0 dBFS (default ${DEFAULT_OPTIONS.levelDb})
  -w, --waveform <shape>    square, sine, or rounded (default ${DEFAULT_OPTIONS.waveform})
      --rise-time <ms>      Transition time for the rounded waveform (default ${DEFAULT_OPTIONS.riseTimeMs})
      --dc-offset <n>       DC offset, -0.25 to 0.25 of full scale (default 0)
      --invert              Invert signal polarity
      --lead-in <sec>       Leading silence in seconds (default 0)
      --tail <sec>          Trailing silence in seconds (default 0)
      --fade <ms>           Fade the LTC signal edges in/out (default 0)

Output:
  -o, --out <file|->        Output WAV file, or "-" for WAV bytes on stdout
                            (default: ltc_<fps>fps_<start>.wav)
      --verify              Decode the generated audio and check the first/last frame
      --json                Print a machine-readable summary to stdout
  -q, --quiet               Suppress the human-readable summary
  -h, --help                Show this help
  -V, --version             Show the version

Examples:
  ltcgen -f 29.97 --df -s 01:00:00:00 -d 10 -b 24 -l -6 -o take1.wav
  ltcgen -f 25 -s 10:00:00:00 --frames 250 --waveform rounded --verify
  ltcgen -f 23.976 --user-bits A1B2C3D4 --date 2026-12-23 --verify -o -
  ltcgen -f 59.94 --df --start 00:59:50;00 --duration 20 --sample-rate 96000
`;
}

/** Result of a `--verify` round trip. */
export interface VerifySummary {
  ok: boolean;
  frames: number;
  expectedFrames: number;
  first: string | null;
  last: string | null;
  expectedFirst: string;
  expectedLast: string;
  userBits: string | null;
  dropFrame: boolean;
}

/** Throw VERIFY_FAILED when a verification summary reports a mismatch. */
export function checkVerification(verify: VerifySummary): void {
  if (verify.ok) return;
  throw new LtcError(
    'VERIFY_FAILED',
    `verification failed: decoded ${verify.frames} frames (${verify.first ?? '—'} → ${verify.last ?? '—'}), expected ${verify.expectedFrames} frames (${verify.expectedFirst} → ${verify.expectedLast})`,
  );
}

interface RunResult {
  resolved: ResolvedOptions;
  output: string;
  bytes: number;
  verify: VerifySummary | null;
}

/** Extract the display strings for a decoded frame, or nulls when none was decoded. */
export function frameSummary(
  frame: { timecode: Timecode; userBits: string } | undefined,
): { timecode: string | null; userBits: string | null } {
  if (!frame) return { timecode: null, userBits: null };
  return { timecode: formatTimecodeValue(frame.timecode), userBits: frame.userBits };
}

function verifyOutput(options: LtcOptions, resolved: ResolvedOptions): VerifySummary {
  const samples = generateLtc(options);
  const decoded = decodeLtc(samples, { sampleRate: resolved.sampleRate, fps: resolved.rate });
  const first = frameSummary(decoded.frames[0]);
  const last = frameSummary(decoded.frames[decoded.frames.length - 1]);
  const firstText = first.timecode;
  const lastText = last.timecode;
  const expectedFirst = formatTimecodeValue(resolved.startTimecode);
  const expectedLast = formatTimecodeValue(resolved.lastTimecode);
  return {
    ok:
      decoded.frames.length === resolved.frames &&
      firstText === expectedFirst &&
      lastText === expectedLast,
    frames: decoded.frames.length,
    expectedFrames: resolved.frames,
    first: firstText,
    last: lastText,
    expectedFirst,
    expectedLast,
    userBits: first.userBits,
    dropFrame: decoded.dropFrame,
  };
}

function formatHumanSummary(result: RunResult): string {
  const { resolved, output, bytes } = result;
  const lines: string[] = [];
  lines.push(`wrote ${output} (${groupDigits(bytes)} bytes)`);
  lines.push(
    `  timecode  ${formatTimecodeValue(resolved.startTimecode)} → ${formatTimecodeValue(resolved.lastTimecode)} · ${groupDigits(resolved.frames)} frames · ${rateLabel(resolved.rate)} fps · ${resolved.dropFrame ? 'DF' : 'NDF'}`,
  );
  const depth = resolved.bitDepth === '32f' ? '32-bit float' : `${resolved.bitDepth}-bit PCM`;
  const channels = resolved.channels === 1 ? 'mono' : 'dual-mono stereo';
  lines.push(
    `  audio     ${resolved.sampleRate} Hz · ${depth} · ${channels} · ${resolved.levelDb} dBFS · ${resolved.waveform}`,
  );
  lines.push(`  duration  ${(resolved.totalSamples / resolved.sampleRate).toFixed(3)} s`);
  lines.push(`  user bits ${resolved.userBits}${resolved.userBitsMode === 'date' ? ' (date)' : ''}`);
  if (resolved.colorFrame) lines.push('  colour frame flag set');
  if (result.verify) {
    const v = result.verify;
    // Reaching this line means checkVerification() already passed, so the
    // verification is OK and both frame timecodes are present.
    lines.push(
      `  verified  OK · ${groupDigits(v.frames)} frames · ${v.first!} → ${v.last!}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

function execute(argv: string[], io: CliIo): number {
  const args = parseArgs(argv);
  if (args.help) {
    io.stdout(helpText());
    return 0;
  }
  if (args.version) {
    io.stdout(`ltcgen ${packageVersion()}\n`);
    return 0;
  }

  const resolved = resolveOptions(args.options);
  const output = args.out ?? defaultFilename(resolved);
  if (args.json && output === '-') {
    throw new UsageError('--json cannot be combined with output "-" (stdout would mix JSON and WAV bytes)');
  }

  const verify = args.verify ? verifyOutput(args.options, resolved) : null;
  if (verify) checkVerification(verify);

  const info = { bytes: 0 };
  const stream = createWavStream(args.options);
  let count = 0;
  const counted: Iterable<Uint8Array> = {
    *[Symbol.iterator]() {
      for (const chunk of stream) {
        count += chunk.length;
        yield chunk;
      }
      info.bytes = count;
    },
  };
  if (output === '-') {
    for (const chunk of counted) io.stdoutBinary(chunk);
  } else {
    try {
      io.writeFile(output, counted);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new LtcError('IO_ERROR', `cannot write "${output}": ${message}`);
    }
  }

  const result: RunResult = { resolved, output, bytes: info.bytes, verify };
  if (args.json) {
    const summary = {
      ok: true,
      output,
      bytes: info.bytes,
      fps: rateLabel(resolved.rate),
      dropFrame: resolved.dropFrame,
      start: formatTimecodeValue(resolved.startTimecode),
      last: formatTimecodeValue(resolved.lastTimecode),
      frames: resolved.frames,
      sampleRate: resolved.sampleRate,
      bitDepth: resolved.bitDepth,
      channels: resolved.channels,
      levelDb: resolved.levelDb,
      waveform: resolved.waveform,
      durationSeconds: resolved.totalSamples / resolved.sampleRate,
      userBits: resolved.userBits,
      userBitsMode: resolved.userBitsMode,
      colorFrame: resolved.colorFrame,
      ...(verify ? { verify } : {}),
    };
    io.stdout(`${JSON.stringify(summary, null, 2)}\n`);
  } else if (!args.quiet) {
    const summary = formatHumanSummary(result);
    if (output === '-') io.stderr(summary);
    else io.stdout(summary);
  }
  return 0;
}

/** Run the CLI with the given argv and I/O; returns the process exit code. */
export function runCli(argv: string[], io: CliIo): number {
  try {
    return execute(argv, io);
  } catch (err) {
    if (err instanceof UsageError) {
      io.stderr(`ltcgen: ${err.message}\nTry 'ltcgen --help' for usage.\n`);
      return 2;
    }
    if (err instanceof LtcError) {
      io.stderr(`ltcgen: ${err.message}\n`);
      return 1;
    }
    const message = err instanceof Error ? err.message : String(err);
    io.stderr(`ltcgen: ${message}\n`);
    return 1;
  }
}
