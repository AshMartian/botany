<template>
  <section class="machine-job-panel"><slot /></section>
</template>
<style scoped>
.machine-job-panel {
  min-width: 0;
  box-sizing: border-box;
  display: grid;
  gap: 12px;
  padding: 16px;
  color: #d5e8f0;
  background: #102331;
  border: 1px solid #365869;
  border-radius: 10px;
}
.machine-job-panel :deep(h3),
.machine-job-panel :deep(h4),
.machine-job-panel :deep(p) {
  margin: 0;
}
.machine-job-panel :deep(h3) {
  font-size: 1rem;
}
.machine-job-panel :deep(p) {
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.machine-job-panel :deep(label) {
  min-width: 0;
  max-width: 100%;
  gap: 6px;
  font-size: 0.85rem;
}
.machine-job-panel :deep(button),
.machine-job-panel :deep(select),
.machine-job-panel :deep(input:not([type='checkbox'])) {
  min-height: 44px;
  padding: 8px 10px;
  max-width: 100%;
  box-sizing: border-box;
  border: 1px solid #4b7284;
  border-radius: 6px;
  background: #193545;
  color: #e4f4fa;
  font: inherit;
}
.machine-job-panel :deep(select) {
  min-width: 0;
}
.machine-job-panel :deep(button) {
  background: #245469;
  cursor: pointer;
}
.machine-job-panel :deep(button:disabled) {
  opacity: 0.5;
  cursor: default;
}
.machine-job-panel :deep(button:focus-visible),
.machine-job-panel :deep(select:focus-visible),
.machine-job-panel :deep(input:focus-visible) {
  outline: 2px solid #81d4ef;
  outline-offset: 2px;
}
.machine-job-panel :deep(label:has(input[type='checkbox'])) {
  flex-direction: row;
  align-items: center;
  min-height: 44px;
}
.machine-job-panel :deep(input[type='checkbox']) {
  width: 18px;
  height: 18px;
}
.machine-job-panel :deep(progress) {
  width: min(100%, 290px);
  accent-color: #6bc6ce;
}

.machine-job-panel :deep(form) {
  min-width: 0;
}
.machine-job-panel :deep(form > label) {
  flex: 1 1 180px;
}
.machine-job-panel :deep(select) {
  width: 100%;
}
.machine-job-panel :deep(button) {
  overflow-wrap: anywhere;
  white-space: normal;
}
</style>
