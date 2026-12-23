/** Default number of min/max buckets used by the waveform preview. */
export const DEFAULT_PEAK_BUCKETS = 1200;

export interface PeakEnvelope {
  /** Minimum sample value in each bucket. */
  min: Float32Array;
  /** Maximum sample value in each bucket. */
  max: Float32Array;
}

/**
 * Incrementally collect min/max waveform peaks in fixed-size sample buckets.
 * Used by the generation worker to feed the waveform preview without keeping
 * the whole clip in memory.
 */
export class PeakCollector {
  readonly bucketCount: number;
  readonly min: Float32Array;
  readonly max: Float32Array;
  private readonly bucketSize: number;
  private samplesSeen = 0;

  constructor(totalSamples: number, maxBuckets = DEFAULT_PEAK_BUCKETS) {
    const safeTotal = Math.max(1, Math.floor(totalSamples));
    const buckets = Math.max(1, Math.min(Math.floor(maxBuckets), safeTotal));
    this.bucketCount = buckets;
    this.bucketSize = Math.ceil(safeTotal / buckets);
    this.min = new Float32Array(buckets);
    this.max = new Float32Array(buckets);
    this.min.fill(0);
    this.max.fill(0);
    // used[i] tracks whether bucket i has been written yet
    this.used = new Uint8Array(buckets);
  }

  private used: Uint8Array;

  /** Feed the next sequential chunk of mono samples. */
  push(samples: Float32Array): void {
    for (let i = 0; i < samples.length; i++) {
      const bucket = Math.min(this.bucketCount - 1, Math.floor((this.samplesSeen + i) / this.bucketSize));
      const v = samples[i]!;
      if (this.used[bucket] === 0) {
        this.min[bucket] = v;
        this.max[bucket] = v;
        this.used[bucket] = 1;
      } else {
        if (v < this.min[bucket]!) this.min[bucket] = v;
        if (v > this.max[bucket]!) this.max[bucket] = v;
      }
    }
    this.samplesSeen += samples.length;
  }

  /** Finalize: unused trailing buckets are duplicated from the last used bucket (zero if empty). */
  finish(): PeakEnvelope {
    let lastMin = 0;
    let lastMax = 0;
    for (let i = 0; i < this.bucketCount; i++) {
      if (this.used[i] === 1) {
        lastMin = this.min[i]!;
        lastMax = this.max[i]!;
      } else {
        this.min[i] = lastMin;
        this.max[i] = lastMax;
      }
    }
    return { min: this.min, max: this.max };
  }
}
