import { describe, expect, it } from 'vitest';
import { generateLtc } from './encode.js';
import { LtcError } from './errors.js';
import type { BitDepth } from './options.js';
import {
  bytesPerSample,
  createWavHeader,
  createWavStream,
  encodePcmChunk,
  renderWav,
  WAV_HEADER_BYTES,
  wavInfo,
} from './wav.js';
import { resolveOptions } from './options.js';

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

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.slice(offset, offset + length));
}

function concatBytes(chunks: Iterable<Uint8Array>): Uint8Array {
  const parts = [...chunks];
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function int16s(bytes: Uint8Array, offset = 0): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: number[] = [];
  for (let i = offset; i < bytes.length; i += 2) out.push(view.getInt16(i, true));
  return out;
}

function int32s(bytes: Uint8Array): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: number[] = [];
  for (let i = 0; i < bytes.length; i += 4) out.push(view.getInt32(i, true));
  return out;
}

function float32s(bytes: Uint8Array): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: number[] = [];
  for (let i = 0; i < bytes.length; i += 4) out.push(view.getFloat32(i, true));
  return out;
}

function u32(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, true);
}

function u16(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(offset, true);
}

describe('bytesPerSample', () => {
  it('maps bit depths to byte sizes', () => {
    expect(bytesPerSample(16)).toBe(2);
    expect(bytesPerSample(24)).toBe(3);
    expect(bytesPerSample(32)).toBe(4);
    expect(bytesPerSample('32f')).toBe(4);
  });
});

describe('wavInfo', () => {
  it('describes the default clip', () => {
    expect(wavInfo()).toEqual({
      totalSamples: 480012,
      dataBytes: 960024,
      fileBytes: 960068,
      durationSeconds: 10.00025,
    });
    expect(WAV_HEADER_BYTES).toBe(44);
  });

  it('accounts for bit depth, channels, sample rate, lead-in and tail', () => {
    const info = wavInfo({ bitDepth: 24, channels: 2, durationFrames: 1 });
    expect(info.totalSamples).toBe(1932);
    expect(info.dataBytes).toBe(1932 * 6);
    expect(info.fileBytes).toBe(44 + 11592);
    expect(info.durationSeconds).toBeCloseTo(1932 / 48000, 12);

    const float = wavInfo({
      bitDepth: '32f',
      channels: 2,
      sampleRate: 96000,
      durationFrames: 2,
      leadInSeconds: 0.1,
      tailSeconds: 0.05,
    });
    // 2 frames at 25 fps = 7680 samples + 24-sample terminating cell, plus 9600 lead-in and 4800 tail
    expect(float.totalSamples).toBe(7704 + 9600 + 4800);
    expect(float.dataBytes).toBe((7704 + 9600 + 4800) * 8);
    expect(float.durationSeconds).toBeCloseTo((7704 + 9600 + 4800) / 96000, 12);
  });

  it('rejects files above the 4 GiB RIFF limit', () => {
    expectLtcError(
      () => wavInfo({ sampleRate: 384000, bitDepth: 32, channels: 2, durationSeconds: 3600 }),
      'WAV_TOO_LARGE',
      /4 GiB/,
    );
  });
});

