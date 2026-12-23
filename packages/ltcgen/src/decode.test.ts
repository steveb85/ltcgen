import { describe, expect, it } from 'vitest';
import { decodeLtc } from './decode.js';
import { generateLtc } from './encode.js';
import { LtcError } from './errors.js';
import { buildFrameBits, FRAME_BITS, SYNC_WORD } from './frame.js';
import {
  FRAME_RATES,
  framesToTimecode,
  formatTimecodeValue,
  frameRateValue,
  resolveFrameRate,
  timecodeToFrames,
  type FrameRate,
} from './timecode.js';

function expectLtcError(fn: () => unknown, code: string, messagePart?: string | RegExp): void {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(LtcError);
  expect((caught as LtcError).code).toBe(code);
  if (messagePart !== undefined) expect((caught as LtcError).message).toMatch(messagePart);
}

/** Build a square-wave signal toggling at the given sample indices (ascending). */
function signalFromTransitions(
  transitions: readonly number[],
  totalSamples: number,
  amplitude = 0.5,
  initial = -1,
): Float32Array {
  const out = new Float32Array(totalSamples);
  let level = initial;
  let cursor = 0;
  for (const t of transitions) {
    out.fill(level * amplitude, cursor, t);
    cursor = t;
    level = -level;
  }
  out.fill(level * amplitude, cursor, totalSamples);
  return out;
}

function bitsToTransitions(bits: Uint8Array, cellSamples = 12): number[] {
  const out: number[] = [];
  for (let cell = 0; cell < 160; cell++) {
    if (cell % 2 === 0 || bits[(cell - 1) >> 1] === 1) out.push(cell * cellSamples);
  }
  return out;
}

describe('decodeLtc input validation', () => {
  it('rejects missing or invalid options', () => {
    expectLtcError(() => decodeLtc(new Float32Array(10), undefined as never), 'INVALID_OPTION', /requires an options object/);
    expectLtcError(() => decodeLtc(new Float32Array(10), null as never), 'INVALID_OPTION');
    expectLtcError(() => decodeLtc(new Float32Array(10), { sampleRate: 0 }), 'INVALID_OPTION', /sampleRate/);
    expectLtcError(() => decodeLtc(new Float32Array(10), { sampleRate: -48000 }), 'INVALID_OPTION');
    expectLtcError(() => decodeLtc(new Float32Array(10), { sampleRate: 48000.5 }), 'INVALID_OPTION');
    expectLtcError(() => decodeLtc(new Float32Array(10), { sampleRate: Number.NaN }), 'INVALID_OPTION');
    expectLtcError(() => decodeLtc(new Float32Array(10), { sampleRate: 48000, threshold: 0 }), 'INVALID_OPTION', /threshold/);
    expectLtcError(() => decodeLtc(new Float32Array(10), { sampleRate: 48000, threshold: 1 }), 'INVALID_OPTION');
    expectLtcError(() => decodeLtc(new Float32Array(10), { sampleRate: 48000, threshold: 1.5 }), 'INVALID_OPTION');
    expectLtcError(() => decodeLtc(new Float32Array(10), { sampleRate: 48000, fps: 'nope' }), 'INVALID_OPTION', /Unsupported frame rate/);
  });
});

