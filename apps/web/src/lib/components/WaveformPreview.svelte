<script lang="ts">
  interface Props {
    peaks: { min: number[]; max: number[] } | null;
  }

  let { peaks }: Props = $props();
  let canvas: HTMLCanvasElement | undefined = $state();

  function draw(canvasEl: HTMLCanvasElement, data: { min: number[]; max: number[] } | null) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssWidth = canvasEl.clientWidth || 600;
    const cssHeight = canvasEl.clientHeight || 140;
    const width = Math.max(1, Math.round(cssWidth * dpr));
    const height = Math.max(1, Math.round(cssHeight * dpr));
    if (canvasEl.width !== width) canvasEl.width = width;
    if (canvasEl.height !== height) canvasEl.height = height;
    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;

    const styles = getComputedStyle(canvasEl);
    const accent = styles.getPropertyValue('--wave-color').trim() || '#f5a524';
    const grid = styles.getPropertyValue('--wave-grid').trim() || 'rgba(255, 255, 255, 0.08)';
    const mid = height / 2;

    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = grid;
    ctx.lineWidth = Math.max(1, dpr);
    ctx.beginPath();
    ctx.moveTo(0, mid);
    ctx.lineTo(width, mid);
    ctx.stroke();

    if (!data || data.min.length === 0) return;
    const count = data.min.length;
    const amp = height * 0.44;
    const xAt = (i: number) => (count === 1 ? width / 2 : (i / (count - 1)) * width);

    ctx.fillStyle = accent;
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const y = mid - Math.max(-1, Math.min(1, data.max[i] ?? 0)) * amp;
      if (i === 0) ctx.moveTo(xAt(i), y);
      else ctx.lineTo(xAt(i), y);
    }
    for (let i = count - 1; i >= 0; i--) {
      const y = mid - Math.max(-1, Math.min(1, data.min[i] ?? 0)) * amp;
      ctx.lineTo(xAt(i), y);
    }
    ctx.closePath();
    ctx.fill();
  }

  $effect(() => {
    const el = canvas;
    const data = peaks;
    if (!el) return;
    const render = () => draw(el, data);
    render();
    const observer = new ResizeObserver(render);
    observer.observe(el);
    return () => observer.disconnect();
  });
</script>

<div class="wave-wrap" role="img" aria-label={peaks ? 'Waveform preview of the generated clip' : 'Waveform preview (nothing generated yet)'}>
  <canvas bind:this={canvas} class="wave-canvas" aria-hidden="true"></canvas>
  {#if !peaks}
    <p class="wave-placeholder">Generate a clip to see its waveform</p>
  {/if}
</div>
