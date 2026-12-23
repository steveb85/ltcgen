import { describe, expect, it } from 'vitest';
import { LtcError } from './errors.js';
import {
  boundarySample,
  DEFAULT_OPTIONS,
  resolveOptions,
  type BitDepth,
  type LtcOptions,
} from './options.js';
import { resolveFrameRate } from './timecode.js';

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

const MSG = {
  endBeforeStart: /must be after start timecode/,
  dfOnly: /only supported at 29\.97 and 59\.94/,
  sampleRate: /sampleRate must be an integer between 8000 and 384000/,
  tooLow: /too low for/,
  bitDepth: /bitDepth must be one of/,
  channels: /channels must be 1/,
  level: /levelDb must be between -60 and 0/,
  dc: /dcOffset must be between -0\.25 and 0\.25/,
  fullScale: /exceeds full scale/,
  waveform: /waveform must be one of/,
  risePositive: /riseTimeMs must be greater than 0/,
  riseTooLong: /riseTimeMs .* is too long/,
  fadeTooLong: /fadeMs .* is too long/,
  durationFrames: /durationFrames must be a whole number/,
  onlyOneDuration: /Specify only one of/,
};

describe('DEFAULT_OPTIONS', () => {
  it('matches the documented defaults', () => {
    expect(DEFAULT_OPTIONS).toEqual({
      fps: '25',
      dropFrame: false,
      start: '01:00:00:00',
      durationSeconds: 10,
      sampleRate: 48000,
      bitDepth: 16,
      channels: 1,
      levelDb: -6,
      waveform: 'square',
      riseTimeMs: 0.05,
      dcOffset: 0,
      invert: false,
      leadInSeconds: 0,
      tailSeconds: 0,
      fadeMs: 0,
      userBits: '00000000',
      colorFrame: false,
    });
  });

  it('is frozen', () => {
    expect(Object.isFrozen(DEFAULT_OPTIONS)).toBe(true);
  });
});

describe('resolveOptions defaults', () => {
  it('derives every resolved field for the default 10 s / 25 fps / 48 kHz clip', () => {
    const r = resolveOptions();
    expect(r.rate.id).toBe('25');
    expect(r.dropFrame).toBe(false);
    expect(r.startFrame).toBe(90000);
    expect(r.startTimecode).toEqual({ hours: 1, minutes: 0, seconds: 0, frames: 0, dropFrame: false });
    expect(r.frames).toBe(250);
    expect(r.endFrameExclusive).toBe(90250);
    expect(r.lastTimecode).toEqual({ hours: 1, minutes: 0, seconds: 9, frames: 24, dropFrame: false });
    expect(r.sampleRate).toBe(48000);
    expect(r.bitDepth).toBe(16);
    expect(r.channels).toBe(1);
    expect(r.levelDb).toBe(-6);
    expect(r.amplitude).toBeCloseTo(10 ** (-6 / 20), 12);
    expect(r.waveform).toBe('square');
    expect(r.riseTimeMs).toBe(0);
    expect(r.riseSamples).toBe(0);
    expect(r.dcOffset).toBe(0);
    expect(r.invert).toBe(false);
    expect(r.leadInSeconds).toBe(0);
    expect(r.tailSeconds).toBe(0);
    expect(r.fadeMs).toBe(0);
    expect(r.leadSamples).toBe(0);
    expect(r.ltcSamples).toBe(480012); // 250 frames * 1920 + 12-sample terminating cell
    expect(r.tailSamples).toBe(0);
    expect(r.totalSamples).toBe(480012);
    expect(r.fadeSamples).toBe(0);
    expect(r.userBits).toBe('00000000');
    expect(r.userBitsMode).toBe('hex');
    expect(r.userBitsDate).toBeNull();
    expect(r.colorFrame).toBe(false);
    expect(r.bgf).toEqual({ bgf0: false, bgf1: false, bgf2: false });
    expect(r.paired).toBe(false);
  });

  it('rejects non-object options', () => {
    expectLtcError(() => resolveOptions(null as unknown as LtcOptions), 'INVALID_OPTION', /must be an object/);
    expectLtcError(() => resolveOptions('nope' as unknown as LtcOptions), 'INVALID_OPTION');
  });
});

