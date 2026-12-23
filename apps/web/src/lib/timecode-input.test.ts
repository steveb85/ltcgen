import { describe, expect, it } from 'vitest';
import { resolveFrameRate } from 'ltcgen';
import {
  maskTimecodeInput,
  validateDurationTimecode,
  validateTimecodeField,
} from './timecode-input.js';

const r25 = resolveFrameRate('25');
const r2997 = resolveFrameRate('29.97');
const r5994 = resolveFrameRate('59.94');

describe('maskTimecodeInput', () => {
  it('inserts separators as digits are typed', () => {
    expect(maskTimecodeInput('', false)).toEqual({ value: '', dropFrame: null });
    expect(maskTimecodeInput('0', false)).toEqual({ value: '0', dropFrame: null });
    expect(maskTimecodeInput('01', false)).toEqual({ value: '01', dropFrame: null });
    expect(maskTimecodeInput('010', false)).toEqual({ value: '01:0', dropFrame: null });
    expect(maskTimecodeInput('0100', false)).toEqual({ value: '01:00', dropFrame: null });
    expect(maskTimecodeInput('01000', false)).toEqual({ value: '01:00:0', dropFrame: null });
    expect(maskTimecodeInput('010000', false)).toEqual({ value: '01:00:00', dropFrame: null });
    expect(maskTimecodeInput('0100000', false)).toEqual({ value: '01:00:00:0', dropFrame: null });
    expect(maskTimecodeInput('01000000', false)).toEqual({ value: '01:00:00:00', dropFrame: null });
  });

  it('uses a semicolon before frames when drop-frame is active', () => {
    expect(maskTimecodeInput('0100000', true)).toEqual({ value: '01:00:00;0', dropFrame: null });
    expect(maskTimecodeInput('01000000', true)).toEqual({ value: '01:00:00;00', dropFrame: null });
    // Only the frames separator changes; earlier separators stay colons.
    expect(maskTimecodeInput('12345678', true).value).toBe('12:34:56;78');
  });

  it('detects drop-frame on/off from typed separators', () => {
    expect(maskTimecodeInput('01:00:00;05', false)).toEqual({ value: '01:00:00;05', dropFrame: true });
    // a complete non-drop timecode (colon before frames) turns drop-frame off
    expect(maskTimecodeInput('01:00:00:05', true)).toEqual({ value: '01:00:00:05', dropFrame: false });
    expect(maskTimecodeInput('010000;05', false)).toEqual({ value: '01:00:00;05', dropFrame: true });
  });

  it('keeps drop-frame on while the mask inserts separators during typing', () => {
    // partial input with mask-inserted colons must not switch drop-frame off
    expect(maskTimecodeInput('01:0', true)).toEqual({ value: '01:0', dropFrame: null });
    expect(maskTimecodeInput('01:00:00:0', true).dropFrame).toBeNull();
    expect(maskTimecodeInput('01:00:00:0', true).value).toBe('01:00:00;0');
    expect(maskTimecodeInput('01000000', true)).toEqual({ value: '01:00:00;00', dropFrame: null });
    expect(maskTimecodeInput('01:00:00:0', false)).toEqual({ value: '01:00:00:0', dropFrame: null });
  });

  it('strips non-digits, truncates to eight digits and pads nothing', () => {
    expect(maskTimecodeInput('ab12-cd34', false)).toEqual({ value: '12:34', dropFrame: null });
    expect(maskTimecodeInput('0102030405', false)).toEqual({ value: '01:02:03:04', dropFrame: null });
    expect(maskTimecodeInput('   ', false)).toEqual({ value: '', dropFrame: null });
  });
});

describe('validateTimecodeField', () => {
  it('accepts complete timecodes and returns normalized text plus frame number', () => {
    expect(validateTimecodeField('01:00:00:00', r25, false)).toEqual({
      ok: true,
      formatted: '01:00:00:00',
      frames: 90000,
    });
    expect(validateTimecodeField(' 01:00:00:00 ', r25, false)).toEqual({
      ok: true,
      formatted: '01:00:00:00',
      frames: 90000,
    });
    expect(validateTimecodeField('00:01:00;02', r2997, true)).toEqual({
      ok: true,
      formatted: '00:01:00;02',
      frames: 1800,
    });
    // Semicolon in the text is ignored when the drop-frame flag is off.
    expect(validateTimecodeField('01:00:00;00', r25, false)).toEqual({
      ok: true,
      formatted: '01:00:00:00',
      frames: 90000,
    });
  });

  it('accepts zero only when allowZero is set', () => {
    expect(validateTimecodeField('00:00:00:00', r25, false)).toEqual({
      ok: false,
      message: 'Timecode must be greater than 00:00:00:00.',
    });
    expect(validateTimecodeField('00:00:00:00', r25, false, { allowZero: true })).toEqual({
      ok: true,
      formatted: '00:00:00:00',
      frames: 0,
    });
  });

  it('reports parse errors for malformed or partial input', () => {
    const partial = validateTimecodeField('01:00:0', r25, false);
    expect(partial.ok).toBe(false);
    if (!partial.ok) expect(partial.message).toMatch(/Invalid timecode/);
  });

  it('requires all four fields in two-digit form', () => {
    const short = validateTimecodeField('1:2:3:4', r25, false);
    expect(short).toEqual({
      ok: false,
      message: 'Enter all four fields: HH:MM:SS:FF (or HH:MM:SS;FF for drop-frame).',
    });
  });

  it('reports field range errors from the core parser', () => {
    const hours = validateTimecodeField('24:00:00:00', r25, false);
    expect(hours.ok).toBe(false);
    if (!hours.ok) expect(hours.message).toMatch(/hours must be 00-23/);

    const frames = validateTimecodeField('00:00:00:25', r25, false);
    expect(frames.ok).toBe(false);
    if (!frames.ok) expect(frames.message).toMatch(/frames must be 00-24/);
  });

  it('rejects dropped frame numbers in drop-frame timecode', () => {
    const dropped = validateTimecodeField('00:01:00;00', r2997, true);
    expect(dropped.ok).toBe(false);
    if (!dropped.ok) expect(dropped.message).toMatch(/Dropped frame number/);

    const legal = validateTimecodeField('00:10:00;00', r2997, true);
    expect(legal.ok).toBe(true);

    const legal5994 = validateTimecodeField('01:00:00;00', r5994, true);
    expect(legal5994.ok).toBe(true);
  });
});

describe('validateDurationTimecode', () => {
  it('accepts positive durations and rejects zero', () => {
    expect(validateDurationTimecode('00:00:10:00', r25, false)).toEqual({
      ok: true,
      formatted: '00:00:10:00',
      frames: 250,
    });
    expect(validateDurationTimecode('00:01:00;02', r2997, true)).toEqual({
      ok: true,
      formatted: '00:01:00;02',
      frames: 1800,
    });
    const zero = validateDurationTimecode('00:00:00:00', r25, false);
    expect(zero.ok).toBe(false);
    if (!zero.ok) expect(zero.message).toMatch(/must be greater than 00:00:00:00/);
  });
});
