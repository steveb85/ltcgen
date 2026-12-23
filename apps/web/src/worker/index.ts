/// <reference lib="webworker" />
import {
  createLtcStream,
  createWavHeader,
  decodeLtc,
  encodePcmChunk,
  formatTimecodeValue,
  resolveOptions,
  wavInfo,
} from 'ltcgen';
import { PeakCollector } from '../lib/peaks.js';
import type { VerifySummary, WorkerOutMessage, WorkerStartMessage } from '../lib/protocol.js';

/** Verification decodes the clip in memory, so skip it for very long clips. */
const VERIFY_MAX_SAMPLES = 24_000_000; // 500 s at 48 kHz

const ctx = self as unknown as DedicatedWorkerGlobalScope;

function post(message: WorkerOutMessage, transfer: Transferable[] = []): void {
  ctx.postMessage(message, transfer);
}

ctx.onmessage = (event: MessageEvent<WorkerStartMessage>) => {
  const message = event.data;
  if (!message || message.type !== 'start') return;
  try {
    const options = message.options;
    const resolved = resolveOptions(options);
    const info = wavInfo(options);
    const header = createWavHeader(resolved);

    post({ type: 'started', totalBytes: info.fileBytes });
    post({ type: 'chunk', buffer: header.buffer as ArrayBuffer }, [header.buffer as ArrayBuffer]);

    let received = header.length;
    const peakCollector = new PeakCollector(resolved.totalSamples);
    const verifySamples = resolved.totalSamples <= VERIFY_MAX_SAMPLES ? new Float32Array(resolved.totalSamples) : null;
    let verifyOffset = 0;

    for (const samples of createLtcStream(options)) {
      peakCollector.push(samples);
      if (verifySamples) {
        verifySamples.set(samples, verifyOffset);
        verifyOffset += samples.length;
      }
      const pcm = encodePcmChunk(samples, resolved.bitDepth, resolved.channels);
      const buffer = pcm.buffer as ArrayBuffer;
      post({ type: 'chunk', buffer }, [buffer]);
      received += buffer.byteLength;
      post({ type: 'progress', received, totalBytes: info.fileBytes });
    }

    let verify: VerifySummary;
    if (verifySamples) {
      const decoded = decodeLtc(verifySamples, { sampleRate: resolved.sampleRate, fps: resolved.rate });
      const first = decoded.frames[0];
      const last = decoded.frames[decoded.frames.length - 1];
      const expectedFirst = formatTimecodeValue(resolved.startTimecode);
      const expectedLast = formatTimecodeValue(resolved.lastTimecode);
      const firstText = first ? formatTimecodeValue(first.timecode) : null;
      const lastText = last ? formatTimecodeValue(last.timecode) : null;
      const rate = decoded.rate ?? resolved.rate;
      verify = {
        skipped: false,
        ok:
          decoded.frames.length === resolved.frames &&
          firstText === expectedFirst &&
          lastText === expectedLast,
        frames: decoded.frames.length,
        expectedFrames: resolved.frames,
        first: firstText,
        last: lastText,
        expectedFirst,
        expectedLast,
        rate: rate.id ?? `${rate.num}/${rate.den}`,
        userBits: first ? first.userBits : null,
        colorFrame: first ? first.colorFrame : null,
      };
    } else {
      verify = {
        skipped: true,
        reason: `Round-trip decoding is skipped for clips longer than ${Math.round(VERIFY_MAX_SAMPLES / resolved.sampleRate)} s of audio.`,
      };
    }

    const envelope = peakCollector.finish();
    post(
      { type: 'done', totalBytes: info.fileBytes, verify, peaks: envelope },
      [envelope.min.buffer as ArrayBuffer, envelope.max.buffer as ArrayBuffer],
    );
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
