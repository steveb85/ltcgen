/**
 * Minimal typings and helpers for the File System Access API's save picker,
 * which is not available in every browser and may be missing from TS DOM libs.
 */
export interface WritableLike {
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

export interface SavePickerOptions {
  suggestedName?: string;
  types?: Array<{ description?: string; accept: Record<string, string[]> }>;
}

export type SavePicker = (options?: SavePickerOptions) => Promise<{ createWritable(): Promise<WritableLike> }>;

interface WindowWithPicker {
  showSaveFilePicker?: SavePicker;
}

/** True when the browser supports `showSaveFilePicker` (streaming saves to disk). */
export function supportsFileSystemSave(win: unknown = globalThis): boolean {
  const picker = (win as WindowWithPicker | undefined)?.showSaveFilePicker;
  return typeof picker === 'function';
}

/**
 * Ask the user where to save a WAV file and return a writable stream, or null
 * if the picker is unavailable or the user cancels.
 */
export async function pickWritableFile(
  suggestedName: string,
  win: unknown = globalThis,
): Promise<WritableLike | null> {
  const picker = (win as WindowWithPicker | undefined)?.showSaveFilePicker;
  if (typeof picker !== 'function') return null;
  try {
    const handle = await picker({
      suggestedName,
      types: [{ description: 'WAV audio', accept: { 'audio/wav': ['.wav'] } }],
    });
    return await handle.createWritable();
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'AbortError') return null;
    throw err;
  }
}
