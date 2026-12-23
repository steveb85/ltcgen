<script lang="ts">
  import { untrack } from 'svelte';
  import type { FrameRate } from 'ltcgen';
  import { maskTimecodeInput, validateTimecodeField } from '../timecode-input.js';

  interface Props {
    id: string;
    label: string;
    value: string;
    rate: FrameRate;
    dropFrame: boolean;
    allowZero?: boolean;
    hint?: string;
    onchange: (formatted: string) => void;
    ondropframe?: (dropFrame: boolean) => void;
  }

  let { id, label, value, rate, dropFrame, allowZero = false, hint, onchange, ondropframe }: Props = $props();

  let text = $state(untrack(() => value));
  let touched = $state(false);
  let lastSynced = untrack(() => value);

  // Re-sync when the parent changes the value (drop-frame toggle, preset, shared link).
  $effect(() => {
    if (value !== lastSynced) {
      lastSynced = value;
      text = value;
      touched = false;
    }
  });

  const validation = $derived(validateTimecodeField(text, rate, dropFrame, { allowZero }));
  const complete = $derived(text.replace(/\D/g, '').length === 8);
  const showError = $derived(!validation.ok && (touched || complete));
  const errorId = $derived(`${id}-error`);
  const hintId = $derived(`${id}-hint`);

  function oninput(event: Event) {
    const raw = (event.currentTarget as HTMLInputElement).value;
    const masked = maskTimecodeInput(raw, dropFrame);
    text = masked.value;
    if (masked.dropFrame !== null && masked.dropFrame !== dropFrame) {
      ondropframe?.(masked.dropFrame);
    }
    // Always publish the masked text so the parent summary validates it and
    // disables generation while the field is incomplete or invalid.
    onchange(masked.value);
  }

  function onblur() {
    touched = true;
    if (validation.ok) {
      text = validation.formatted;
      if (validation.formatted !== value) onchange(validation.formatted);
    }
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'Enter') {
      event.preventDefault();
      (event.currentTarget as HTMLInputElement).blur();
    }
  }
</script>

<div class="field">
  <label for={id}>{label}</label>
  <input
    {id}
    class="tc-input {showError ? 'invalid' : ''}"
    type="text"
    inputmode="numeric"
    autocomplete="off"
    autocapitalize="off"
    spellcheck="false"
    placeholder="01:00:00:00"
    maxlength="11"
    value={text}
    {oninput}
    {onblur}
    {onkeydown}
    aria-invalid={showError}
    aria-describedby={showError ? errorId : hintId}
  />
  {#if showError && !validation.ok}
    <p class="field-error" id={errorId} role="alert">{validation.message}</p>
  {:else}
    <p class="field-hint" id={hintId}>
      {#if validation.ok}Frame {validation.frames.toLocaleString('en-US')}{/if}{#if validation.ok && hint} · {/if}{hint ?? ''}
    </p>
  {/if}
</div>
