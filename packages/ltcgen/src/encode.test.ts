import { describe, expect, it } from 'vitest';
import {
  CellClock,
  CELLS_PER_FRAME,
  hannKernel,
  renderFrame,
  smoothFrame,
  type RenderState,
} from './biphase.js';
import { decodeLtc } from './decode.js';
import { createLtcStream, generateLtc } from './encode.js';
import { LtcError } from './errors.js';
import { buildFrameBits } from './frame.js';
import { boundarySample, resolveOptions, type Waveform } from './options.js';
import {
  formatTimecodeValue,
  framesToTimecode,
  isPairedRate,
  parseTimecode,
  resolveFrameRate,
  timecodeToFrames,
  type FrameRate,
} from './timecode.js';

const AMP_DEFAULT = 10 ** (-6 / 20);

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

function concat(chunks: Iterable<Float32Array>): Float32Array {
  const parts = [...chunks];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Indices where the sample sign flips (for a square wave, the exact transition samples). */
function signFlips(samples: Float32Array): number[] {
  const flips: number[] = [];
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1]!;
    const b = samples[i]!;
    if ((a > 0 && b < 0) || (a < 0 && b > 0)) flips.push(i);
  }
  return flips;
}

function expectedTransitions(
  startFrame: number,
  frames: number,
  sampleRate: number,
  rate: FrameRate,
  dropFrame = false,
): number[] {
  const out: number[] = [];
  for (let f = 0; f < frames; f++) {
    const tc = framesToTimecode(startFrame + f, rate, dropFrame);
    const bits = buildFrameBits({ timecode: tc, rate, userBits: '00000000' });
    for (let cell = 0; cell < CELLS_PER_FRAME; cell++) {
      const isTransition = cell % 2 === 0 || bits[(cell - 1) >> 1] === 1;
      if (isTransition) out.push(boundarySample(f * CELLS_PER_FRAME + cell, sampleRate, rate));
    }
  }
  return out;
}

/** Expected transitions excluding sample 0, which cannot be observed as a sign flip. */
function expectedFlips(
  startFrame: number,
  frames: number,
  sampleRate: number,
  rate: FrameRate,
): number[] {
  const flips = expectedTransitions(startFrame, frames, sampleRate, rate).filter((t) => t > 0);
  // the terminating transition at the boundary just past the last frame
  flips.push(boundarySample(CELLS_PER_FRAME * frames, sampleRate, rate));
  return flips;
}

function expectedSineZeros(
  startFrame: number,
  frames: number,
  sampleRate: number,
  rate: FrameRate,
): number[] {
  // Zero crossings happen at every transition cell (boundaries and mid-bit of 1 bits),
  // except the very last segment ends at the frame end without a transition.
  const out: number[] = [];
  for (let f = 0; f < frames; f++) {
    const tc = framesToTimecode(startFrame + f, rate, false);
    const bits = buildFrameBits({ timecode: tc, rate, userBits: '00000000' });
    for (let cell = 0; cell < CELLS_PER_FRAME; cell++) {
      const isTransition = cell % 2 === 0 || bits[(cell - 1) >> 1] === 1;
      if (isTransition) out.push(boundarySample(f * CELLS_PER_FRAME + cell, sampleRate, rate));
    }
  }
  return out;
}

describe('CellClock', () => {
  it('matches boundarySample for every cell across rates', () => {
    for (const id of ['25', '29.97', '23.976', '59.94', '60', '47.952']) {
      const rate = resolveFrameRate(id);
      for (const sampleRate of [48000, 44100, 96000]) {
        const clock = new CellClock(sampleRate, rate);
        for (let cell = 0; cell < 1000; cell++) {
          expect(clock.peek()).toBe(boundarySample(cell, sampleRate, rate));
          clock.advance();
        }
      }
    }
  });

  it('uses both rounding branches', () => {
    const rate = resolveFrameRate('29.97');
    const clock = new CellClock(48000, rate);
    const seen = new Set<number>();
    let prev = clock.peek();
    for (let cell = 0; cell < 50; cell++) {
      clock.advance();
      const next = clock.peek();
      seen.add(next - prev);
      expect(next).toBe(boundarySample(cell + 1, 48000, rate));
      prev = next;
    }
    // 10.01 samples per cell: increments of 10 and 11 both occur
    expect(seen).toEqual(new Set([10, 11]));
  });
});