describe('decodeLtc silence and malformed input', () => {
  it('returns an empty result for empty, silent or near-silent input', () => {
    const empty = decodeLtc(new Float32Array(0), { sampleRate: 48000 });
    expect(empty).toEqual({ rate: null, dropFrame: false, frames: [], halfBitSamples: 0 });

    const zeros = decodeLtc(new Float32Array(48000), { sampleRate: 48000 });
    expect(zeros.frames).toEqual([]);
    expect(zeros.rate).toBeNull();

    const tiny = new Float32Array(1000).fill(5e-5);
    expect(decodeLtc(tiny, { sampleRate: 48000, fps: '25' })).toEqual({
      rate: resolveFrameRate('25'),
      dropFrame: false,
      frames: [],
      halfBitSamples: 0,
    });

    // below the 1e-4 peak cutoff even with alternating signs
    const tinyAc = new Float32Array(100);
    for (let i = 0; i < tinyAc.length; i++) tinyAc[i] = i % 2 === 0 ? 9e-5 : -9e-5;
    expect(decodeLtc(tinyAc, { sampleRate: 48000 }).frames).toEqual([]);
  });

  it('returns an empty result when there are fewer than 4 transitions', () => {
    // one rising and one falling edge
    const samples = signalFromTransitions([100, 200], 400);
    const result = decodeLtc(samples, { sampleRate: 48000 });
    expect(result.frames).toEqual([]);
    expect(result.rate).toBeNull();
    const fixed = decodeLtc(samples, { sampleRate: 48000, fps: '25' });
    expect(fixed.frames).toEqual([]);
    expect(fixed.rate!.id).toBe('25');
  });

  it('handles a falling edge at sample 0', () => {
    const transitions = [0, 12, 24, 36, 48];
    const samples = signalFromTransitions(transitions, 60, 0.5, 1);
    const result = decodeLtc(samples, { sampleRate: 48000 });
    // 12 samples per cell -> 25 fps detected, but no sync word present
    expect(result.rate!.id).toBe('25');
    expect(result.frames).toEqual([]);
    expect(result.halfBitSamples).toBeCloseTo(12, 9);
  });

  it('rejects malformed transition gaps (gap larger than 2 cells)', () => {
    const transitions = [0, 10, 20, 30, 60, 80];
    const samples = signalFromTransitions(transitions, 100);
    const result = decodeLtc(samples, { sampleRate: 8000 });
    expect(result.rate!.label).toBe('5/1');
    expect(result.frames).toEqual([]);
    expect(result.halfBitSamples).toBe(10);
  });

  it('returns a null rate when the detected bit rate is outside 1-60 fps', () => {
    // very slow transitions -> detected fps far below 1
    const slow = signalFromTransitions([0, 10000, 20000, 30000], 40000);
    const slowResult = decodeLtc(slow, { sampleRate: 8000 });
    expect(slowResult.rate).toBeNull();
    expect(slowResult.frames).toEqual([]);

    // transitions every sample -> detected fps far above 60
    const fast = new Float32Array(80);
    for (let i = 0; i < fast.length; i++) fast[i] = i % 2 === 0 ? 0.5 : -0.5;
    const fastResult = decodeLtc(fast, { sampleRate: 48000 });
    expect(fastResult.rate).toBeNull();
    expect(fastResult.frames).toEqual([]);
  });

  it('scans past sync words whose frame data is invalid', () => {
    // a valid sync word at bits 64-79 but frame units = 10 (invalid BCD)
    const bits = new Uint8Array(FRAME_BITS);
    for (let i = 0; i < 16; i++) bits[64 + i] = SYNC_WORD[i]!;
    bits[1] = 1; // frame units = 2? no: bits 0..3 = 0,0,1,0 = 2 -> valid; force invalid below
    const invalid = bits.slice();
    invalid[0] = 0;
    invalid[1] = 1;
    invalid[2] = 0;
    invalid[3] = 1; // units = 0b1010 = 10
    const samples = signalFromTransitions(bitsToTransitions(invalid), 1920);
    const result = decodeLtc(samples, { sampleRate: 48000 });
    expect(result.rate!.id).toBe('25');
    expect(result.frames).toEqual([]);
  });
});

