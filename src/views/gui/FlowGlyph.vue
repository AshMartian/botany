<script setup lang="ts">
const names = {
  go: 'In transit',
  load: 'Load',
  collect: 'Collect',
  work: 'Processing',
  blocked: 'Blocked',
  idle: 'Waiting',
};
defineProps<{ kind: keyof typeof names; label?: string; decorative?: boolean }>();
</script>
<template>
  <svg
    class="flow-glyph"
    :class="kind"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2.2"
    stroke-linecap="round"
    stroke-linejoin="round"
    :role="decorative ? undefined : 'img'"
    :aria-hidden="decorative"
    :aria-label="decorative ? undefined : label || names[kind]"
  >
    <title>{{ label || names[kind] }}</title>
    <template v-if="kind === 'go'">
      <path d="m4 6 6 6-6 6" />
      <path d="m13 6 6 6-6 6" />
    </template>
    <template v-else-if="kind === 'work'">
      <circle cx="12" cy="12" r="8.5" stroke-dasharray="10 4" />
      <path d="m10 9 5 3-5 3z" />
    </template>
    <path v-else-if="kind === 'blocked'" d="M12 2 22 12 12 22 2 12Z M12 8v5m0 3h.01" />
    <path v-else-if="kind === 'idle'" d="M6 3h12v4l-5 5 5 5v4H6v-4l5-5-5-5z" />
    <template v-else>
      <path d="M3 15v5h18v-5" />
      <path :d="kind === 'load' ? 'M12 3v11m-5-5 5 5 5-5' : 'M12 14V3m-5 5 5-5 5 5'" />
    </template>
  </svg>
</template>
<style scoped>
.flow-glyph {
  width: 18px;
  height: 18px;
  display: inline-block;
  vertical-align: middle;
  flex: none;
}
.go,
.work {
  color: #72f2cc;
}
.blocked {
  color: #ffba67;
}
.idle {
  color: #a7bdce;
}
@media (prefers-reduced-motion: no-preference) {
  .go path {
    animation: pass 1.2s ease-in-out infinite;
  }
  .go path + path {
    animation-delay: 0.24s;
  }
  .work circle {
    transform-origin: center;
    animation: spin 3s linear infinite;
  }
  button:is(:hover, :focus-visible) .load path + path,
  button:is(:hover, :focus-visible) .collect path + path {
    animation: lift 0.9s ease-in-out infinite;
  }
  .collect {
    --lift: -2px;
  }
}
@keyframes pass {
  0%,
  100% {
    opacity: 0.45;
    transform: translateX(-1px);
  }
  50% {
    opacity: 1;
    transform: translateX(2px);
  }
}
@keyframes lift {
  50% {
    transform: translateY(var(--lift, 3px));
  }
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
