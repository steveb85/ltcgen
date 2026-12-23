import { LtcError } from './errors.js';
import {
  isPairedRate,
  usesPalLayout,
  timecodeToFrames,
  type FrameRate,
  type Timecode,
} from './timecode.js';

/** Bits in one LTC codeword. */
export const FRAME_BITS = 80;

/** Fixed sync word occupying bits 64-79, in transmission order. */
export const SYNC_WORD: readonly number[] = [0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1];

/** Binary group flags: BGF0/BGF2 describe the user-bit format, BGF1 is the wall-clock flag. */
export interface BinaryGroupFlags {
  bgf0: boolean;
  bgf1: boolean;
  bgf2: boolean;
}

export interface BuildFrameInput {
  timecode: Timecode;
  rate: FrameRate;
  /** 8 hex digits, most significant nibble = user bits field 1 (first transmitted). */
  userBits: string;
  bgf?: BinaryGroupFlags;
  colorFrame?: boolean;
}

export interface ParsedFrame {
  timecode: Timecode;
  frameNumber: number;
  colorFrame: boolean;
  /** 8 hex digits, first transmitted group first. */
  userBits: string;
  bgf: BinaryGroupFlags;
  /** Raw value at the polarity-correction/field-bit position (bit 27 or 59). */
  fieldBit: boolean;
  /** Even-parity check for non-paired rates; null when the bit carries the field LSB (>30 fps). */
  polarityOk: boolean | null;
}

const HEX8 = /^[0-9a-fA-F]{8}$/;

/**
 * Parse 8 hex digits into the eight 4-bit user-bit groups (field 1 first).
 * The first character maps to user bits field 1, the last to field 8.
 */
export function parseUserBitsHex(input: string): number[] {
  const text = input.trim().replace(/^0x/i, '');
  if (!HEX8.test(text)) {
    throw new LtcError(
      'INVALID_OPTION',
      `Invalid user bits "${input}": expected exactly 8 hex digits (for example "A1B2C3D4") or "date".`,
    );
  }
  const nibbles: number[] = [];
  for (const ch of text) nibbles.push(parseInt(ch, 16));
  return nibbles;
}

/** Format eight 4-bit user-bit groups (field 1 first) as 8 upper-case hex digits. */
export function userBitsToHex(nibbles: readonly number[]): string {
  if (nibbles.length !== 8) {
    throw new LtcError('INVALID_OPTION', 'User bits require exactly 8 nibbles.');
  }
  return nibbles.map((n) => (n & 0xf).toString(16).toUpperCase()).join('');
}

/**
 * Encode a date into user bits using the SMPTE 309M layout used by libltc:
 * days (units, tens), months (units, tens), year (units, tens, 2-digit),
 * then the 6-bit timezone code split across fields 7 and 8. UTC uses code 0.
 */
export function dateToUserBits(date: Date, timezoneCode = 0): string {
  if (Number.isNaN(date.getTime())) {
    throw new LtcError('INVALID_OPTION', 'Invalid date for user bits.');
  }
  const day = date.getUTCDate();
  const month = date.getUTCMonth() + 1;
  const year = ((date.getUTCFullYear() % 100) + 100) % 100;
  const tz = timezoneCode & 0x3f;
  const nibbles = [
    day % 10,
    Math.floor(day / 10),
    month % 10,
    Math.floor(month / 10),
    year % 10,
    Math.floor(year / 10),
    tz & 0xf,
    (tz >> 4) & 0xf,
  ];
  return userBitsToHex(nibbles);
}

/** Byte containing bits 0-7 of an LTC frame, packed LSB-first (bit 0 = bit 0). */
function packBits(bits: number[], start: number): number {
  let byte = 0;
  for (let i = 0; i < 8; i++) byte |= (bits[start + i]! & 1) << i;
  return byte;
}