describe('timecode options', () => {
  it('accepts built-in and exact rational rates', () => {
    expect(resolveOptions({ fps: '29.97', dropFrame: true }).dropFrame).toBe(true);
    const rational = resolveOptions({ fps: '30000/1001' });
    expect(rational.rate.id).toBe('29.97');
    expect(rational.rate.dropFrameAllowed).toBe(true);
    const custom = resolveOptions({ fps: '40/1', durationFrames: 2 });
    expect(custom.rate.id).toBeNull();
    expect(custom.paired).toBe(true);
    expect(resolveOptions({ fps: '23.976' }).paired).toBe(false);
  });

  it('reads drop-frame from the start timecode semicolon', () => {
    const r = resolveOptions({ fps: '29.97', start: '00:01:00;02', durationFrames: 2 });
    expect(r.dropFrame).toBe(true);
    expect(r.startFrame).toBe(1800);
    expect(r.lastTimecode).toEqual({ hours: 0, minutes: 1, seconds: 0, frames: 3, dropFrame: true });
  });

  it('rejects drop-frame notation at rates that cannot drop frames', () => {
    expectLtcError(() => resolveOptions({ fps: '25', start: '00:00:00;00' }), 'DF_NOT_SUPPORTED');
    expectLtcError(() => resolveOptions({ fps: '30', dropFrame: true }), 'DF_NOT_SUPPORTED');
    expectLtcError(() => resolveOptions({ fps: '60', dropFrame: true }), 'DF_NOT_SUPPORTED');
    expectLtcError(() => resolveOptions({ fps: '40/1', dropFrame: true }), 'DF_NOT_SUPPORTED');
  });

  it('rejects an explicit dropFrame:false combined with a semicolon timecode', () => {
    expectLtcError(
      () => resolveOptions({ fps: '29.97', dropFrame: false, start: '00:01:00;02' }),
      'DF_NOT_SUPPORTED',
      /uses drop-frame notation/,
    );
  });

  it('rejects a non-string start', () => {
    expectLtcError(() => resolveOptions({ start: 100 as unknown as string }), 'INVALID_OPTION', /start must be/);
    expectLtcError(() => resolveOptions({ start: 'bad' }), 'INVALID_TIMECODE');
    expectLtcError(() => resolveOptions({ fps: '25', start: '24:00:00:00' }), 'INVALID_TIMECODE');
  });

  it('rejects dropped frame numbers in the start timecode', () => {
    expectLtcError(() => resolveOptions({ fps: '29.97', start: '00:01:00;00' }), 'DROPPED_FRAME');
  });

  it('handles durationFrames', () => {
    const r = resolveOptions({ fps: '25', durationFrames: 30 });
    expect(r.frames).toBe(30);
    expect(r.endFrameExclusive).toBe(90030);
    expect(r.lastTimecode).toEqual({ hours: 1, minutes: 0, seconds: 1, frames: 4, dropFrame: false });
    expect(r.ltcSamples).toBe(30 * 1920 + 12);
  });

  it('rejects invalid durationFrames', () => {
    expectLtcError(() => resolveOptions({ durationFrames: 0 }), 'INVALID_OPTION', MSG.durationFrames);
    expectLtcError(() => resolveOptions({ durationFrames: -3 }), 'INVALID_OPTION', MSG.durationFrames);
    expectLtcError(() => resolveOptions({ durationFrames: 1.5 }), 'INVALID_OPTION', MSG.durationFrames);
    expectLtcError(() => resolveOptions({ durationFrames: '10' as unknown as number }), 'INVALID_OPTION', MSG.durationFrames);
  });

  it('handles durationSeconds', () => {
    const r = resolveOptions({ fps: '29.97', durationSeconds: 10 });
    expect(r.frames).toBe(300);
    expect(r.ltcSamples).toBe(480490);
    const r2 = resolveOptions({ fps: '23.976', durationSeconds: 10 });
    expect(r2.frames).toBe(240);
    expect(r2.ltcSamples).toBe(480493);
    const r3 = resolveOptions({ fps: '59.94', durationSeconds: 10 });
    expect(r3.frames).toBe(599);
    expect(r3.ltcSamples).toBe(479684);
  });

  it('rejects invalid durationSeconds', () => {
    expectLtcError(() => resolveOptions({ durationSeconds: 0 }), 'INVALID_OPTION');
    expectLtcError(() => resolveOptions({ durationSeconds: -1 }), 'INVALID_OPTION');
    expectLtcError(() => resolveOptions({ durationSeconds: Number.NaN }), 'INVALID_OPTION');
    expectLtcError(() => resolveOptions({ durationSeconds: '10' as unknown as number }), 'INVALID_OPTION');
  });

  it('handles end timecodes (exclusive) and computes the frame count', () => {
    const r = resolveOptions({ fps: '25', start: '01:00:00:00', end: '01:00:10:00' });
    expect(r.frames).toBe(250);
    expect(r.endFrameExclusive).toBe(90250);
    expect(r.lastTimecode).toEqual({ hours: 1, minutes: 0, seconds: 9, frames: 24, dropFrame: false });

    const df = resolveOptions({ fps: '29.97', dropFrame: true, start: '01:00:00;00', end: '01:00:10;00' });
    // 10 s at 29.97 is 300 frames; drop-frame only skips labels across minute boundaries
    expect(df.frames).toBe(300);
    expect(df.lastTimecode.dropFrame).toBe(true);
    expect(df.paired).toBe(false);

    // NDF separators work for a DF stream too
    const mixed = resolveOptions({ fps: '29.97', start: '01:00:00;00', end: '01:00:10:00' });
    expect(mixed.frames).toBe(300);

    // Crossing a minute boundary in drop-frame mode skips two labels
    const across = resolveOptions({ fps: '29.97', dropFrame: true, start: '01:00:59;29', end: '01:01:01;00' });
    expect(across.frames).toBe(29);
    expect(across.lastTimecode).toEqual({ hours: 1, minutes: 1, seconds: 0, frames: 29, dropFrame: true });
  });

  it('rejects invalid end timecodes', () => {
    expectLtcError(() => resolveOptions({ end: 123 as unknown as string }), 'INVALID_OPTION', /end must be/);
    expectLtcError(() => resolveOptions({ end: 'nope' }), 'INVALID_TIMECODE');
    expectLtcError(
      () => resolveOptions({ fps: '29.97', start: '01:00:00:00', end: '01:00:10;00' }),
      'DF_NOT_SUPPORTED',
      /end uses drop-frame notation/,
    );
    expectLtcError(
      () => resolveOptions({ fps: '25', start: '01:00:10:00', end: '01:00:00:00' }),
      'INVALID_OPTION',
      MSG.endBeforeStart,
    );
    expectLtcError(
      () => resolveOptions({ fps: '25', start: '01:00:00:00', end: '01:00:00:00' }),
      'INVALID_OPTION',
      MSG.endBeforeStart,
    );
    expectLtcError(
      () => resolveOptions({ fps: '25', start: '23:59:59:00', end: '00:00:01:00' }),
      'INVALID_OPTION',
      /same 24-hour day/,
    );
  });

  it('rejects multiple duration modes', () => {
    expectLtcError(() => resolveOptions({ durationSeconds: 1, durationFrames: 1 }), 'INVALID_OPTION', MSG.onlyOneDuration);
    expectLtcError(
      () => resolveOptions({ durationSeconds: 1, end: '01:00:10:00' }),
      'INVALID_OPTION',
      MSG.onlyOneDuration,
    );
    expectLtcError(
      () => resolveOptions({ durationFrames: 1, end: '01:00:10:00' }),
      'INVALID_OPTION',
      MSG.onlyOneDuration,
    );
  });
});

