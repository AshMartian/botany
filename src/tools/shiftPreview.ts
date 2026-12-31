import { createApp } from 'vue';
import { createPinia } from 'pinia';
import { initial, useColonyStore, useMemoryColony } from '@/stores/colonyStore';
import { FARM, TANK, LANDER, type Site, type Circuit } from '@/models/machines/Irrigation';
import ResidentRoster from '@/views/gui/ResidentRoster.vue';
import { allocateBeds, solTime } from '@/services/Residents';

// Isolate the inspection scene from both the game save and the game's clock.
export function shiftPreview() {
  const pinia = createPinia();
  pinia.state.value.colony = { data: initial(), scan: false, busy: false, message: '', aim: null };
  const colony = useColonyStore(pinia);
  useMemoryColony(colony);
  const d = colony.data;
  const sites: Site[] = ['habitat_dome_01', TANK, FARM, LANDER].map((blueprintId) => ({
    id: blueprintId,
    blueprintId,
    position: { x: 0, y: 0, z: 0 },
  }));
  const flow = new Map<string, Circuit>([
    [
      FARM,
      { clients: 1, litresPerMinute: 1, links: [], status: 'online', storedDelta: 0, drawn: 0 },
    ],
  ]);
  d.settlers = 2;
  d.stored[TANK] = 24;
  d.food = 5;
  d.clock = 17;
  allocateBeds(d, ['habitat_dome_01']);
  colony.setRoute(LANDER, 'iron');
  const aside = document.createElement('aside');
  document.body.appendChild(aside);
  createApp(ResidentRoster, { powered: true }).use(pinia).mount(aside);
  const display = document.querySelector('#status') as HTMLElement;
  function step() {
    colony.tick(sites, flow, 1, 0);
    const food = d.residents.reduce((v, r) => v + r.harvest, 0);
    const flight = d.residents.reduce((v, r) => v + r.dispatch, 0);
    display.textContent =
      solTime(d.clock) +
      '   ·   +' +
      food.toFixed(2) +
      ' food   ·   ' +
      flight.toFixed(1) +
      ' s saved   ·   Bond ' +
      Math.round(d.residents[0].bonds[d.residents[1].id] ?? 0) +
      '%';
    // The preview unloads cargo and refills reserves between demonstration cycles.
    if (d.flights[LANDER].waiting) d.flights[LANDER].waiting = 0;
    if (d.clock % 288 === 0) {
      d.food = 5;
      d.stored[TANK] = 24;
    }
  }
  step();
  return { step, d, aside };
}
