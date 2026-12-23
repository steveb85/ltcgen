import { LtcError } from './errors.js';

/**
 * Built-in frame rates supported by SMPTE ST 12-1 LTC.
 *
 * Note: LTC (as an audio-band biphase-mark signal) tops out at 60 fps.
 * Rates above 60 fps (72, 96, 100, 120) are handled by SMPTE ST 12-3
 * ancillary data, not by LTC audio, and are therefore not offered here.
 */
export type FrameRateId =
  | '23.976'
  | '24'
  | '25'
  | '29.97'
  | '30'
  | '47.952'
  | '48'
  | '50'
  | '59.94'
  | '60';

export const FRAME_RATE_IDS: readonly FrameRateId[] = [
  '23.976',
  '24',
  '25',
  '29.97',
  '30',
  '47.952',
  '48',
  '50',
  '59.94',
  '60',
];

/** Frame rates commonly used in video/film workflows. */
export const STANDARD_FRAME_RATE_IDS: readonly FrameRateId[] = [
  '23.976',
  '24',
  '25',
  '29.97',
  '30',
  '50',
  '59.94',
  '60',
];

/** Additional ST 12-1 progressive rates. */
export const EXTENDED_FRAME_RATE_IDS: readonly FrameRateId[] = ['47.952', '48'];

/** Frame rates at which drop-frame numbering is defined. */
export const DROP_FRAME_RATE_IDS: readonly FrameRateId[] = ['29.97', '59.94'];

export interface FrameRate {
  /** Canonical id for built-in rates; `null` for custom rational rates. */
  readonly id: FrameRateId | null;
  /** Frame rate numerator (fps = num / den). */
  readonly num: number;
  /** Frame rate denominator. */
  readonly den: number;
  /** Integer frame count per timecode second (used for BCD counting). */
  readonly nominal: number;
  /** True when drop-frame numbering is defined for this rate (29.97 and 59.94). */
  readonly dropFrameAllowed: boolean;
  /** Human-readable label (`"29.97"` or `"30000/1001"` for custom rates). */
  readonly label: string;
}

/** Accepted frame rate inputs: built-in id, numeric rate, exact rational or object. */
export type FpsInput = FrameRateId | number | string | { num: number; den: number };

function makeBuiltin(
  id: FrameRateId,
  num: number,
  den: number,
  nominal: number,
  dropFrameAllowed: boolean,
): FrameRate {
  return Object.freeze({ id, num, den, nominal, dropFrameAllowed, label: id });
}

const BUILTIN_RATES: readonly FrameRate[] = [
  makeBuiltin('23.976', 24000, 1001, 24, false),
  makeBuiltin('24', 24, 1, 24, false),
  makeBuiltin('25', 25, 1, 25, false),
  makeBuiltin('29.97', 30000, 1001, 30, true),
  makeBuiltin('30', 30, 1, 30, false),
  makeBuiltin('47.952', 48000, 1001, 48, false),
  makeBuiltin('48', 48, 1, 48, false),
  makeBuiltin('50', 50, 1, 50, false),
  makeBuiltin('59.94', 60000, 1001, 60, true),
  makeBuiltin('60', 60, 1, 60, false),
];

/** All built-in frame rates. */
export const FRAME_RATES: readonly FrameRate[] = BUILTIN_RATES;

const MAX_LTC_FPS = 60;

function makeCustomRate(rawNum: number, rawDen: number): FrameRate {
  if (!Number.isInteger(rawNum) || !Number.isInteger(rawDen) || rawNum <= 0 || rawDen <= 0) {
    throw new LtcError(
      'INVALID_OPTION',
      `Invalid frame rate ${rawNum}/${rawDen}: numerator and denominator must be positive integers.`,
    );
  }
  let a = rawNum;
  let b = rawDen;
  while (b !== 0) {
    const t = a % b;
    a = b;
    b = t;
  }
  const num = rawNum / a;
  const den = rawDen / a;
  // Normalize against a built-in rate (e.g. 60000/2002 === 29.97).
  for (const rate of BUILTIN_RATES) {
    if (num * rate.den === rate.num * den) return rate;
  }
  const fps = num / den;
  if (fps > MAX_LTC_FPS) {
    throw new LtcError(
      'RATE_NOT_SUPPORTED',
      `Frame rate ${num}/${den} (${fps.toFixed(3)} fps) is above 60 fps. LTC supports at most 60 fps; higher rates use SMPTE ST 12-3 ancillary timecode rather than LTC audio.`,
    );
  }
  if (fps < 1) {
    throw new LtcError(
      'RATE_NOT_SUPPORTED',
      `Frame rate ${num}/${den} (${fps.toFixed(3)} fps) is below 1 fps, which LTC cannot represent.`,
    );
  }
  const nominal = Math.round(fps);
  return Object.freeze({
    id: null,
    num,
    den,
    nominal,
    dropFrameAllowed: false,
    label: `${num}/${den}`,
  });
}

