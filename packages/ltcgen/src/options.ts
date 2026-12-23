import { LtcError } from './errors.js';
import {
  dateToUserBits,
  parseUserBitsHex,
  userBitsToHex,
  type BinaryGroupFlags,
} from './frame.js';
import {
  assertDropFrameAllowed,
  framesForDuration,
  framesToTimecode,
  isPairedRate,
  parseTimecode,
  resolveFrameRate,
  timecodeToFrames,
  type FrameRate,
  type FpsInput,
  type Timecode,
} from './timecode.js';

export type Waveform = 'square' | 'sine' | 'rounded';
export type BitDepth = 16 | 24 | 32 | '32f';

/** All user-facing settings. Every field is optional; see {@link DEFAULT_OPTIONS}. */
export interface LtcOptions {
  /** Frame rate: built-in id (`"23.976"` … `"60"`), number, or exact rational (`"30000/1001"`, `{ num, den }`). Default `"25"`. */
  fps?: FpsInput;
  /** Drop-frame numbering. Legal only at 29.97 and 59.94 fps. A `;` in the start/end timecode also enables it. */
  dropFrame?: boolean;
  /** Start timecode `HH:MM:SS:FF` (or `HH:MM:SS;FF`). Default `"01:00:00:00"`. */
  start?: string;
  /** Duration in real seconds. Default `10` when no other duration option is given. */
  durationSeconds?: number;
  /** Duration in frames (whole number >= 1). Exclusive with `durationSeconds` and `end`. */
  durationFrames?: number;
  /** End timecode (exclusive), same 24h day as `start`. Exclusive with the duration options. */
  end?: string;
  /** Audio sample rate in Hz (integer 8000-384000). Default `48000`. */
  sampleRate?: number;
  /** WAV bit depth: 16/24/32-bit PCM or `"32f"` (32-bit float). Default `16`. */
  bitDepth?: BitDepth;
  /** 1 = mono, 2 = dual-mono stereo. Default `1`. */
  channels?: 1 | 2;
  /** Peak signal level in dBFS. Default `-6`. */
  levelDb?: number;
  /** Waveform shape. Default `"square"`. */
  waveform?: Waveform;
  /** 10-90% style transition time for the `"rounded"` waveform, in milliseconds. Default `0.05`. */
  riseTimeMs?: number;
  /** DC offset added to the signal, as a fraction of full scale (-0.25 to 0.25). Default `0`. */
  dcOffset?: number;
  /** Invert signal polarity. Default `false`. */
  invert?: boolean;
  /** Leading silence in seconds. Default `0`. */
  leadInSeconds?: number;
  /** Trailing silence in seconds. Default `0`. */
  tailSeconds?: number;
  /** Fade the LTC signal edges over this many milliseconds. Default `0` (no fade). */
  fadeMs?: number;
  /** 8 hex digits for the user bits (first digit = field 1), or `"date"` to encode a date. Default `"00000000"`. */
  userBits?: string;
  /** Date used when `userBits` is `"date"` (defaults to now, UTC). `YYYY-MM-DD` strings are parsed as UTC. */
  userBitsDate?: string | Date;
  /** Set the colour-frame flag (bit 11). Default `false`. */
  colorFrame?: boolean;
}

/** Fully validated, derived settings used internally by the encoder and WAV writer. */
export interface ResolvedOptions {
  rate: FrameRate;
  dropFrame: boolean;
  startFrame: number;
  startTimecode: Timecode;
  frames: number;
  /** Absolute frame index one past the last frame. */
  endFrameExclusive: number;
  lastTimecode: Timecode;
  sampleRate: number;
  bitDepth: BitDepth;
  channels: 1 | 2;
  levelDb: number;
  amplitude: number;
  waveform: Waveform;
  riseTimeMs: number;
  /** Rise time in samples when `waveform === "rounded"`, otherwise 0. */
  riseSamples: number;
  dcOffset: number;
  invert: boolean;
  leadInSeconds: number;
  tailSeconds: number;
  fadeMs: number;
  leadSamples: number;
  ltcSamples: number;
  tailSamples: number;
  totalSamples: number;
  fadeSamples: number;
  userBits: string;
  userBitsMode: 'hex' | 'date';
  userBitsDate: Date | null;
  colorFrame: boolean;
  bgf: BinaryGroupFlags;
  paired: boolean;
}

