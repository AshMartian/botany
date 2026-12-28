<template>
  <section data-testid="excavation-panel" class="auger-guide">
    <WorldBuildIcon name="auger" />
    <div>
      <strong>Field Auger</strong>
      <p v-if="!owned">
        After shovel work, reach colony level 3. Assemble at a Replicator with 8 iron, 3 wire and 8
        regolith. Select it on the hotbar to dig tunnels.
      </p>
      <p v-else>
        The default radius is 0.75 m. Adjust it below the minimap for deliberate larger cuts. Aim at
        the ground, walls or ceiling and press F.
      </p>
    </div>
    <button v-if="owned" @click="equip">Equip</button>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import WorldBuildIcon from './WorldBuildIcon.vue';
const inventory = useInventoryStore();
const machine = useMachineStore();
const owned = computed(() => inventory.getItemById('auger'));
async function equip() {
  if (
    owned.value &&
    inventory.currentPlayerId &&
    (await inventory.equipItem(inventory.currentPlayerId, owned.value.stackId))
  )
    machine.closeMachine();
}
</script>

<style scoped>
.auger-guide {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 14px;
  padding: 12px;
  background: #132839;
  border-radius: 10px;
  color: #c6dce4;
}
svg {
  width: 24px;
  flex: none;
  color: #82e2d4;
}
p {
  margin: 3px 0 0;
}
button {
  padding: 10px;
  color: #102033;
  background: #82e2d4;
  border: 0;
  border-radius: 6px;
  cursor: pointer;
}
</style>