/** Resolve a user-supplied frame rate into an exact rational {@link FrameRate}. */
export function resolveFrameRate(input: FpsInput = '25'): FrameRate {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) {
      throw new LtcError('INVALID_OPTION', `Invalid frame rate: ${input}.`);
    }
    const match = BUILTIN_RATES.find((r) => r.id !== null && Number(r.id) === input);
    if (match) return match;
    if (Number.isInteger(input)) return makeCustomRate(input, 1);
    throw new LtcError(
      'INVALID_OPTION',
      `Unsupported frame rate: ${input}. Use one of ${FRAME_RATE_IDS.join(', ')} or an exact "num/den" string.`,
    );
  }
  if (typeof input === 'string') {
    const text = input.trim();
    const direct = BUILTIN_RATES.find((r) => r.id === text);
    if (direct) return direct;
    const rational = /^(\d+)\s*\/\s*(\d+)$/.exec(text);
    if (rational) return makeCustomRate(Number(rational[1]), Number(rational[2]));
    throw new LtcError(
      'INVALID_OPTION',
      `Unsupported frame rate: "${input}". Use one of ${FRAME_RATE_IDS.join(', ')} or an exact "num/den" string.`,
    );
  }
  if (input && typeof input === 'object') {
    return makeCustomRate(input.num, input.den);
  }
  throw new LtcError('INVALID_OPTION', `Invalid frame rate: ${String(input)}.`);
}

/** Effective frame rate in frames per second (floating point). */
export function frameRateValue(rate: FrameRate): number {
  return rate.num / rate.den;
}

/** True for rates above 30 fps (frame-pair encoding per ST 12-1 §12.1). */
export function isPairedRate(rate: FrameRate): boolean {
  return rate.num > 30 * rate.den;
}

/** True for the 25/50 fps family that uses the PAL bit assignment. */
export function usesPalLayout(rate: FrameRate): boolean {
  return (rate.num === 25 && rate.den === 1) || (rate.num === 50 && rate.den === 1);
}

function dropCount(rate: FrameRate): number {
  if (rate.num === 30000 && rate.den === 1001) return 2;
  if (rate.num === 60000 && rate.den === 1001) return 4;
  throw new LtcError(
    'DF_NOT_SUPPORTED',
    `Drop-frame timecode is only supported at 29.97 and 59.94 fps (got ${rate.label} fps).`,
  );
}

/** Throw unless drop-frame numbering is legal for `rate`. */
export function assertDropFrameAllowed(rate: FrameRate, dropFrame: boolean): void {
  if (dropFrame) dropCount(rate);
}

export interface Timecode {
  hours: number;
  minutes: number;
  seconds: number;
  frames: number;
  dropFrame: boolean;
}

export interface ParsedTimecode extends Timecode {}

export interface TimecodeParseOptions {
  /**
   * When true (default), a `;` before the frames field implies drop-frame.
   * Set to false to force the string's separator to be ignored for DF state.
   */
  semicolonImpliesDropFrame?: boolean;
}

const TIMECODE_PATTERN = /^(\d{1,2}):(\d{1,2}):(\d{1,2})([:;])(\d{1,2})$/;

/**
 * Parse a timecode string into fields. Accepts `HH:MM:SS:FF` and
 * `HH:MM:SS;FF` (the semicolon marks drop-frame). Field widths may be
 * 1-2 digits; the UI normalizes them to two digits each.
 */
