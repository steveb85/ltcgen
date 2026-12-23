import { describe, expect, it } from 'vitest';
import { LtcError } from './errors.js';
import {
  assertDropFrameAllowed,
  DROP_FRAME_RATE_IDS,
  EXTENDED_FRAME_RATE_IDS,
  FRAME_RATE_IDS,
  FRAME_RATES,
  frameRateValue,
  framesForDuration,
  framesPer24Hours,
  framesToTimecode,
  formatTimecode,
  formatTimecodeValue,
  isPairedRate,
  parseTimecode,
  resolveFrameRate,
  STANDARD_FRAME_RATE_IDS,
  timecodeToFrames,
  usesPalLayout,
  type FrameRate,
  type Timecode,
} from './timecode.js';

const rate = (id: string): FrameRate => resolveFrameRate(id);
const tc = (hours: number, minutes: number, seconds: number, frames: number, dropFrame = false): Timecode => ({
  hours,
  minutes,
  seconds,
  frames,
  dropFrame,
});

function expectLtcError(fn: () => unknown, code: string, messagePart?: string | RegExp): LtcError {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(LtcError);
  const error = caught as LtcError;
  expect(error.code).toBe(code);
  if (messagePart !== undefined) expect(error.message).toMatch(messagePart);
  return error;
}

