<script lang="ts">
  import { onMount } from 'svelte';
  import { dateToUserBits, FRAME_RATE_IDS, resolveFrameRate } from 'ltcgen';
  import Segmented from './lib/components/Segmented.svelte';
  import TimecodeInput from './lib/components/TimecodeInput.svelte';
  import VerifyPanel from './lib/components/VerifyPanel.svelte';
  import WaveformPreview from './lib/components/WaveformPreview.svelte';
  import {
    applyPreset,
    changeRate,
    configToOptions,
    decodeConfigHash,
    DEFAULT_CONFIG,
    encodeConfigHash,
    isBuiltinFps,
    PRESETS,
    SAMPLE_RATE_OPTIONS,
    setDropFrame,
    summarizeConfig,
    todayUtcIso,
    validateCustomRate,
    type DurationMode,
    type Preset,
    type UiConfig,
  } from './lib/config.js';
  import { errorMessage, formatBytes, formatDurationLong } from './lib/format.js';
  import { pickWritableFile, supportsFileSystemSave, type WritableLike } from './lib/fs-access.js';
  import type { VerifySummary, WorkerOutMessage, WorkerStartMessage } from './lib/protocol.js';

  const GITHUB_URL = 'https://github.com/steveb85/ltcgen';
  const NPM_URL = 'https://www.npmjs.com/package/ltcgen';
  const SPEC_URL = 'https://github.com/steveb85/ltcgen/blob/main/docs/SPEC.md';
  const LARGE_CLIP_BYTES = 300_000_000;

  const DURATION_MODE_OPTIONS: ReadonlyArray<{ value: DurationMode; label: string }> = [
    { value: 'seconds', label: 'Seconds' },
    { value: 'frames', label: 'Frames' },
    { value: 'tc', label: 'Timecode' },
    { value: 'end', label: 'End TC' },
  ];
  const BIT_DEPTH_SEGMENTS: ReadonlyArray<{ value: UiConfig['bitDepth']; label: string }> = [
    { value: 16, label: '16-bit' },
    { value: 24, label: '24-bit' },
    { value: 32, label: '32-bit' },
    { value: '32f', label: '32-float' },
  ];
  const CHANNEL_SEGMENTS: ReadonlyArray<{ value: 1 | 2; label: string }> = [
    { value: 1, label: 'Mono' },
    { value: 2, label: 'Dual-mono' },
  ];
  const WAVEFORM_SEGMENTS: ReadonlyArray<{ value: UiConfig['waveform']; label: string }> = [
    { value: 'square', label: 'Square' },
    { value: 'sine', label: 'Sine' },
    { value: 'rounded', label: 'Rounded' },
  ];
  const USER_BITS_SEGMENTS: ReadonlyArray<{ value: UiConfig['userBitsMode']; label: string }> = [
    { value: 'hex', label: 'Hex' },
    { value: 'date', label: 'Date' },
  ];

  // --- Reactive UI state ----------------------------------------------------
  let config = $state<UiConfig>({ ...DEFAULT_CONFIG });
  let notices = $state<string[]>([]);
  let copied = $state(false);
  let customOpen = $state(false);
  let customNum = $state('30000');
  let customDen = $state('1001');
  let hashReady = $state(false);

  let phase = $state<'idle' | 'running' | 'done' | 'error'>('idle');
  let mode = $state<'download' | 'save'>('download');
  let errorText = $state('');
  let progress = $state(0);
  let receivedBytes = $state(0);
  let totalBytes = $state(0);
  let filename = $state('');
  let verify = $state<VerifySummary | null>(null);
  let peaks = $state<{ min: number[]; max: number[] } | null>(null);
  let savedToDisk = $state(false);
  let downloadUrl = $state<string | null>(null);

  const summary = $derived(summarizeConfig(config));
  const rate = $derived(resolveFrameRate(config.fps));
  const canDropFrame = $derived(rate.dropFrameAllowed);
  const selectFps = $derived(customOpen || !isBuiltinFps(config.fps) ? '__custom__' : config.fps);
  const customValidation = $derived(validateCustomRate(customNum, customDen));
  const canSaveToDisk = $derived(supportsFileSystemSave());
  const running = $derived(phase === 'running');
  const maxRiseMs = $derived((500 * rate.den) / (160 * rate.num));
  const dateBitsPreview = $derived(dateUserBitsPreview(config.userBitsDate));
  const isLarge = $derived(summary.ok && summary.bytes > LARGE_CLIP_BYTES);

  // Non-reactive handles for the active worker/job.
  let worker: Worker | null = null;
  let blobParts: BlobPart[] | null = null;
  let writable: WritableLike | null = null;
  let writeChain: Promise<void> = Promise.resolve();

  function dateUserBitsPreview(date: string): string {
    try {
      return dateToUserBits(new Date(`${date}T00:00:00Z`));
    } catch {
      return '—';
    }
  }

  onMount(() => {
    if (location.hash.length > 1) {
      const parsed = decodeConfigHash(location.hash);
      config = parsed.config;
      notices = parsed.notices;
      if (!isBuiltinFps(config.fps)) {
        const r = resolveFrameRate(config.fps);
        customNum = String(r.num);
        customDen = String(r.den);
        customOpen = true;
      }
    }
    hashReady = true;
  });

  // Keep the URL hash in sync with the settings (debounced by Svelte's microtask batching).
  $effect(() => {
    const hash = encodeConfigHash(config);
    if (!hashReady) return;
    const base = location.pathname + location.search;
    history.replaceState(null, '', hash ? `${base}#${hash}` : base);
  });

  // --- Config mutators ------------------------------------------------------
  function setNotice(notice: string | null): void {
    notices = notice ? [notice] : [];
  }

  function resetResult(): void {
    if (phase === 'running') return;
    if (downloadUrl) {
      URL.revokeObjectURL(downloadUrl);
      downloadUrl = null;
    }
    phase = 'idle';
    errorText = '';
    progress = 0;
    receivedBytes = 0;
    totalBytes = 0;
    filename = '';
    verify = null;
    peaks = null;
    savedToDisk = false;
  }

  function touch(): void {
    resetResult();
    notices = [];
  }

  function updateField(patch: Partial<UiConfig>): void {
    touch();
    config = { ...config, ...patch };
  }

  function numberInput(event: Event): number {
    return (event.currentTarget as HTMLInputElement).valueAsNumber;
  }

  function applyRate(fpsInput: string): void {
    try {
      const change = changeRate(config, fpsInput);
      setNotice(change.notice);
      resetResult();
      config = change.config;
    } catch (err) {
      setNotice(errorMessage(err));
    }
  }

  function onFpsSelect(event: Event): void {
    const value = (event.currentTarget as HTMLSelectElement).value;
    if (value === '__custom__') {
      const r = resolveFrameRate(config.fps);
      customNum = String(r.num);
      customDen = String(r.den);
      customOpen = true;
      return;
    }
    customOpen = false;
    applyRate(value);
  }

  function applyCustomRate(): void {
    if (!customValidation.ok) {
      setNotice(customValidation.message);
      return;
    }
    try {
      const change = changeRate(config, customValidation.fps);
      customOpen = false;
      setNotice(change.notice);
      resetResult();
      config = change.config;
    } catch (err) {
      setNotice(errorMessage(err));
    }
  }

  function onSetDropFrame(dropFrame: boolean): void {
    const change = setDropFrame(config, dropFrame);
    setNotice(change.notice);
    resetResult();
    config = change.config;
  }

  function onDropFrameToggle(event: Event): void {
    onSetDropFrame((event.currentTarget as HTMLInputElement).checked);
  }

  function onPreset(preset: Preset): void {
    const change = applyPreset(config, preset);
    customOpen = false;
    setNotice(change.notice);
    resetResult();
    config = change.config;
  }

  function onHexInput(event: Event): void {
    const raw = (event.currentTarget as HTMLInputElement).value;
    updateField({ userBitsHex: raw.replace(/[^0-9a-fA-F]/g, '').slice(0, 8).toUpperCase() });
  }

  async function copyLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(location.href);
      copied = true;
      setTimeout(() => {
        copied = false;
      }, 1800);
    } catch {
      setNotice('Could not copy automatically — copy the URL from the address bar.');
    }
  }

  function resetAll(): void {
    if (running) cancelGeneration();
    const fresh: UiConfig = { ...DEFAULT_CONFIG, userBitsDate: todayUtcIso() };
    customOpen = false;
    customNum = '30000';
    customDen = '1001';
    notices = [];
    resetResult();
    config = fresh;
  }

  // --- Generation -----------------------------------------------------------
  function cleanupWorker(): void {
    if (worker) {
      worker.terminate();
      worker = null;
    }
  }

  function triggerDownload(url: string, downloadName: string): void {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = downloadName;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }

  function cancelGeneration(): void {
    cleanupWorker();
    const active = writable;
    writable = null;
    if (active) void active.abort().catch(() => undefined);
    blobParts = null;
    writeChain = Promise.resolve();
    phase = 'idle';
    progress = 0;
    receivedBytes = 0;
    setNotice('Generation cancelled.');
  }

  async function failGeneration(message: string): Promise<void> {
    cleanupWorker();
    const active = writable;
    writable = null;
    if (active) {
      try {
        await active.abort();
      } catch {
        /* ignore abort errors */
      }
    }
    blobParts = null;
    writeChain = Promise.resolve();
    phase = 'error';
    errorText = message;
  }

  async function handleWorkerMessage(message: WorkerOutMessage): Promise<void> {
    if (message.type === 'started') {
      totalBytes = message.totalBytes;
      return;
    }
    if (message.type === 'chunk') {
      const chunk = new Uint8Array(message.buffer);
      receivedBytes += chunk.length;
      if (mode === 'save' && writable) {
        const target = writable;
        writeChain = writeChain.then(() => target.write(chunk));
      } else if (blobParts) {
        blobParts.push(chunk);
      }
      return;
    }
    if (message.type === 'progress') {
      receivedBytes = message.received;
      totalBytes = message.totalBytes;
      progress = totalBytes > 0 ? receivedBytes / totalBytes : 0;
      return;
    }
    if (message.type === 'error') {
      await failGeneration(message.message);
      return;
    }
    // done
    cleanupWorker();
    try {
      if (mode === 'save' && writable) {
        const target = writable;
        await writeChain;
        await target.close();
        writable = null;
        savedToDisk = true;
      } else if (blobParts) {
        const blob = new Blob(blobParts, { type: 'audio/wav' });
        blobParts = null;
        const url = URL.createObjectURL(blob);
        downloadUrl = url;
        triggerDownload(url, filename);
      }
      verify = message.verify;
      peaks = { min: Array.from(message.peaks.min), max: Array.from(message.peaks.max) };
      progress = 1;
      receivedBytes = message.totalBytes;
      totalBytes = message.totalBytes;
      phase = 'done';
    } catch (err) {
      await failGeneration(errorMessage(err));
    }
  }

  async function startGeneration(nextMode: 'download' | 'save'): Promise<void> {
    if (!summary.ok || running) return;
    let options: ReturnType<typeof configToOptions>;
    try {
      options = configToOptions(config);
    } catch (err) {
      phase = 'error';
      errorText = errorMessage(err);
      return;
    }
    cleanupWorker();
    if (downloadUrl) {
      URL.revokeObjectURL(downloadUrl);
      downloadUrl = null;
    }
    const suggested = summary.filename;
    if (nextMode === 'save') {
      let picked: WritableLike | null = null;
      try {
        picked = await pickWritableFile(suggested);
      } catch (err) {
        phase = 'error';
        errorText = errorMessage(err);
        return;
      }
      if (!picked) return; // user dismissed the save dialog
      writable = picked;
    }
    mode = nextMode;
    phase = 'running';
    errorText = '';
    progress = 0;
    receivedBytes = 0;
    totalBytes = summary.bytes;
    filename = suggested;
    verify = null;
    peaks = null;
    savedToDisk = false;
    blobParts = nextMode === 'download' ? [] : null;
    writeChain = Promise.resolve();

    const nextWorker = new Worker(new URL('./worker/index.ts', import.meta.url), { type: 'module' });
    worker = nextWorker;
    nextWorker.onmessage = (event: MessageEvent<WorkerOutMessage>) => {
      void handleWorkerMessage(event.data);
    };
    nextWorker.onerror = (event) => {
      void failGeneration(event.message || 'The generation worker failed.');
    };
    const start: WorkerStartMessage = { type: 'start', options };
    nextWorker.postMessage(start);
  }
