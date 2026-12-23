import {
  FRAME_RATE_IDS,
  formatTimecodeValue,
  parseTimecode,
  resolveFrameRate,
  resolveOptions,
  timecodeToFrames,
  wavInfo,
  LtcError,
  type BitDepth,
  type FrameRate,
  type LtcOptions,
  type Waveform,
} from 'ltcgen';
import { errorMessage } from './format.js';

export const BUILTIN_FPS_IDS: readonly string[] = FRAME_RATE_IDS;
export const SAMPLE_RATE_OPTIONS = [44100, 48000, 96000, 192000] as const;
export const BIT_DEPTH_OPTIONS: readonly BitDepth[] = [16, 24, 32, '32f'];
export const WAVEFORM_OPTIONS: readonly Waveform[] = ['square', 'sine', 'rounded'];

export const DF_NOTICE = 'Drop frame is only available at 29.97 and 59.94 fps — using non-drop-frame.';

export type DurationMode = 'seconds' | 'frames' | 'tc' | 'end';

/** UI-facing configuration. Converts 1:1 to the core library's LtcOptions. */
export interface UiConfig {
  /** Built-in frame rate id (`"25"`, `"29.97"`, …) or a canonical rational (`"40/1"`). */
  fps: string;
  dropFrame: boolean;
  start: string;
  durationMode: DurationMode;
  durationSeconds: number;
  durationFrames: number;
  durationTc: string;
  endTc: string;
  sampleRate: number;
  bitDepth: BitDepth;
  channels: 1 | 2;
  levelDb: number;
  waveform: Waveform;
  riseTimeMs: number;
  dcOffset: number;
  invert: boolean;
  leadInSeconds: number;
  tailSeconds: number;
  fadeMs: number;
  userBitsMode: 'hex' | 'date';
  userBitsHex: string;
  /** `YYYY-MM-DD` (UTC) used when `userBitsMode === 'date'`. */
  userBitsDate: string;
  colorFrame: boolean;
}