describe('frame rate tables', () => {
  it('exposes the built-in rates and id lists', () => {
    expect(FRAME_RATE_IDS).toEqual(['23.976', '24', '25', '29.97', '30', '47.952', '48', '50', '59.94', '60']);
    expect(FRAME_RATES.map((r) => r.id)).toEqual(FRAME_RATE_IDS);
    expect(STANDARD_FRAME_RATE_IDS).toEqual(['23.976', '24', '25', '29.97', '30', '50', '59.94', '60']);
    expect(EXTENDED_FRAME_RATE_IDS).toEqual(['47.952', '48']);
    expect(DROP_FRAME_RATE_IDS).toEqual(['29.97', '59.94']);
    for (const r of FRAME_RATES) expect(r.label).toBe(r.id);
  });

  it('resolves each built-in id with exact rationals and nominal counts', () => {
    const expected: Record<string, [number, number, number, boolean]> = {
      '23.976': [24000, 1001, 24, false],
      '24': [24, 1, 24, false],
      '25': [25, 1, 25, false],
      '29.97': [30000, 1001, 30, true],
      '30': [30, 1, 30, false],
      '47.952': [48000, 1001, 48, false],
      '48': [48, 1, 48, false],
      '50': [50, 1, 50, false],
      '59.94': [60000, 1001, 60, true],
      '60': [60, 1, 60, false],
    };
    for (const [id, [num, den, nominal, dropFrameAllowed]] of Object.entries(expected)) {
      const r = resolveFrameRate(id);
      expect(r.id).toBe(id);
      expect(r.num).toBe(num);
      expect(r.den).toBe(den);
      expect(r.nominal).toBe(nominal);
      expect(r.dropFrameAllowed).toBe(dropFrameAllowed);
      expect(frameRateValue(r)).toBeCloseTo(num / den, 12);
    }
  });

  it('resolves numeric inputs to built-in rates or custom integer rates', () => {
    expect(resolveFrameRate(25).id).toBe('25');
    expect(resolveFrameRate(29.97).id).toBe('29.97');
    expect(resolveFrameRate(59.94).id).toBe('59.94');
    expect(resolveFrameRate(24).id).toBe('24');
    const custom = resolveFrameRate(40);
    expect(custom).toMatchObject({ id: null, num: 40, den: 1, nominal: 40, dropFrameAllowed: false, label: '40/1' });
    expect(resolveFrameRate(1).label).toBe('1/1');
    expect(resolveFrameRate(60).id).toBe('60');
  });

  it('rejects unsupported numeric inputs', () => {
    expectLtcError(() => resolveFrameRate(23.5), 'INVALID_OPTION', /Unsupported frame rate: 23\.5/);
    expectLtcError(() => resolveFrameRate(0), 'INVALID_OPTION', /Invalid frame rate/);
    expectLtcError(() => resolveFrameRate(-25), 'INVALID_OPTION', /Invalid frame rate/);
    expectLtcError(() => resolveFrameRate(Number.NaN), 'INVALID_OPTION', /Invalid frame rate/);
    expectLtcError(() => resolveFrameRate(Number.POSITIVE_INFINITY), 'INVALID_OPTION', /Invalid frame rate/);
  });

  it('resolves rational strings and objects, reducing and matching built-ins', () => {
    expect(resolveFrameRate('30000/1001').id).toBe('29.97');
    expect(resolveFrameRate('60000/2002').id).toBe('29.97');
    expect(resolveFrameRate('60000/1001').id).toBe('59.94');
    expect(resolveFrameRate(' 24/1 ').id).toBe('24');
    expect(resolveFrameRate('80/2')).toMatchObject({ id: null, num: 40, den: 1, label: '40/1' });
    expect(resolveFrameRate({ num: 50, den: 2 }).id).toBe('25');
    const objectBuiltin = resolveFrameRate({ num: 24000, den: 1001 });
    expect(objectBuiltin.id).toBe('23.976');
    // 60/2 reduces to the built-in 30 fps.
    expect(resolveFrameRate({ num: 60, den: 2 }).id).toBe('30');
    // Custom fractional rates reduce and round to the nearest nominal count.
    const customFraction = resolveFrameRate('375/10');
    expect(customFraction).toMatchObject({ id: null, num: 75, den: 2, nominal: 38, label: '75/2' });
  });

  it('rejects malformed rates', () => {
    expectLtcError(() => resolveFrameRate('abc'), 'INVALID_OPTION', /Unsupported frame rate: "abc"/);
    expectLtcError(() => resolveFrameRate('23.98'), 'INVALID_OPTION');
    expectLtcError(() => resolveFrameRate('30/0'), 'INVALID_OPTION', /positive integers/);
    expectLtcError(() => resolveFrameRate('0/1'), 'INVALID_OPTION');
    expectLtcError(() => resolveFrameRate({ num: 1.5, den: 1 }), 'INVALID_OPTION');
    expectLtcError(() => resolveFrameRate({ num: 30, den: 1.5 }), 'INVALID_OPTION');
    expectLtcError(() => resolveFrameRate(null as unknown as string), 'INVALID_OPTION', /Invalid frame rate/);
    expect(resolveFrameRate(undefined).id).toBe('25');
  });

  it('refuses frame rates above 60 fps or below 1 fps', () => {
    expectLtcError(() => resolveFrameRate('120/1'), 'RATE_NOT_SUPPORTED', /above 60 fps/);
    expectLtcError(() => resolveFrameRate(96), 'RATE_NOT_SUPPORTED', /above 60 fps/);
    expectLtcError(() => resolveFrameRate('1/2'), 'RATE_NOT_SUPPORTED', /below 1 fps/);
  });

  it('reports paired rates and PAL layout', () => {
    expect(isPairedRate(rate('50'))).toBe(true);
    expect(isPairedRate(rate('59.94'))).toBe(true);
    expect(isPairedRate(rate('60'))).toBe(true);
    expect(isPairedRate(rate('48'))).toBe(true);
    expect(isPairedRate(rate('30'))).toBe(false);
    expect(isPairedRate(rate('29.97'))).toBe(false);
    expect(isPairedRate(rate('25'))).toBe(false);
    expect(usesPalLayout(rate('25'))).toBe(true);
    expect(usesPalLayout(rate('50'))).toBe(true);
    expect(usesPalLayout(rate('24'))).toBe(false);
    expect(usesPalLayout(rate('30'))).toBe(false);
    expect(usesPalLayout(rate('60'))).toBe(false);
  });
});