describe('biphase building blocks', () => {
  it('normalizes Hann kernels and rejects bad lengths', () => {
    expect(Array.from(hannKernel(1))).toEqual([1]);
    expect(Array.from(hannKernel(2))).toEqual([0.5, 0.5]);
    const k5 = hannKernel(5);
    expect(k5[0]).toBeCloseTo(k5[4]!, 12);
    expect(k5[2]).toBeGreaterThan(k5[0]!);
    expect(k5.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    expect(() => hannKernel(0)).toThrow(RangeError);
    expect(() => hannKernel(1.5)).toThrow(RangeError);
  });

  it('smooths frame by frame exactly like a single whole-stream pass', () => {
    const input = new Float32Array([0, 0, 1, 1, 1, 1, -1, -1, -1, -1, 1, 1]);
    const kernel = hannKernel(3);
    // reference: process the whole signal in one call, with history seeded from input[0]
    const history = new Float32Array(kernel.length - 1).fill(input[0]!);
    const reference = new Float32Array(input.length);
    smoothFrame(input, kernel, history, reference);

    // chunked: 5 + 4 + 3 samples, carrying history across calls
    const chunked = new Float32Array(input.length);
    const history2 = new Float32Array(kernel.length - 1).fill(input[0]!);
    let offset = 0;
    for (const size of [5, 4, 3]) {
      smoothFrame(input.subarray(offset, offset + size), kernel, history2, chunked.subarray(offset, offset + size));
      offset += size;
    }
    expect(Array.from(chunked)).toEqual(Array.from(reference));
    // and it has actually smoothed the step edges (causal: the effect starts at the edge sample)
    expect(reference[0]).toBe(0);
    expect(reference[1]).toBe(0);
    expect(reference[2]).toBeGreaterThan(0);
    expect(reference[2]).toBeLessThan(1);
  });

  it('renderFrame handles sine and square without mutating its input bits', () => {
    const rate = resolveFrameRate('25');
    const bits = buildFrameBits({ timecode: framesToTimecode(0, rate, false), rate, userBits: '00000000' });
    const copy = bits.slice();
    const rel = new Int32Array(CELLS_PER_FRAME + 1);
    for (let c = 0; c <= CELLS_PER_FRAME; c++) rel[c] = c * 12;
    const state: RenderState = { level: -1, sineSign: 1 };
    const out = new Float32Array(1920);
    renderFrame({ bits, rel, frameSamples: 1920, amplitude: 0.5, waveform: 'sine', state, out });
    expect(bits).toEqual(copy);
    expect(state.level).toBe(-1); // sine does not touch level
    expect(state.sineSign).toBe(1); // even number of segments flips an even number of times
  });
});

describe('generateLtc square waveform', () => {
  it('produces the default 10 s / 25 fps / 48 kHz clip', () => {
    const samples = generateLtc();
    expect(samples).toBeInstanceOf(Float32Array);
    // 250 frames * 1920 samples + one terminating half-bit cell (12 samples)
    expect(samples.length).toBe(480012);
    const amp = samples[0]!;
    expect(amp).toBeCloseTo(AMP_DEFAULT, 6);
    expect(samples[0]).toBeGreaterThan(0);
    for (let i = 0; i < samples.length; i += 97) {
      expect(Math.abs(Math.abs(samples[i]!) - AMP_DEFAULT)).toBeLessThan(1e-6);
    }
  });

  it('places every transition on the exact cell boundary at 25 fps', () => {
    const samples = generateLtc({ fps: '25', durationFrames: 3, sampleRate: 48000 });
    const expected = expectedFlips(90000, 3, 48000, resolveFrameRate('25'));
    expect(signFlips(samples)).toEqual(expected);
  });

  it('keeps exact timing for fractional-fps rates (29.97, 23.976, 59.94, 60)', () => {
    for (const [id, frames, sampleRate] of [
      ['29.97', 5, 48000],
      ['23.976', 4, 48000],
      ['59.94', 5, 48000],
      ['60', 4, 44100],
      ['47.952', 3, 96000],
      ['50', 3, 48000],
    ] as const) {
      const rate = resolveFrameRate(id);
      const samples = generateLtc({ fps: id, durationFrames: frames, sampleRate });
      const startFrame = timecodeToFrames(parseTimecode('01:00:00:00', rate), rate);
      const expected = expectedFlips(startFrame, frames, sampleRate, rate);
      expect(signFlips(samples)).toEqual(expected);
    }
  });

  it('keeps the frame length exact for fractional frame rates over many frames', () => {
    const rate = resolveFrameRate('29.97');
    const samples = generateLtc({ fps: '29.97', durationFrames: 300, sampleRate: 48000 });
    expect(samples.length).toBe(480490); // 300 frames plus the terminating half-bit cell
    // last frame still starts exactly where the rational clock says it should
    const frameStartCell = 299 * 160;
    const frameOffset = boundarySample(frameStartCell, 48000, rate);
    const lastBits = buildFrameBits({
      timecode: framesToTimecode(108000 + 299, rate, false),
      rate,
      userBits: '00000000',
    });
    const expectedAbs: number[] = [];
    for (let cell = 0; cell < CELLS_PER_FRAME; cell++) {
      if (cell % 2 === 0 || lastBits[(cell - 1) >> 1] === 1) {
        expectedAbs.push(boundarySample(frameStartCell + cell, 48000, rate));
      }
    }
    const flips = signFlips(samples);
    expect(flips).toContain(frameOffset);
    for (const t of expectedAbs) expect(flips).toContain(t);
    // terminating transition at the very end of the clip
    expect(flips).toContain(480480);
    expect(flips.length).toBe(
      expectedFlips(108000, 300, 48000, rate).length,
    );
  });

  it('supports drop-frame timecode and midnight rollover', () => {
    const rate = resolveFrameRate('29.97');
    const samples = generateLtc({ fps: '29.97', dropFrame: true, start: '00:59:59;29', durationFrames: 5 });
    const decoded = decodeLtc(samples, { sampleRate: 48000 });
    expect(decoded.rate!.id).toBe('29.97');
    expect(decoded.dropFrame).toBe(true);
    expect(decoded.frames.map((f) => formatTimecodeValue(f.timecode))).toEqual([
      '00:59:59;29',
      '01:00:00;00',
      '01:00:00;01',
      '01:00:00;02',
      '01:00:00;03',
    ]);
    expect(decoded.frames[1]!.frameNumber).toBe(107892);
    expect(rate.nominal).toBe(30);

    const wrapped = generateLtc({ fps: '25', start: '23:59:59:24', durationFrames: 2 });
    const decodedWrap = decodeLtc(wrapped, { sampleRate: 48000 });
    expect(decodedWrap.frames.map((f) => formatTimecodeValue(f.timecode))).toEqual([
      '23:59:59:24',
      '00:00:00:00',
    ]);
  });

  it('encodes user bits, colour frame and date mode', () => {
    const user = generateLtc({ durationFrames: 2, userBits: 'a1b2c3d4', colorFrame: true });
    const d1 = decodeLtc(user, { sampleRate: 48000 });
    expect(d1.frames.every((f) => f.userBits === 'A1B2C3D4')).toBe(true);
    expect(d1.frames.every((f) => f.colorFrame)).toBe(true);
    expect(d1.frames[0]!.bgf).toEqual({ bgf0: false, bgf1: false, bgf2: false });

    const dated = generateLtc({ durationFrames: 2, userBits: 'date', userBitsDate: '2026-12-23' });
    const d2 = decodeLtc(dated, { sampleRate: 48000 });
    expect(d2.frames.every((f) => f.userBits === '32216200')).toBe(true);
    expect(d2.frames[0]!.bgf.bgf2).toBe(true);
  });

  it('encodes paired rates above 30 fps (50, 59.94, 60, 48)', () => {
    for (const id of ['47.952', '48', '50', '59.94', '60'] as const) {
      const rate = resolveFrameRate(id);
      expect(isPairedRate(rate)).toBe(true);
      const samples = generateLtc({ fps: id, durationFrames: 6, start: '00:00:00:00' });
      const decoded = decodeLtc(samples, { sampleRate: 48000 });
      expect(decoded.rate!.id).toBe(id);
      expect(decoded.frames.map((f) => f.timecode.frames)).toEqual([0, 1, 2, 3, 4, 5]);
      expect(decoded.frames.every((f) => f.polarityOk === null)).toBe(true);
      expect(decoded.frames.map((f) => formatTimecodeValue(f.timecode))).toEqual(
        [0, 1, 2, 3, 4, 5].map((f) => `00:00:00:${String(f).padStart(2, '0')}`),
      );
    }
  });

  it('is deterministic and independent of chunking', () => {
    const a = generateLtc({ durationFrames: 3, waveform: 'sine' });
    const b = concat(createLtcStream({ durationFrames: 3, waveform: 'sine' }));
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(Array.from(generateLtc({ durationFrames: 3 }))).toEqual(
      Array.from(generateLtc({ durationFrames: 3 })),
    );
  });
});

describe('signal options: invert, DC offset, padding, fades', () => {
  it('inverts polarity', () => {
    const base = generateLtc({ durationFrames: 1 });
    const inverted = generateLtc({ durationFrames: 1, invert: true });
    for (let i = 0; i < base.length; i++) expect(inverted[i]).toBeCloseTo(-base[i]!, 6);
  });

  it('adds DC offset to the LTC signal only', () => {
    const ltcSamples = boundarySample(161, 48000, resolveFrameRate('25')); // 1932
    const base = generateLtc({ durationFrames: 1, leadInSeconds: 0.01, tailSeconds: 0.01 });
    const offset = generateLtc({
      durationFrames: 1,
      leadInSeconds: 0.01,
      tailSeconds: 0.01,
      dcOffset: 0.1,
    });
    const lead = 480;
    for (let i = 0; i < lead; i++) expect(offset[i]).toBe(0);
    for (let i = lead; i < lead + ltcSamples; i++) expect(offset[i]).toBeCloseTo(base[i]! + 0.1, 6);
    for (let i = lead + ltcSamples; i < offset.length; i++) expect(offset[i]).toBe(0);
  });

  it('adds silent lead-in and tail padding at the exact sample counts', () => {
    const ltcSamples = boundarySample(161, 48000, resolveFrameRate('25')); // 1932
    const samples = generateLtc({ durationFrames: 1, leadInSeconds: 0.1, tailSeconds: 0.05 });
    expect(samples.length).toBe(4800 + ltcSamples + 2400);
    for (let i = 0; i < 4800; i++) expect(samples[i]).toBe(0);
    for (let i = 4800; i < 4800 + ltcSamples; i++) {
      expect(Math.abs(samples[i]!)).toBeCloseTo(AMP_DEFAULT, 6);
    }
    for (let i = 4800 + ltcSamples; i < samples.length; i++) expect(samples[i]).toBe(0);
  });

  it('applies linear fade in and out to the LTC signal edges', () => {
    const ltcSamples = boundarySample(160 * 2 + 1, 48000, resolveFrameRate('25')); // 3852
    const base = generateLtc({ durationFrames: 2 });
    const faded = generateLtc({ durationFrames: 2, fadeMs: 2 });
    const fade = 96; // 2 ms at 48 kHz
    expect(base.length).toBe(ltcSamples);
    expect(faded[0]).toBe(0);
    expect(faded[fade]).toBeCloseTo(base[fade]!, 6);
    expect(faded[fade - 1]).toBeCloseTo((base[fade - 1]! * (fade - 1)) / fade, 6);
    expect(faded[1920]).toBeCloseTo(base[1920]!, 6); // middle untouched
    expect(faded[ltcSamples - 1]).toBe(0);
    expect(faded[ltcSamples - fade]).toBeCloseTo((base[ltcSamples - fade]! * (fade - 1)) / fade, 6);
    expect(faded[ltcSamples - fade + 1]).toBeCloseTo((base[ltcSamples - fade + 1]! * (fade - 2)) / fade, 6);
    // middle region between the fade windows is untouched
    for (let i = fade; i < ltcSamples - fade; i++) expect(faded[i]).toBeCloseTo(base[i]!, 6);

    // fades apply to the LTC signal even when lead-in silence is present
    const padded = generateLtc({ durationFrames: 2, fadeMs: 2, leadInSeconds: 0.01, tailSeconds: 0.01 });
    expect(padded.length).toBe(480 + ltcSamples + 480);
    expect(padded[480]).toBe(0);
    for (let i = 0; i < 480; i++) expect(padded[i]).toBe(0);
    expect(padded[padded.length - 481]).toBe(0); // last LTC sample is faded to zero
    for (let i = padded.length - 480; i < padded.length; i++) expect(padded[i]).toBe(0);
  });
});

describe('waveforms', () => {
  it('sine waveform touches zero at transitions and peaks at the amplitude', () => {
    const rate = resolveFrameRate('25');
    const samples = generateLtc({ waveform: 'sine', durationFrames: 2, sampleRate: 48000 });
    const zeros = expectedSineZeros(90000, 2, 48000, rate);
    for (const z of zeros) expect(Math.abs(samples[z]!)).toBeLessThan(1e-6);
    let max = 0;
    for (const s of samples) max = Math.max(max, Math.abs(s));
    expect(max).toBeCloseTo(AMP_DEFAULT, 6);
    // half-sine segments alternate sign but vary between one and two cells in
    // length, so the mean is near zero rather than exactly zero
    let sum = 0;
    for (const s of samples) sum += s;
    expect(Math.abs(sum / samples.length)).toBeLessThan(0.002);
    // no sample exceeds the requested level
    for (const s of samples) expect(Math.abs(s)).toBeLessThanOrEqual(AMP_DEFAULT + 1e-6);
  });

  it('rounded waveform smooths edges with a Hann kernel and stays within amplitude', () => {
    const square = generateLtc({ durationFrames: 1, waveform: 'square', riseTimeMs: 0.1 });
    const rounded = generateLtc({ durationFrames: 1, waveform: 'rounded', riseTimeMs: 0.1 });
    expect(rounded.length).toBe(square.length);
    let intermediate = 0;
    let max = 0;
    for (let i = 0; i < rounded.length; i++) {
      const v = rounded[i]!;
      max = Math.max(max, Math.abs(v));
      const a = Math.abs(v);
      if (a > AMP_DEFAULT * 0.2 && a < AMP_DEFAULT * 0.8) intermediate++;
    }
    expect(intermediate).toBeGreaterThan(100);
    expect(max).toBeLessThanOrEqual(AMP_DEFAULT + 1e-6);
    expect(Array.from(rounded)).not.toEqual(Array.from(square));
  });

  it('rounded with a sub-sample or one-sample rise time equals the square waveform', () => {
    const square = generateLtc({ durationFrames: 1, waveform: 'square' });
    const tiny = generateLtc({ durationFrames: 1, waveform: 'rounded', riseTimeMs: 0.01 }); // 0.48 samples
    const one = generateLtc({ durationFrames: 1, waveform: 'rounded', riseTimeMs: 0.02 }); // 0.96 -> 1 sample kernel
    expect(Array.from(tiny)).toEqual(Array.from(square));
    expect(Array.from(one)).toEqual(Array.from(square));
  });

  it('every waveform decodes back to the same frames', () => {
    const waveforms: Waveform[] = ['square', 'sine', 'rounded'];
    for (const waveform of waveforms) {
      for (const fps of ['25', '29.97', '59.94'] as const) {
        const options = {
          fps,
          waveform,
          riseTimeMs: waveform === 'rounded' ? 0.05 : undefined,
          durationFrames: 4,
          start: '12:34:56:00',
          dropFrame: false,
        };
        const samples = generateLtc(options);
        const decoded = decodeLtc(samples, { sampleRate: 48000 });
        expect(decoded.rate!.id).toBe(fps);
        expect(decoded.frames).toHaveLength(4);
        expect(decoded.frames[0]!.timecode).toEqual({
          hours: 12,
          minutes: 34,
          seconds: 56,
          frames: 0,
          dropFrame: false,
        });
      }
    }
  });

  it('rounds a 60 fps stream with the default rise time and decodes it', () => {
    const samples = generateLtc({ fps: '60', waveform: 'rounded', durationFrames: 3 });
    const decoded = decodeLtc(samples, { sampleRate: 48000 });
    expect(decoded.rate!.id).toBe('60');
    expect(decoded.frames.map((f) => f.timecode.frames)).toEqual([0, 1, 2]);
  });
});

describe('streaming and custom rates', () => {
  it('splits long streams into 16384-sample chunks and emits a partial final chunk', () => {
    // 128 frames at 25 fps = 245760 samples + 12-sample terminating cell = 15 full chunks + 12
    const exact = [...createLtcStream({ fps: '25', durationFrames: 128, sampleRate: 48000 })];
    expect(exact).toHaveLength(16);
    expect(exact.slice(0, 15).every((c) => c.length === 16384)).toBe(true);
    expect(exact[15]!.length).toBe(12);
    expect(exact.reduce((sum, c) => sum + c.length, 0)).toBe(245772);

    const partial = [...createLtcStream({ fps: '25', durationFrames: 1, sampleRate: 48000 })];
    expect(partial).toHaveLength(1);
    expect(partial[0]!.length).toBe(1932);

    // 525/512 fps at 384 kHz produces exactly 23 * 16384 samples for one frame
    // (frame + terminating cell), so the stream ends on a full chunk boundary.
    const exactEnd = [...createLtcStream({ fps: '525/512', durationFrames: 1, sampleRate: 384000 })];
    expect(exactEnd).toHaveLength(23);
    expect(exactEnd.every((c) => c.length === 16384)).toBe(true);
    expect(exactEnd.reduce((sum, c) => sum + c.length, 0)).toBe(376832);
  });

  it('streams lead-in and tail silence in chunks without allocating giant buffers', () => {
    const chunks = [...createLtcStream({ durationFrames: 1, leadInSeconds: 1, tailSeconds: 1 })];
    expect(chunks.map((c) => c.length)).toEqual([16384, 16384, 15232, 1932, 16384, 16384, 15232]);
    for (const i of [0, 1, 2, 4, 5, 6]) {
      expect(chunks[i]!.every((v) => v === 0)).toBe(true);
    }
    expect(chunks[3]!.some((v) => v !== 0)).toBe(true);
    const total = chunks.reduce((sum, c) => sum + c.length, 0);
    expect(total).toBe(48000 + 1932 + 48000);
  });

  it('grows internal buffers for rates with very long frames (1 fps)', () => {
    const samples = generateLtc({ fps: '1/1', durationFrames: 2, sampleRate: 8000 });
    expect(samples.length).toBe(16050);
    const decoded = decodeLtc(samples, { sampleRate: 8000 });
    expect(decoded.rate!.label).toBe('1/1');
    expect(decoded.frames.map((f) => formatTimecodeValue(f.timecode))).toEqual(['01:00:00:00', '01:00:01:00']);

    const rounded = generateLtc({ fps: '1/1', durationFrames: 1, sampleRate: 8000, waveform: 'rounded', riseTimeMs: 2 });
    expect(rounded.length).toBe(8050);
    let max = 0;
    for (const s of rounded) max = Math.max(max, Math.abs(s));
    expect(max).toBeLessThanOrEqual(AMP_DEFAULT + 1e-6);
    const decodedRounded = decodeLtc(rounded, { sampleRate: 8000, fps: '1/1' });
    expect(decodedRounded.frames).toHaveLength(1);
  });

  it('rejects in-memory generation that cannot fit in a typed array', () => {
    expect(() => generateLtc({ durationFrames: 2_500_000_000_000, sampleRate: 48000 })).toThrow(LtcError);
    expectLtcError(
      () => generateLtc({ durationFrames: 2_500_000_000_000, sampleRate: 48000 }),
      'INVALID_OPTION',
      /too large to generate in memory/,
    );
  });

  it('propagates option validation errors through createLtcStream and generateLtc', () => {
    expectLtcError(() => generateLtc({ fps: '25', dropFrame: true }), 'DF_NOT_SUPPORTED');
    expectLtcError(() => [...createLtcStream({ bitDepth: 8 as unknown as 16 })], 'INVALID_OPTION');
  });

  it('resolveOptions and streamSamples agree on the generated length', () => {
    const opts = { fps: '29.97' as const, durationFrames: 7, sampleRate: 44100, leadInSeconds: 0.01, tailSeconds: 0.02 };
    const resolved = resolveOptions(opts);
    const samples = generateLtc(opts);
    expect(samples.length).toBe(resolved.totalSamples);
  });
});