/**
 * Build the raw 80 one-bit cells of an LTC frame from timecode fields.
 *
 * Layout (SMPTE ST 12-1):
 * - bits 0-3 frame units, 4-7 user1, 8-9 frame tens, 10 drop-frame, 11 color-frame, 12-15 user2
 * - bits 16-19 seconds units, 20-23 user3, 24-26 seconds tens, 27 flag, 28-31 user4
 * - bits 32-35 minutes units, 36-39 user5, 40-42 minutes tens, 43 flag, 44-47 user6
 * - bits 48-51 hours units, 52-55 user7, 56-57 hours tens, 58 BGF1, 59 flag, 60-63 user8
 * - bits 64-79 sync word 0011 1111 1111 1101
 *
 * Bit 27/59/43 semantics depend on the video system: 25 and 50 fps use the
 * PAL layout (BGF0=27, BGF2=43, polarity/field=59); other rates use the
 * NTSC layout (polarity/field=27, BGF0=43, BGF2=59). At rates above 30 fps
 * the polarity bit carries the least significant bit of the frame number
 * and the frame field holds frames/2 (frame-pair encoding, ST 12-1 §12.1).
 * Otherwise the polarity bit is set so the 80-bit word has even parity.
 */
export function buildFrameBits(input: BuildFrameInput): Uint8Array {
  const { timecode, rate } = input;
  const user = parseUserBitsHex(input.userBits);
  const bgf = input.bgf ?? { bgf0: false, bgf1: false, bgf2: false };
  const pal = usesPalLayout(rate);
  const paired = isPairedRate(rate);
  const bits: number[] = new Array<number>(FRAME_BITS).fill(0);

  const putNibble = (start: number, value: number): void => {
    for (let i = 0; i < 4; i++) bits[start + i] = (value >> i) & 1;
  };
  const putBits = (start: number, count: number, value: number): void => {
    for (let i = 0; i < count; i++) bits[start + i] = (value >> i) & 1;
  };

  const frames = timecode.frames;
  if (!Number.isInteger(frames) || frames < 0 || frames >= rate.nominal) {
    throw new LtcError(
      'INVALID_TIMECODE',
      `Frame value ${frames} is out of range for ${rate.label} fps (allowed whole numbers 0-${rate.nominal - 1}).`,
    );
  }
  const storedFrames = paired ? Math.floor(frames / 2) : frames;
  const fieldBit = frames & 1;

  putNibble(0, storedFrames % 10);
  putNibble(4, user[0]!);
  putBits(8, 2, Math.floor(storedFrames / 10));
  bits[10] = timecode.dropFrame ? 1 : 0;
  bits[11] = input.colorFrame ? 1 : 0;
  putNibble(12, user[1]!);

  putNibble(16, timecode.seconds % 10);
  putNibble(20, user[2]!);
  putBits(24, 3, Math.floor(timecode.seconds / 10));
  putNibble(28, user[3]!);

  putNibble(32, timecode.minutes % 10);
  putNibble(36, user[4]!);
  putBits(40, 3, Math.floor(timecode.minutes / 10));
  putNibble(44, user[5]!);

  putNibble(48, timecode.hours % 10);
  putNibble(52, user[6]!);
  putBits(56, 2, Math.floor(timecode.hours / 10));
  bits[58] = bgf.bgf1 ? 1 : 0;
  putNibble(60, user[7]!);

  for (let i = 0; i < 16; i++) bits[64 + i] = SYNC_WORD[i]!;

  // Rate-dependent flag bits, then the polarity/field bit.
  const bgf0Pos = pal ? 27 : 43;
  bits[bgf0Pos] = bgf.bgf0 ? 1 : 0;
  const bgf2Pos = pal ? 43 : 59;
  bits[bgf2Pos] = bgf.bgf2 ? 1 : 0;

  const polarityPos = pal ? 59 : 27;
  bits[polarityPos] = 0;
  if (paired) {
    bits[polarityPos] = fieldBit;
  } else {
    let ones = 0;
    for (const bit of bits) ones += bit;
    bits[polarityPos] = ones & 1;
  }

  const out = new Uint8Array(FRAME_BITS);
  for (let i = 0; i < FRAME_BITS; i++) out[i] = bits[i]!;
  return out;
}