describe('audio format options', () => {
  it('validates sampleRate', () => {
    for (const sr of [8000, 44100, 48000, 88200, 96000, 192000, 384000]) {
      expect(resolveOptions({ sampleRate: sr, durationFrames: 1 }).sampleRate).toBe(sr);
    }
    expectLtcError(() => resolveOptions({ sampleRate: 7999 }), 'INVALID_OPTION', MSG.sampleRate);
    expectLtcError(() => resolveOptions({ sampleRate: 384001 }), 'INVALID_OPTION', MSG.sampleRate);
    expectLtcError(() => resolveOptions({ sampleRate: 48000.5 }), 'INVALID_OPTION', MSG.sampleRate);
    expectLtcError(() => resolveOptions({ sampleRate: '48000' as unknown as number }), 'INVALID_OPTION', MSG.sampleRate);
    expectLtcError(() => resolveOptions({ sampleRate: Number.NaN }), 'INVALID_OPTION', MSG.sampleRate);
  });

  it('rejects sample rates too low for the frame rate', () => {
    expectLtcError(() => resolveOptions({ fps: '60', sampleRate: 8000 }), 'INVALID_OPTION', MSG.tooLow);
    expectLtcError(() => resolveOptions({ fps: '60', sampleRate: 19199 }), 'INVALID_OPTION', MSG.tooLow);
    expect(resolveOptions({ fps: '60', sampleRate: 19200, durationFrames: 1 }).sampleRate).toBe(19200);
    expectLtcError(() => resolveOptions({ fps: '47.952', sampleRate: 15344 }), 'INVALID_OPTION', MSG.tooLow);
    expect(resolveOptions({ fps: '47.952', sampleRate: 15345, durationFrames: 1 }).sampleRate).toBe(15345);
    expectLtcError(() => resolveOptions({ fps: '60', sampleRate: 19200.4, durationFrames: 1 }), 'INVALID_OPTION');
  });

  it('validates bitDepth and channels', () => {
    for (const bitDepth of [16, 24, 32, '32f'] as const) {
      expect(resolveOptions({ bitDepth, durationFrames: 1 }).bitDepth).toBe(bitDepth);
    }
    expectLtcError(() => resolveOptions({ bitDepth: 8 as unknown as BitDepth }), 'INVALID_OPTION', MSG.bitDepth);
    expectLtcError(() => resolveOptions({ bitDepth: '16' as unknown as BitDepth }), 'INVALID_OPTION', MSG.bitDepth);
    expect(resolveOptions({ channels: 2, durationFrames: 1 }).channels).toBe(2);
    expectLtcError(() => resolveOptions({ channels: 3 as unknown as 1 }), 'INVALID_OPTION', MSG.channels);
    expectLtcError(() => resolveOptions({ channels: 0 as unknown as 1 }), 'INVALID_OPTION', MSG.channels);
    expectLtcError(() => resolveOptions({ channels: '1' as unknown as 1 }), 'INVALID_OPTION', MSG.channels);
  });
});

