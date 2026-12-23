import { LtcError } from './errors.js';
import { parseFrameBits, SYNC_WORD, type BinaryGroupFlags } from './frame.js';
import {
  frameRateValue,
  FRAME_RATES,
  resolveFrameRate,
  type FrameRate,
  type FpsInput,
  type Timecode,
} from './timecode.js';

export interface DecodeOptions {
  /** Sample rate of `samples` in Hz. Required to recover the frame rate. */
  sampleRate: number;
  /** Expected frame rate. When omitted, it is auto-detected from the bit rate. */
  fps?: FpsInput;
  /** Hysteresis threshold as a fraction of peak amplitude (default 0.05). */
  threshold?: number;
}

export interface DecodedFrame {
  timecode: Timecode;
  /** Frame number within the 24-hour day (00:00:00:00 = 0). */
  frameNumber: number;
  /** 8 hex digits, user bits field 1 first. */
  userBits: string;
  colorFrame: boolean;
  bgf: BinaryGroupFlags;
  /** Even-parity check for rates <= 30 fps; null when the bit is the frame-pair LSB. */
  polarityOk: boolean | null;
}

export interface DecodeResult {
  /** Frame rate used (given or detected); null when the bit rate could not be determined. */
  rate: FrameRate | null;
  dropFrame: boolean;
  frames: DecodedFrame[];
  /** Measured half-bit cell length in samples (0 when no signal was found). */
  halfBitSamples: number;
}

const MAX_CELL_GAP = 2;

/** Locate threshold crossings (transitions) with hysteresis; returns fractional sample times. */
function findTransitions(samples: Float32Array, threshold: number): number[] {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]!);
    if (a > peak) peak = a;
  }
  if (peak < 1e-4) return [];

  const high = peak * threshold;
  const low = -high;
  const times: number[] = [];
  let state = 0;
  let prev = 0;

  for (let i = 0; i < samples.length; i++) {
    const x = samples[i]!;
    if (state <= 0 && x >= high) {
      const t = i === 0 ? 0 : i - 1 + (high - prev) / (x - prev);
      times.push(t);
      state = 1;
    } else if (state >= 0 && x <= low) {
      const t = i === 0 ? 0 : i - 1 + (low - prev) / (x - prev);
      times.push(t);
      state = -1;
    }
    prev = x;
  }
  return times;
}

/**
 * Convert relative cell positions of transitions into a bit stream.
 * Transitions sit at bit boundaries (even cells) and at the middle of 1 bits
 * (odd cells). `leadOne` handles streams whose first observed transition is
 * the mid-bit transition of a 1 bit.
 */
function cellsToBits(cells: readonly number[], leadOne: boolean): number[] {
  const set = new Set<number>(cells);
  const bits: number[] = [];
  let boundary = 0;
  if (leadOne) {
    bits.push(1);
    boundary = 1;
  }
  const maxCell = cells[cells.length - 1]!;
  for (; boundary <= maxCell; boundary += 2) {
    bits.push(set.has(boundary + 1) ? 1 : 0);
  }
  return bits;
}

/** Scan a bit stream for sync words and parse complete 80-bit frames. */
function scanFrames(bits: readonly number[], rate: FrameRate): DecodedFrame[] {
  const frames: DecodedFrame[] = [];
  const frameBits = new Uint8Array(80);
  for (let pos = 64; pos + 16 <= bits.length; pos++) {
    let match = true;
    for (let i = 0; i < 16; i++) {
      if (bits[pos + i] !== SYNC_WORD[i]) {
        match = false;
        break;
      }
    }
    if (!match) continue;
    for (let i = 0; i < 80; i++) frameBits[i] = bits[pos - 64 + i]!;
    const parsed = parseFrameBits(frameBits, rate);
    if (parsed) {
      frames.push({
        timecode: parsed.timecode,
        frameNumber: parsed.frameNumber,
        userBits: parsed.userBits,
        colorFrame: parsed.colorFrame,
        bgf: parsed.bgf,
        polarityOk: parsed.polarityOk,
      });
      pos += 15;
    }
  }
  return frames;
}