/** Default values for every user-facing option. */
export const DEFAULT_OPTIONS = Object.freeze({
  fps: '25' as FpsInput,
  dropFrame: false,
  start: '01:00:00:00',
  durationSeconds: 10,
  sampleRate: 48000,
  bitDepth: 16 as BitDepth,
  channels: 1 as 1 | 2,
  levelDb: -6,
  waveform: 'square' as Waveform,
  riseTimeMs: 0.05,
  dcOffset: 0,
  invert: false,
  leadInSeconds: 0,
  tailSeconds: 0,
  fadeMs: 0,
  userBits: '00000000',
  colorFrame: false,
});

const MIN_SAMPLE_RATE = 8000;
const MAX_SAMPLE_RATE = 384000;
const WAVEFORMS: readonly Waveform[] = ['square', 'sine', 'rounded'];
const BIT_DEPTHS: readonly BitDepth[] = [16, 24, 32, '32f'];

function invalid(message: string): never {
  throw new LtcError('INVALID_OPTION', message);
}

function requireFinite(name: string, value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    invalid(`${name} must be a finite number (got ${String(value)}).`);
  }
  return value;
}

function requireNonNegative(name: string, value: unknown): number {
  const n = requireFinite(name, value);
  if (n < 0) invalid(`${name} must be zero or greater (got ${n}).`);
  return n;
}