describe('signal options', () => {
  it('validates levelDb and derives amplitude', () => {
    expect(resolveOptions({ levelDb: 0, durationFrames: 1 }).amplitude).toBe(1);
    expect(resolveOptions({ levelDb: -60, durationFrames: 1 }).amplitude).toBeCloseTo(0.001, 12);
    expect(resolveOptions({ levelDb: -12, durationFrames: 1 }).amplitude).toBeCloseTo(0.251188643, 9);
    expectLtcError(() => resolveOptions({ levelDb: 0.1 }), 'INVALID_OPTION', MSG.level);
    expectLtcError(() => resolveOptions({ levelDb: -60.1 }), 'INVALID_OPTION', MSG.level);
    expectLtcError(() => resolveOptions({ levelDb: Number.NaN }), 'INVALID_OPTION', /finite number/);
    expectLtcError(() => resolveOptions({ levelDb: '0' as unknown as number }), 'INVALID_OPTION', /finite number/);
  });

  it('validates dcOffset and full-scale headroom', () => {
    expect(resolveOptions({ dcOffset: 0.25, levelDb: -12, durationFrames: 1 }).dcOffset).toBe(0.25);
    expect(resolveOptions({ dcOffset: -0.25, levelDb: -12, durationFrames: 1 }).dcOffset).toBe(-0.25);
    expectLtcError(() => resolveOptions({ dcOffset: 0.26 }), 'INVALID_OPTION', MSG.dc);
    expectLtcError(() => resolveOptions({ dcOffset: -0.26 }), 'INVALID_OPTION', MSG.dc);
    expectLtcError(() => resolveOptions({ dcOffset: Number.NaN }), 'INVALID_OPTION', /finite number/);
    expectLtcError(() => resolveOptions({ levelDb: 0, dcOffset: 0.1 }), 'INVALID_OPTION', MSG.fullScale);
    expectLtcError(() => resolveOptions({ levelDb: -1, dcOffset: -0.25 }), 'INVALID_OPTION', MSG.fullScale);
    expect(() => resolveOptions({ levelDb: -6, dcOffset: 0.25, durationFrames: 1 })).not.toThrow();
  });

  it('validates waveform and riseTimeMs', () => {
    for (const waveform of ['square', 'sine', 'rounded'] as const) {
      expect(resolveOptions({ waveform, durationFrames: 1 }).waveform).toBe(waveform);
    }
    expectLtcError(() => resolveOptions({ waveform: 'triangle' as unknown as 'square' }), 'INVALID_OPTION', MSG.waveform);

    const rounded = resolveOptions({ waveform: 'rounded', riseTimeMs: 0.05, durationFrames: 1 });
    expect(rounded.riseTimeMs).toBe(0.05);
    expect(rounded.riseSamples).toBeCloseTo(2.4, 12);
    expect(resolveOptions({ waveform: 'rounded', durationFrames: 1 }).riseTimeMs).toBe(0.05);

    // ignored (not validated) for square and sine
    const square = resolveOptions({ waveform: 'square', riseTimeMs: 999, durationFrames: 1 });
    expect(square.riseTimeMs).toBe(0);
    expect(square.riseSamples).toBe(0);
    expect(resolveOptions({ waveform: 'sine', riseTimeMs: -5, durationFrames: 1 }).riseTimeMs).toBe(0);

    expectLtcError(() => resolveOptions({ waveform: 'rounded', riseTimeMs: 0 }), 'INVALID_OPTION', MSG.risePositive);
    expectLtcError(() => resolveOptions({ waveform: 'rounded', riseTimeMs: -0.01 }), 'INVALID_OPTION', MSG.risePositive);
    expectLtcError(() => resolveOptions({ waveform: 'rounded', riseTimeMs: Number.NaN }), 'INVALID_OPTION', /finite number/);
    // half a half-bit cell at 60 fps is 0.052 ms
    expectLtcError(() => resolveOptions({ fps: '60', waveform: 'rounded', riseTimeMs: 0.06 }), 'INVALID_OPTION', MSG.riseTooLong);
    expect(() => resolveOptions({ fps: '60', waveform: 'rounded', riseTimeMs: 0.052, durationFrames: 1 })).not.toThrow();
    expectLtcError(() => resolveOptions({ fps: '25', waveform: 'rounded', riseTimeMs: 0.126 }), 'INVALID_OPTION', MSG.riseTooLong);
    expect(() => resolveOptions({ fps: '25', waveform: 'rounded', riseTimeMs: 0.125, durationFrames: 1 })).not.toThrow();
  });

  it('accepts booleans for invert and colorFrame', () => {
    const r = resolveOptions({ invert: true, colorFrame: true, durationFrames: 1 });
    expect(r.invert).toBe(true);
    expect(r.colorFrame).toBe(true);
    expect(resolveOptions({ durationFrames: 1 }).invert).toBe(false);
  });
});

