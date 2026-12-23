import {
  CellClock,
  CELLS_PER_FRAME,
  hannKernel,
  renderFrame,
  smoothFrame,
  type RenderState,
} from './biphase.js';
import { LtcError } from './errors.js';
import { buildFrameBits } from './frame.js';
import { resolveOptions, type LtcOptions, type ResolvedOptions } from './options.js';
import { framesToTimecode } from './timecode.js';

const CHUNK_SIZE = 16384;

function* silence(sampleCount: number): Generator<Float32Array> {
  let remaining = sampleCount;
  while (remaining > 0) {
    const n = Math.min(CHUNK_SIZE, remaining);
    yield new Float32Array(n);
    remaining -= n;
  }
}

/**
 * Stream the finished mono audio for already-resolved options as Float32Array
 * chunks (values within [-1, 1] unless DC offset pushes them). Includes
 * lead-in/tail silence, fades, DC offset and inversion.
 */
export function* streamSamples(o: ResolvedOptions): Generator<Float32Array> {
  yield* silence(o.leadSamples);

  const clock = new CellClock(o.sampleRate, o.rate);
  const state: RenderState = { level: -1, sineSign: 1 };
  const rel = new Int32Array(CELLS_PER_FRAME + 1);
  let ideal = new Float32Array(4096);
  let smoothed = new Float32Array(4096);
  const kernelLength = o.waveform === 'rounded' ? Math.round(o.riseSamples) : 0;
  const kernel = kernelLength >= 2 ? hannKernel(kernelLength) : null;
  const history = kernel ? new Float32Array(kernel.length - 1) : null;
  let historyReady = false;

  const gain = o.invert ? -1 : 1;
  const fade = o.fadeSamples;
  const fadeOutStart = o.ltcSamples - fade;
  const lastFadeIndex = o.ltcSamples - 1;
  let chunk = new Float32Array(CHUNK_SIZE);
  let chunkFill = 0;
  let ltcIndex = 0;

  // Shared output stage: optional FIR smoothing, fades, gain/DC and chunking.
  const emit = function* (idealSignal: Float32Array): Generator<Float32Array> {
    let signal = idealSignal;
    if (kernel && history) {
      if (!historyReady) {
        history.fill(idealSignal[0]!);
        historyReady = true;
      }
      if (smoothed.length < idealSignal.length) smoothed = new Float32Array(idealSignal.length);
      const smoothedView = smoothed.subarray(0, idealSignal.length);
      smoothFrame(idealSignal, kernel, history, smoothedView);
      signal = smoothedView;
    }

    for (let i = 0; i < signal.length; i++) {
      let v = signal[i]!;
      if (fade > 0) {
        const j = ltcIndex + i;
        if (j < fade) v *= j / fade;
        else if (j >= fadeOutStart) v *= (lastFadeIndex - j) / fade;
      }
      chunk[chunkFill++] = v * gain + o.dcOffset;
      if (chunkFill === CHUNK_SIZE) {
        yield chunk;
        chunk = new Float32Array(CHUNK_SIZE);
        chunkFill = 0;
      }
    }
    ltcIndex += signal.length;
  };

  for (let f = 0; f < o.frames; f++) {
    const timecode = framesToTimecode(o.startFrame + f, o.rate, o.dropFrame);
    const bits = buildFrameBits({
      timecode,
      rate: o.rate,
      userBits: o.userBits,
      bgf: o.bgf,
      colorFrame: o.colorFrame,
    });

    const frameStart = clock.peek();
    for (let cell = 0; cell <= CELLS_PER_FRAME; cell++) {
      rel[cell] = clock.peek() - frameStart;
      if (cell < CELLS_PER_FRAME) clock.advance();
    }
    const frameSamples = rel[CELLS_PER_FRAME]!;

    if (ideal.length < frameSamples) ideal = new Float32Array(frameSamples);
    const idealView = ideal.subarray(0, frameSamples);
    renderFrame({
      bits,
      rel,
      frameSamples,
      amplitude: o.amplitude,
      waveform: o.waveform,
      state,
      out: idealView,
    });
    yield* emit(idealView);
  }

  // Terminating transition: toggle phase at the boundary after the last frame
  // and hold it for one half-bit cell. Decoders need this edge (equivalent to
  // the start-of-frame transition of a following frame) to close the last bit
  // and emit the final frame.
  const tailStart = clock.peek();
  clock.advance();
  const tailLength = clock.peek() - tailStart;
  let tailSignal: Float32Array;
  if (o.waveform === 'sine') {
    const sign = state.sineSign;
    state.sineSign = -state.sineSign;
    tailSignal = new Float32Array(tailLength);
    for (let i = 0; i < tailLength; i++) {
      tailSignal[i] = o.amplitude * sign * Math.sin((Math.PI * i) / tailLength);
    }
  } else {
    state.level = -state.level;
    tailSignal = new Float32Array(tailLength);
    tailSignal.fill(state.level * o.amplitude);
  }
  yield* emit(tailSignal);

  if (chunkFill > 0) yield chunk.slice(0, chunkFill);

  yield* silence(o.tailSamples);
}

/** Stream LTC audio samples as Float32Array chunks. */
export function* createLtcStream(input: LtcOptions = {}): Generator<Float32Array> {
  yield* streamSamples(resolveOptions(input));
}

/** Generate the complete mono audio signal as one Float32Array. */
export function generateLtc(input: LtcOptions = {}): Float32Array {
  const resolved = resolveOptions(input);
  let output: Float32Array;
  try {
    output = new Float32Array(resolved.totalSamples);
  } catch {
    throw new LtcError(
      'INVALID_OPTION',
      `Requested audio is too large to generate in memory (${resolved.totalSamples} samples). Use createLtcStream/renderWav or a shorter duration.`,
    );
  }
  let offset = 0;
  for (const chunk of streamSamples(resolved)) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}