describe('decodeLtc synthetic edge cases', () => {
  it('decodes a stream whose first observed transition is a mid-bit transition (leadOne)', () => {
    const rate = resolveFrameRate('25');
    const tc = { hours: 1, minutes: 0, seconds: 0, frames: 1, dropFrame: false };
    const bits = buildFrameBits({ timecode: tc, rate, userBits: '00000000' });
    expect(bits[0]).toBe(1); // bit 0 is a 1, so the frame has a mid-bit transition right after cell 0
    const allTransitions = bitsToTransitions(bits);
    // drop the boundary transition at cell 0 and shift the rest by one cell, so the
    // stream starts at the mid-bit transition of bit 0
    const partial = allTransitions.slice(1).map((t) => t - 12);
    const samples = signalFromTransitions(partial, 1920);
    const result = decodeLtc(samples, { sampleRate: 48000 });
    expect(result.rate!.id).toBe('25');
    expect(result.frames).toHaveLength(1);
    expect(formatTimecodeValue(result.frames[0]!.timecode)).toBe('01:00:00:01');
    expect(result.frames[0]!.userBits).toBe('00000000');
    expect(result.frames[0]!.polarityOk).toBe(true);
  });

  it('accepts custom thresholds', () => {
    const samples = generateLtc({ durationFrames: 2 });
    for (const threshold of [0.01, 0.05, 0.3, 0.6]) {
      const result = decodeLtc(samples, { sampleRate: 48000, threshold });
      expect(result.frames).toHaveLength(2);
    }
  });

  it('skips leading and trailing silence', () => {
    const samples = generateLtc({ durationFrames: 2, leadInSeconds: 0.25, tailSeconds: 0.25 });
    const result = decodeLtc(samples, { sampleRate: 48000 });
    expect(result.frames).toHaveLength(2);
    expect(formatTimecodeValue(result.frames[0]!.timecode)).toBe('01:00:00:00');
    expect(formatTimecodeValue(result.frames[1]!.timecode)).toBe('01:00:00:01');
  });

  it('decodes an explicit fps and reports the measured half-bit length', () => {
    const samples = generateLtc({ fps: '29.97', durationFrames: 2, start: '00:00:00:00' });
    const result = decodeLtc(samples, { sampleRate: 48000, fps: '29.97' });
    expect(result.rate!.id).toBe('29.97');
    // sample-quantization limits the measured half-bit length to about 0.01 sample
    expect(result.halfBitSamples).toBeCloseTo(48000 / (160 * (30000 / 1001)), 2);
    expect(result.frames.map((f) => formatTimecodeValue(f.timecode))).toEqual(['00:00:00:00', '00:00:00:01']);
    expect(result.dropFrame).toBe(false);
  });

  it('auto-detects custom rational rates', () => {
    const forty = generateLtc({ fps: '40/1', durationFrames: 3, start: '00:00:00:00' });
    const result = decodeLtc(forty, { sampleRate: 48000 });
    expect(result.rate!.label).toBe('40/1');
    expect(result.rate!.id).toBeNull();
    expect(result.frames).toHaveLength(3);
    expect(result.frames.every((f) => f.polarityOk === null)).toBe(true);

    // 22/3 fps exercises the improving-approximation branch (7/1 -> 15/2 -> 22/3)
    const odd = generateLtc({ fps: '22/3', durationFrames: 2, start: '00:00:00:00' });
    const oddResult = decodeLtc(odd, { sampleRate: 48000 });
    expect(oddResult.rate!.label).toBe('22/3');
    expect(oddResult.frames.map((f) => f.timecode.frames)).toEqual([0, 1]);

    // 251/250 fps (1.004) has no simple rational within 0.2%: falls back to 1/1
    const weird = generateLtc({ fps: '251/250', durationFrames: 1, start: '01:00:00:00', sampleRate: 8000 });
    const weirdResult = decodeLtc(weird, { sampleRate: 8000 });
    expect(weirdResult.rate!.label).toBe('1/1');
    expect(weirdResult.frames).toHaveLength(1);
    expect(formatTimecodeValue(weirdResult.frames[0]!.timecode)).toBe('01:00:00:00');
  });
});