describe('padding, fades and sample counts', () => {
  it('computes lead-in, tail and fade sample counts', () => {
    const r = resolveOptions({
      durationFrames: 2,
      leadInSeconds: 0.5,
      tailSeconds: 0.25,
      fadeMs: 10,
    });
    expect(r.leadSamples).toBe(24000);
    expect(r.tailSamples).toBe(12000);
    expect(r.fadeSamples).toBe(480);
    expect(r.ltcSamples).toBe(3852); // 2 frames * 1920 + 12-sample terminating cell
    expect(r.totalSamples).toBe(24000 + 3852 + 12000);
  });

  it('rounds fractional sample padding', () => {
    const r = resolveOptions({ durationFrames: 1, leadInSeconds: 0.00001, tailSeconds: 0.00001 });
    expect(r.leadSamples).toBe(0);
    expect(r.tailSamples).toBe(0);
    const r2 = resolveOptions({ durationFrames: 1, leadInSeconds: 0.0001, tailSeconds: 0.00015 });
    expect(r2.leadSamples).toBe(5);
    expect(r2.tailSamples).toBe(7);
  });

  it('rejects negative or non-finite padding and fades', () => {
    expectLtcError(() => resolveOptions({ leadInSeconds: -1 }), 'INVALID_OPTION', /leadInSeconds must be zero or greater/);
    expectLtcError(() => resolveOptions({ tailSeconds: -1 }), 'INVALID_OPTION', /tailSeconds must be zero or greater/);
    expectLtcError(() => resolveOptions({ fadeMs: -1 }), 'INVALID_OPTION', /fadeMs must be zero or greater/);
    expectLtcError(() => resolveOptions({ leadInSeconds: Number.NaN }), 'INVALID_OPTION', /finite number/);
    expectLtcError(() => resolveOptions({ tailSeconds: Number.POSITIVE_INFINITY }), 'INVALID_OPTION', /finite number/);
    expectLtcError(() => resolveOptions({ fadeMs: '1' as unknown as number }), 'INVALID_OPTION', /finite number/);
  });

  it('rejects fades longer than the LTC signal', () => {
    // 1 frame at 25 fps / 48 kHz is 1932 samples including the terminating cell;
    // a 20 ms fade is 960 samples, so 2 * 960 = 1920 still fits
    expect(resolveOptions({ durationFrames: 1, fadeMs: 20 }).fadeSamples).toBe(960);
    expectLtcError(() => resolveOptions({ durationFrames: 1, fadeMs: 20.2 }), 'INVALID_OPTION', MSG.fadeTooLong);
    expectLtcError(() => resolveOptions({ durationFrames: 1, fadeMs: 1000 }), 'INVALID_OPTION', MSG.fadeTooLong);
  });

  it('computes exact LTC sample counts for fractional frame lengths', () => {
    expect(resolveOptions({ fps: '29.97', durationFrames: 300, sampleRate: 48000 }).ltcSamples).toBe(480490);
    expect(resolveOptions({ fps: '29.97', durationFrames: 1, sampleRate: 48000 }).ltcSamples).toBe(1612);
    expect(resolveOptions({ fps: '29.97', durationFrames: 2, sampleRate: 48000 }).ltcSamples).toBe(3213);
    expect(resolveOptions({ fps: '29.97', durationFrames: 5, sampleRate: 48000 }).ltcSamples).toBe(8018);
    expect(resolveOptions({ fps: '23.976', durationFrames: 240, sampleRate: 48000 }).ltcSamples).toBe(480493);
    expect(resolveOptions({ fps: '23.976', durationFrames: 1, sampleRate: 48000 }).ltcSamples).toBe(2015);
    expect(resolveOptions({ fps: '59.94', durationFrames: 600, sampleRate: 48000 }).ltcSamples).toBe(480485);
    expect(resolveOptions({ fps: '25', durationFrames: 1, sampleRate: 44100 }).ltcSamples).toBe(1775);
    expect(resolveOptions({ fps: '30', durationFrames: 1, sampleRate: 96000 }).ltcSamples).toBe(3220);
    expect(resolveOptions({ fps: '25', durationFrames: 1, sampleRate: 48000 }).ltcSamples).toBe(1932);
  });

  it('rejects sample counts beyond safe integers', () => {
    expectLtcError(() => resolveOptions({ durationFrames: 1e13 }), 'INVALID_OPTION', /too long to represent/);
    expectLtcError(
      () => resolveOptions({ durationFrames: 1e12, leadInSeconds: 1e11, tailSeconds: 1e11 }),
      'INVALID_OPTION',
      /too long to represent/,
    );
    expectLtcError(
      () => resolveOptions({ durationFrames: 1e12, leadInSeconds: 1e12 }),
      'INVALID_OPTION',
      /too long to represent/,
    );
    // lead-in and tail are each safe and their sum is safe, but adding the LTC
    // signal pushes the total past Number.MAX_SAFE_INTEGER
    expectLtcError(
      () => resolveOptions({ durationFrames: 1e12, leadInSeconds: 8e10, tailSeconds: 8e10 }),
      'INVALID_OPTION',
      /too long to represent/,
    );
  });
});

