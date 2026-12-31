import { canUnseal, OPEN_SKY_AWARD } from '@/models/scene/Climate';
import WorldManager from '@/models/terrain/WorldManager';
import { reportOccupants } from '@/models/building/PressureDoors';
import { makeOutfit, savedOutfit } from './Outfit';
import { resident, type CrewRecipe } from '@/models/common/character/wardrobe.mjs';
import { headJoint } from './CrewHelmet';
import { actor } from './CrewActor';
import { crewCrowd, rigSlots, type CrewSample } from './CrewCrowd';
import { isHabitatGlazed } from '@/models/building/HabitatLOD';
import { diningVenue, mealRoute } from './Dining';
import { visitRoute } from './DomeVisits';
import { BLOCK, MEAL_RETURN, schedule, type Resident } from './Residents';
import { crewRoute, smooth, turn, type CrewPose } from './CrewRoute';
import { TOWER, commute, trip } from './DistrictRoutes';
import { useMachineStore } from '@/stores/machineStore';
import { AssetContainer, LoadAssetContainerAsync, Scene } from '@babylonjs/core';
import { openDB } from 'idb';
import { reactive, toRaw } from 'vue';
import { useColonyStore } from '@/stores/colonyStore';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';

export const berths = Array.from(
  { length: 8 },
  (_, i) => ('resident' + (i + 1)) as `resident${number}`
);
export type Berth = (typeof berths)[number];
export type Role = 'colonists' | Berth;
// Only restore crew slots. Leave legacy player GLBs untouched in IndexedDB.
const roles: Role[] = ['colonists', ...berths];
function slot() {
  return { name: '', busy: false, error: '', recipe: undefined as CrewRecipe | undefined };
}
export const rigs = reactive(
  Object.fromEntries(roles.map((r) => [r, slot()])) as Record<Role, ReturnType<typeof slot>>
);
const services = new WeakMap<Scene, ReturnType<typeof createCrew>>();
export function changeRig(role: Role, file: File | null) {
  if (!roles.includes(role)) return;
  const service = services.get(window.scene);
  if (!service) {
    rigs[role].error = 'Wait for the character scene to load.';
    return;
  }
  return service.replace(role, file, true);
}
export const suits = { 'Ares Survey': 'Ares-Survey.glb', 'Haven Crew': 'Haven-Crew.glb' } as const;
const suitPath = '/resources/graphics/characters/';
export async function equipSuit(role: Role, suit: keyof typeof suits) {
  const state = rigs[role];
  if (!state || state.busy) return;
  state.busy = true;
  try {
    const filename = suits[suit];
    const response = await fetch(suitPath + filename);
    if (!response.ok) throw Error('Could not load suit.');
    const file = new File([await response.blob()], filename, { type: 'model/gltf-binary' });
    if (state !== rigs[role]) return;
    state.busy = false;
    await changeRig(role, file);
  } catch (e) {
    state.error = e instanceof Error ? e.message : 'Suit unavailable.';
  } finally {
    state.busy = false;
  }
}
export function startCrew(scene: Scene) {
  services.set(scene, createCrew(scene));
}

export function checkRig(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    bytes.length < 20 ||
    view.getUint32(0, true) !== 0x46546c67 ||
    view.getUint32(4, true) !== 2 ||
    view.getUint32(8, true) !== bytes.length ||
    view.getUint32(16, true) !== 0x4e4f534a
  )
    throw Error('Select a binary glTF 2.0 file (.glb).');
  const json = JSON.parse(
    new TextDecoder().decode(bytes.subarray(20, 20 + view.getUint32(12, true)))
  );
  if (
    [...(json.buffers ?? []), ...(json.images ?? [])].some(
      (asset) => asset.uri && !asset.uri.startsWith('data:')
    )
  )
    throw Error('Embed textures and buffers in the GLB before importing.');
  if (!json.skins?.length || !json.animations?.length)
    throw Error('Choose Export animation rig with motion clips, not a posed model.');
  return savedOutfit(json.asset?.extras?.colonist);
}

