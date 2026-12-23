import type { LtcOptions } from 'ltcgen';

/** Message sent from the page to the generation worker. */
export interface WorkerStartMessage {
  type: 'start';
  options: LtcOptions;
}

export type VerifySummary =
  | { skipped: true; reason: string }
  | {
      skipped: false;
      ok: boolean;
      frames: number;
      expectedFrames: number;
      first: string | null;
      last: string | null;
      expectedFirst: string;
      expectedLast: string;
      rate: string;
      userBits: string | null;
      colorFrame: boolean | null;
    };

/** Messages sent from the generation worker back to the page. */
export type WorkerOutMessage =
  | { type: 'started'; totalBytes: number }
  | { type: 'chunk'; buffer: ArrayBuffer }
  | { type: 'progress'; received: number; totalBytes: number }
  | { type: 'done'; totalBytes: number; verify: VerifySummary; peaks: { min: Float32Array; max: Float32Array } }
  | { type: 'error'; message: string };