describe('user bits options', () => {
  it('normalizes hex user bits', () => {
    const r = resolveOptions({ userBits: 'deadbeef', durationFrames: 1 });
    expect(r.userBits).toBe('DEADBEEF');
    expect(r.userBitsMode).toBe('hex');
    expect(r.userBitsDate).toBeNull();
    expect(r.bgf).toEqual({ bgf0: false, bgf1: false, bgf2: false });
    expect(resolveOptions({ userBits: '0x0a0B0c0D', durationFrames: 1 }).userBits).toBe('0A0B0C0D');
  });

  it('rejects malformed user bits', () => {
    expectLtcError(() => resolveOptions({ userBits: 'XYZ' }), 'INVALID_OPTION', /8 hex digits/);
    expectLtcError(() => resolveOptions({ userBits: 12345678 as unknown as string }), 'INVALID_OPTION', /userBits must be/);
  });

  it('encodes a date into user bits and sets BGF2', () => {
    const r = resolveOptions({ userBits: 'date', userBitsDate: '2026-12-23', durationFrames: 1 });
    expect(r.userBits).toBe('32216200');
    expect(r.userBitsMode).toBe('date');
    expect(r.userBitsDate).toBeInstanceOf(Date);
    expect(r.userBitsDate!.toISOString()).toBe('2026-12-23T00:00:00.000Z');
    expect(r.bgf).toEqual({ bgf0: false, bgf1: false, bgf2: true });

    const withDate = resolveOptions({
      userBits: ' DATE ',
      userBitsDate: new Date('1999-11-30T12:00:00Z'),
      durationFrames: 1,
    });
    expect(withDate.userBits).toBe('03119900');
    expect(withDate.userBitsDate!.toISOString()).toBe('1999-11-30T12:00:00.000Z');

    const iso = resolveOptions({ userBits: 'date', userBitsDate: '2026-12-23T23:30:00-05:00', durationFrames: 1 });
    expect(iso.userBits).toBe('42216200');

    const now = resolveOptions({ userBits: 'date', durationFrames: 1 });
    expect(now.userBits).toMatch(/^[0-9A-F]{8}$/);
    expect(now.userBitsMode).toBe('date');
    expect(now.bgf.bgf2).toBe(true);
  });

  it('rejects invalid userBitsDate values', () => {
    expectLtcError(() => resolveOptions({ userBits: 'date', userBitsDate: 'not-a-date' }), 'INVALID_OPTION', /Invalid userBitsDate/);
    expectLtcError(() => resolveOptions({ userBits: 'date', userBitsDate: '2026-13-45' }), 'INVALID_OPTION', /Invalid userBitsDate/);
    expectLtcError(
      () => resolveOptions({ userBits: 'date', userBitsDate: 20261223 as unknown as string }),
      'INVALID_OPTION',
      /userBitsDate must be/,
    );
    expectLtcError(
      () => resolveOptions({ userBits: 'A1B2C3D4', userBitsDate: '2026-12-23' }),
      'INVALID_OPTION',
      /only used when userBits is "date"/,
    );
  });
});

