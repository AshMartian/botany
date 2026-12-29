<template>
  <aside
    v-if="readout"
    class="resource-inspection"
    data-testid="resource-inspection"
    aria-label="Resource information"
  >
    <div class="heading">
      <img :src="getItemIconById(readout.itemId)" alt="" />
      <strong>{{ readout.title }}</strong>
      <span>{{ readout.distance }} m</span>
    </div>
    <p v-for="line in readout.lines" :key="line">{{ line }}</p>
  </aside>
</template>
<script setup lang="ts">
import { resourceInspection as readout } from '@/services/ResourceInspection';
import { getItemIconById } from '@/models/inventory/ItemIconRegistry';
</script>
<style scoped>
.resource-inspection {
  border: 1px solid #568389;
  border-radius: 10px;
  padding: 10px;
  background: #10242eef;
  color: #deeeee;
  pointer-events: none;
  font:
    500 12px/1.4 system-ui,
    sans-serif;
  letter-spacing: normal;
  text-transform: none;
}
.heading {
  display: flex;
  align-items: center;
  gap: 8px;
}
.heading img {
  width: 26px;
  height: 26px;
  object-fit: contain;
}
.heading strong {
  flex: 1;
  min-width: 0;
}
.heading span {
  white-space: nowrap;
  color: #9cd3d1;
}
p {
  margin: 6px 0 0;
  line-height: 1.4;
}
@media (max-width: 620px), (max-height: 540px) {
  .resource-inspection {
    padding: 8px;
    font-size: 11px;
  }
  p:last-child {
    display: none;
  }
}
</style>