function parseDate(value: string | Date | undefined): Date {
  if (value === undefined) return new Date();
  let date: Date;
  if (value instanceof Date) {
    date = new Date(value.getTime());
  } else if (typeof value === 'string') {
    const text = value.trim();
    date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00.000Z`) : new Date(text);
  } else {
    invalid('userBitsDate must be a Date, a date string, or omitted.');
  }
  if (Number.isNaN(date.getTime())) {
    invalid(`Invalid userBitsDate: ${String(value)}. Expected a valid date such as "2026-12-23".`);
  }
  return date;
}

/**
 * Total sample index of a half-bit cell boundary.
 * Cell k occurs at `k * sampleRate * rate.den / (160 * rate.num)` samples, rounded
 * to the nearest sample (half up). Computed with BigInt so long durations stay exact.
 */
export function boundarySample(cell: number, sampleRate: number, rate: FrameRate): number {
  if (!Number.isInteger(cell) || cell < 0) {
    invalid(`Cell index must be a non-negative integer (got ${cell}).`);
  }
  const numerator = BigInt(sampleRate) * BigInt(rate.den);
  const denominator = 160n * BigInt(rate.num);
  const k = BigInt(cell);
  return Number((k * numerator + denominator / 2n) / denominator);
}

/** Validate user options and derive everything the encoder and WAV writer need. */
export function resolveOptions(input: LtcOptions = {}): ResolvedOptions {
  if (input === null || typeof input !== 'object') {
    invalid('Options must be an object.');
  }
  const rate = resolveFrameRate(input.fps ?? DEFAULT_OPTIONS.fps);

  // --- Timecode -----------------------------------------------------------
  const startText = input.start ?? DEFAULT_OPTIONS.start;
  if (typeof startText !== 'string') invalid('start must be a timecode string such as "01:00:00:00".');
  const parsedStart = parseTimecode(startText, rate);
  if (parsedStart.dropFrame && !rate.dropFrameAllowed) {
    throw new LtcError(
      'DF_NOT_SUPPORTED',
      `Drop-frame timecode is only supported at 29.97 and 59.94 fps (got ${rate.label} fps).`,
    );
  }
  if (input.dropFrame === false && parsedStart.dropFrame) {
    throw new LtcError(
      'DF_NOT_SUPPORTED',
      `start timecode "${startText}" uses drop-frame notation (";") but dropFrame is false.`,
    );
  }
  const dropFrame = Boolean(input.dropFrame) || parsedStart.dropFrame;
  assertDropFrameAllowed(rate, dropFrame);
  const startTimecode: Timecode = { ...parsedStart, dropFrame };
  const startFrame = timecodeToFrames(startTimecode, rate);

  const durationModes = [input.durationSeconds, input.durationFrames, input.end].filter(
    (value) => value !== undefined,
  ).length;
  if (durationModes > 1) {
    invalid('Specify only one of durationSeconds, durationFrames, or end.');
  }

  let frames: number;
  let endFrameExclusive: number;
  if (input.end !== undefined) {
    if (typeof input.end !== 'string') invalid('end must be a timecode string such as "01:00:10:00".');
    const parsedEnd = parseTimecode(input.end, rate);
    if (parsedEnd.dropFrame && !dropFrame) {
      throw new LtcError(
        'DF_NOT_SUPPORTED',
        'end uses drop-frame notation (";") but the stream is non-drop-frame. Enable dropFrame or use ":" in the end timecode.',
      );
    }
    const endFrame = timecodeToFrames({ ...parsedEnd, dropFrame }, rate);
    frames = endFrame - startFrame;
    if (frames <= 0) {
      invalid(
        `end timecode ${input.end} must be after start timecode ${startText} within the same 24-hour day. Use durationSeconds or durationFrames for durations that cross midnight.`,
      );
    }
    endFrameExclusive = startFrame + frames;
  } else if (input.durationFrames !== undefined) {
    if (
      typeof input.durationFrames !== 'number' ||
      !Number.isInteger(input.durationFrames) ||
      input.durationFrames < 1
    ) {
      invalid(`durationFrames must be a whole number of frames >= 1 (got ${String(input.durationFrames)}).`);
    }
    frames = input.durationFrames;
    endFrameExclusive = startFrame + frames;
  } else {
    const seconds = input.durationSeconds ?? DEFAULT_OPTIONS.durationSeconds;
    frames = framesForDuration(
      typeof seconds === 'number' ? seconds : Number.NaN,
      rate,
    );
    endFrameExclusive = startFrame + frames;
  }
  const lastTimecode = framesToTimecode(startFrame + frames - 1, rate, dropFrame);

  // --- Audio format -------------------------------------------------------
  const sampleRate = input.sampleRate ?? DEFAULT_OPTIONS.sampleRate;
  if (
    typeof sampleRate !== 'number' ||
    !Number.isInteger(sampleRate) ||
    sampleRate < MIN_SAMPLE_RATE ||
    sampleRate > MAX_SAMPLE_RATE
  ) {
    invalid(
      `sampleRate must be an integer between ${MIN_SAMPLE_RATE} and ${MAX_SAMPLE_RATE} Hz (got ${String(sampleRate)}).`,
    );
  }
  const minSampleRate = Math.ceil((320 * rate.num) / rate.den);
  if (sampleRate < minSampleRate) {
    invalid(
      `sampleRate ${sampleRate} Hz is too low for ${rate.label} fps: LTC needs at least 2 samples per half-bit cell, so use ${minSampleRate} Hz or higher.`,
    );
  }

  const bitDepth = input.bitDepth ?? DEFAULT_OPTIONS.bitDepth;
  if (!BIT_DEPTHS.includes(bitDepth)) {
    invalid(`bitDepth must be one of 16, 24, 32, or "32f" (got ${String(bitDepth)}).`);
  }
  const channels = input.channels ?? DEFAULT_OPTIONS.channels;
  if (channels !== 1 && channels !== 2) {
    invalid(`channels must be 1 (mono) or 2 (dual-mono stereo) (got ${String(channels)}).`);
  }

  // --- Signal -------------------------------------------------------------
  const levelDb = input.levelDb ?? DEFAULT_OPTIONS.levelDb;
  const level = requireFinite('levelDb', levelDb);
  if (level < -60 || level > 0) invalid(`levelDb must be between -60 and 0 dBFS (got ${level}).`);
  const amplitude = 10 ** (level / 20);

  const dcOffset = input.dcOffset ?? DEFAULT_OPTIONS.dcOffset;
  const dc = requireFinite('dcOffset', dcOffset);
  if (dc < -0.25 || dc > 0.25) {
    invalid(`dcOffset must be between -0.25 and 0.25 of full scale (got ${dc}).`);
  }
  if (amplitude + Math.abs(dc) > 1 + 1e-9) {
    invalid(
      `levelDb ${level} plus dcOffset ${dc} exceeds full scale. Lower levelDb to at most ${(20 * Math.log10(1 - Math.abs(dc))).toFixed(2)} dBFS.`,
    );
  }

  const waveform = input.waveform ?? DEFAULT_OPTIONS.waveform;
  if (!WAVEFORMS.includes(waveform)) {
    invalid(`waveform must be one of ${WAVEFORMS.join(', ')} (got ${String(waveform)}).`);
  }
  const riseTimeMs = input.riseTimeMs ?? DEFAULT_OPTIONS.riseTimeMs;
  const rise = requireFinite('riseTimeMs', riseTimeMs);
  let riseSamples = 0;
  if (waveform === 'rounded') {
    if (rise <= 0) invalid(`riseTimeMs must be greater than 0 for the rounded waveform (got ${rise}).`);
    const cellMs = (1000 * rate.den) / (160 * rate.num);
    const maxRise = cellMs / 2;
    if (rise > maxRise) {
      invalid(
        `riseTimeMs ${rise} is too long for ${rate.label} fps: the rounded waveform allows at most ${maxRise.toFixed(4)} ms (half a half-bit cell).`,
      );
    }
    riseSamples = (rise * sampleRate) / 1000;
  }

  const invert = Boolean(input.invert);
  const colorFrame = Boolean(input.colorFrame);

  // --- Padding, fades, size ----------------------------------------------
  const leadInSeconds = requireNonNegative(
    'leadInSeconds',
    input.leadInSeconds ?? DEFAULT_OPTIONS.leadInSeconds,
  );
  const tailSeconds = requireNonNegative('tailSeconds', input.tailSeconds ?? DEFAULT_OPTIONS.tailSeconds);
  const fadeMs = requireNonNegative('fadeMs', input.fadeMs ?? DEFAULT_OPTIONS.fadeMs);

  const leadSamples = Math.round(leadInSeconds * sampleRate);
  const tailSamples = Math.round(tailSeconds * sampleRate);
  // One extra half-bit cell at the end carries the terminating transition so
  // decoders can close the final frame (cells 0..160*frames inclusive).
  const ltcSamples = boundarySample(160 * frames + 1, sampleRate, rate);
  if (!Number.isSafeInteger(ltcSamples) || !Number.isSafeInteger(leadSamples + tailSamples)) {
    invalid('Requested duration is too long to represent as a sample count.');
  }
  const totalSamples = leadSamples + ltcSamples + tailSamples;
  if (!Number.isSafeInteger(totalSamples)) {
    invalid('Requested duration is too long to represent as a sample count.');
  }
  const fadeSamples = Math.round((fadeMs * sampleRate) / 1000);
  if (2 * fadeSamples > ltcSamples) {
    invalid(
      `fadeMs ${fadeMs} is too long: the fade in plus fade out must fit within the LTC signal (${(ltcSamples / sampleRate).toFixed(3)} s).`,
    );
  }

  // --- User bits ----------------------------------------------------------
  const rawUserBits = input.userBits ?? DEFAULT_OPTIONS.userBits;
  if (typeof rawUserBits !== 'string') invalid('userBits must be 8 hex digits or "date".');
  let userBits: string;
  let userBitsMode: 'hex' | 'date';
  let userBitsDate: Date | null = null;
  let bgf: BinaryGroupFlags;
  if (rawUserBits.trim().toLowerCase() === 'date') {
    userBitsDate = parseDate(input.userBitsDate);
    userBits = dateToUserBits(userBitsDate);
    userBitsMode = 'date';
    bgf = { bgf0: false, bgf1: false, bgf2: true };
  } else {
    if (input.userBitsDate !== undefined) {
      invalid('userBitsDate is only used when userBits is "date".');
    }
    userBits = userBitsToHex(parseUserBitsHex(rawUserBits));
    userBitsMode = 'hex';
    bgf = { bgf0: false, bgf1: false, bgf2: false };
  }

  return {
    rate,
    dropFrame,
    startFrame,
    startTimecode,
    frames,
    endFrameExclusive,
    lastTimecode,
    sampleRate,
    bitDepth,
    channels,
    levelDb: level,
    amplitude,
    waveform,
    riseTimeMs: waveform === 'rounded' ? rise : 0,
    riseSamples,
    dcOffset: dc,
    invert,
    leadInSeconds,
    tailSeconds,
    fadeMs,
    leadSamples,
    ltcSamples,
    tailSamples,
    totalSamples,
    fadeSamples,
    userBits,
    userBitsMode,
    userBitsDate,
    colorFrame,
    bgf,
    paired: isPairedRate(rate),
  };
}