describe('drop-frame legal rate checks', () => {
  it('allows drop-frame only at 29.97 and 59.94', () => {
    expect(() => assertDropFrameAllowed(rate('29.97'), true)).not.toThrow();
    expect(() => assertDropFrameAllowed(rate('59.94'), true)).not.toThrow();
    expect(() => assertDropFrameAllowed(rate('25'), false)).not.toThrow();
    expect(() => assertDropFrameAllowed(rate('60'), false)).not.toThrow();
    expectLtcError(() => assertDropFrameAllowed(rate('25'), true), 'DF_NOT_SUPPORTED', /only supported at 29\.97 and 59\.94/);
    expectLtcError(() => assertDropFrameAllowed(rate('60'), true), 'DF_NOT_SUPPORTED');
    expectLtcError(() => assertDropFrameAllowed(resolveFrameRate('40/1'), true), 'DF_NOT_SUPPORTED');
  });

  it('rejects drop-frame in low-level timecode math for non-DF rates', () => {
    expectLtcError(() => framesPer24Hours(rate('25'), true), 'DF_NOT_SUPPORTED');
    expectLtcError(() => timecodeToFrames(tc(0, 0, 0, 0, true), rate('25')), 'DF_NOT_SUPPORTED');
    expectLtcError(() => framesToTimecode(0, rate('25'), true), 'DF_NOT_SUPPORTED');
    expectLtcError(() => framesToTimecode(0, rate('30'), true), 'DF_NOT_SUPPORTED');
  });
});

describe('parseTimecode', () => {
  it('parses HH:MM:SS:FF and HH:MM:SS;FF', () => {
    expect(parseTimecode('01:02:03:04', rate('25'))).toEqual(tc(1, 2, 3, 4, false));
    expect(parseTimecode('  01:02:03;04  ', rate('29.97'))).toEqual(tc(1, 2, 3, 4, true));
    expect(parseTimecode('1:2:3:4', rate('25'))).toEqual(tc(1, 2, 3, 4, false));
    expect(parseTimecode('23:59:59:24', rate('25'))).toEqual(tc(23, 59, 59, 24));
    expect(parseTimecode('00:00:59;59', rate('59.94'))).toEqual(tc(0, 0, 59, 59, true));
  });

  it('can ignore the semicolon when semicolonImpliesDropFrame is false', () => {
    expect(parseTimecode('01:02:03;04', rate('29.97'), { semicolonImpliesDropFrame: false })).toEqual(
      tc(1, 2, 3, 4, false),
    );
  });

  it('rejects malformed strings', () => {
    for (const bad of ['', '01:02:03', '01:02:03:04:05', 'abc', '1:2:3', '1-2-3-4', '01:02:03;04;05', ' : : : ']) {
      expectLtcError(() => parseTimecode(bad, rate('25')), 'INVALID_TIMECODE', /Invalid timecode/);
    }
    expectLtcError(() => parseTimecode(12345 as unknown as string, rate('25')), 'INVALID_TIMECODE');
    expectLtcError(() => parseTimecode(null as unknown as string, rate('25')), 'INVALID_TIMECODE');
  });

  it('rejects out-of-range fields with specific messages', () => {
    expectLtcError(() => parseTimecode('24:00:00:00', rate('25')), 'INVALID_TIMECODE', /hours must be 00-23/);
    expectLtcError(() => parseTimecode('00:60:00:00', rate('25')), 'INVALID_TIMECODE', /minutes must be 00-59/);
    expectLtcError(() => parseTimecode('00:00:60:00', rate('25')), 'INVALID_TIMECODE', /seconds must be 00-59/);
    expectLtcError(() => parseTimecode('00:00:00:25', rate('25')), 'INVALID_TIMECODE', /frames must be 00-24/);
    expectLtcError(() => parseTimecode('00:00:00:30', rate('29.97')), 'INVALID_TIMECODE', /frames must be 00-29/);
    expectLtcError(() => parseTimecode('00:00:00:24', rate('23.976')), 'INVALID_TIMECODE', /frames must be 00-23/);
    expectLtcError(() => parseTimecode('00:00:00:50', rate('50')), 'INVALID_TIMECODE', /frames must be 00-49/);
  });
});

describe('framesPer24Hours', () => {
  it('matches known values', () => {
    expect(framesPer24Hours(rate('25'), false)).toBe(2_160_000);
    expect(framesPer24Hours(rate('24'), false)).toBe(2_073_600);
    expect(framesPer24Hours(rate('23.976'), false)).toBe(2_073_600);
    expect(framesPer24Hours(rate('29.97'), false)).toBe(2_592_000);
    expect(framesPer24Hours(rate('29.97'), true)).toBe(2_589_408);
    expect(framesPer24Hours(rate('59.94'), false)).toBe(5_184_000);
    expect(framesPer24Hours(rate('59.94'), true)).toBe(5_178_816);
    expect(framesPer24Hours(rate('60'), false)).toBe(5_184_000);
    expect(framesPer24Hours(rate('50'), false)).toBe(4_320_000);
  });
});