describe('boundarySample', () => {
  it('rounds cell boundaries to the nearest sample with exact integer math', () => {
    const r25 = resolveFrameRate('25');
    const r2997 = resolveFrameRate('29.97');
    const r23976 = resolveFrameRate('23.976');
    expect(boundarySample(0, 48000, r25)).toBe(0);
    expect(boundarySample(1, 48000, r25)).toBe(12);
    expect(boundarySample(160, 48000, r25)).toBe(1920);
    expect(boundarySample(1, 48000, r2997)).toBe(10);
    expect(boundarySample(2, 48000, r2997)).toBe(20);
    expect(boundarySample(3, 48000, r2997)).toBe(30);
    expect(boundarySample(5, 48000, r2997)).toBe(50);
    expect(boundarySample(10, 48000, r2997)).toBe(100);
    expect(boundarySample(11, 48000, r2997)).toBe(110);
    expect(boundarySample(160, 48000, r2997)).toBe(1602);
    expect(boundarySample(320, 48000, r2997)).toBe(3203);
    expect(boundarySample(160, 48000, r23976)).toBe(2002);
    expect(boundarySample(160 * 1000, 48000, r23976)).toBe(2_002_000);
    // exact .5 values round up (50 cells at 29.97 / 48 kHz = 500.5 samples)
    expect(boundarySample(50, 48000, r2997)).toBe(501);
    expect(boundarySample(1, 8000, resolveFrameRate('25'))).toBe(2);
  });

  it('validates the cell index', () => {
    const r25 = resolveFrameRate('25');
    expectLtcError(() => boundarySample(-1, 48000, r25), 'INVALID_OPTION', /non-negative integer/);
    expectLtcError(() => boundarySample(1.5, 48000, r25), 'INVALID_OPTION', /non-negative integer/);
  });
});
