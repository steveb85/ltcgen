/** Error codes thrown by ltcgen via {@link LtcError}. */
export type LtcErrorCode =
  | 'INVALID_TIMECODE'
  | 'DROPPED_FRAME'
  | 'DF_NOT_SUPPORTED'
  | 'INVALID_OPTION'
  | 'WAV_TOO_LARGE'
  | 'RATE_NOT_SUPPORTED'
  | 'VERIFY_FAILED'
  | 'IO_ERROR';

/** Base error class for all ltcgen failures. */
export class LtcError extends Error {
  readonly code: LtcErrorCode;

  constructor(code: LtcErrorCode, message: string) {
    super(message);
    this.name = 'LtcError';
    this.code = code;
  }
}