describe('createWavHeader', () => {
  it('writes a canonical 16-bit mono PCM header', () => {
    const header = createWavHeader(resolveOptions());
    expect(header).toHaveLength(44);
    expect(ascii(header, 0, 4)).toBe('RIFF');
    expect(u32(header, 4)).toBe(960060); // fileBytes - 8
    expect(ascii(header, 8, 4)).toBe('WAVE');
    expect(ascii(header, 12, 4)).toBe('fmt ');
    expect(u32(header, 16)).toBe(16);
    expect(u16(header, 20)).toBe(1); // PCM
    expect(u16(header, 22)).toBe(1); // mono
    expect(u32(header, 24)).toBe(48000);
    expect(u32(header, 28)).toBe(96000); // byte rate
    expect(u16(header, 32)).toBe(2); // block align
    expect(u16(header, 34)).toBe(16);
    expect(ascii(header, 36, 4)).toBe('data');
    expect(u32(header, 40)).toBe(960024);
  });

  it('writes 24-bit stereo and 32-bit PCM variants', () => {
    const h24 = createWavHeader(resolveOptions({ bitDepth: 24, channels: 2, sampleRate: 96000, durationFrames: 1 }));
    expect(u16(h24, 20)).toBe(1);
    expect(u16(h24, 22)).toBe(2);
    expect(u32(h24, 24)).toBe(96000);
    expect(u16(h24, 32)).toBe(6);
    expect(u16(h24, 34)).toBe(24);
    expect(u32(h24, 28)).toBe(96000 * 6);
    // 1 frame at 25 fps / 96 kHz = 3840 samples + 24-sample terminating cell
    expect(u32(h24, 40)).toBe(3864 * 6);
    expect(u32(h24, 4)).toBe(36 + 3864 * 6);

    const h32 = createWavHeader(resolveOptions({ bitDepth: 32, durationFrames: 1 }));
    expect(u16(h32, 20)).toBe(1);
    expect(u16(h32, 34)).toBe(32);
    expect(u16(h32, 32)).toBe(4);
  });

  it('marks float files as IEEE float (format 3)', () => {
    const h = createWavHeader(resolveOptions({ bitDepth: '32f', channels: 2, sampleRate: 44100, durationFrames: 1 }));
    expect(u16(h, 20)).toBe(3);
    expect(u16(h, 22)).toBe(2);
    expect(u16(h, 32)).toBe(8);
    expect(u16(h, 34)).toBe(32);
    expect(u32(h, 28)).toBe(44100 * 8);
    expect(ascii(h, 36, 4)).toBe('data');
  });
});

describe('encodePcmChunk', () => {
  it('quantizes 16-bit PCM mono with clamping and NaN handling', () => {
    const samples = new Float32Array([0, 1, -1, 0.5, -0.5, 2, -2, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]);
    const bytes = encodePcmChunk(samples, 16, 1);
    expect(bytes.length).toBe(samples.length * 2);
    expect(int16s(bytes)).toEqual([0, 32767, -32767, 16384, -16383, 32767, -32767, 0, 32767, -32767]);
  });

  it('duplicates mono samples into dual-mono stereo for every depth', () => {
    const samples = new Float32Array([0.5, -0.5]);
    const depths: BitDepth[] = [16, 24, 32, '32f'];
    for (const depth of depths) {
      const mono = encodePcmChunk(samples, depth, 1);
      const stereo = encodePcmChunk(samples, depth, 2);
      expect(stereo.length).toBe(mono.length * 2);
      // each mono sample's bytes appear twice in a row
      const width = bytesPerSample(depth);
      for (let s = 0; s < samples.length; s++) {
        const monoBytes = Array.from(mono.slice(s * width, (s + 1) * width));
        expect(Array.from(stereo.slice(s * width * 2, s * width * 2 + width))).toEqual(monoBytes);
        expect(Array.from(stereo.slice(s * width * 2 + width, (s + 1) * width * 2))).toEqual(monoBytes);
      }
    }
  });

  it('writes 24-bit little-endian signed samples', () => {
    const samples = new Float32Array([0, 1, -1, 0.5]);
    const bytes = encodePcmChunk(samples, 24, 1);
    expect(bytes.length).toBe(12);
    expect(Array.from(bytes)).toEqual([
      0x00, 0x00, 0x00,
      0xff, 0xff, 0x7f, // 8388607
      0x01, 0x00, 0x80, // -8388607
      0x00, 0x00, 0x40, // 4194304
    ]);
  });

  it('writes 32-bit integer PCM samples', () => {
    const samples = new Float32Array([0, 1, -1, 0.5, -0.5, Number.NaN, 2, -2]);
    const bytes = encodePcmChunk(samples, 32, 1);
    expect(bytes.length).toBe(samples.length * 4);
    expect(int32s(bytes)).toEqual([
      0,
      2147483647,
      -2147483647,
      1073741824,
      -1073741823,
      0,
      2147483647,
      -2147483647,
    ]);
  });

  it('writes 32-bit float samples with clamping and NaN handling', () => {
    const samples = new Float32Array([0.25, -0.25, 1.5, -1.5, Number.NaN, 0.1, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]);
    const bytes = encodePcmChunk(samples, '32f', 1);
    expect(bytes.length).toBe(samples.length * 4);
    expect(float32s(bytes)).toEqual([0.25, -0.25, 1, -1, 0, Math.fround(0.1), 1, -1]);
  });
});