describe('non-drop-frame conversions', () => {
  it('converts fields to frame numbers', () => {
    const r25 = rate('25');
    expect(timecodeToFrames(tc(0, 0, 0, 0), r25)).toBe(0);
    expect(timecodeToFrames(tc(0, 0, 1, 0), r25)).toBe(25);
    expect(timecodeToFrames(tc(1, 0, 0, 0), r25)).toBe(90_000);
    expect(timecodeToFrames(tc(23, 59, 59, 24), r25)).toBe(2_159_999);
    expect(timecodeToFrames(tc(0, 0, 0, 23), rate('23.976'))).toBe(23);
    expect(timecodeToFrames(tc(0, 0, 1, 0), rate('23.976'))).toBe(24);
  });

  it('converts frame numbers to fields and wraps at 24 hours', () => {
    const r25 = rate('25');
    expect(framesToTimecode(0, r25, false)).toEqual(tc(0, 0, 0, 0));
    expect(framesToTimecode(25, r25, false)).toEqual(tc(0, 0, 1, 0));
    expect(framesToTimecode(90_000, r25, false)).toEqual(tc(1, 0, 0, 0));
    expect(framesToTimecode(2_159_999, r25, false)).toEqual(tc(23, 59, 59, 24));
    expect(framesToTimecode(2_160_000, r25, false)).toEqual(tc(0, 0, 0, 0));
    expect(framesToTimecode(2_160_001, r25, false)).toEqual(tc(0, 0, 0, 1));
    expect(framesToTimecode(-1, r25, false)).toEqual(tc(23, 59, 59, 24));
    expect(framesToTimecode(-2_160_001, r25, false)).toEqual(tc(23, 59, 59, 24));
    // fractional frame numbers are truncated
    expect(framesToTimecode(25.9, r25, false)).toEqual(tc(0, 0, 1, 0));
    expect(framesToTimecode(0, rate('23.976'), false)).toEqual(tc(0, 0, 0, 0));
    expect(framesToTimecode(24, rate('23.976'), false)).toEqual(tc(0, 0, 1, 0));
  });

  it('rejects invalid fields', () => {
    const r25 = rate('25');
    expectLtcError(() => timecodeToFrames(tc(-1, 0, 0, 0), r25), 'INVALID_TIMECODE', /hours=-1/);
    expectLtcError(() => timecodeToFrames(tc(0, 60, 0, 0), r25), 'INVALID_TIMECODE', /minutes=60/);
    expectLtcError(() => timecodeToFrames(tc(0, 0, 60, 0), r25), 'INVALID_TIMECODE', /seconds=60/);
    expectLtcError(() => timecodeToFrames(tc(0, 0, 0, 25), r25), 'INVALID_TIMECODE', /frames=25/);
    expectLtcError(() => timecodeToFrames(tc(0, 0, 0, -1), r25), 'INVALID_TIMECODE');
    expectLtcError(() => timecodeToFrames(tc(1.5, 0, 0, 0), r25), 'INVALID_TIMECODE', /hours=1\.5/);
    expectLtcError(() => timecodeToFrames(tc(0, 0, 0, 1.2), r25), 'INVALID_TIMECODE', /frames=1\.2/);
  });

  it('rejects non-finite frame numbers', () => {
    expectLtcError(() => framesToTimecode(Number.NaN, rate('25'), false), 'INVALID_TIMECODE', /Invalid frame number/);
    expectLtcError(() => framesToTimecode(Number.POSITIVE_INFINITY, rate('25'), false), 'INVALID_TIMECODE');
  });
});