describe('decodeLtc round trips across rates', () => {
  it('round-trips every built-in rate with auto-detection', () => {
    for (const rate of FRAME_RATES) {
      const modes = rate.dropFrameAllowed ? [false, true] : [false];
      for (const dropFrame of modes) {
        const startFrame = 90000 + 1234;
        const frameCount = 5;
        const samples = generateLtc({
          fps: rate.label as never,
          dropFrame,
          start: formatTimecodeValue(framesToTimecode(startFrame, rate, dropFrame)),
          durationFrames: frameCount,
          userBits: 'A1B2C3D4',
          colorFrame: true,
        });
        const decoded = decodeLtc(samples, { sampleRate: 48000 });
        expect(decoded.rate!.id).toBe(rate.id);
        expect(decoded.rate!.num).toBe(rate.num);
        expect(decoded.rate!.den).toBe(rate.den);
        expect(decoded.dropFrame).toBe(dropFrame);
        expect(decoded.frames).toHaveLength(frameCount);
        const paired = frameRateValue(rate) > 30;
        for (let i = 0; i < frameCount; i++) {
          const expected = framesToTimecode(startFrame + i, rate, dropFrame);
          const got = decoded.frames[i]!;
          expect(got.timecode).toEqual(expected);
          expect(got.frameNumber).toBe(timecodeToFrames(expected, rate));
          expect(got.userBits).toBe('A1B2C3D4');
          expect(got.colorFrame).toBe(true);
          expect(got.bgf).toEqual({ bgf0: false, bgf1: false, bgf2: false });
          expect(got.polarityOk).toBe(paired ? null : true);
        }
      }
    }
  });

  it('round-trips drop-frame boundaries at 29.97 and 59.94', () => {
    const cases: Array<{ id: '29.97' | '59.94'; start: string; frames: number; expected: string[] }> = [
      {
        id: '29.97',
        start: '00:59:59;28',
        frames: 6,
        expected: ['00:59:59;28', '00:59:59;29', '01:00:00;00', '01:00:00;01', '01:00:00;02', '01:00:00;03'],
      },
      {
        id: '29.97',
        start: '01:00:59;28',
        frames: 6,
        expected: ['01:00:59;28', '01:00:59;29', '01:01:00;02', '01:01:00;03', '01:01:00;04', '01:01:00;05'],
      },
      {
        id: '59.94',
        start: '00:00:59;58',
        frames: 8,
        expected: [
          '00:00:59;58',
          '00:00:59;59',
          '00:01:00;04',
          '00:01:00;05',
          '00:01:00;06',
          '00:01:00;07',
          '00:01:00;08',
          '00:01:00;09',
        ],
      },
      {
        id: '59.94',
        start: '23:59:59;56',
        frames: 6,
        expected: ['23:59:59;56', '23:59:59;57', '23:59:59;58', '23:59:59;59', '00:00:00;00', '00:00:00;01'],
      },
    ];
    for (const c of cases) {
      const rate = resolveFrameRate(c.id);
      expect(rate.dropFrameAllowed).toBe(true);
      const samples = generateLtc({ fps: c.id, dropFrame: true, start: c.start, durationFrames: c.frames });
      const decoded = decodeLtc(samples, { sampleRate: 48000 });
      expect(decoded.rate!.id).toBe(c.id);
      expect(decoded.dropFrame).toBe(true);
      expect(decoded.frames.map((f) => formatTimecodeValue(f.timecode))).toEqual(c.expected);
    }
  });

  it('round-trips date user bits, BGF flags and midnight rollover', () => {
    const dated = generateLtc({
      fps: '29.97',
      start: '23:59:59:25',
      durationFrames: 5,
      userBits: 'date',
      userBitsDate: '2026-12-23',
    });
    const decoded = decodeLtc(dated, { sampleRate: 48000 });
    expect(decoded.frames.map((f) => formatTimecodeValue(f.timecode))).toEqual([
      '23:59:59:25',
      '23:59:59:26',
      '23:59:59:27',
      '23:59:59:28',
      '23:59:59:29',
    ]);
    expect(decoded.frames.every((f) => f.userBits === '32216200')).toBe(true);
    expect(decoded.frames.every((f) => f.bgf.bgf2)).toBe(true);

    const wrapped = generateLtc({ fps: '29.97', dropFrame: true, start: '23:59:59;28', durationFrames: 4 });
    const wrappedDecoded = decodeLtc(wrapped, { sampleRate: 48000 });
    expect(wrappedDecoded.frames.map((f) => formatTimecodeValue(f.timecode))).toEqual([
      '23:59:59;28',
      '23:59:59;29',
      '00:00:00;00',
      '00:00:00;01',
    ]);
  });

  it('round-trips every waveform and sample rate / bit depth combination', () => {
    for (const waveform of ['square', 'sine', 'rounded'] as const) {
      for (const sampleRate of [44100, 48000, 96000]) {
        for (const fps of ['23.976', '25', '30', '50', '60'] as const) {
          const samples = generateLtc({
            fps,
            waveform,
            riseTimeMs: waveform === 'rounded' ? 0.05 : undefined,
            durationFrames: 2,
            sampleRate,
            start: '00:00:00:00',
          });
          const decoded = decodeLtc(samples, { sampleRate });
          expect(decoded.rate!.id).toBe(fps);
          expect(decoded.frames.map((f) => f.timecode.frames)).toEqual([0, 1]);
        }
      }
    }
  });

  it('decodes 23.976 and 24 fps NDF streams with the right frame numbers', () => {
    for (const id of ['23.976', '24'] as const) {
      const rate: FrameRate = resolveFrameRate(id);
      const samples = generateLtc({ fps: id, start: '10:20:30:20', durationFrames: 6 });
      const decoded = decodeLtc(samples, { sampleRate: 48000 });
      expect(decoded.rate!.id).toBe(id);
      expect(decoded.frames.map((f) => f.timecode.frames)).toEqual([20, 21, 22, 23, 0, 1]);
      expect(decoded.frames.map((f) => f.timecode.seconds)).toEqual([30, 30, 30, 30, 31, 31]);
      expect(decoded.frames.map((f) => f.timecode.minutes)).toEqual([20, 20, 20, 20, 20, 20]);
      expect(decoded.frames.every((f) => f.timecode.hours === 10)).toBe(true);
      void rate;
    }
  });
});
