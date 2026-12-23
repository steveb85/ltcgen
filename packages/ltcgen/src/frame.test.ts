import { describe, expect, it } from 'vitest';
import { LtcError } from './errors.js';
import {
  buildFrameBits,
  dateToUserBits,
  FRAME_BITS,
  frameBitsToBytes,
  frameBytesToBits,
  parseFrameBits,
  parseUserBitsHex,
  SYNC_WORD,
  userBitsToHex,
  type BinaryGroupFlags,
  type BuildFrameInput,
} from './frame.js';
import { resolveFrameRate, type FrameRate, type Timecode } from './timecode.js';

const rate = (id: string): FrameRate => resolveFrameRate(id);
const tc = (hours: number, minutes: number, seconds: number, frames: number, dropFrame = false): Timecode => ({
  hours,
  minutes,
  seconds,
  frames,
  dropFrame,
});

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

function withBits(bits: Uint8Array, start: number, count: number, value: number): Uint8Array {
  const copy = bits.slice();
  for (let i = 0; i < count; i++) copy[start + i] = (value >> i) & 1;
  return copy;
}

function countOnes(bits: Uint8Array): number {
  let ones = 0;
  for (const bit of bits) ones += bit;
  return ones;
}

function build(overrides: Partial<BuildFrameInput> = {}): Uint8Array {
  return buildFrameBits({
    timecode: tc(1, 23, 45, 13),
    rate: rate('30'),
    userBits: '12345678',
    ...overrides,
  });
}

describe('user bits helpers', () => {
  it('parses 8 hex digits into field-1-first nibbles', () => {
    expect(parseUserBitsHex('A1B2C3D4')).toEqual([10, 1, 11, 2, 12, 3, 13, 4]);
    expect(parseUserBitsHex('0xdeadbeef')).toEqual([13, 14, 10, 13, 11, 14, 14, 15]);
    expect(parseUserBitsHex('  00ff00ff  ')).toEqual([0, 0, 15, 15, 0, 0, 15, 15]);
  });

  it('rejects anything that is not exactly 8 hex digits', () => {
    for (const bad of ['', '1234', '123456789', 'GGGGGGGG', 'A1B2-C3D4', '0x', '1234567g']) {
      expectLtcError(() => parseUserBitsHex(bad), 'INVALID_OPTION', /8 hex digits/);
    }
  });

  it('formats nibbles as upper-case hex, masking to 4 bits', () => {
    expect(userBitsToHex([10, 1, 11, 2, 12, 3, 13, 4])).toBe('A1B2C3D4');
    expect(userBitsToHex([0, 0, 0, 0, 0, 0, 0, 0])).toBe('00000000');
    expect(userBitsToHex([16, 31, 1, 2, 3, 4, 5, 6])).toBe('0F123456');
    expectLtcError(() => userBitsToHex([1, 2, 3]), 'INVALID_OPTION', /exactly 8 nibbles/);
  });

  it('encodes dates into the SMPTE 309M user-bit layout (UTC)', () => {
    expect(dateToUserBits(new Date('2026-12-23T00:00:00Z'))).toBe('32216200');
    expect(dateToUserBits(new Date('2000-01-05T12:00:00Z'))).toBe('50100000');
    expect(dateToUserBits(new Date('1999-11-30T00:00:00Z'))).toBe('03119900');
    // UTC date is used: 23:30 at UTC-5 is already the 24th in UTC
    expect(dateToUserBits(new Date('2026-12-23T23:30:00-05:00'))).toBe('42216200');
    expect(dateToUserBits(new Date('2026-12-23T00:00:00Z'), 0x25)).toBe('32216252');
    expect(dateToUserBits(new Date('2026-12-23T00:00:00Z'), 0x3f)).toBe('322162F3');
    expect(dateToUserBits(new Date('2026-12-23T00:00:00Z'), 0xff)).toBe('322162F3');
    expectLtcError(() => dateToUserBits(new Date('not a date')), 'INVALID_OPTION', /Invalid date/);
  });
});

