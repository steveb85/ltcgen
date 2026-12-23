import {
  formatTimecodeValue,
  parseTimecode,
  timecodeToFrames,
  type FrameRate,
} from 'ltcgen';
import { errorMessage } from './format.js';

export interface MaskResult {
  /** Masked text ready to display in the input. */
  value: string;
  /**
   * Drop-frame state implied by the raw text: `true` when it contains `;`,
   * `false` when it contains `:` only, `null` when no separator was present
   * (keep the current toggle value).
   */
  dropFrame: boolean | null;
}

/**
 * Mask free-form timecode typing into a single `HH:MM:SS:FF` field:
 * digits are grouped into pairs and separators are inserted automatically;
 * the final separator is `;` when drop-frame is in effect.
 *
 * Drop-frame detection: a `;` anywhere turns drop-frame on. A `:` only turns
 * it off when the text is a complete non-drop timecode (`HH:MM:SS:FF`), so
 * the colons inserted by the mask while typing digits never switch it off.
 */
export function maskTimecodeInput(raw: string, currentDropFrame: boolean): MaskResult {
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  let dropFrame: boolean | null = null;
  if (raw.includes(';')) dropFrame = true;
  else if (/^\d{2}:\d{2}:\d{2}:\d{2}$/.test(raw)) dropFrame = false;
  const df = dropFrame ?? currentDropFrame;
  let value = '';
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && i % 2 === 0) value += i === 6 ? (df ? ';' : ':') : ':';
    value += digits[i];
  }
  return { value, dropFrame };
}

export type TimecodeValidation =
  | { ok: true; formatted: string; frames: number }
  | { ok: false; message: string };

const FULL_TIMECODE = /^\d{2}:\d{2}:\d{2}[:;]\d{2}$/;

/**
 * Validate a timecode field for a given rate and drop-frame state.
 * Requires a complete four-field timecode (the mask produces this format).
 */
export function validateTimecodeField(
  value: string,
  rate: FrameRate,
  dropFrame: boolean,
  options: { allowZero?: boolean } = {},
): TimecodeValidation {
  const text = value.trim();
  let parsed;
  try {
    parsed = parseTimecode(text, rate);
  } catch (err) {
    return { ok: false, message: errorMessage(err) };
  }
  if (!FULL_TIMECODE.test(text)) {
    return { ok: false, message: 'Enter all four fields: HH:MM:SS:FF (or HH:MM:SS;FF for drop-frame).' };
  }
  const tc = { ...parsed, dropFrame };
  let frames: number;
  try {
    frames = timecodeToFrames(tc, rate);
  } catch (err) {
    return { ok: false, message: errorMessage(err) };
  }
  if (options.allowZero !== true && frames === 0) {
    return { ok: false, message: 'Timecode must be greater than 00:00:00:00.' };
  }
  return { ok: true, formatted: formatTimecodeValue(tc), frames };
}

/** Validate a duration timecode (must be greater than zero). */
export function validateDurationTimecode(
  value: string,
  rate: FrameRate,
  dropFrame: boolean,
): TimecodeValidation {
  return validateTimecodeField(value, rate, dropFrame, { allowZero: false });
}
