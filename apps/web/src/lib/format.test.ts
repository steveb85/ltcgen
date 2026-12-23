import { describe, expect, it } from 'vitest';
import { errorMessage, formatBytes, formatDurationLong } from './format.js';

describe('formatBytes', () => {
  it('formats bytes, kB, MB, GB and TB with sensible precision', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(999)).toBe('999 B');
    expect(formatBytes(1000)).toBe('1 kB');
    expect(formatBytes(1540)).toBe('1.54 kB');
    expect(formatBytes(46300)).toBe('46.3 kB');
    expect(formatBytes(123456)).toBe('123 kB');
    expect(formatBytes(960068)).toBe('960 kB');
    expect(formatBytes(1_500_000)).toBe('1.5 MB');
    expect(formatBytes(250_000_000)).toBe('250 MB');
    expect(formatBytes(2_500_000_000)).toBe('2.5 GB');
    expect(formatBytes(1_500_000_000_000)).toBe('1.5 TB');
    expect(formatBytes(2_000_000_000_000_000)).toBe('2000 TB');
  });

  it('returns a dash for invalid sizes', () => {
    expect(formatBytes(-1)).toBe('—');
    expect(formatBytes(Number.NaN)).toBe('—');
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe('—');
  });
});

describe('formatDurationLong', () => {
  it('formats seconds, minutes and hours', () => {
    expect(formatDurationLong(0)).toBe('0.000 s');
    expect(formatDurationLong(0.04025)).toBe('0.040 s');
    expect(formatDurationLong(10)).toBe('10.000 s');
    expect(formatDurationLong(59.9999)).toBe('1 m 00.000 s');
    expect(formatDurationLong(60.5)).toBe('1 m 00.500 s');
    expect(formatDurationLong(125.25)).toBe('2 m 05.250 s');
    expect(formatDurationLong(3599.999)).toBe('59 m 59.999 s');
    expect(formatDurationLong(3600)).toBe('1 h 00 m 00.000 s');
    expect(formatDurationLong(3661.5)).toBe('1 h 01 m 01.500 s');
  });

  it('returns a dash for invalid durations', () => {
    expect(formatDurationLong(-0.5)).toBe('—');
    expect(formatDurationLong(Number.NaN)).toBe('—');
  });
});

describe('errorMessage', () => {
  it('extracts messages from Errors and stringifies other values', () => {
    expect(errorMessage(new Error('boom'))).toBe('boom');
    expect(errorMessage(new TypeError('bad type'))).toBe('bad type');
    expect(errorMessage('plain string')).toBe('plain string');
    expect(errorMessage(42)).toBe('42');
  });
});
