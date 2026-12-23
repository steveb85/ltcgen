import { streamSamples } from './encode.js';
import { LtcError } from './errors.js';
import {
  resolveOptions,
  type BitDepth,
  type LtcOptions,
  type ResolvedOptions,
} from './options.js';

/** Bytes in a canonical PCM WAV header. */
export const WAV_HEADER_BYTES = 44;

/** Maximum data chunk size that still fits a 32-bit RIFF size field. */
const MAX_DATA_BYTES = 0xffffffff - 36;

export interface WavInfo {
  /** Samples per channel. */
  totalSamples: number;
  /** Size of the `data` chunk in bytes. */
  dataBytes: number;
  /** Total file size including the 44-byte header. */
  fileBytes: number;
  /** Audio duration in seconds (including lead-in/tail). */
  durationSeconds: number;
}

/** Bytes per sample for a WAV bit depth. */
export function bytesPerSample(bitDepth: BitDepth): number {
  return bitDepth === '32f' ? 4 : bitDepth / 8;
}

function infoFor(o: ResolvedOptions): WavInfo {
  const bytesPerFrame = bytesPerSample(o.bitDepth) * o.channels;
  const dataBytes = o.totalSamples * bytesPerFrame;
  if (dataBytes > MAX_DATA_BYTES) {
    throw new LtcError(
      'WAV_TOO_LARGE',
      `WAV file would need ${(dataBytes / 1e9).toFixed(2)} GB of audio data, but the RIFF/WAV format is limited to 4 GiB. Reduce duration, sample rate, channels or bit depth, or use createLtcStream() to stream raw samples.`,
    );
  }
  return {
    totalSamples: o.totalSamples,
    dataBytes,
    fileBytes: WAV_HEADER_BYTES + dataBytes,
    durationSeconds: o.totalSamples / o.sampleRate,
  };
}

/** Size and duration information for the WAV file described by `input`. */
export function wavInfo(input: LtcOptions = {}): WavInfo {
  return infoFor(resolveOptions(input));
}

/** Build the 44-byte canonical WAV header for resolved options. */
export function createWavHeader(o: ResolvedOptions): Uint8Array {
  const { dataBytes } = infoFor(o);
  const header = new Uint8Array(WAV_HEADER_BYTES);
  const view = new DataView(header.buffer);
  const ascii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) header[offset + i] = text.charCodeAt(i);
  };

  const float = o.bitDepth === '32f';
  const bitsPerSample = float ? 32 : Number(o.bitDepth);
  const blockAlign = o.channels * bytesPerSample(o.bitDepth);

  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, float ? 3 : 1, true); // 1 = PCM, 3 = IEEE float
  view.setUint16(22, o.channels, true);
  view.setUint32(24, o.sampleRate, true);
  view.setUint32(28, o.sampleRate * blockAlign, true); // byte rate
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  ascii(36, 'data');
  view.setUint32(40, dataBytes, true);
  return header;
}

function clampSample(value: number): number {
  if (Number.isNaN(value)) return 0;
  if (value > 1) return 1;
  if (value < -1) return -1;
  return value;
}

/**
 * Convert mono float samples to interleaved PCM/float bytes for a WAV data chunk.
 * 16/24/32-bit integer formats are scaled to the full positive range (e.g.
 * -1 -> -32767, +1 -> +32767) so there is no wrap-around; `"32f"` writes float32.
 */
export function encodePcmChunk(samples: Float32Array, bitDepth: BitDepth, channels: 1 | 2): Uint8Array {
  const frameBytes = bytesPerSample(bitDepth) * channels;
  const out = new Uint8Array(samples.length * frameBytes);
  const view = new DataView(out.buffer);
  let offset = 0;

  switch (bitDepth) {
    case 16: {
      for (let i = 0; i < samples.length; i++) {
        const q = Math.round(clampSample(samples[i]!) * 32767);
        for (let c = 0; c < channels; c++) {
          view.setInt16(offset, q, true);
          offset += 2;
        }
      }
      break;
    }
    case 24: {
      for (let i = 0; i < samples.length; i++) {
        const q = Math.round(clampSample(samples[i]!) * 8388607);
        for (let c = 0; c < channels; c++) {
          out[offset] = q & 0xff;
          out[offset + 1] = (q >> 8) & 0xff;
          out[offset + 2] = (q >> 16) & 0xff;
          offset += 3;
        }
      }
      break;
    }
    case 32: {
      for (let i = 0; i < samples.length; i++) {
        const q = Math.round(clampSample(samples[i]!) * 2147483647);
        for (let c = 0; c < channels; c++) {
          view.setInt32(offset, q, true);
          offset += 4;
        }
      }
      break;
    }
    case '32f': {
      for (let i = 0; i < samples.length; i++) {
        const v = clampSample(samples[i]!);
        for (let c = 0; c < channels; c++) {
          view.setFloat32(offset, v, true);
          offset += 4;
        }
      }
      break;
    }
  }
  return out;
}

/**
 * Stream a complete WAV file as Uint8Array chunks: 44-byte header first, then
 * PCM data. Sizes are known up front, so no header patching is required.
 */
export function* createWavStream(input: LtcOptions = {}): Generator<Uint8Array> {
  const o = resolveOptions(input);
  yield createWavHeader(o);
  for (const chunk of streamSamples(o)) {
    yield encodePcmChunk(chunk, o.bitDepth, o.channels);
  }
}

/** Render a complete WAV file into one Uint8Array. */
export function renderWav(input: LtcOptions = {}): Uint8Array {
  const o = resolveOptions(input);
  const { fileBytes } = infoFor(o);
  const output = new Uint8Array(fileBytes);
  let offset = 0;
  const header = createWavHeader(o);
  output.set(header, 0);
  offset = header.length;
  for (const chunk of streamSamples(o)) {
    const bytes = encodePcmChunk(chunk, o.bitDepth, o.channels);
    output.set(bytes, offset);
    offset += bytes.length;
  }
  return output;
}