export function parseTimecode(
  input: string,
  rate: FrameRate,
  options: TimecodeParseOptions = {},
): ParsedTimecode {
  if (typeof input !== 'string') {
    throw new LtcError('INVALID_TIMECODE', 'Timecode must be a string formatted as HH:MM:SS:FF.');
  }
  const text = input.trim();
  const match = TIMECODE_PATTERN.exec(text);
  if (!match) {
    throw new LtcError(
      'INVALID_TIMECODE',
      `Invalid timecode "${input}". Expected HH:MM:SS:FF (or HH:MM:SS;FF for drop-frame).`,
    );
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const frames = Number(match[5]);
  const dropFrame = options.semicolonImpliesDropFrame !== false && match[4] === ';';

  if (hours > 23) {
    throw new LtcError('INVALID_TIMECODE', `Invalid timecode "${input}": hours must be 00-23.`);
  }
  if (minutes > 59) {
    throw new LtcError('INVALID_TIMECODE', `Invalid timecode "${input}": minutes must be 00-59.`);
  }
  if (seconds > 59) {
    throw new LtcError('INVALID_TIMECODE', `Invalid timecode "${input}": seconds must be 00-59.`);
  }
  if (frames >= rate.nominal) {
    throw new LtcError(
      'INVALID_TIMECODE',
      `Invalid timecode "${input}": frames must be 00-${String(rate.nominal - 1).padStart(2, '0')} at ${rate.label} fps.`,
    );
  }
  return { hours, minutes, seconds, frames, dropFrame };
}

/** Frames in one 24-hour timecode day (labels wrap at 24:00:00:00). */
export function framesPer24Hours(rate: FrameRate, dropFrame: boolean): number {
  if (dropFrame) {
    const d = dropCount(rate);
    const per10Minutes = 600 * rate.nominal - 9 * d;
    return per10Minutes * 144;
  }
  return 86400 * rate.nominal;
}

/** Convert timecode fields into a frame number within the 24-hour day. */
export function timecodeToFrames(tc: Timecode, rate: FrameRate): number {
  const { hours, minutes, seconds, frames, dropFrame } = tc;
  for (const [name, value, max] of [
    ['hours', hours, 23],
    ['minutes', minutes, 59],
    ['seconds', seconds, 59],
    ['frames', frames, rate.nominal - 1],
  ] as const) {
    if (!Number.isInteger(value) || value < 0 || value > max) {
      throw new LtcError(
        'INVALID_TIMECODE',
        `Invalid timecode value ${name}=${value} at ${rate.label} fps (allowed 0-${max}).`,
      );
    }
  }

  if (dropFrame) {
    const d = dropCount(rate);
    if (seconds === 0 && minutes % 10 !== 0 && frames < d) {
      throw new LtcError(
        'DROPPED_FRAME',
        `Dropped frame number in drop-frame timecode: ${formatTimecodeValue(tc)} does not exist at ${rate.label} fps drop-frame.`,
      );
    }
    const nominal = (hours * 3600 + minutes * 60 + seconds) * rate.nominal + frames;
    const totalMinutes = hours * 60 + minutes;
    return nominal - d * (totalMinutes - Math.floor(totalMinutes / 10));
  }

  const total = framesPer24Hours(rate, false);
  const nominal = (hours * 3600 + minutes * 60 + seconds) * rate.nominal + frames;
  return nominal % total;
}

/**
 * Convert a frame number into timecode fields. Values outside the 24-hour
 * day wrap around, matching the behaviour of a continuous LTC stream.
 */
export function framesToTimecode(
  frameNumber: number,
  rate: FrameRate,
  dropFrame: boolean,
): Timecode {
  if (!Number.isFinite(frameNumber)) {
    throw new LtcError('INVALID_TIMECODE', `Invalid frame number: ${frameNumber}.`);
  }
  const f = Math.trunc(frameNumber);
  const total = framesPer24Hours(rate, dropFrame);
  const wrapped = ((f % total) + total) % total;
  const nominalRate = rate.nominal;

  if (!dropFrame) {
    const frames = wrapped % nominalRate;
    const totalSeconds = Math.floor(wrapped / nominalRate);
    return {
      hours: Math.floor(totalSeconds / 3600) % 24,
      minutes: Math.floor(totalSeconds / 60) % 60,
      seconds: totalSeconds % 60,
      frames,
      dropFrame: false,
    };
  }

  const d = dropCount(rate);
  const framesPer10Minutes = 600 * nominalRate - 9 * d;
  const minuteFrames = 60 * nominalRate - d;
  const blocks = Math.floor(wrapped / framesPer10Minutes);
  const rem = wrapped % framesPer10Minutes;

  let nominal: number;
  if (rem < 60 * nominalRate) {
    nominal = blocks * 600 * nominalRate + rem;
  } else {
    const afterFirstMinute = rem - 60 * nominalRate;
    const extraMinutes = Math.floor(afterFirstMinute / minuteFrames);
    const leftover = afterFirstMinute % minuteFrames;
    nominal =
      blocks * 600 * nominalRate +
      (extraMinutes + 1) * 60 * nominalRate +
      d +
      leftover;
  }

  const frames = nominal % nominalRate;
  const totalSeconds = Math.floor(nominal / nominalRate);
  return {
    hours: Math.floor(totalSeconds / 3600) % 24,
    minutes: Math.floor(totalSeconds / 60) % 60,
    seconds: totalSeconds % 60,
    frames,
    dropFrame: true,
  };
}

/** Format timecode fields as `HH:MM:SS:FF` (or `HH:MM:SS;FF` for drop-frame). */
export function formatTimecodeValue(tc: Timecode): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(tc.hours)}:${pad(tc.minutes)}:${pad(tc.seconds)}${tc.dropFrame ? ';' : ':'}${pad(tc.frames)}`;
}

/** Convert a frame number directly to a formatted timecode string. */
export function formatTimecode(frameNumber: number, rate: FrameRate, dropFrame: boolean): string {
  return formatTimecodeValue(framesToTimecode(frameNumber, rate, dropFrame));
}

/** Convert a duration in real seconds to a whole number of frames (rounded). */
export function framesForDuration(seconds: number, rate: FrameRate): number {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new LtcError('INVALID_OPTION', `Duration must be a positive number of seconds (got ${seconds}).`);
  }
  const frames = Math.round((seconds * rate.num) / rate.den);
  if (frames < 1) {
    throw new LtcError(
      'INVALID_OPTION',
      `Duration ${seconds}s is shorter than one frame at ${rate.label} fps.`,
    );
  }
  return frames;
}