describe('drop-frame 29.97 conversions', () => {
  const r = rate('29.97');

  it('rejects dropped frame numbers', () => {
    expectLtcError(() => timecodeToFrames(tc(0, 1, 0, 0, true), r), 'DROPPED_FRAME', /00:01:00;00 does not exist/);
    expectLtcError(() => timecodeToFrames(tc(0, 1, 0, 1, true), r), 'DROPPED_FRAME', /00:01:00;01/);
    expectLtcError(() => timecodeToFrames(tc(1, 21, 0, 1, true), r), 'DROPPED_FRAME');
    // frame 02 is the first legal frame of the minute
    expect(timecodeToFrames(tc(0, 1, 0, 2, true), r)).toBe(1800);
    // every 10th minute keeps 00 and 01
    expect(timecodeToFrames(tc(0, 10, 0, 0, true), r)).toBe(17982);
    expect(timecodeToFrames(tc(0, 10, 0, 1, true), r)).toBe(17983);
    // frame numbers 0/1 are legal at second boundaries other than the minute start
    expect(timecodeToFrames(tc(0, 1, 1, 0, true), r)).toBe(1828);
  });

  it('converts fields to frame numbers at the known boundaries', () => {
    expect(timecodeToFrames(tc(0, 0, 0, 0, true), r)).toBe(0);
    expect(timecodeToFrames(tc(0, 0, 59, 29, true), r)).toBe(1799);
    expect(timecodeToFrames(tc(0, 1, 0, 2, true), r)).toBe(1800);
    expect(timecodeToFrames(tc(0, 2, 0, 2, true), r)).toBe(3598);
    expect(timecodeToFrames(tc(0, 9, 59, 29, true), r)).toBe(17981);
    expect(timecodeToFrames(tc(0, 10, 0, 0, true), r)).toBe(17982);
    expect(timecodeToFrames(tc(0, 59, 59, 29, true), r)).toBe(107891);
    expect(timecodeToFrames(tc(1, 0, 0, 0, true), r)).toBe(107892);
    expect(timecodeToFrames(tc(23, 59, 59, 29, true), r)).toBe(2_589_407);
  });

  it('converts frame numbers to fields, including skipped labels and wrap-around', () => {
    const cases: Array<[number, Timecode]> = [
      [0, tc(0, 0, 0, 0, true)],
      [1799, tc(0, 0, 59, 29, true)],
      [1800, tc(0, 1, 0, 2, true)],
      [1828, tc(0, 1, 1, 0, true)],
      [3597, tc(0, 1, 59, 29, true)],
      [3598, tc(0, 2, 0, 2, true)],
      [17981, tc(0, 9, 59, 29, true)],
      [17982, tc(0, 10, 0, 0, true)],
      [107891, tc(0, 59, 59, 29, true)],
      [107892, tc(1, 0, 0, 0, true)],
      [2_589_407, tc(23, 59, 59, 29, true)],
      [2_589_408, tc(0, 0, 0, 0, true)],
      [-1, tc(23, 59, 59, 29, true)],
    ];
    for (const [frameNumber, expected] of cases) {
      expect(framesToTimecode(frameNumber, r, true)).toEqual(expected);
    }
  });
});

describe('drop-frame 59.94 conversions', () => {
  const r = rate('59.94');

  it('rejects frames 00-03 of non-tenth minutes', () => {
    for (const f of [0, 1, 2, 3]) {
      expectLtcError(() => timecodeToFrames(tc(0, 1, 0, f, true), r), 'DROPPED_FRAME');
    }
    expect(timecodeToFrames(tc(0, 1, 0, 4, true), r)).toBe(3600);
    expect(timecodeToFrames(tc(0, 10, 0, 0, true), r)).toBe(35964);
  });

  it('round-trips known boundaries', () => {
    expect(timecodeToFrames(tc(0, 0, 59, 59, true), r)).toBe(3599);
    expect(timecodeToFrames(tc(1, 0, 0, 0, true), r)).toBe(215_784);
    expect(timecodeToFrames(tc(23, 59, 59, 59, true), r)).toBe(5_178_815);

    expect(framesToTimecode(3599, r, true)).toEqual(tc(0, 0, 59, 59, true));
    expect(framesToTimecode(3600, r, true)).toEqual(tc(0, 1, 0, 4, true));
    expect(framesToTimecode(7195, r, true)).toEqual(tc(0, 1, 59, 59, true));
    expect(framesToTimecode(7196, r, true)).toEqual(tc(0, 2, 0, 4, true));
    expect(framesToTimecode(7199, r, true)).toEqual(tc(0, 2, 0, 7, true));
    expect(framesToTimecode(35963, r, true)).toEqual(tc(0, 9, 59, 59, true));
    expect(framesToTimecode(35964, r, true)).toEqual(tc(0, 10, 0, 0, true));
    expect(framesToTimecode(215_784, r, true)).toEqual(tc(1, 0, 0, 0, true));
    expect(framesToTimecode(5_178_815, r, true)).toEqual(tc(23, 59, 59, 59, true));
    expect(framesToTimecode(5_178_816, r, true)).toEqual(tc(0, 0, 0, 0, true));
  });
});

