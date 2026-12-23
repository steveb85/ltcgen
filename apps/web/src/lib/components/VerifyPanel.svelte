<script lang="ts">
  import type { VerifySummary } from '../protocol.js';

  interface Props {
    verify: VerifySummary | null;
  }

  let { verify }: Props = $props();
</script>

{#if verify}
  <div
    class="verify {!verify.skipped && verify.ok ? 'verify-ok' : ''} {!verify.skipped && !verify.ok
      ? 'verify-fail'
      : ''}"
  >
    {#if verify.skipped}
      <p class="verify-title">Verification skipped</p>
      <p class="verify-detail">{verify.reason}</p>
    {:else}
      <p class="verify-title">
        {verify.ok ? '✓ Round-trip verified' : '✗ Verification failed'}
      </p>
      <p class="verify-detail">
        {verify.frames.toLocaleString('en-US')} frames · {verify.first ?? '—'} → {verify.last ?? '—'} · {verify.rate} fps{#if !verify.ok}
          (expected {verify.expectedFrames.toLocaleString('en-US')} frames, {verify.expectedFirst} → {verify.expectedLast}){/if}
      </p>
      <p class="verify-detail">
        user bits {verify.userBits ?? '—'}{verify.colorFrame ? ' · colour frame' : ''}
      </p>
    {/if}
  </div>
{/if}