function pickRate(detectedFps: number): FrameRate | null {
  if (detectedFps < 1) return null;
  let best: FrameRate | null = null;
  let bestDiff = Infinity;
  for (const rate of FRAME_RATES) {
    const expected = frameRateValue(rate);
    const diff = Math.abs(detectedFps - expected) / expected;
    if (diff < bestDiff) {
      bestDiff = diff;
      best = rate;
    }
  }
  if (bestDiff <= 0.004) return best;
  if (detectedFps > 60) return null;
  // Custom rate: find the simplest rational (denominator <= 100) that matches
  // within 0.2%, so clean signals snap to values like 40/1, 25/2 or 22/3.
  let bestNum = Math.round(detectedFps);
  let bestDen = 1;
  let bestErr = Math.abs(detectedFps - bestNum) / detectedFps;
  for (let den = 1; den <= 100; den++) {
    const num = Math.round(detectedFps * den);
    const err = Math.abs(detectedFps - num / den) / detectedFps;
    if (err <= 0.002) return resolveFrameRate({ num, den });
    if (err < bestErr) {
      bestErr = err;
      bestNum = num;
      bestDen = den;
    }
  }
  // No simple rational fits within 0.2%; fall back to the closest one found.
  return resolveFrameRate({ num: bestNum, den: bestDen });
}

/**
 * Decode a clean LTC signal (mono samples in [-1, 1]) into frames.
 * Intended for verification and tests of generated audio; it is not a
 * noise-tolerant analog tape reader.
 */
export function decodeLtc(samples: Float32Array, options: DecodeOptions): DecodeResult {
  if (!options || typeof options !== 'object') {
    throw new LtcError('INVALID_OPTION', 'decodeLtc requires an options object with sampleRate.');
  }
  const { sampleRate } = options;
  if (!Number.isInteger(sampleRate) || sampleRate <= 0) {
    throw new LtcError('INVALID_OPTION', `sampleRate must be a positive integer (got ${String(sampleRate)}).`);
  }
  const threshold = options.threshold ?? 0.05;
  if (!(threshold > 0 && threshold < 1)) {
    throw new LtcError('INVALID_OPTION', `threshold must be between 0 and 1 (got ${threshold}).`);
  }
  const fixedRate = options.fps !== undefined ? resolveFrameRate(options.fps) : null;
  const empty = (rate: FrameRate | null, halfBitSamples = 0): DecodeResult => ({
    rate,
    dropFrame: false,
    frames: [],
    halfBitSamples,
  });

  const times = findTransitions(samples, threshold);
  if (times.length < 4) return empty(fixedRate);

  // Estimate the half-bit cell length: the shortest transition intervals are
  // single cells; average all intervals close to the shortest for precision.
  // The very first interval is skipped because a transition at sample 0 cannot
  // be interpolated (there is no previous sample) and would bias the estimate.
  let minInterval = Infinity;
  const intervals: number[] = [];
  for (let i = 2; i < times.length; i++) {
    const interval = times[i]! - times[i - 1]!;
    intervals.push(interval);
    if (interval < minInterval) minInterval = interval;
  }
  let roughSum = 0;
  let roughCount = 0;
  for (const interval of intervals) {
    if (interval <= minInterval * 1.3) {
      roughSum += interval;
      roughCount++;
    }
  }
  // Refine using every interval: each interval spans an integer number of
  // half-bit cells (1 or 2), which makes the estimate far less sensitive to
  // sample rounding than averaging single-cell intervals alone.
  const rough = roughSum / roughCount;
  let totalInterval = 0;
  let totalCells = 0;
  for (const interval of intervals) {
    totalInterval += interval;
    totalCells += Math.max(1, Math.round(interval / rough));
  }
  const halfBitSamples = totalInterval / totalCells;

  let rate = fixedRate;
  if (!rate) {
    const detectedFps = sampleRate / (160 * halfBitSamples);
    rate = pickRate(detectedFps);
    if (!rate) return empty(null, halfBitSamples);
  }

  const origin = times[0]!;
  const cells: number[] = [];
  for (let i = 0; i < times.length; i++) {
    cells.push(Math.round((times[i]! - origin) / halfBitSamples));
  }

  // Reject obviously malformed streams: every transition gap must be 1 or 2 cells.
  for (let i = 1; i < cells.length; i++) {
    const gap = cells[i]! - cells[i - 1]!;
    if (gap < 1 || gap > MAX_CELL_GAP) {
      return empty(rate, halfBitSamples);
    }
  }

  let frames = scanFrames(cellsToBits(cells, false), rate);
  if (frames.length === 0) {
    frames = scanFrames(cellsToBits(cells, true), rate);
  }
  if (frames.length === 0) return empty(rate, halfBitSamples);

  return {
    rate,
    dropFrame: frames.every((frame) => frame.timecode.dropFrame),
    frames,
    halfBitSamples,
  };
}
