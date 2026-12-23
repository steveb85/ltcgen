import { describe, expect, it, vi } from 'vitest';
import { pickWritableFile, supportsFileSystemSave, type SavePicker, type WritableLike } from './fs-access.js';

function fakeWritable(): WritableLike {
  return {
    write: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    abort: vi.fn(async () => undefined),
  };
}

describe('supportsFileSystemSave', () => {
  it('detects the showSaveFilePicker function', () => {
    expect(supportsFileSystemSave({})).toBe(false);
    expect(supportsFileSystemSave(null)).toBe(false);
    expect(supportsFileSystemSave(undefined)).toBe(false);
    expect(supportsFileSystemSave({ showSaveFilePicker: 42 })).toBe(false);
    expect(supportsFileSystemSave({ showSaveFilePicker: () => undefined })).toBe(true);
  });

  it('can be called without arguments in environments with or without the API', () => {
    expect(typeof supportsFileSystemSave()).toBe('boolean');
  });
});

describe('pickWritableFile', () => {
  it('returns null when the picker is unavailable', async () => {
    await expect(pickWritableFile('out.wav', {})).resolves.toBeNull();
  });

  it('requests a WAV file with the suggested name and returns its writable stream', async () => {
    const writable = fakeWritable();
    const picker = vi.fn<SavePicker>(async () => ({ createWritable: async () => writable }));
    const win = { showSaveFilePicker: picker };
    const result = await pickWritableFile('ltc_25fps_01000000.wav', win);
    expect(result).toBe(writable);
    expect(picker).toHaveBeenCalledTimes(1);
    expect(picker).toHaveBeenCalledWith({
      suggestedName: 'ltc_25fps_01000000.wav',
      types: [{ description: 'WAV audio', accept: { 'audio/wav': ['.wav'] } }],
    });
  });

  it('returns null when the user cancels the dialog (AbortError)', async () => {
    const abort = new Error('The user aborted a request.');
    abort.name = 'AbortError';
    const win = {
      showSaveFilePicker: vi.fn(async () => {
        throw abort;
      }),
    };
    await expect(pickWritableFile('x.wav', win)).resolves.toBeNull();
  });

  it('rethrows unexpected picker and writable errors', async () => {
    const other = new Error('Security error');
    other.name = 'SecurityError';
    const win = {
      showSaveFilePicker: vi.fn(async () => {
        throw other;
      }),
    };
    await expect(pickWritableFile('x.wav', win)).rejects.toBe(other);

    const nonError = {
      showSaveFilePicker: vi.fn(async () => {
        throw 'nope';
      }),
    };
    await expect(pickWritableFile('x.wav', nonError)).rejects.toBe('nope');

    const writableFailure = new Error('disk full');
    const failingWritable = {
      showSaveFilePicker: vi.fn(async () => ({
        createWritable: async () => {
          throw writableFailure;
        },
      })),
    };
    await expect(pickWritableFile('x.wav', failingWritable)).rejects.toBe(writableFailure);
  });
});