</script>

<div class="app">
  <header class="top">
    <div class="brand">
      <svg class="logo" viewBox="0 0 64 64" aria-hidden="true">
        <rect width="64" height="64" rx="14" fill="#121722" />
        <path
          d="M12 32h8l6-14v28l8-22 6 16 5-8h7"
          fill="none"
          stroke="#f5a524"
          stroke-width="5"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
      <div>
        <h1>LTCgen</h1>
        <p class="tagline">SMPTE Linear Timecode → WAV · generated in your browser</p>
      </div>
    </div>
    <nav class="top-links" aria-label="Project links">
      <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">GitHub</a>
      <a href={NPM_URL} target="_blank" rel="noopener noreferrer">npm</a>
      <a href={SPEC_URL} target="_blank" rel="noopener noreferrer">Spec</a>
    </nav>
  </header>

  <div class="presets" role="group" aria-label="Presets">
    {#each PRESETS as preset (preset.id)}
      <button type="button" class="chip" disabled={running} onclick={() => onPreset(preset)}>{preset.label}</button>
    {/each}
  </div>

  {#if notices.length > 0}
    <div class="notices" role="status">
      <div>
        {#each notices as notice, i (i)}
          <p>{notice}</p>
        {/each}
      </div>
      <button type="button" class="notice-dismiss" aria-label="Dismiss notice" onclick={() => (notices = [])}>×</button>
    </div>
  {/if}

  <main class="layout">
    <form class="settings" onsubmit={(event) => event.preventDefault()} aria-label="Generator settings">
      <fieldset disabled={running}>
        <legend class="visually-hidden">Generator settings</legend>

        <section class="card">
          <h2>Timecode</h2>
          <div class="row">
            <div class="field">
              <label for="fps">Frame rate</label>
              <select id="fps" value={selectFps} onchange={onFpsSelect}>
                {#each FRAME_RATE_IDS as id (id)}
                  <option value={id}>{id} fps</option>
                {/each}
                <option value="__custom__">Custom rational…</option>
              </select>
            </div>
            <div class="field">
              <label class="check">
                <input
                  type="checkbox"
                  checked={config.dropFrame}
                  disabled={!canDropFrame}
                  onchange={onDropFrameToggle}
                />
                <span>Drop frame {#if !canDropFrame}<small class="muted">(29.97 / 59.94 only)</small>{/if}</span>
              </label>
              <p class="field-hint">
                {#if canDropFrame}
                  Skips frame numbers at minute boundaries to stay aligned with real time.
                {:else}
                  Available at 29.97 and 59.94 fps.
                {/if}
              </p>
            </div>
          </div>

          {#if customOpen}
            <div class="custom-rate">
              <label for="custom-num">Frames</label>
              <input
                id="custom-num"
                class="narrow"
                type="number"
                min="1"
                step="1"
                value={customNum}
                oninput={(event) => (customNum = (event.currentTarget as HTMLInputElement).value)}
              />
              <span class="slash">/</span>
              <label for="custom-den">per second</label>
              <input
                id="custom-den"
                class="narrow"
                type="number"
                min="1"
                step="1"
                value={customDen}
                oninput={(event) => (customDen = (event.currentTarget as HTMLInputElement).value)}
              />
              <button type="button" class="btn small" onclick={applyCustomRate}>Apply custom rate</button>
              <p class="field-hint {!customValidation.ok ? 'field-error' : ''}">
                {#if customValidation.ok}
                  = {customValidation.value.toFixed(3)} fps · custom rates are 1–60 fps and do not support drop frame.
                {:else}
                  {customValidation.message}
                {/if}
              </p>
            </div>
          {/if}

          <TimecodeInput
            id="start"
            label="Start timecode"
            value={config.start}
            {rate}
            dropFrame={config.dropFrame}
            onchange={(v) => updateField({ start: v })}
            ondropframe={onSetDropFrame}
            hint="digits only — separators are added for you"
          />

          <div class="field">
            <span class="field-label">Duration</span>
            <Segmented
              value={config.durationMode}
              options={DURATION_MODE_OPTIONS}
              label="Duration mode"
              onchange={(nextMode) => updateField({ durationMode: nextMode })}
            />
          </div>

          {#if config.durationMode === 'seconds'}
            <div class="suffix-input">
              <input
                id="duration-seconds"
                type="number"
                min="0.001"
                step="0.001"
                aria-label="Duration in seconds"
                value={config.durationSeconds}
                oninput={(event) => updateField({ durationSeconds: numberInput(event) })}
              />
              <span class="suffix">seconds</span>
            </div>
          {:else if config.durationMode === 'frames'}
            <div class="suffix-input">
              <input
                id="duration-frames"
                type="number"
                min="1"
                step="1"
                aria-label="Duration in frames"
                value={config.durationFrames}
                oninput={(event) => updateField({ durationFrames: numberInput(event) })}
              />
              <span class="suffix">frames</span>
            </div>
          {:else if config.durationMode === 'tc'}
            <TimecodeInput
              id="duration-tc"
              label="Duration timecode"
              value={config.durationTc}
              {rate}
              dropFrame={config.dropFrame}
              onchange={(v) => updateField({ durationTc: v })}
              ondropframe={onSetDropFrame}
            />
          {:else}
            <TimecodeInput
              id="end-tc"
              label="End timecode (exclusive)"
              value={config.endTc}
              {rate}
              dropFrame={config.dropFrame}
              allowZero={true}
              onchange={(v) => updateField({ endTc: v })}
              ondropframe={onSetDropFrame}
            />
          {/if}
        </section>

        <section class="card">
          <h2>Audio</h2>
          <div class="row">
            <div class="field">
              <label for="sample-rate">Sample rate (Hz)</label>
              <input
                id="sample-rate"
                type="number"
                list="sample-rate-options"
                min="8000"
                max="384000"
                step="1"
                value={config.sampleRate}
                oninput={(event) => updateField({ sampleRate: numberInput(event) })}
              />
              <datalist id="sample-rate-options">
                {#each SAMPLE_RATE_OPTIONS as sr (sr)}
                  <option value={sr}></option>
                {/each}
              </datalist>
            </div>
            <div class="field">
              <span class="field-label">Channels</span>
              <Segmented
                value={config.channels}
                options={CHANNEL_SEGMENTS}
                label="Channels"
                onchange={(v) => updateField({ channels: v })}
              />
            </div>
          </div>

          <div class="field">
            <span class="field-label">Bit depth</span>
            <Segmented
              value={config.bitDepth}
              options={BIT_DEPTH_SEGMENTS}
              label="Bit depth"
              onchange={(v) => updateField({ bitDepth: v })}
            />
          </div>

          <div class="field">
            <label for="level">Peak level ({config.levelDb} dBFS)</label>
            <div class="range-row">
              <input
                id="level"
                type="range"
                min="-60"
                max="0"
                step="0.5"
                value={config.levelDb}
                oninput={(event) => updateField({ levelDb: numberInput(event) })}
              />
              <input
                type="number"
                class="narrow"
                min="-60"
                max="0"
                step="0.5"
                aria-label="Peak level in dBFS"
                value={config.levelDb}
                oninput={(event) => updateField({ levelDb: numberInput(event) })}
              />
            </div>
          </div>

          <div class="field">
            <span class="field-label">Waveform</span>
            <Segmented
              value={config.waveform}
              options={WAVEFORM_SEGMENTS}
              label="Waveform"
              onchange={(v) => updateField({ waveform: v })}
            />
            {#if config.waveform === 'rounded'}
              <p class="field-hint">Hann-smoothed edges (softer than square, easier on analog inputs).</p>
            {:else if config.waveform === 'sine'}
              <p class="field-hint">Phase-continuous half-sine segments, zero crossings on every transition.</p>
            {/if}
          </div>

          {#if config.waveform === 'rounded'}
            <div class="field">
              <label for="rise">Rise time (ms)</label>
              <input
                id="rise"
                type="number"
                min="0.001"
                max={maxRiseMs}
                step="0.005"
                value={config.riseTimeMs}
                oninput={(event) => updateField({ riseTimeMs: numberInput(event) })}
              />
              <p class="field-hint">Max {maxRiseMs.toFixed(4)} ms at {summary.ok ? summary.fps : config.fps} fps (half a half-bit cell).</p>
            </div>
          {/if}
        </section>

        <section class="card">
          <h2>User bits, flags &amp; padding</h2>
          <div class="field">
            <span class="field-label">User bits</span>
            <Segmented
              value={config.userBitsMode}
              options={USER_BITS_SEGMENTS}
              label="User bits mode"
              onchange={(nextMode) => updateField({ userBitsMode: nextMode })}
            />
            {#if config.userBitsMode === 'hex'}
              <input
                id="user-bits"
                class="hex-input"
                type="text"
                autocomplete="off"
                spellcheck="false"
                maxlength="10"
                placeholder="00000000"
                aria-label="User bits, 8 hex digits"
                value={config.userBitsHex}
                oninput={onHexInput}
              />
              <p class="field-hint">8 hex digits — the first digit is user bits field 1 (transmitted first).</p>
            {:else}
              <div class="date-row">
                <input
                  id="user-date"
                  type="date"
                  aria-label="Date to encode in user bits"
                  value={config.userBitsDate}
                  oninput={(event) => updateField({ userBitsDate: (event.currentTarget as HTMLInputElement).value })}
                />
                <span class="hex-preview">→ {dateBitsPreview}</span>
              </div>
              <p class="field-hint">
                SMPTE 309M date + timezone (UTC), sets BGF2. Decoders such as <code>ltcdump -d</code> read it back.
              </p>
            {/if}
          </div>

          <div class="checks">
            <label class="check">
              <input
                type="checkbox"
                checked={config.colorFrame}
                onchange={(event) => updateField({ colorFrame: (event.currentTarget as HTMLInputElement).checked })}
              />
              <span>Colour frame flag (bit 11)</span>
            </label>
            <label class="check">
              <input
                type="checkbox"
                checked={config.invert}
                onchange={(event) => updateField({ invert: (event.currentTarget as HTMLInputElement).checked })}
              />
              <span>Invert polarity</span>
            </label>
          </div>

          <div class="grid-3">
            <div class="field">
              <label for="dc">DC offset</label>
              <input
                id="dc"
                type="number"
                min="-0.25"
                max="0.25"
                step="0.01"
                value={config.dcOffset}
                oninput={(event) => updateField({ dcOffset: numberInput(event) })}
              />
              <p class="field-hint">Fraction of full scale</p>
            </div>
            <div class="field">
              <label for="lead">Lead-in (s)</label>
              <input
                id="lead"
                type="number"
                min="0"
                step="0.01"
                value={config.leadInSeconds}
                oninput={(event) => updateField({ leadInSeconds: numberInput(event) })}
              />
            </div>
            <div class="field">
              <label for="tail">Tail (s)</label>
              <input
                id="tail"
                type="number"
                min="0"
                step="0.01"
                value={config.tailSeconds}
                oninput={(event) => updateField({ tailSeconds: numberInput(event) })}
              />
            </div>
            <div class="field">
              <label for="fade">Fade (ms)</label>
              <input
                id="fade"
                type="number"
                min="0"
                step="0.5"
                value={config.fadeMs}
                oninput={(event) => updateField({ fadeMs: numberInput(event) })}
              />
              <p class="field-hint">Fades LTC signal edges</p>
            </div>
          </div>
        </section>
      </fieldset>
    </form>

    <aside class="output">
      <section class="card output-card" aria-label="Output">
        <h2>Output</h2>
        {#if summary.ok}
          <p class="tc-range">{summary.start} <span class="arrow">→</span> {summary.last}</p>
          <dl class="stats">
            <div><dt>Frames</dt><dd>{summary.frames.toLocaleString('en-US')}</dd></div>
            <div><dt>Rate</dt><dd>{summary.fps} fps · {summary.dropFrame ? 'DF' : 'NDF'}</dd></div>
            <div><dt>Audio</dt><dd>{formatDurationLong(summary.audioSeconds)}</dd></div>
            <div><dt>WAV size</dt><dd>{formatBytes(summary.bytes)}</dd></div>
          </dl>
          <p class="filename">{summary.filename}</p>
        {:else}
          <p class="summary-error" role="alert">{summary.error}</p>
        {/if}

        <div class="actions">
          <button
            type="button"
            class="btn primary"
            disabled={!summary.ok || running}
            onclick={() => startGeneration('download')}
          >
            {running && mode === 'download' ? 'Generating…' : 'Generate & download'}
          </button>
          {#if canSaveToDisk}
            <button type="button" class="btn" disabled={!summary.ok || running} onclick={() => startGeneration('save')}>
              {running && mode === 'save' ? 'Saving…' : 'Save to disk…'}
            </button>
          {/if}
          {#if running}
            <button type="button" class="btn danger" onclick={cancelGeneration}>Cancel</button>
          {/if}
        </div>

        {#if isLarge && summary.ok}
          <p class="field-hint">
            Large clip ({formatBytes(summary.bytes)}).
            {#if canSaveToDisk}
              “Save to disk…” streams straight to your drive.
            {:else}
              Generation and download use browser memory.
            {/if}
            For very long files the CLI (<code>npx ltcgen</code>) is fastest.
          </p>
        {/if}

        {#if running}
          <div class="progress" role="status" aria-live="polite">
            <div class="progress-track">
              <div class="progress-fill" style={`width: ${Math.round(progress * 100)}%`}></div>
            </div>
            <p class="progress-label">
              {Math.round(progress * 100)}% · {formatBytes(receivedBytes)} / {formatBytes(totalBytes)}
            </p>
          </div>
        {/if}

        {#if phase === 'error'}
          <p class="summary-error" role="alert">{errorText}</p>
        {/if}

        {#if phase === 'done'}
          <div class="done" role="status">
            {#if savedToDisk}
              <p class="done-title">✓ Saved {filename}</p>
            {:else if downloadUrl}
              <p class="done-title">✓ Generated {filename}</p>
              <a class="btn small" href={downloadUrl} download={filename}>Download again</a>
            {/if}
          </div>
        {/if}

        <WaveformPreview {peaks} />
        <VerifyPanel {verify} />

        <div class="share-row">
          <button type="button" class="btn small" onclick={copyLink}>
            {copied ? 'Link copied ✓' : 'Copy link to these settings'}
          </button>
          <button type="button" class="btn small ghost" disabled={running} onclick={resetAll}>Reset</button>
        </div>
      </section>
    </aside>
  </main>

  <footer class="footer">
    <p>
      <strong>LTCgen</strong> · MIT license · <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">source on GitHub</a> ·
      everything is generated in your browser; nothing is uploaded.
    </p>
    <p class="fineprint">
      SMPTE is a registered trademark of the Society of Motion Picture and Television Engineers. This project is not
      affiliated with or endorsed by SMPTE. “LTC” means Linear Timecode, not Litecoin.
    </p>
  </footer>
</div>