describe('frame layout', () => {
  it('has 80 bits and the standard sync word', () => {
    expect(FRAME_BITS).toBe(80);
    expect(SYNC_WORD).toHaveLength(16);
    expect(SYNC_WORD.join('')).toBe('0011111111111101');
  });

  it('matches the published ST 12-1 example frame byte for byte', () => {
    // Time address 01:23:45:13 (30 fps), user bits 1-8, colour-frame flag set,
    // BGF0 and BGF2 set (the example frame uses the page/line multiplex flag pattern).
    const bits = build({
      timecode: tc(1, 23, 45, 13),
      rate: rate('30'),
      userBits: '12345678',
      colorFrame: true,
      bgf: { bgf0: true, bgf1: false, bgf2: true },
    });
    const bytes = frameBitsToBytes(bits);
    expect(Array.from(bytes)).toEqual([0x13, 0x29, 0x35, 0x4c, 0x53, 0x6a, 0x71, 0x88, 0xfc, 0xbf]);
    expect(Array.from(frameBytesToBits(bytes))).toEqual(Array.from(bits));
  });

  it('sets flag bits and user bits in their documented positions', () => {
    const bits = build({
      timecode: tc(23, 59, 59, 29, true),
      rate: rate('30'),
      userBits: 'A1B2C3D4',
      colorFrame: true,
    });
    // emit a 29.97 frame too, to check the DF flag
    const dfBits = buildFrameBits({
      timecode: tc(0, 1, 2, 29, true),
      rate: rate('29.97'),
      userBits: '00000000',
    });
    expect(bits[10]).toBe(1);
    expect(bits[11]).toBe(1);
    expect(dfBits[10]).toBe(1);
    expect(dfBits[11]).toBe(0);
    expect(Array.from(bits.slice(4, 8))).toEqual([0, 1, 0, 1]); // user1 = 0xA, LSB first
    expect(Array.from(bits.slice(60, 64))).toEqual([0, 0, 1, 0]); // user8 = 0x4, LSB first
    expect(Array.from(bits.slice(64, 80))).toEqual(Array.from(SYNC_WORD));
  });

  it('sets even parity in the polarity bit for rates up to 30 fps', () => {
    for (const id of ['23.976', '24', '25', '29.97', '30']) {
      for (const frame of [0, 1, 13, 24]) {
        const nominal = rate(id).nominal;
        if (frame >= nominal) continue;
        for (const dropFrame of rate(id).dropFrameAllowed ? [false, true] : [false]) {
          const bits = buildFrameBits({
            timecode: tc(12, 34, 56, frame, dropFrame),
            rate: rate(id),
            userBits: 'DEADBEEF',
            colorFrame: frame % 2 === 0,
            bgf: { bgf0: frame % 2 === 0, bgf1: false, bgf2: false },
          });
          expect(countOnes(bits) % 2).toBe(0);
          const parsed = parseFrameBits(bits, rate(id));
          expect(parsed).not.toBeNull();
          expect(parsed!.polarityOk).toBe(true);
        }
      }
    }
  });

  it('uses the PAL flag layout at 25 fps (BGF0=27, BGF2=43, polarity=59)', () => {
    const bgf: BinaryGroupFlags = { bgf0: true, bgf1: false, bgf2: false };
    const bits = build({ timecode: tc(12, 34, 56, 20), rate: rate('25'), userBits: '00000000', bgf });
    expect(bits[27]).toBe(1); // BGF0
    expect(bits[43]).toBe(0); // BGF2
    expect(bits[58]).toBe(0); // BGF1
    expect(countOnes(bits) % 2).toBe(0); // parity lives in bit 59

    const bgfTrue: BinaryGroupFlags = { bgf0: false, bgf1: true, bgf2: true };
    const bits2 = build({ timecode: tc(12, 34, 56, 20), rate: rate('25'), userBits: '00000000', bgf: bgfTrue });
    expect(bits2[27]).toBe(0);
    expect(bits2[43]).toBe(1);
    expect(bits2[58]).toBe(1);

    const parsed = parseFrameBits(bits2, rate('25'));
    expect(parsed!.bgf).toEqual(bgfTrue);
    const parsed1 = parseFrameBits(bits, rate('25'));
    expect(parsed1!.bgf).toEqual(bgf);
  });

  it('uses the NTSC flag layout at other rates (polarity=27, BGF0=43, BGF2=59, BGF1=58)', () => {
    const bgf: BinaryGroupFlags = { bgf0: true, bgf1: true, bgf2: true };
    const bits = build({ timecode: tc(1, 2, 3, 4), rate: rate('30'), userBits: '00000000', bgf });
    expect(bits[43]).toBe(1);
    expect(bits[58]).toBe(1);
    expect(bits[59]).toBe(1);
    expect(countOnes(bits) % 2).toBe(0);
    const parsed = parseFrameBits(bits, rate('30'));
    expect(parsed!.bgf).toEqual(bgf);
  });

  it('encodes frame pairs with the field bit above 30 fps (ST 12-1 12.1)', () => {
    for (const [id, nominal] of [
      ['47.952', 48],
      ['48', 48],
      ['50', 50],
      ['59.94', 60],
      ['60', 60],
    ] as const) {
      const r = rate(id);
      const pal = r.id === '50';
      const polarityPos = pal ? 59 : 27;
      for (const frame of [0, 1, 2, nominal - 2, nominal - 1]) {
        const bits = buildFrameBits({
          timecode: tc(10, 20, 30, frame, false),
          rate: r,
          userBits: 'CAFEBABE',
          colorFrame: true,
        });
        const stored = Math.floor(frame / 2);
        const units = bits[0]! + 2 * bits[1]! + 4 * bits[2]! + 8 * bits[3]!;
        const tens = bits[8]! + 2 * bits[9]!;
        expect(units + 10 * tens).toBe(stored);
        expect(bits[polarityPos]).toBe(frame & 1);
        const parsed = parseFrameBits(bits, r);
        expect(parsed).not.toBeNull();
        expect(parsed!.timecode).toEqual(tc(10, 20, 30, frame, false));
        expect(parsed!.polarityOk).toBeNull();
        expect(parsed!.fieldBit).toBe((frame & 1) === 1);
        expect(parsed!.userBits).toBe('CAFEBABE');
        expect(parsed!.colorFrame).toBe(true);
        expect(parsed!.bgf).toEqual({ bgf0: false, bgf1: false, bgf2: false });
      }
    }
  });

  it('parses 50 fps with the PAL layout (BGF0 at 27, BGF2 at 43, field bit at 59)', () => {
    const bits = buildFrameBits({
      timecode: tc(0, 0, 0, 1, false),
      rate: rate('50'),
      userBits: '00000000',
      bgf: { bgf0: true, bgf1: true, bgf2: true },
    });
    expect(bits[27]).toBe(1); // BGF0
    expect(bits[43]).toBe(1); // BGF2
    expect(bits[58]).toBe(1); // BGF1
    expect(bits[59]).toBe(1); // field bit (frame 1 is odd)
    const parsed = parseFrameBits(bits, rate('50'));
    expect(parsed!.timecode).toEqual(tc(0, 0, 0, 1, false));
    expect(parsed!.bgf).toEqual({ bgf0: true, bgf1: true, bgf2: true });
  });

  it('supports drop-frame frames at 29.97 and 59.94', () => {
    const bits29 = buildFrameBits({ timecode: tc(0, 1, 0, 2, true), rate: rate('29.97'), userBits: '01020304' });
    const parsed29 = parseFrameBits(bits29, rate('29.97'));
    expect(parsed29!.timecode).toEqual(tc(0, 1, 0, 2, true));
    expect(parsed29!.frameNumber).toBe(1800);
    expect(parsed29!.userBits).toBe('01020304');

    const bits59 = buildFrameBits({ timecode: tc(23, 59, 59, 58, true), rate: rate('59.94'), userBits: 'AABBCCDD' });
    const parsed59 = parseFrameBits(bits59, rate('59.94'));
    expect(parsed59!.timecode).toEqual(tc(23, 59, 59, 58, true));
    expect(parsed59!.frameNumber).toBe(5_178_814);
  });

  it('rejects invalid timecode frame values when building', () => {
    expectLtcError(() => build({ timecode: tc(0, 0, 0, -1) }), 'INVALID_TIMECODE', /out of range/);
    expectLtcError(() => build({ timecode: tc(0, 0, 0, 30) }), 'INVALID_TIMECODE');
    expectLtcError(() => build({ timecode: tc(0, 0, 0, 25), rate: rate('25') }), 'INVALID_TIMECODE');
    expectLtcError(() => build({ timecode: tc(0, 0, 0, 1.5) }), 'INVALID_TIMECODE', /whole numbers/);
    expectLtcError(() => build({ timecode: tc(0, 0, 0, 60), rate: rate('59.94') }), 'INVALID_TIMECODE');
  });
});

