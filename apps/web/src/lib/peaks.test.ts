import { describe, expect, it } from 'vitest';
import { PeakCollector } from './peaks.js';

describe('PeakCollector', () => {
  it('collects min/max per bucket across multiple chunks', () => {
    // 8 samples, 4 buckets -> 2 samples per bucket
    const collector = new PeakCollector(8, 4);
    expect(collector.bucketCount).toBe(4);
    collector.push(Float32Array.from([0.1, -0.2, 0.5, 0.25]));
    collector.push(Float32Array.from([-0.5, -0.1, 0.9, 0.3]));
    const env = collector.finish();
    expect(Array.from(env.min)).toEqual(Array.from(Float32Array.from([-0.2, 0.25, -0.5, 0.3])));
    expect(Array.from(env.max)).toEqual(Array.from(Float32Array.from([0.1, 0.5, -0.1, 0.9])));
  });

  it('duplicates the last used bucket into trailing unused buckets', () => {
    // 25 samples, 10 buckets requested -> bucket size 3 -> buckets 0..8 used, 9 unused
    const collector = new PeakCollector(25, 10);
    expect(collector.bucketCount).toBe(10);
    const samples = new Float32Array(25);
    for (let i = 0; i < samples.length; i++) samples[i] = i;
    collector.push(samples);
    const env = collector.finish();
    // bucket 8 holds the single sample 24; bucket 9 copies it
    expect(env.min[8]).toBe(24);
    expect(env.max[8]).toBe(24);
    expect(env.min[9]).toBe(24);
    expect(env.max[9]).toBe(24);
    // bucket 0 holds 0, 1, 2
    expect(env.min[0]).toBe(0);
    expect(env.max[0]).toBe(2);
  });

  it('clamps the bucket count to the sample count', () => {
    const one = new PeakCollector(3, 100);
    expect(one.bucketCount).toBe(3);
    one.push(Float32Array.from([-0.25, 0.75, 0.5]));
    expect(Array.from(one.finish().min)).toEqual([-0.25, 0.75, 0.5]);
  });

  it('handles empty, zero, fractional and negative sample counts safely', () => {
    const empty = new PeakCollector(0, 10);
    expect(empty.bucketCount).toBe(1);
    const env = empty.finish();
    expect(Array.from(env.min)).toEqual([0]);
    expect(Array.from(env.max)).toEqual([0]);

    const frac = new PeakCollector(3.5, 12);
    expect(frac.bucketCount).toBe(3);

    const negative = new PeakCollector(-5, 0);
    expect(negative.bucketCount).toBe(1);
    expect(Array.from(negative.finish().max)).toEqual([0]);
  });
});
