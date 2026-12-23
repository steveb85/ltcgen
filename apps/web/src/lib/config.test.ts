import { describe, expect, it } from 'vitest';
import { resolveFrameRate } from 'ltcgen';
import {
  applyPreset,
  BIT_DEPTH_OPTIONS,
  BUILTIN_FPS_IDS,
  changeRate,
  configToOptions,
  decodeConfigHash,
  DEFAULT_CONFIG,
  defaultFilename,
  DF_NOTICE,
  encodeConfigHash,
  formatDigitsAsTimecode,
  isBuiltinFps,
  normalizeFps,
  PRESETS,
  reformatTimecode,
  SAMPLE_RATE_OPTIONS,
  setDropFrame,
  summarizeConfig,
  timecodeDigits,
  todayUtcIso,
  validateCustomRate,
  WAVEFORM_OPTIONS,
  type UiConfig,
} from './config.js';

const base = (overrides: Partial<UiConfig> = {}): UiConfig => ({ ...DEFAULT_CONFIG, ...overrides });

describe('constants and defaults', () => {
  it('exposes options used by the form controls', () => {
    expect(BUILTIN_FPS_IDS).toHaveLength(10);
    expect(BUILTIN_FPS_IDS).toContain('29.97');
    expect(SAMPLE_RATE_OPTIONS).toEqual([44100, 48000, 96000, 192000]);
    expect(BIT_DEPTH_OPTIONS).toEqual([16, 24, 32, '32f']);
    expect(WAVEFORM_OPTIONS).toEqual(['square', 'sine', 'rounded']);
  });

  it('formats today in UTC', () => {
    expect(todayUtcIso(new Date('2026-12-23T23:30:00-05:00'))).toBe('2026-12-24');
    expect(todayUtcIso(new Date('2026-01-02T00:00:00Z'))).toBe('2026-01-02');
    expect(todayUtcIso()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('has stable defaults and is frozen', () => {
    expect(Object.isFrozen(DEFAULT_CONFIG)).toBe(true);
    expect(DEFAULT_CONFIG).toMatchObject({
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
      colorFrame: false,
    });
    expect(DEFAULT_CONFIG.userBitsDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('frame rate helpers', () => {
  it('recognises built-in ids', () => {
    expect(isBuiltinFps('25')).toBe(true);
    expect(isBuiltinFps('23.976')).toBe(true);
    expect(isBuiltinFps('40/1')).toBe(false);
    expect(isBuiltinFps('')).toBe(false);
  });

  it('normalises built-in ids and rational rates', () => {
    expect(normalizeFps('25')).toMatchObject({ fps: '25' });
    expect(normalizeFps(' 30000/1001 ').fps).toBe('29.97');
    const custom = normalizeFps('40/1');
    expect(custom.fps).toBe('40/1');
    expect(custom.rate.id).toBeNull();
    expect(custom.rate.num).toBe(40);
    expect(normalizeFps('48/1').fps).toBe('48');
  });

  it('rejects invalid rates', () => {
    expect(() => normalizeFps('abc')).toThrow(/Unsupported frame rate/);
    expect(() => normalizeFps('1000/1')).toThrow(/above 60 fps/);
  });

  it('validates custom rational inputs', () => {
    const common = validateCustomRate('30000', '1001');
    expect(common.ok).toBe(true);
    if (common.ok) {
      expect(common.fps).toBe('29.97');
      expect(common.value).toBeCloseTo(29.97, 2);
    }
    expect(validateCustomRate('40', '1')).toEqual({ ok: true, fps: '40/1', value: 40 });
    expect(validateCustomRate('25', '1')).toEqual({ ok: true, fps: '25', value: 25 });

    for (const [num, den, pattern] of [
      ['', '1', /positive whole numbers/],
      ['10', '', /positive whole numbers/],
      ['  ', '1', /positive whole numbers/],
      ['1.5', '1', /positive whole numbers/],
      ['10', '1.5', /positive whole numbers/],
      ['0', '1', /positive whole numbers/],
      ['-5', '1', /positive whole numbers/],
      ['10', '0', /positive whole numbers/],
      ['abc', '1', /positive whole numbers/],
      ['1000', '1', /above 60 fps/],
      ['1', '2', /below 1 fps/],
    ] as const) {
      const result = validateCustomRate(num, den);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message).toMatch(pattern);
    }
  });
});

describe('timecode formatting helpers', () => {
  it('extracts digits from timecode strings', () => {
    expect(timecodeDigits('01:02:03;04')).toBe('01020304');
    expect(timecodeDigits('01-02-03-04-05')).toBe('01020304');
    expect(timecodeDigits('01:02')).toBe('0102');
  });

  it('formats digit strings with the right frames separator', () => {
    expect(formatDigitsAsTimecode('01020304', false)).toBe('01:02:03:04');
    expect(formatDigitsAsTimecode('01020304', true)).toBe('01:02:03;04');
    expect(formatDigitsAsTimecode('0102', false)).toBe('01:02:00:00');
    expect(formatDigitsAsTimecode('0102030405', true)).toBe('01:02:03;04');
  });

  it('reformats complete timecodes and leaves partial ones alone', () => {
    expect(reformatTimecode('01:00:00:00', true)).toBe('01:00:00;00');
    expect(reformatTimecode('01:00:00;00', false)).toBe('01:00:00:00');
    expect(reformatTimecode('01:00', true)).toBe('01:00');
  });
});

describe('changing frame rate and drop frame', () => {
  it('changes rate while keeping a compatible drop-frame setting', () => {
    const plain = changeRate(base(), '29.97');
    expect(plain.config.fps).toBe('29.97');
    expect(plain.config.dropFrame).toBe(false);
    expect(plain.notice).toBeNull();

    const df = changeRate(base(), '29.97', true);
    expect(df.notice).toBeNull();
    expect(df.config.dropFrame).toBe(true);
    expect(df.config.start).toBe('01:00:00;00');
    expect(df.config.durationTc).toBe('00:00:10;00');
    expect(df.config.endTc).toBe('01:00:10;00');

    const inherited = changeRate(df.config, '59.94');
    expect(inherited.config.dropFrame).toBe(true);
    expect(inherited.config.fps).toBe('59.94');
    expect(inherited.notice).toBeNull();
  });

  it('turns drop frame off with a notice when the new rate cannot drop', () => {
    const df = changeRate(base(), '29.97', true).config;
    const to25 = changeRate(df, '25');
    expect(to25.config.dropFrame).toBe(false);
    expect(to25.notice).toBe(DF_NOTICE);
    expect(to25.config.start).toBe('01:00:00:00');
    expect(to25.config.durationTc).toBe('00:00:10:00');
    expect(to25.config.endTc).toBe('01:00:10:00');

    const explicitOff = changeRate(df, '59.94', false);
    expect(explicitOff.config.dropFrame).toBe(false);
    expect(explicitOff.notice).toBeNull();
    expect(explicitOff.config.start).toBe('01:00:00:00');

    const sixty = changeRate(base(), '60', true);
    expect(sixty.config.dropFrame).toBe(false);
    expect(sixty.notice).toBe(DF_NOTICE);

    const custom = changeRate(base(), '40/1', true);
    expect(custom.config.fps).toBe('40/1');
    expect(custom.config.dropFrame).toBe(false);
    expect(custom.notice).toBe(DF_NOTICE);
  });

  it('accepts rational input and canonicalises to the built-in id', () => {
    const result = changeRate(base(), '30000/1001', true);
    expect(result.config.fps).toBe('29.97');
    expect(result.config.dropFrame).toBe(true);
  });

  it('throws on invalid frame rates', () => {
    expect(() => changeRate(base(), 'abc')).toThrow(/Unsupported frame rate/);
  });

  it('sets and clears drop frame with a notice when unsupported', () => {
    const at2997 = changeRate(base(), '29.97').config;
    const on = setDropFrame(at2997, true);
    expect(on.notice).toBeNull();
    expect(on.config.dropFrame).toBe(true);
    expect(on.config.start).toBe('01:00:00;00');
    expect(on.config.endTc).toBe('01:00:10;00');

    const off = setDropFrame(on.config, false);
    expect(off.notice).toBeNull();
    expect(off.config.dropFrame).toBe(false);
    expect(off.config.start).toBe('01:00:00:00');

    const unsupported = setDropFrame(base(), true);
    expect(unsupported.notice).toBe(DF_NOTICE);
    expect(unsupported.config.dropFrame).toBe(false);
    expect(unsupported.config.start).toBe('01:00:00:00');

    const alreadyOff = setDropFrame(base(), false);
    expect(alreadyOff.notice).toBeNull();
    expect(alreadyOff.config.dropFrame).toBe(false);
  });
});

describe('presets', () => {
  it('contains the documented presets and all produce valid configs', () => {
    expect(PRESETS.map((p) => p.id)).toContain('ntsc2997df');
    expect(PRESETS.map((p) => p.id)).toContain('minimal');
    for (const preset of PRESETS) {
      const result = applyPreset(base(), preset);
      expect(result.notice).toBeNull();
      expect(summarizeConfig(result.config).ok).toBe(true);
    }
  });

  it('applies the NTSC 29.97 DF preset with drop-frame separators', () => {
    const preset = PRESETS.find((p) => p.id === 'ntsc2997df')!;
    const applied = applyPreset(base(), preset);
    expect(applied.config.fps).toBe('29.97');
    expect(applied.config.dropFrame).toBe(true);
    expect(applied.config.start).toBe('01:00:00;00');
    expect(applied.config.durationTc).toBe('00:00:10;00');
    expect(applied.config.endTc).toBe('01:00:10;00');
  });

  it('switches back to non-drop separators when a PAL preset is applied to a DF config', () => {
    const df = changeRate(base(), '29.97', true).config;
    const pal = PRESETS.find((p) => p.id === 'pal25')!;
    const applied = applyPreset(df, pal);
    expect(applied.config.dropFrame).toBe(false);
    expect(applied.config.fps).toBe('25');
    expect(applied.config.start).toBe('01:00:00:00');
    expect(applied.notice).toBeNull();
  });

  it('inherits drop frame for presets that do not mention it', () => {
    const df = changeRate(base(), '29.97', true).config;
    const to5994 = applyPreset(df, { id: 'x', label: 'x', patch: { fps: '59.94' } });
    expect(to5994.config.dropFrame).toBe(true);
    expect(to5994.notice).toBeNull();

    const to24 = applyPreset(df, { id: 'x', label: 'x', patch: { fps: '24' } });
    expect(to24.config.dropFrame).toBe(false);
    expect(to24.notice).toBe(DF_NOTICE);
  });

  it('reports a notice if a preset asks for drop frame at an unsupported rate', () => {
    const applied = applyPreset(base(), { id: 'bad', label: 'bad', patch: { fps: '25', dropFrame: true } });
    expect(applied.config.dropFrame).toBe(false);
    expect(applied.notice).toBe(DF_NOTICE);
  });
});

describe('configToOptions and summarizeConfig', () => {
  it('maps the default config and summarises the clip', () => {
    expect(configToOptions(base())).toEqual({
      fps: '25',
      dropFrame: false,
      start: '01:00:00:00',
      durationSeconds: 10,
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
      colorFrame: false,
      userBits: '00000000',
    });
    expect(summarizeConfig(base())).toEqual({
      ok: true,
      fps: '25',
      dropFrame: false,
      frames: 250,
      start: '01:00:00:00',
      last: '01:00:09:24',
      ltcSeconds: 480012 / 48000,
      audioSeconds: 480012 / 48000,
      bytes: 44 + 480012 * 2,
      dataBytes: 480012 * 2,
      filename: 'ltc_25fps_01000000.wav',
    });
  });

  it('supports every duration mode', () => {
    const seconds = summarizeConfig(base({ durationSeconds: 1.5 }));
    expect(seconds.ok && seconds.frames).toBe(38);

    const frames = summarizeConfig(base({ durationMode: 'frames', durationFrames: 30 }));
    expect(frames.ok && frames.frames).toBe(30);
    // 30 frames at 25 fps covers one full second (25 frames) plus 5 frames
    expect(frames.ok && frames.last).toBe('01:00:01:04');

    const tc = summarizeConfig(base({ durationMode: 'tc', durationTc: '00:00:10:00' }));
    expect(tc.ok && tc.frames).toBe(250);
    expect(tc.ok && tc.last).toBe('01:00:09:24');

    const end = summarizeConfig(base({ durationMode: 'end', endTc: '01:00:10:00' }));
    expect(end.ok && end.frames).toBe(250);
    expect(end.ok && end.last).toBe('01:00:09:24');

    const dfTc = summarizeConfig(
      base({
        fps: '29.97',
        dropFrame: true,
        start: '01:00:00;00',
        durationMode: 'tc',
        durationTc: '00:01:00;02',
      }),
    );
    expect(dfTc.ok && dfTc.frames).toBe(1800);
    expect(dfTc.ok && dfTc.last).toBe('01:00:59;29');
    expect(dfTc.ok && dfTc.dropFrame).toBe(true);
  });

  it('reports validation errors for invalid configurations', () => {
    const zeroTc = summarizeConfig(base({ durationMode: 'tc', durationTc: '00:00:00:00' }));
    expect(zeroTc).toEqual({ ok: false, error: 'Duration timecode must be greater than 00:00:00:00.' });
    expect(() => configToOptions(base({ durationMode: 'tc', durationTc: '00:00:00:00' }))).toThrow(
      /Duration timecode must be greater than/,
    );

    const endBeforeStart = summarizeConfig(base({ durationMode: 'end', endTc: '00:59:00:00' }));
    expect(endBeforeStart.ok).toBe(false);
    if (!endBeforeStart.ok) expect(endBeforeStart.error).toMatch(/must be after start timecode/);

    const dropped = summarizeConfig(base({ fps: '29.97', dropFrame: true, start: '00:01:00;00' }));
    expect(dropped.ok).toBe(false);
    if (!dropped.ok) expect(dropped.error).toMatch(/Dropped frame number/);

    const badRate = summarizeConfig(base({ sampleRate: 1 }));
    expect(badRate.ok).toBe(false);
    if (!badRate.ok) expect(badRate.error).toMatch(/sampleRate/);
  });

  it('maps user bits in hex and date modes', () => {
    expect(configToOptions(base({ userBitsMode: 'hex', userBitsHex: 'a1b2c3d4' })).userBits).toBe('a1b2c3d4');
    const dateOptions = configToOptions(base({ userBitsMode: 'date', userBitsDate: '2026-12-23' }));
    expect(dateOptions.userBits).toBe('date');
    expect(dateOptions.userBitsDate).toBe('2026-12-23');
    expect(summarizeConfig(base({ userBitsMode: 'date', userBitsDate: '2026-12-23' })).ok).toBe(true);
  });

  it('maps every non-default option through', () => {
    const custom = base({
      fps: '40/1',
      start: '02:00:00:00',
      durationMode: 'frames',
      durationFrames: 3,
      sampleRate: 96000,
      bitDepth: '32f',
      channels: 2,
      levelDb: -12,
      waveform: 'rounded',
      riseTimeMs: 0.06,
      dcOffset: 0.02,
      invert: true,
      leadInSeconds: 0.1,
      tailSeconds: 0.05,
      fadeMs: 1,
      userBitsMode: 'hex',
      userBitsHex: 'A1B2C3D4',
      colorFrame: true,
    });
    expect(configToOptions(custom)).toEqual({
      fps: '40/1',
      dropFrame: false,
      start: '02:00:00:00',
      durationFrames: 3,
      sampleRate: 96000,
      bitDepth: '32f',
      channels: 2,
      levelDb: -12,
      waveform: 'rounded',
      riseTimeMs: 0.06,
      dcOffset: 0.02,
      invert: true,
      leadInSeconds: 0.1,
      tailSeconds: 0.05,
      fadeMs: 1,
      colorFrame: true,
      userBits: 'A1B2C3D4',
    });
    const summary = summarizeConfig(custom);
    expect(summary.ok).toBe(true);
    if (summary.ok) {
      expect(summary.fps).toBe('40/1');
      expect(summary.frames).toBe(3);
      expect(summary.filename).toBe('ltc_40-1fps_02000000.wav');
    }
  });

  it('derives filenames with filesystem-safe rate labels', () => {
    expect(defaultFilename('29.97', '01:00:00;00')).toBe('ltc_29.97fps_01000000.wav');
    expect(defaultFilename('40/1', '01:00:00:00')).toBe('ltc_40-1fps_01000000.wav');
  });
});

describe('URL hash encoding', () => {
  it('encodes the default config to an empty string and decodes it back', () => {
    expect(encodeConfigHash(base())).toBe('');
    expect(decodeConfigHash('')).toEqual({ config: base(), notices: [] });
    expect(decodeConfigHash('#')).toEqual({ config: base(), notices: [] });
    expect(decodeConfigHash('   ')).toEqual({ config: base(), notices: [] });
  });

  it('round-trips a config with every option changed', () => {
    const full = base({
      fps: '29.97',
      dropFrame: true,
      start: '02:03:04;05',
      durationMode: 'frames',
      durationFrames: 123,
      durationTc: '00:00:10;00',
      endTc: '01:00:10;00',
      sampleRate: 96000,
      bitDepth: '32f',
      channels: 2,
      levelDb: -12.5,
      waveform: 'rounded',
      riseTimeMs: 0.1,
      dcOffset: 0.02,
      invert: true,
      leadInSeconds: 0.25,
      tailSeconds: 0.1,
      fadeMs: 2.5,
      userBitsMode: 'date',
      userBitsDate: '2026-12-23',
      colorFrame: true,
    });
    const encoded = encodeConfigHash(full);
    const params = new URLSearchParams(encoded);
    expect(params.get('fps')).toBe('29.97');
    expect(params.get('df')).toBe('1');
    expect(params.get('start')).toBe('02030405');
    expect(params.get('frames')).toBe('123');
    expect(params.get('dur')).toBeNull();
    expect(params.get('durtc')).toBeNull();
    expect(params.get('end')).toBeNull();
    expect(params.get('sr')).toBe('96000');
    expect(params.get('bd')).toBe('32f');
    expect(params.get('ch')).toBe('2');
    expect(params.get('level')).toBe('-12.5');
    expect(params.get('wave')).toBe('rounded');
    expect(params.get('rise')).toBe('0.1');
    expect(params.get('dc')).toBe('0.02');
    expect(params.get('inv')).toBe('1');
    expect(params.get('lead')).toBe('0.25');
    expect(params.get('tail')).toBe('0.1');
    expect(params.get('fade')).toBe('2.5');
    expect(params.get('ub')).toBe('date');
    expect(params.get('date')).toBe('2026-12-23');
    expect(params.get('cf')).toBe('1');
    expect(decodeConfigHash(`#${encoded}`)).toEqual({ config: full, notices: [] });
  });

  it('round-trips each duration mode', () => {
    const seconds = base({ durationSeconds: 2.5 });
    expect(new URLSearchParams(encodeConfigHash(seconds)).get('dur')).toBe('2.5');
    expect(decodeConfigHash(encodeConfigHash(seconds)).config).toEqual(seconds);

    const frames = base({ durationMode: 'frames', durationFrames: 250 });
    expect(new URLSearchParams(encodeConfigHash(frames)).get('frames')).toBe('250');
    expect(decodeConfigHash(encodeConfigHash(frames)).config).toEqual(frames);

    const tc = base({ durationMode: 'tc', durationTc: '00:00:05:00' });
    expect(new URLSearchParams(encodeConfigHash(tc)).get('durtc')).toBe('00000500');
    expect(decodeConfigHash(encodeConfigHash(tc)).config).toEqual(tc);

    const end = base({ durationMode: 'end', endTc: '01:00:05:00' });
    expect(new URLSearchParams(encodeConfigHash(end)).get('end')).toBe('01000500');
    expect(decodeConfigHash(encodeConfigHash(end)).config).toEqual(end);

    const dfDtc = base({
      fps: '29.97',
      dropFrame: true,
      start: '01:00:00;00',
      durationMode: 'tc',
      durationTc: '00:01:00;02',
      endTc: '01:00:10;00',
    });
    expect(decodeConfigHash(encodeConfigHash(dfDtc)).config).toEqual(dfDtc);
  });

  it('omits defaults and options that do not apply', () => {
    expect(encodeConfigHash(base({ waveform: 'square', riseTimeMs: 0.2 }))).toBe('');
    expect(encodeConfigHash(base({ waveform: 'rounded' }))).toBe('wave=rounded');
    expect(encodeConfigHash(base({ fps: '22/3' }))).toBe('fps=22/3');
    expect(decodeConfigHash('fps=22/3').config.fps).toBe('22/3');
  });

  it('round-trips static hex user bits', () => {
    const config = base({ userBitsHex: 'A1B2C3D4' });
    const encoded = encodeConfigHash(config);
    expect(new URLSearchParams(encoded).get('ub')).toBe('A1B2C3D4');
    expect(decodeConfigHash(encoded).config).toEqual(config);
  });

  it('normalises hex user bits on decode', () => {
    const decoded = decodeConfigHash('ub=a1b2c3d4');
    expect(decoded.config.userBitsHex).toBe('A1B2C3D4');
    expect(decoded.notices).toEqual([]);
  });

  it('falls back to defaults with notices for invalid frame rates', () => {
    const bad = decodeConfigHash('fps=99');
    expect(bad.config.fps).toBe('25');
    expect(bad.notices).toEqual(['Invalid frame rate "99" in link — using 25 fps.']);

    const junk = decodeConfigHash('fps=abc');
    expect(junk.config.fps).toBe('25');
    expect(junk.notices[0]).toMatch(/Invalid frame rate "abc"/);
  });

  it('handles drop frame flags consistently with the rate', () => {
    const allowed = decodeConfigHash('fps=29.97&df=1');
    expect(allowed.config.dropFrame).toBe(true);
    expect(allowed.notices).toEqual([]);

    const rejected = decodeConfigHash('df=1');
    expect(rejected.config.dropFrame).toBe(false);
    expect(rejected.notices).toEqual([DF_NOTICE]);

    expect(decodeConfigHash('df=0').config.dropFrame).toBe(false);
    expect(decodeConfigHash('df=0').notices).toEqual([]);
  });

  it('parses compact and full start timecodes and rejects bad ones', () => {
    expect(decodeConfigHash('start=01020304').config.start).toBe('01:02:03:04');
    expect(decodeConfigHash('start=01:02:03:04').config.start).toBe('01:02:03:04');
    expect(decodeConfigHash('fps=29.97&df=1&start=00010002').config.start).toBe('00:01:00;02');

    const badCompact = decodeConfigHash('start=99999999');
    expect(badCompact.config.start).toBe('01:00:00:00');
    expect(badCompact.notices).toEqual(['Invalid start timecode in link — ignored.']);

    const dropped = decodeConfigHash('fps=29.97&df=1&start=00010000');
    expect(dropped.config.start).toBe('01:00:00;00');
    expect(dropped.notices).toEqual(['Invalid start timecode in link — ignored.']);

    const junk = decodeConfigHash('start=abc');
    expect(junk.config.start).toBe('01:00:00:00');
    expect(junk.notices).toEqual(['Invalid start timecode in link — ignored.']);
  });

  it('parses end timecodes and ignores invalid ones', () => {
    const end = decodeConfigHash('end=01000500');
    expect(end.config.durationMode).toBe('end');
    expect(end.config.endTc).toBe('01:00:05:00');
    expect(end.notices).toEqual([]);

    const bad = decodeConfigHash('end=99999999');
    expect(bad.config.durationMode).toBe('seconds');
    expect(bad.notices).toEqual(['Invalid end timecode in link — ignored.']);

    const droppedEnd = decodeConfigHash('fps=29.97&df=1&start=00010002&end=00010000');
    expect(droppedEnd.config.durationMode).toBe('seconds');
    expect(droppedEnd.notices).toEqual(['Invalid end timecode in link — ignored.']);
  });

  it('parses frame counts and rejects invalid values', () => {
    const ok = decodeConfigHash('frames=30');
    expect(ok.config.durationMode).toBe('frames');
    expect(ok.config.durationFrames).toBe(30);
    expect(ok.notices).toEqual([]);

    for (const bad of ['frames=0', 'frames=1.5', 'frames=abc', 'frames=']) {
      const decoded = decodeConfigHash(bad);
      expect(decoded.config.durationMode).toBe('seconds');
      expect(decoded.notices).toEqual(['Invalid frame count in link — ignored.']);
    }
  });

  it('parses duration timecodes and rejects zero or malformed values', () => {
    const ok = decodeConfigHash('durtc=00001000');
    expect(ok.config.durationMode).toBe('tc');
    expect(ok.config.durationTc).toBe('00:00:10:00');
    expect(ok.notices).toEqual([]);

    const zero = decodeConfigHash('durtc=00000000');
    expect(zero.config.durationMode).toBe('seconds');
    expect(zero.notices).toEqual(['Invalid duration timecode in link — ignored.']);

    const junk = decodeConfigHash('durtc=zz');
    expect(junk.config.durationMode).toBe('seconds');
    expect(junk.notices).toEqual(['Invalid duration timecode in link — ignored.']);
  });

  it('parses durations in seconds and rejects invalid ones', () => {
    const ok = decodeConfigHash('dur=2.5');
    expect(ok.config.durationSeconds).toBe(2.5);
    expect(ok.notices).toEqual([]);

    for (const bad of ['dur=0', 'dur=-1', 'dur=abc', 'dur=']) {
      const decoded = decodeConfigHash(bad);
      expect(decoded.config.durationSeconds).toBe(10);
      expect(decoded.notices).toEqual(['Invalid duration in link — ignored.']);
    }
  });

  it('lets end win over frames, frames over durtc, and durtc over dur', () => {
    expect(decodeConfigHash('end=01000500&frames=10').config.durationMode).toBe('end');
    expect(decodeConfigHash('frames=10&durtc=00001000').config.durationMode).toBe('frames');
    expect(decodeConfigHash('durtc=00001000&dur=5').config.durationMode).toBe('tc');
  });

  it('validates sample rate, bit depth and channels', () => {
    expect(decodeConfigHash('sr=96000').config.sampleRate).toBe(96000);
    for (const bad of ['sr=', 'sr=abc', 'sr=1.5', 'sr=7999', 'sr=400000']) {
      const decoded = decodeConfigHash(bad);
      expect(decoded.config.sampleRate).toBe(48000);
      expect(decoded.notices).toEqual(['Invalid sample rate in link — ignored.']);
    }

    expect(decodeConfigHash('bd=24').config.bitDepth).toBe(24);
    expect(decodeConfigHash('bd=32').config.bitDepth).toBe(32);
    expect(decodeConfigHash('bd=32f').config.bitDepth).toBe('32f');
    expect(decodeConfigHash('bd=16').config.bitDepth).toBe(16);
    const badBd = decodeConfigHash('bd=8');
    expect(badBd.config.bitDepth).toBe(16);
    expect(badBd.notices).toEqual(['Invalid bit depth "8" in link — ignored.']);

    expect(decodeConfigHash('ch=1').config.channels).toBe(1);
    expect(decodeConfigHash('ch=2').config.channels).toBe(2);
    const badCh = decodeConfigHash('ch=3');
    expect(badCh.config.channels).toBe(1);
    expect(badCh.notices).toEqual(['Invalid channel count "3" in link — ignored.']);
  });

  it('validates level, waveform, rise time and DC offset', () => {
    expect(decodeConfigHash('level=-12').config.levelDb).toBe(-12);
    for (const bad of ['level=-61', 'level=1', 'level=abc', 'level=']) {
      const decoded = decodeConfigHash(bad);
      expect(decoded.config.levelDb).toBe(-6);
      expect(decoded.notices).toEqual(['Invalid level in link — ignored.']);
    }

    expect(decodeConfigHash('wave=square').config.waveform).toBe('square');
    expect(decodeConfigHash('wave=sine').config.waveform).toBe('sine');
    expect(decodeConfigHash('wave=rounded').config.waveform).toBe('rounded');
    const badWave = decodeConfigHash('wave=triangle');
    expect(badWave.config.waveform).toBe('square');
    expect(badWave.notices).toEqual(['Invalid waveform "triangle" in link — ignored.']);

    expect(decodeConfigHash('rise=0.1').config.riseTimeMs).toBe(0.1);
    for (const bad of ['rise=0', 'rise=abc']) {
      const decoded = decodeConfigHash(bad);
      expect(decoded.config.riseTimeMs).toBe(0.05);
      expect(decoded.notices).toEqual(['Invalid rise time in link — ignored.']);
    }

    expect(decodeConfigHash('dc=0.1').config.dcOffset).toBe(0.1);
    expect(decodeConfigHash('dc=-0.25').config.dcOffset).toBe(-0.25);
    for (const bad of ['dc=0.5', 'dc=-0.3', 'dc=abc']) {
      const decoded = decodeConfigHash(bad);
      expect(decoded.config.dcOffset).toBe(0);
      expect(decoded.notices).toEqual(['Invalid DC offset in link — ignored.']);
    }
  });

  it('parses polarity, padding and fade flags', () => {
    expect(decodeConfigHash('inv=1').config.invert).toBe(true);
    expect(decodeConfigHash('inv=0').config.invert).toBe(false);
    expect(decodeConfigHash('lead=0.25').config.leadInSeconds).toBe(0.25);
    expect(decodeConfigHash('tail=0.1').config.tailSeconds).toBe(0.1);
    expect(decodeConfigHash('fade=2.5').config.fadeMs).toBe(2.5);
    expect(decodeConfigHash('cf=1').config.colorFrame).toBe(true);
    expect(decodeConfigHash('cf=0').config.colorFrame).toBe(false);

    const badLead = decodeConfigHash('lead=-1');
    expect(badLead.config.leadInSeconds).toBe(0);
    expect(badLead.notices).toEqual(['Invalid lead-in in link — ignored.']);
    const badTail = decodeConfigHash('tail=-1');
    expect(badTail.notices).toEqual(['Invalid tail in link — ignored.']);
    const badFade = decodeConfigHash('fade=-1');
    expect(badFade.notices).toEqual(['Invalid fade in link — ignored.']);
  });

  it('parses user bits in hex and date modes', () => {
    const date = decodeConfigHash('ub=date&date=2026-12-23');
    expect(date.config.userBitsMode).toBe('date');
    expect(date.config.userBitsDate).toBe('2026-12-23');
    expect(date.notices).toEqual([]);

    const noDate = decodeConfigHash('ub=date');
    expect(noDate.config.userBitsMode).toBe('date');
    expect(noDate.config.userBitsDate).toBe(DEFAULT_CONFIG.userBitsDate);
    expect(noDate.notices).toEqual([]);

    const badDate = decodeConfigHash('ub=date&date=2026-13-45');
    expect(badDate.config.userBitsMode).toBe('date');
    expect(badDate.config.userBitsDate).toBe(DEFAULT_CONFIG.userBitsDate);
    expect(badDate.notices).toEqual(['Invalid date in link — using today (UTC).']);

    const badHex = decodeConfigHash('ub=XYZ');
    expect(badHex.config.userBitsMode).toBe('hex');
    expect(badHex.config.userBitsHex).toBe('00000000');
    expect(badHex.notices).toEqual(['Invalid user bits "XYZ" in link — ignored.']);

    const shortHex = decodeConfigHash('ub=1234567');
    expect(shortHex.notices).toEqual(['Invalid user bits "1234567" in link — ignored.']);
  });

  it('ignores unknown keys silently', () => {
    const decoded = decodeConfigHash('foo=bar&fps=25');
    expect(decoded.notices).toEqual([]);
    expect(decoded.config).toEqual(base());
  });
});