function createCrew(scene: Scene) {
  const machines = useMachineStore(),
    colony = useColonyStore(),
    buildings = useBuildingStore();
  const db = openDB('terraform-crew', 1, {
    upgrade(db) {
      db.createObjectStore('models');
    },
  });
  const sources: Partial<Record<Role, AssetContainer>> = {};
  const residents = new Map<number, ReturnType<typeof actor>>();
  let crowd: ReturnType<typeof crewCrowd> | undefined;
  let refresh = 0,
    lastCount = 0;
  const defaults = new Map<number, AssetContainer>();
  const pending = new Set<number>();
  function clear(role: Role) {
    for (const r of residents.values()) r.dispose();
    residents.clear();
    refresh = 0;
    sources[role]?.dispose();
    delete sources[role];
  }
  async function replace(role: Role, file: File | null, save: boolean) {
    const state = rigs[role];
    if (state.busy) return;
    state.busy = true;
    state.error = '';
    let recipe: CrewRecipe | undefined;
    let candidate: AssetContainer | undefined;
    let preview: ReturnType<typeof actor> | undefined;
    try {
      if (file) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        recipe = checkRig(bytes);
        candidate = await LoadAssetContainerAsync(bytes, scene, { pluginExtension: '.glb' });
        if (
          !candidate.animationGroups.length ||
          !candidate.meshes.some((m) => m.skeleton && m.getTotalVertices())
        )
          throw Error('The file needs an animated skin.');
        if (role.startsWith('resident') && !headJoint(candidate))
          throw Error('Export the human with a Head joint for the removable helmet.');
        preview = actor(scene, candidate, 'Crew preview', role !== 'colonists', recipe);
        preview.root.setEnabled(false);
      }
      if (scene.isDisposed) return;
      if (save) {
        const store = await db;
        if (file) await store.put('models', file, role);
        else await store.delete('models', role);
      }
      if (scene.isDisposed) return;
      clear(role);
      state.name = file?.name ?? '';
      state.recipe = recipe;
      if (candidate && preview) {
        sources[role] = candidate;
        candidate = undefined;
        if (!preview.walk) state.error = 'No Walk clip found. Only the idle clip will play.';
      }
    } catch (err) {
      state.error = err instanceof Error ? err.message : 'Unable to open this rig.';
    } finally {
      preview?.dispose();
      candidate?.dispose();
      state.busy = false;
    }
  }
  for (const role of roles) {
    rigs[role] = slot();
    const state = rigs[role];
    state.busy = true;
    db.then((store) => store.get('models', role))
      .then((file) => {
        state.busy = false;
        if (file && !scene.isDisposed) return replace(role, file, false);
      })
      .catch(() => {
        state.busy = false;
        state.error = 'Cannot read saved rigs.';
      });
  }
  const failed = new Set<number>();
  // The eight wardrobe defaults form a bounded source cache. Personal imports
  // are exclusive to their assigned slot, even when later arrivals reuse a default.
  function sourceFor(index: number) {
    const personal = index < berths.length ? sources[berths[index]] : undefined;
    const slot = index % berths.length;
    const source = personal ?? sources.colonists ?? defaults.get(slot);
    if (!source && !pending.size && !failed.has(slot)) {
      pending.add(slot);
      makeOutfit(resident('42', slot))
        .then((file) => file.arrayBuffer())
        .then((buffer) =>
          scene.isDisposed
            ? undefined
            : LoadAssetContainerAsync(new Uint8Array(buffer), scene, { pluginExtension: '.glb' })
        )
        .then((rig) => {
          if (!rig) return;
          if (scene.isDisposed) rig.dispose();
          else defaults.set(slot, rig);
        })
        .catch(() => {
          failed.add(slot);
          rigs.colonists.error = 'Could not load the local crew. Import a rig or reload to retry.';
        })
        .finally(() => pending.delete(slot));
    }
    if (!source) return;
    return actor(
      scene,
      source,
      'Colonist ' + (index + 1),
      !!personal || !sources.colonists,
      personal ? rigs[berths[index]].recipe : resident('42', slot)
    );
  }

  type Home = {
    groundRounds?: boolean;
    building: PlacedBuildingData;
    yaw: number;
    powered: boolean;
    opaque: boolean;
  };
  const homes = new Map<string, Home>();
  const gardens = new Map<string, PlacedBuildingData>();
  const venues = new Map<string, PlacedBuildingData>();
  let time = colony.data.clock;
  const maxDistance = 120;
  // Only animate a change of state once. Reuse the airlock take-off motion
  // on the first safe excursion, but close the suit immediately on a breach.
  const openedAt = new Map<number, number>();
  function locate(person: Resident, index: number, home: Home) {
    const { building, yaw, powered, opaque } = home;
    const p = building.position;
    let route: CrewPose;
    let y = p.y + 0.36;
    const plan = schedule(person, time);
    // Four sleep cassettes share one rest bay. Hide the rig once its
    // resident is inside, then walk out at wake-up, not every 48 seconds.
    if (
      !person.meal && plan.solar &&
      plan.task === 'rest' &&
      plan.phase >= 10.5 &&
      plan.phase <= plan.duration - 10.5
    )
      return;
    const destination = plan.outdoors && person.dome && gardens.get(person.dome);
    const venue = person.meal && venues.get(person.meal.site);
    if (venue && person.meal) {
      const atHome = person.meal.takeaway && time - person.meal.started >= MEAL_RETURN;
      if (atHome && building.blueprintId !== TOWER) {
        // Fit the usual commons visit into the final 16 s of the break.
        const local = (time - person.meal.started - MEAL_RETURN) * (BLOCK / (BLOCK - MEAL_RETURN));
        route = crewRoute(
          time,
          person.bed,
          yaw,
          powered,
          colony.data.layouts[building.id],
          person,
          { ...plan, task: 'gather', phase: local, duration: BLOCK }
        );
        if (opaque && route.floor === 1) return;
      } else {
        route = mealRoute(building, venue, person, time);
        y = venue.position.y + 0.15;
      }
    } else if (destination) {
      route = visitRoute(building, destination, person, time);
      y = destination.position.y + 0.11;
    } else if (building.blueprintId === TOWER) {
      // The tower's work and rest bays are inside the shell.
      if (!plan.outdoors) return;
      // An assigned resident follows a single route. Fallback rounds stay
      // outside the tower's +Z airlock when there is no powered connection.
      // Growers patrol the ground entrance between visits. Complete four
      // loops per shift so each trip begins and ends at the same doorstep.
      const rounds =
        person.role === 'tend' &&
        (home.groundRounds ??= Array.from(gardens.values()).some(
          (g) => Math.hypot(g.position.x - p.x, g.position.z - p.z) <= 48
        ));
      const walk = rounds ? undefined : commute(scene, person, time);
      const yard = rounds
        ? trip(plan.phase, 3, 3 / (BLOCK / 8 - 0.75))
        : trip(time + person.bed * 2, 3.2, 0.66);
      const lateral = (person.bed - 1.5) * (rounds ? 1 : 0.85),
        front = (rounds ? 7 : 6.95) + yard.d;
      const speed = walk?.speed ?? yard.speed;
      route = {
        x: walk ? walk.x - p.x : lateral * Math.cos(yaw) + front * Math.sin(yaw),
        z: walk ? walk.z - p.z : front * Math.cos(yaw) - lateral * Math.sin(yaw),
        floor: walk ? 1 : 0,
        speed,
        facing: walk?.facing ?? yaw + (yard.forward ? 0 : Math.PI),
        moving: speed > 0,
        sealed: true,
        removal: 0,
        activity: 0,
        job: 'patrol',
        station: -1,
        phase: time % 24,
      };
      if (walk) y = walk.y;
    } else {
      route = crewRoute(
        time,
        person.bed,
        yaw,
        powered,
        colony.data.layouts[building.id],
        person,
        plan
      );
      if (opaque && route.floor === 1) return;
    }
    const x = p.x + route.x,
      z = p.z + route.z;
    if (route.floor < 1) {
      const terrain = window.terrainManager?.sampleHeightAtEngine(x, z);
      if (!terrain) return;
      y = terrain.y * (1 - route.floor) + y * route.floor;
    }
    const camera = scene.activeCamera?.globalPosition;
    if (!camera) return;
    const distance2 = (camera.x - x) ** 2 + (camera.y - y) ** 2 + (camera.z - z) ** 2;
    if (distance2 > maxDistance ** 2) return;
    const air = toRaw(colony.data.atmosphere);
    if (air.awards >= OPEN_SKY_AWARD) {
      const origin = WorldManager.getGlobalPlayerPosition();
      if (canUnseal(air, { x: origin.x + x, z: origin.z + z })) {
        const start = openedAt.get(person.id) ?? time - route.removal * 1.68;
        openedAt.set(person.id, start);
        route.removal = Math.max(route.removal, smooth((time - start) / 1.68));
        if (route.removal >= 0.95) route.sealed = false;
      } else openedAt.delete(person.id);
    }
    return { person, index, route, x, y, z, distance2 };
  }

  function reconcile(roster: Resident[]) {
    if (openedAt.size) {
      const active = new Set(roster.map((person) => person.id));
      for (const id of openedAt.keys()) if (!active.has(id)) openedAt.delete(id);
    }
    homes.clear();
    gardens.clear();
    venues.clear();
    const camera = scene.activeCamera?.globalPosition;
    if (!camera) return;
    for (const building of toRaw(buildings.placedBuildings)) {
      if (diningVenue(building)) venues.set(building.id, building);
      if (building.blueprintId === 'living_dome_01') gardens.set(building.id, building);
      if (
        (building.blueprintId !== 'habitat_dome_01' && building.blueprintId !== TOWER) ||
        colony.data.disabled[building.id]
      )
        continue;
      const { position: p, rotation: q } = building;
      // A tower commuter or gardener may be a full span away from home.
      const range = maxDistance + 48;
      if ((p.x - camera.x) ** 2 + (p.z - camera.z) ** 2 > range ** 2) continue;
      homes.set(building.id, {
        building,
        yaw: Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x)),
        powered: machines.isCrewPowered(building.id),
        opaque: isHabitatGlazed(scene, building.id),
      });
    }
    const samples: CrewSample[] = [];
    roster.forEach((person, index) => {
      const home = homes.get(person.home);
      if (!home) return;
      const sample = locate(person, index, home);
      if (sample) samples.push(sample);
    });
    reportOccupants(scene, samples);
    const selected = rigSlots(samples, residents, berths.length);
    for (const [index, r] of residents) {
      if (!selected.some((s) => s.index === index)) {
        r.dispose();
        residents.delete(index);
      }
    }
    // Limit creation spikes on arrival. Silhouettes cover loading and failures.
    for (const { index } of selected) {
      if (residents.has(index)) continue;
      const model = sourceFor(index);
      if (model) {
        residents.set(index, model);
        break;
      }
    }
    const distant = samples.filter((s) => !residents.has(s.index));
    // A resident arriving close to the camera needs the full rig to
    // perform the helmet lift. Never present a featureless proxy head
    // during streaming, however long an outfit takes to arrive.
    for (const { index, route, person } of distant) {
      if (selected.some((s) => s.index === index) && !failed.has(index % berths.length)) {
        route.sealed = true;
        openedAt.delete(person.id);
      }
    }
    if (!crowd && roster.length) crowd = crewCrowd(scene);
    crowd?.(distant, roster.length, residents.size, time);
  }

  scene.onBeforeRenderObservable.add(() => {
    if (!scene.activeCamera) return;
    const elapsed = scene.getEngine().getDeltaTime() / 1000;
    const dt = Math.max(0.001, Math.min(elapsed, 0.1));
    const data = toRaw(colony.data);
    time = Math.max(data.clock, Math.min(data.clock + 1, time + elapsed));
    const roster = data.residents;
    refresh -= elapsed;
    if (refresh <= 0) {
      if (roster.length || lastCount) reconcile(roster);
      lastCount = roster.length;
      refresh = 0.1;
    }
    for (const [index, { root, move, helmet, pose }] of residents) {
      const person = roster[index];
      const home = person && homes.get(person.home);
      const sample = home && locate(person, index, home);
      root.setEnabled(!!sample);
      if (!sample) continue;
      const { x, y, z, route } = sample;
      root.position.set(x, y, z);
      root.rotation.y = turn(root.rotation.y, route.facing, dt);
      root.metadata = {
        id: person.id,
        resident: person.name,
        bed: person.bed,
        job: route.job,
        meal: person.meal,
        phase: route.phase,
        activity: route.activity,
        sealed: route.sealed,
      };
      move(route.speed);
      if (pose) pose(route.speed, route.removal, route);
      else helmet?.setEnabled(route.sealed);
    }
  });
  scene.onDisposeObservable.addOnce(() => {
    services.delete(scene);
    for (const source of defaults.values()) source.dispose();
    for (const source of Object.values(sources)) source?.dispose();
    void db.then((d) => d.close()).catch(() => undefined);
  });
  return { replace };
}