/**
 * Parse an 80-bit LTC frame. Returns null when the frame is structurally
 * invalid (bad sync word, out-of-range BCD, illegal drop-frame label, etc.).
 */
export function parseFrameBits(bits: Uint8Array, rate: FrameRate): ParsedFrame | null {
  if (bits.length !== FRAME_BITS) return null;
  for (let i = 0; i < 16; i++) {
    if (bits[64 + i] !== SYNC_WORD[i]) return null;
  }

  const nibble = (start: number): number =>
    bits[start]! | (bits[start + 1]! << 1) | (bits[start + 2]! << 2) | (bits[start + 3]! << 3);
  const small = (start: number, count: number): number => {
    let value = 0;
    for (let i = 0; i < count; i++) value |= bits[start + i]! << i;
    return value;
  };

  const frameUnits = nibble(0);
  const frameTens = small(8, 2);
  const storedFrames = frameTens * 10 + frameUnits;
  if (frameUnits > 9 || storedFrames > 29) return null;

  const secUnits = nibble(16);
  const secTens = small(24, 3);
  const minUnits = nibble(32);
  const minTens = small(40, 3);
  const hourUnits = nibble(48);
  const hourTens = small(56, 2);
  if (secUnits > 9 || secTens > 5 || minUnits > 9 || minTens > 5 || hourUnits > 9 || hourTens > 2) {
    return null;
  }
  const hours = hourTens * 10 + hourUnits;
  const minutes = minTens * 10 + minUnits;
  const seconds = secTens * 10 + secUnits;
  if (hours > 23) return null;

  const dropFrame = bits[10] === 1;
  const colorFrame = bits[11] === 1;
  if (dropFrame && !rate.dropFrameAllowed) return null;

  const pal = usesPalLayout(rate);
  const paired = isPairedRate(rate);
  const polarityPos = pal ? 59 : 27;
  const rawBit = bits[polarityPos] === 1;
  const frames = paired ? storedFrames * 2 + (rawBit ? 1 : 0) : storedFrames;
  if (frames >= rate.nominal) return null;

  const timecode: Timecode = { hours, minutes, seconds, frames, dropFrame };
  let frameNumber: number;
  try {
    frameNumber = timecodeToFrames(timecode, rate);
  } catch {
    return null;
  }

  const userBits = userBitsToHex([
    nibble(4),
    nibble(12),
    nibble(20),
    nibble(28),
    nibble(36),
    nibble(44),
    nibble(52),
    nibble(60),
  ]);
  const bgf: BinaryGroupFlags = pal
    ? { bgf0: bits[27] === 1, bgf1: bits[58] === 1, bgf2: bits[43] === 1 }
    : { bgf0: bits[43] === 1, bgf1: bits[58] === 1, bgf2: bits[59] === 1 };

  let polarityOk: boolean | null = null;
  if (!paired) {
    let ones = 0;
    for (let i = 0; i < FRAME_BITS; i++) ones += bits[i]!;
    polarityOk = ones % 2 === 0;
  }

  return { timecode, frameNumber, colorFrame, userBits, bgf, fieldBit: rawBit, polarityOk };
}

/** Pack an LTC frame into its 10 wire bytes (bit 0 of byte 0 first) for debugging/tests. */
export function frameBitsToBytes(bits: Uint8Array): Uint8Array {
  if (bits.length !== FRAME_BITS) {
    throw new LtcError('INVALID_OPTION', 'An LTC frame is exactly 80 bits.');
  }
  const bytes = new Uint8Array(10);
  for (let i = 0; i < 10; i++) bytes[i] = packBits(Array.from(bits), i * 8);
  return bytes;
}

/** Unpack 10 wire bytes into 80 one-bit cells. */
export function frameBytesToBits(bytes: Uint8Array): Uint8Array {
  if (bytes.length !== 10) {
    throw new LtcError('INVALID_OPTION', 'An LTC frame is exactly 10 bytes.');
  }
  const bits = new Uint8Array(FRAME_BITS);
  for (let i = 0; i < FRAME_BITS; i++) bits[i] = (bytes[i >> 3]! >> (i & 7)) & 1;
  return bits;
}
