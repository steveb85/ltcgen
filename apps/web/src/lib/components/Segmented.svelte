<script lang="ts" generics="T extends string | number">
  interface Props {
    value: T;
    options: ReadonlyArray<{ value: T; label: string }>;
    label: string;
    disabled?: boolean;
    onchange: (value: T) => void;
  }

  let { value, options, label, disabled = false, onchange }: Props = $props();
</script>

<div class="segmented" role="group" aria-label={label}>
  {#each options as option (option.value)}
    <button
      type="button"
      class={option.value === value ? 'active' : ''}
      aria-pressed={option.value === value}
      {disabled}
      onclick={() => onchange(option.value)}
    >
      {option.label}
    </button>
  {/each}
</div>