describe('createWavStream and renderWav', () => {
  it('streams a 44-byte header followed by PCM data chunks', () => {
    const opts = { durationFrames: 10, sampleRate: 48000, bitDepth: 16 as const, channels: 1 as const };
    const chunks = [...createWavStream(opts)];
    // header + 16384 samples + remaining 2828 samples
    // (10 frames = 19200 samples at 25 fps, plus a 12-sample terminating cell = 19212)
    expect(chunks.map((c) => c.length)).toEqual([44, 16384 * 2, 2828 * 2]);
    const info = wavInfo(opts);
    const all = concatBytes(chunks);
    expect(all.length).toBe(info.fileBytes);
    expect(Array.from(all.slice(0, 44))).toEqual(Array.from(createWavHeader(resolveOptions(opts))));

    const rendered = renderWav(opts);
    expect(Array.from(rendered)).toEqual(Array.from(all));
  });

  it('renders float32 WAV data identically to the generated samples', () => {
    const opts = { durationFrames: 1, bitDepth: '32f' as const, channels: 1 as const };
    const wav = renderWav(opts);
    const samples = generateLtc(opts);
    expect(ascii(wav, 0, 4)).toBe('RIFF');
    expect(wav.length).toBe(44 + samples.length * 4);
    const floats = float32s(wav.slice(44));
    expect(floats.length).toBe(samples.length);
    for (let i = 0; i < floats.length; i += 101) expect(floats[i]).toBe(samples[i]);
  });

  it('renders 16-bit PCM whose samples match the generator', () => {
    const opts = { durationFrames: 1, bitDepth: 16 as const, channels: 1 as const };
    const wav = renderWav(opts);
    const samples = generateLtc(opts);
    const data = int16s(wav, 44);
    expect(data).toHaveLength(samples.length);
    const expectedFirst = Math.round(samples[0]! * 32767);
    expect(data[0]).toBe(expectedFirst);
    expect(data[data.length - 1]).toBe(Math.round(samples[samples.length - 1]! * 32767));
    // WAV sizes agree with the reported info
    const info = wavInfo(opts);
    expect(wav.length).toBe(info.fileBytes);
    expect(u32(wav, 40)).toBe(info.dataBytes);
  });

  it('renders stereo files as interleaved duplicate channels', () => {
    const opts = { durationFrames: 1, bitDepth: 16 as const, channels: 2 as const };
    const wav = renderWav(opts);
    const mono = int16s(renderWav({ ...opts, channels: 1 }), 44);
    const stereo = int16s(wav, 44);
    expect(stereo.length).toBe(mono.length * 2);
    for (let i = 0; i < mono.length; i += 31) {
      expect(stereo[i * 2]).toBe(mono[i]);
      expect(stereo[i * 2 + 1]).toBe(mono[i]);
    }
    expect(u16(wav, 22)).toBe(2);
  });

  it('propagates validation and size errors', () => {
    expectLtcError(() => renderWav({ fps: '25', dropFrame: true }), 'DF_NOT_SUPPORTED');
    expectLtcError(
      () => [...createWavStream({ sampleRate: 384000, bitDepth: 32, channels: 2, durationSeconds: 3600 })],
      'WAV_TOO_LARGE',
    );
  });
});
