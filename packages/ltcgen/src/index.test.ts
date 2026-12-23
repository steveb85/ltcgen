import { describe, expect, it } from 'vitest';
import * as ltcgen from './index.js';

describe('public API surface', () => {
  it('re-exports everything needed to generate, render and verify LTC', () => {
    expect(typeof ltcgen.generateLtc).toBe('function');
    expect(typeof ltcgen.createLtcStream).toBe('function');
    expect(typeof ltcgen.renderWav).toBe('function');
    expect(typeof ltcgen.createWavStream).toBe('function');
    expect(typeof ltcgen.wavInfo).toBe('function');
    expect(typeof ltcgen.decodeLtc).toBe('function');
    expect(typeof ltcgen.resolveOptions).toBe('function');
    expect(typeof ltcgen.resolveFrameRate).toBe('function');
    expect(typeof ltcgen.framesToTimecode).toBe('function');
    expect(typeof ltcgen.timecodeToFrames).toBe('function');
    expect(typeof ltcgen.parseTimecode).toBe('function');
    expect(typeof ltcgen.formatTimecode).toBe('function');
    expect(typeof ltcgen.formatTimecodeValue).toBe('function');
    expect(typeof ltcgen.framesForDuration).toBe('function');
    expect(typeof ltcgen.buildFrameBits).toBe('function');
    expect(typeof ltcgen.parseFrameBits).toBe('function');
    expect(typeof ltcgen.frameBitsToBytes).toBe('function');
    expect(typeof ltcgen.frameBytesToBits).toBe('function');
    expect(typeof ltcgen.parseUserBitsHex).toBe('function');
    expect(typeof ltcgen.userBitsToHex).toBe('function');
    expect(typeof ltcgen.dateToUserBits).toBe('function');
    expect(typeof ltcgen.boundarySample).toBe('function');
    expect(typeof ltcgen.encodePcmChunk).toBe('function');
    expect(typeof ltcgen.bytesPerSample).toBe('function');
    expect(ltcgen.LtcError).toBeTypeOf('function');
    expect(ltcgen.FRAME_RATES).toHaveLength(10);
    expect(ltcgen.WAV_HEADER_BYTES).toBe(44);
    expect(ltcgen.FRAME_BITS).toBe(80);
  });

  it('runs a full encode -> WAV -> decode round trip using only the public API', () => {
    const options: ltcgen.LtcOptions = {
      fps: '29.97',
      dropFrame: true,
      start: '01:00:00;00',
      durationFrames: 3,
      bitDepth: 24,
      userBits: 'CAFEBABE',
    };
    const wav = ltcgen.renderWav(options);
    const info = ltcgen.wavInfo(options);
    expect(wav.length).toBe(info.fileBytes);
    const samples = ltcgen.generateLtc(options);
    const decoded = ltcgen.decodeLtc(samples, { sampleRate: 48000 });
    expect(decoded.rate!.id).toBe('29.97');
    expect(decoded.dropFrame).toBe(true);
    expect(decoded.frames).toHaveLength(3);
    expect(ltcgen.formatTimecodeValue(decoded.frames[2]!.timecode)).toBe('01:00:00;02');
    expect(decoded.frames.every((f) => f.userBits === 'CAFEBABE')).toBe(true);
  });
});