describe('round-trip properties', () => {
  it('framesToTimecode and timecodeToFrames agree across all rates, drop-frame modes and 24h wrap', () => {
    for (const r of FRAME_RATES) {
      const modes = r.dropFrameAllowed ? [false, true] : [false];
      for (const dropFrame of modes) {
        const total = framesPer24Hours(r, dropFrame);
        const samples = [
          0,
          1,
          2,
          r.nominal - 1,
          r.nominal,
          600 * r.nominal - 1,
          600 * r.nominal,
          600 * r.nominal + 1,
          3600 * r.nominal,
          Math.floor(total / 3),
          Math.floor(total / 2),
          total - 2,
          total - 1,
          total,
          total + 17,
          -1,
          -total - 5,
        ];
        // deterministic pseudo-random frames across the whole day
        let seed = 1234567 + r.num + r.den + (dropFrame ? 91 : 0);
        for (let i = 0; i < 60; i++) {
          seed = (seed * 1103515245 + 12345) % 2147483648;
          samples.push(seed % total);
        }
        for (const f of samples) {
          const fields = framesToTimecode(f, r, dropFrame);
          expect(fields.dropFrame).toBe(dropFrame);
          const back = timecodeToFrames(fields, r);
          const wrapped = ((f % total) + total) % total;
          expect(back).toBe(wrapped);
          expect(framesToTimecode(back, r, dropFrame)).toEqual(fields);
        }
      }
    }
  });
});

describe('formatting', () => {
  it('formats NDF with colons and DF with semicolons, zero-padded', () => {
    expect(formatTimecodeValue(tc(1, 2, 3, 4, false))).toBe('01:02:03:04');
    expect(formatTimecodeValue(tc(23, 59, 59, 29, true))).toBe('23:59:59;29');
    expect(formatTimecodeValue(tc(0, 0, 0, 0, false))).toBe('00:00:00:00');
    expect(formatTimecode(90_000, rate('25'), false)).toBe('01:00:00:00');
    expect(formatTimecode(107_892, rate('29.97'), true)).toBe('01:00:00;00');
    expect(formatTimecode(0, rate('59.94'), true)).toBe('00:00:00;00');
  });
});

describe('framesForDuration', () => {
  it('rounds seconds to whole frames using the exact rational rate', () => {
    expect(framesForDuration(10, rate('25'))).toBe(250);
    expect(framesForDuration(10, rate('29.97'))).toBe(300);
    expect(framesForDuration(10, rate('23.976'))).toBe(240);
    expect(framesForDuration(10, rate('59.94'))).toBe(599);
    expect(framesForDuration(1, rate('23.976'))).toBe(24);
    expect(framesForDuration(0.04, rate('25'))).toBe(1);
    expect(framesForDuration(0.5, rate('25'))).toBe(13);
  });

  it('rejects invalid durations', () => {
    expectLtcError(() => framesForDuration(0, rate('25')), 'INVALID_OPTION', /positive number of seconds/);
    expectLtcError(() => framesForDuration(-5, rate('25')), 'INVALID_OPTION');
    expectLtcError(() => framesForDuration(Number.NaN, rate('25')), 'INVALID_OPTION');
    expectLtcError(() => framesForDuration(Number.POSITIVE_INFINITY, rate('25')), 'INVALID_OPTION');
    expectLtcError(() => framesForDuration(0.001, rate('25')), 'INVALID_OPTION', /shorter than one frame/);
    expectLtcError(() => framesForDuration('10' as unknown as number, rate('25')), 'INVALID_OPTION');
  });
});