describe('parseFrameBits validation', () => {
  const valid = build();
  const r30 = rate('30');

  it('returns null for wrong lengths or a corrupted sync word', () => {
    expect(parseFrameBits(valid.slice(0, 79), r30)).toBeNull();
    expect(parseFrameBits(new Uint8Array(81), r30)).toBeNull();
    const badSync = withBits(valid, 64, 1, 1); // first sync bit must be 0
    expect(parseFrameBits(badSync, r30)).toBeNull();
    const badSyncEnd = withBits(valid, 79, 1, 0); // last sync bit must be 1
    expect(parseFrameBits(badSyncEnd, r30)).toBeNull();
  });

  it('returns null for invalid BCD digits in each field', () => {
    expect(parseFrameBits(withBits(valid, 0, 4, 10), r30)).toBeNull(); // frame units
    expect(parseFrameBits(withBits(withBits(valid, 8, 2, 3), 0, 4, 0), r30)).toBeNull(); // frame tens 3 -> 30
    expect(parseFrameBits(withBits(valid, 16, 4, 10), r30)).toBeNull(); // seconds units
    expect(parseFrameBits(withBits(valid, 24, 3, 6), r30)).toBeNull(); // seconds tens
    expect(parseFrameBits(withBits(valid, 32, 4, 10), r30)).toBeNull(); // minutes units
    expect(parseFrameBits(withBits(valid, 40, 3, 6), r30)).toBeNull(); // minutes tens
    expect(parseFrameBits(withBits(valid, 48, 4, 10), r30)).toBeNull(); // hours units
    expect(parseFrameBits(withBits(valid, 56, 2, 3), r30)).toBeNull(); // hours tens
    expect(parseFrameBits(withBits(withBits(valid, 56, 2, 2), 48, 4, 4), r30)).toBeNull(); // 24 hours
  });

  it('returns null for drop-frame flag at non-drop-frame rates and dropped labels', () => {
    const r25 = rate('25');
    const bits25 = build({ rate: r25, timecode: tc(1, 2, 3, 4) });
    expect(parseFrameBits(withBits(bits25, 10, 1, 1), r25)).toBeNull();

    const r29 = rate('29.97');
    const illegal = buildFrameBits({ timecode: tc(0, 1, 0, 0, true), rate: r29, userBits: '00000000' });
    expect(parseFrameBits(illegal, r29)).toBeNull();
  });

  it('returns null when the frame number is outside the rate range', () => {
    const r25 = rate('25');
    const bits25 = build({ rate: r25, timecode: tc(1, 2, 3, 4) });
    const tooHigh = withBits(withBits(bits25, 8, 2, 2), 0, 4, 5); // 25 frames at 25 fps
    expect(parseFrameBits(tooHigh, r25)).toBeNull();

    const r50 = rate('50');
    const bits50 = buildFrameBits({ timecode: tc(0, 0, 0, 1), rate: r50, userBits: '00000000' });
    const overflow = withBits(withBits(withBits(bits50, 8, 2, 2), 0, 4, 9), 59, 1, 1); // stored 29, field 1 -> 59 >= 50
    expect(parseFrameBits(overflow, r50)).toBeNull();
    const exact = withBits(withBits(withBits(bits50, 8, 2, 2), 0, 4, 5), 59, 1, 0); // stored 25, field 0 -> 50 >= 50
    expect(parseFrameBits(exact, r50)).toBeNull();
    const maxValid = withBits(withBits(withBits(bits50, 8, 2, 2), 0, 4, 4), 59, 1, 1); // stored 24, field 1 -> 49
    expect(parseFrameBits(maxValid, r50)!.timecode.frames).toBe(49);
  });

  it('reports a parity failure through polarityOk instead of rejecting the frame', () => {
    const flipped = withBits(valid, 27, 1, valid[27] === 1 ? 0 : 1);
    const parsed = parseFrameBits(flipped, r30);
    expect(parsed).not.toBeNull();
    expect(parsed!.polarityOk).toBe(false);

    const bits25 = build({ rate: rate('25'), timecode: tc(1, 2, 3, 4) });
    const flipped25 = withBits(bits25, 59, 1, bits25[59] === 1 ? 0 : 1);
    expect(parseFrameBits(flipped25, rate('25'))!.polarityOk).toBe(false);
  });

  it('decodes default flags and user bits to zero when absent', () => {
    const parsed = parseFrameBits(build({ colorFrame: undefined }), r30);
    expect(parsed!.colorFrame).toBe(false);
    expect(parsed!.bgf).toEqual({ bgf0: false, bgf1: false, bgf2: false });
  });
});

describe('wire packing helpers', () => {
  it('round-trips 80 bits through 10 bytes', () => {
    const bits = build();
    const bytes = frameBitsToBytes(bits);
    expect(bytes).toHaveLength(10);
    expect(Array.from(frameBytesToBits(bytes))).toEqual(Array.from(bits));
  });

  it('rejects wrong lengths', () => {
    expectLtcError(() => frameBitsToBytes(new Uint8Array(79)), 'INVALID_OPTION', /80 bits/);
    expectLtcError(() => frameBitsToBytes(new Uint8Array(81)), 'INVALID_OPTION');
    expectLtcError(() => frameBytesToBits(new Uint8Array(9)), 'INVALID_OPTION', /10 bytes/);
    expectLtcError(() => frameBytesToBits(new Uint8Array(11)), 'INVALID_OPTION');
  });
});