/** Today's date in UTC as `YYYY-MM-DD`. */
export function todayUtcIso(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export const DEFAULT_CONFIG: UiConfig = Object.freeze({
  fps: '25',
  dropFrame: false,
  start: '01:00:00:00',
  durationMode: 'seconds',
  durationSeconds: 10,
  durationFrames: 250,
  durationTc: '00:00:10:00',
  endTc: '01:00:10:00',
  sampleRate: 48000,
  bitDepth: 16,
  channels: 1,
  levelDb: -6,
  waveform: 'square',
  riseTimeMs: 0.05,
  dcOffset: 0,
  invert: false,
  leadInSeconds: 0,
  tailSeconds: 0,
  fadeMs: 0,
  userBitsMode: 'hex',
  userBitsHex: '00000000',
  userBitsDate: todayUtcIso(),
  colorFrame: false,
});

// --- Frame rate helpers -----------------------------------------------------

export function isBuiltinFps(fps: string): boolean {
  return BUILTIN_FPS_IDS.includes(fps);
}

/** Validate and canonicalise a frame rate input (built-in id or rational). Throws LtcError. */
export function normalizeFps(input: string): { fps: string; rate: FrameRate } {
  const rate = resolveFrameRate(input.trim());
  return { fps: rate.id ?? `${rate.num}/${rate.den}`, rate };
}

export type CustomRateResult = { ok: true; fps: string; value: number } | { ok: false; message: string };

/** Validate the custom rational frame-rate fields (frames / divisor). */
export function validateCustomRate(numText: string, denText: string): CustomRateResult {
  const num = Number(numText);
  const den = Number(denText);
  if (
    numText.trim() === '' ||
    denText.trim() === '' ||
    !Number.isInteger(num) ||
    !Number.isInteger(den) ||
    num <= 0 ||
    den <= 0
  ) {
    return { ok: false, message: 'Enter positive whole numbers for frames and divisor (for example 30000 / 1001).' };
  }
  try {
    const rate = resolveFrameRate({ num, den });
    return { ok: true, fps: rate.id ?? `${rate.num}/${rate.den}`, value: rate.num / rate.den };
  } catch (err) {
    return { ok: false, message: errorMessage(err) };
  }
}

// --- Timecode formatting helpers -------------------------------------------

export function timecodeDigits(tc: string): string {
  return tc.replace(/\D/g, '').slice(0, 8);
}

export function formatDigitsAsTimecode(digits: string, dropFrame: boolean): string {
  const d = digits.padEnd(8, '0').slice(0, 8);
  return `${d.slice(0, 2)}:${d.slice(2, 4)}:${d.slice(4, 6)}${dropFrame ? ';' : ':'}${d.slice(6, 8)}`;
}

/** Rewrite the frames separator (`:` / `;`) of a full timecode string. */
export function reformatTimecode(tc: string, dropFrame: boolean): string {
  const digits = timecodeDigits(tc);
  return digits.length === 8 ? formatDigitsAsTimecode(digits, dropFrame) : tc;
}

// --- Config transitions -----------------------------------------------------

export interface ConfigChange {
  config: UiConfig;
  notice: string | null;
}

function withConsistentRate(config: UiConfig, requestedDropFrame: boolean): ConfigChange {
  const rate = resolveFrameRate(config.fps);
  const dropFrame = requestedDropFrame && rate.dropFrameAllowed;
  const notice = requestedDropFrame && !rate.dropFrameAllowed ? DF_NOTICE : null;
  return {
    config: {
      ...config,
      dropFrame,
      start: reformatTimecode(config.start, dropFrame),
      durationTc: reformatTimecode(config.durationTc, dropFrame),
      endTc: reformatTimecode(config.endTc, dropFrame),
    },
    notice,
  };
}

/** Change the frame rate; drop-frame turns off automatically for rates that cannot drop. */
export function changeRate(config: UiConfig, fpsInput: string, requestedDropFrame?: boolean): ConfigChange {
  const { fps } = normalizeFps(fpsInput);
  return withConsistentRate({ ...config, fps }, requestedDropFrame ?? config.dropFrame);
}

/** Turn drop-frame on or off; enabling it at an unsupported rate keeps it off with a notice. */
export function setDropFrame(config: UiConfig, dropFrame: boolean): ConfigChange {
  return withConsistentRate(config, dropFrame);
}

export interface Preset {
  id: string;
  label: string;
  patch: Partial<UiConfig>;
}

export const PRESETS: readonly Preset[] = [
  { id: 'pal25', label: 'PAL 25', patch: { fps: '25', dropFrame: false } },
  { id: 'ntsc2997df', label: 'NTSC 29.97 DF', patch: { fps: '29.97', dropFrame: true } },
  { id: 'film23976', label: '23.976', patch: { fps: '23.976', dropFrame: false } },
  { id: 'film24', label: '24', patch: { fps: '24', dropFrame: false } },
  { id: 'rate30', label: '30', patch: { fps: '30', dropFrame: false } },
  { id: 'rate50', label: '50', patch: { fps: '50', dropFrame: false } },
  { id: 'rate5994df', label: '59.94 DF', patch: { fps: '59.94', dropFrame: true } },
  { id: 'rate60', label: '60', patch: { fps: '60', dropFrame: false } },
  {
    id: 'minimal',
    label: 'Minimal test clip',
    patch: {
      fps: '25',
      dropFrame: false,
      start: '01:00:00:00',
      durationMode: 'seconds',
      durationSeconds: 1,
      sampleRate: 48000,
      bitDepth: 16,
      channels: 1,
      levelDb: -6,
      waveform: 'square',
      riseTimeMs: 0.05,
      dcOffset: 0,
      invert: false,
      leadInSeconds: 0,
      tailSeconds: 0,
      fadeMs: 0,
      userBitsMode: 'hex',
      userBitsHex: '00000000',
      colorFrame: false,
    },
  },
];

export function applyPreset(config: UiConfig, preset: Preset): ConfigChange {
  const merged: UiConfig = { ...config, ...preset.patch };
  return withConsistentRate(merged, merged.dropFrame);
}

// --- Core option mapping ----------------------------------------------------

/** Convert UI configuration to core `LtcOptions`. Throws LtcError when a field is invalid. */
export function configToOptions(config: UiConfig): LtcOptions {
  const base: LtcOptions = {
    fps: config.fps,
    dropFrame: config.dropFrame,
    start: config.start,
    sampleRate: config.sampleRate,
    bitDepth: config.bitDepth,
    channels: config.channels,
    levelDb: config.levelDb,
    waveform: config.waveform,
    riseTimeMs: config.riseTimeMs,
    dcOffset: config.dcOffset,
    invert: config.invert,
    leadInSeconds: config.leadInSeconds,
    tailSeconds: config.tailSeconds,
    fadeMs: config.fadeMs,
    colorFrame: config.colorFrame,
    ...(config.userBitsMode === 'date'
      ? { userBits: 'date', userBitsDate: config.userBitsDate }
      : { userBits: config.userBitsHex }),
  };

  if (config.durationMode === 'seconds') {
    base.durationSeconds = config.durationSeconds;
  } else if (config.durationMode === 'frames') {
    base.durationFrames = config.durationFrames;
  } else if (config.durationMode === 'tc') {
    const rate = resolveFrameRate(config.fps);
    const parsed = parseTimecode(config.durationTc, rate);
    const frames = timecodeToFrames({ ...parsed, dropFrame: config.dropFrame }, rate);
    if (frames <= 0) {
      throw new LtcError('INVALID_OPTION', 'Duration timecode must be greater than 00:00:00:00.');
    }
    base.durationFrames = frames;
  } else {
    base.end = config.endTc;
  }
  return base;
}

export interface ConfigSummaryOk {
  ok: true;
  fps: string;
  dropFrame: boolean;
  frames: number;
  start: string;
  last: string;
  ltcSeconds: number;
  audioSeconds: number;
  bytes: number;
  dataBytes: number;
  filename: string;
}

export interface ConfigSummaryError {
  ok: false;
  error: string;
}

export type ConfigSummary = ConfigSummaryOk | ConfigSummaryError;

export function defaultFilename(fps: string, start: string): string {
  return `ltc_${fps.replace(/\//g, '-')}fps_${start.replace(/[:;]/g, '')}.wav`;
}

/** Validate a UI config through the core library and derive preview values. */
export function summarizeConfig(config: UiConfig): ConfigSummary {
  try {
    const options = configToOptions(config);
    const resolved = resolveOptions(options);
    const info = wavInfo(options);
    const fps = resolved.rate.id ?? `${resolved.rate.num}/${resolved.rate.den}`;
    const start = formatTimecodeValue(resolved.startTimecode);
    return {
      ok: true,
      fps,
      dropFrame: resolved.dropFrame,
      frames: resolved.frames,
      start,
      last: formatTimecodeValue(resolved.lastTimecode),
      ltcSeconds: resolved.ltcSamples / resolved.sampleRate,
      audioSeconds: info.durationSeconds,
      bytes: info.fileBytes,
      dataBytes: info.dataBytes,
      filename: defaultFilename(fps, start),
    };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
}

// --- URL hash serialization -------------------------------------------------

/** Serialize non-default settings into a compact URL hash (without `#`). */
export function encodeConfigHash(config: UiConfig): string {
  const params = new URLSearchParams();
  const d = DEFAULT_CONFIG;
  if (config.fps !== d.fps) params.set('fps', config.fps);
  if (config.dropFrame) params.set('df', '1');
  if (config.start !== d.start) params.set('start', timecodeDigits(config.start));
  if (config.durationMode === 'seconds') {
    if (config.durationSeconds !== d.durationSeconds) params.set('dur', String(config.durationSeconds));
  } else if (config.durationMode === 'frames') {
    params.set('frames', String(config.durationFrames));
  } else if (config.durationMode === 'tc') {
    params.set('durtc', timecodeDigits(config.durationTc));
  } else {
    params.set('end', timecodeDigits(config.endTc));
  }
  if (config.sampleRate !== d.sampleRate) params.set('sr', String(config.sampleRate));
  if (config.bitDepth !== d.bitDepth) params.set('bd', String(config.bitDepth));
  if (config.channels !== d.channels) params.set('ch', String(config.channels));
  if (config.levelDb !== d.levelDb) params.set('level', String(config.levelDb));
  if (config.waveform !== d.waveform) params.set('wave', config.waveform);
  if (config.waveform === 'rounded' && config.riseTimeMs !== d.riseTimeMs) params.set('rise', String(config.riseTimeMs));
  if (config.dcOffset !== d.dcOffset) params.set('dc', String(config.dcOffset));
  if (config.invert) params.set('inv', '1');
  if (config.leadInSeconds !== 0) params.set('lead', String(config.leadInSeconds));
  if (config.tailSeconds !== 0) params.set('tail', String(config.tailSeconds));
  if (config.fadeMs !== 0) params.set('fade', String(config.fadeMs));
  if (config.userBitsMode === 'date') {
    params.set('ub', 'date');
    params.set('date', config.userBitsDate);
  } else if (config.userBitsHex !== d.userBitsHex) {
    params.set('ub', config.userBitsHex);
  }
  if (config.colorFrame) params.set('cf', '1');
  return params.toString().replace(/%2F/g, '/');
}

interface NumberRange {
  min: number;
  max: number;
  integer?: boolean;
}

function parseNumberParam(
  params: URLSearchParams,
  key: string,
  label: string,
  range: NumberRange,
  notices: string[],
): number | null {
  const raw = params.get(key);
  if (raw === null) return null;
  const value = Number(raw);
  const invalid =
    raw.trim() === '' ||
    !Number.isFinite(value) ||
    (range.integer === true && !Number.isInteger(value)) ||
    value < range.min ||
    value > range.max;
  if (invalid) {
    notices.push(`Invalid ${label} in link — ignored.`);
    return null;
  }
  return value;
}

function normalizeIncomingTimecode(
  value: string,
  rate: FrameRate,
  dropFrame: boolean,
  label: string,
  notices: string[],
): { formatted: string; frames: number } | null {
  try {
    const parsed = parseTimecode(value, rate);
    const frames = timecodeToFrames({ ...parsed, dropFrame }, rate);
    return { formatted: formatTimecodeValue({ ...parsed, dropFrame }), frames };
  } catch {
    notices.push(`Invalid ${label} in link — ignored.`);
    return null;
  }
}

function incomingTimecodeText(raw: string, dropFrame: boolean): string {
  return /^\d{8}$/.test(raw) ? formatDigitsAsTimecode(raw, dropFrame) : raw;
}

/** Parse a URL hash into a config, falling back to defaults with notices for bad values. */
export function decodeConfigHash(rawHash: string): { config: UiConfig; notices: string[] } {
  const notices: string[] = [];
  const config: UiConfig = { ...DEFAULT_CONFIG };
  const hash = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
  if (hash.trim() === '') return { config, notices };
  const params = new URLSearchParams(hash);

  const fpsParam = params.get('fps');
  if (fpsParam !== null) {
    try {
      config.fps = normalizeFps(fpsParam).fps;
    } catch {
      notices.push(`Invalid frame rate "${fpsParam}" in link — using ${DEFAULT_CONFIG.fps} fps.`);
    }
  }
  const rate = resolveFrameRate(config.fps);

  if (params.get('df') === '1') {
    if (rate.dropFrameAllowed) config.dropFrame = true;
    else notices.push(DF_NOTICE);
  }

  const startParam = params.get('start');
  if (startParam !== null) {
    const normalized = normalizeIncomingTimecode(
      incomingTimecodeText(startParam, config.dropFrame),
      rate,
      config.dropFrame,
      'start timecode',
      notices,
    );
    if (normalized) config.start = normalized.formatted;
  }

  const endRaw = params.get('end');
  const framesRaw = params.get('frames');
  const durtcRaw = params.get('durtc');
  const durRaw = params.get('dur');
  if (endRaw !== null) {
    const normalized = normalizeIncomingTimecode(
      incomingTimecodeText(endRaw, config.dropFrame),
      rate,
      config.dropFrame,
      'end timecode',
      notices,
    );
    if (normalized) {
      config.durationMode = 'end';
      config.endTc = normalized.formatted;
    }
  } else if (framesRaw !== null) {
    const frames = parseNumberParam(
      params,
      'frames',
      'frame count',
      { min: 1, max: Number.MAX_SAFE_INTEGER, integer: true },
      notices,
    );
    if (frames !== null) {
      config.durationMode = 'frames';
      config.durationFrames = frames;
    }
  } else if (durtcRaw !== null) {
    const normalized = normalizeIncomingTimecode(
      incomingTimecodeText(durtcRaw, config.dropFrame),
      rate,
      config.dropFrame,
      'duration timecode',
      notices,
    );
    if (normalized) {
      if (normalized.frames > 0) {
        config.durationMode = 'tc';
        config.durationTc = normalized.formatted;
      } else {
        notices.push('Invalid duration timecode in link — ignored.');
      }
    }
  } else if (durRaw !== null) {
    const seconds = parseNumberParam(params, 'dur', 'duration', { min: 0.001, max: 1e9 }, notices);
    if (seconds !== null) config.durationSeconds = seconds;
  }

  const sr = parseNumberParam(
    params,
    'sr',
    'sample rate',
    { min: 8000, max: 384000, integer: true },
    notices,
  );
  if (sr !== null) config.sampleRate = sr;

  const bd = params.get('bd');
  if (bd !== null) {
    if (bd === '16') config.bitDepth = 16;
    else if (bd === '24') config.bitDepth = 24;
    else if (bd === '32') config.bitDepth = 32;
    else if (bd === '32f') config.bitDepth = '32f';
    else notices.push(`Invalid bit depth "${bd}" in link — ignored.`);
  }

  const ch = params.get('ch');
  if (ch !== null) {
    if (ch === '1') config.channels = 1;
    else if (ch === '2') config.channels = 2;
    else notices.push(`Invalid channel count "${ch}" in link — ignored.`);
  }

  const level = parseNumberParam(params, 'level', 'level', { min: -60, max: 0 }, notices);
  if (level !== null) config.levelDb = level;

  const wave = params.get('wave');
  if (wave !== null) {
    if (wave === 'square' || wave === 'sine' || wave === 'rounded') config.waveform = wave;
    else notices.push(`Invalid waveform "${wave}" in link — ignored.`);
  }

  const rise = parseNumberParam(params, 'rise', 'rise time', { min: 0.000001, max: 1e6 }, notices);
  if (rise !== null) config.riseTimeMs = rise;

  const dc = parseNumberParam(params, 'dc', 'DC offset', { min: -0.25, max: 0.25 }, notices);
  if (dc !== null) config.dcOffset = dc;

  if (params.get('inv') === '1') config.invert = true;

  const lead = parseNumberParam(params, 'lead', 'lead-in', { min: 0, max: 1e9 }, notices);
  if (lead !== null) config.leadInSeconds = lead;
  const tail = parseNumberParam(params, 'tail', 'tail', { min: 0, max: 1e9 }, notices);
  if (tail !== null) config.tailSeconds = tail;
  const fade = parseNumberParam(params, 'fade', 'fade', { min: 0, max: 1e9 }, notices);
  if (fade !== null) config.fadeMs = fade;

  const ub = params.get('ub');
  if (ub !== null) {
    if (ub === 'date') {
      config.userBitsMode = 'date';
      const date = params.get('date');
      if (date !== null) {
        const validDate =
          /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`));
        if (validDate) config.userBitsDate = date;
        else notices.push('Invalid date in link — using today (UTC).');
      }
    } else if (/^[0-9a-fA-F]{8}$/.test(ub)) {
      config.userBitsHex = ub.toUpperCase();
    } else {
      notices.push(`Invalid user bits "${ub}" in link — ignored.`);
    }
  }

  if (params.get('cf') === '1') config.colorFrame = true;

  // Keep the frames separators consistent with the resolved drop-frame state.
  config.start = reformatTimecode(config.start, config.dropFrame);
  config.durationTc = reformatTimecode(config.durationTc, config.dropFrame);
  config.endTc = reformatTimecode(config.endTc, config.dropFrame);

  return { config, notices };
}
