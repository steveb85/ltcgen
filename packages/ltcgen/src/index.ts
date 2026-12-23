/**
 * ltcgen — generate SMPTE Linear Timecode (LTC) audio and WAV files.
 *
 * Pure TypeScript, zero runtime dependencies; runs in Node.js >= 22 and in
 * browsers / Web Workers.
 */

export { LtcError, type LtcErrorCode } from './errors.js';

export {
  FRAME_RATE_IDS,
  STANDARD_FRAME_RATE_IDS,
  EXTENDED_FRAME_RATE_IDS,
  DROP_FRAME_RATE_IDS,
  FRAME_RATES,
  resolveFrameRate,
  frameRateValue,
  isPairedRate,
  usesPalLayout,
  assertDropFrameAllowed,
  parseTimecode,
  framesPer24Hours,
  timecodeToFrames,
  framesToTimecode,
  formatTimecodeValue,
  formatTimecode,
  framesForDuration,
  type FrameRate,
  type FrameRateId,
  type FpsInput,
  type Timecode,
  type ParsedTimecode,
  type TimecodeParseOptions,
} from './timecode.js';

export {
  FRAME_BITS,
  SYNC_WORD,
  parseUserBitsHex,
  userBitsToHex,
  dateToUserBits,
  buildFrameBits,
  parseFrameBits,
  frameBitsToBytes,
  frameBytesToBits,
  type BinaryGroupFlags,
  type BuildFrameInput,
  type ParsedFrame,
} from './frame.js';

export {
  DEFAULT_OPTIONS,
  resolveOptions,
  boundarySample,
  type BitDepth,
  type Waveform,
  type LtcOptions,
  type ResolvedOptions,
} from './options.js';

export { generateLtc, createLtcStream } from './encode.js';

export {
  WAV_HEADER_BYTES,
  wavInfo,
  createWavHeader,
  encodePcmChunk,
  bytesPerSample,
  createWavStream,
  renderWav,
  type WavInfo,
} from './wav.js';

export {
  decodeLtc,
  type DecodeOptions,
  type DecodeResult,
  type DecodedFrame,
} from './decode.js';
