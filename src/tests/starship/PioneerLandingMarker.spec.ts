import { NullEngine, Scene, Vector3, VertexBuffer } from '@babylonjs/core';
import { createPinia, setActivePinia } from 'pinia';
import { expect, it, vi } from 'vitest';
import { FlightGlobeSurface } from '@/models/starship/FlightGlobeSurface';
import { flightMetresPerSceneUnit } from '@/models/starship/FlightSceneFrame';
import { DEFAULT_FLIGHT_PROFILE } from '@/models/starship/PlanetFlightConfig';
import WorldManager from '@/models/terrain/WorldManager';
import { startPersonalStarship } from '@/services/PersonalStarship';
import { useStarshipStore } from '@/stores/starshipStore';

const { planet } = DEFAULT_FLIGHT_PROFILE;
const profileScale = flightMetresPerSceneUnit(planet);

it.each([
  {
    name: 'legacy equator',
    scale: undefined,
    geo: [960, 4608],
    target: [5568, 4608],
    watch: false,
  },
  { name: 'north cap across seam', scale: 10, geo: [18240, 192], target: [96, 480], watch: true },
  { name: 'south cap', scale: profileScale, geo: [960, 8832], target: [7680, 8928], watch: false },
  { name: 'near antipode', scale: 1, geo: [960, 4608], target: [10080, 4608], watch: true },
])(
  'seats the flight marker on the $name globe and restores the native chart',
  async ({ scale, geo, target, watch }) => {
    setActivePinia(createPinia());
    const previous = WorldManager.getGlobalPlayerPosition(),
      chart = WorldManager.terrainChart;
    const engine = new NullEngine(),
      scene = new Scene(engine);
    vi.stubGlobal('scene', scene);
    // Skip the optional text stencil under NullEngine.
    const doc = document;
    vi.stubGlobal('document', undefined);
    const ship = startPersonalStarship(scene);
    vi.stubGlobal('document', doc);
    const globe = new FlightGlobeSurface(scene);
    try {
      await ship.ready;
      const k = scale ?? 1;
      const environment = {
        ...DEFAULT_FLIGHT_PROFILE,
        metresPerSceneUnit: scale,
        anchor: { x: 15 * k, y: 42 * k, z: -30 * k },
        frameRadius: planet.radius + (scale === undefined ? 0 : 42 * k),
      };
      const address = { x: geo[0], z: geo[1] };
      WorldManager.initialize(new Vector3(address.x, 0, address.z));
      const state = useStarshipStore();
      state.busy = true; // Hold dynamics still while the actual render observer updates the marker.
      state.landed = false;
      state.flight = {
        position: { x: 0, y: 4000, z: 0 },
        velocity: { x: 0, y: 0, z: 0 },
        pitch: 0,
        yaw: 0,
        roll: 0,
        throttle: 0,
        fuel: 0.3,
      };
      state.flightEnvironment = environment;
      state.flightGeographicAnchor = address;
      state.piloting = !watch;
      state.autonomousFlight = watch;
      state.watching = watch;
      state.mode = 'autopilot';
      state.landingTarget = { ...address, y: 42 };
      const site = new Vector3(target[0], 29.75, target[1]);
      state.commandedLandingTarget = { x: site.x, y: site.y, z: site.z };

      // An independent zero-height globe gives the actual rendered surface point
      // and normal. Each test address is exactly on a vertex of its overview.
      globe.update(state.flight, environment, address, true, 4000);
      const uv = globe.mesh.getVerticesData(VertexBuffer.UVKind)!;
      const i = uv.findIndex(
        (u, j) =>
          j % 2 === 0 &&
          Math.abs(u - site.x / planet.addressWidth) < 1e-6 &&
          Math.abs(uv[j + 1] - site.z / planet.addressHeight) < 1e-6
      );
      expect(i).toBeGreaterThanOrEqual(0);
      const vertex = Vector3.FromArray(
        globe.mesh.getVerticesData(VertexBuffer.PositionKind)!,
        (i / 2) * 3
      );
      const surface = Vector3.TransformCoordinates(vertex, globe.mesh.computeWorldMatrix(true));
      const up = surface.subtract(globe.mesh.getAbsolutePosition()).normalize();
      const marker = scene.getMeshByName('Pioneer landing target')!;
      const render = () => scene.onBeforeRenderObservable.notifyObservers(scene);
      for (const [seconds, lift] of [
        [0, 0.45],
        [Math.PI / 4, 0.51],
      ]) {
        state.flightElapsedSeconds = seconds;
        render();
        expect(marker.isEnabled()).toBe(true);
        const normal = Vector3.TransformNormal(Vector3.Up(), marker.computeWorldMatrix(true));
        expect(Vector3.Distance(normal, up)).toBeLessThan(1e-5);
        expect(
          Vector3.Distance(marker.position, surface.add(up.scale(site.y + lift)))
        ).toBeLessThan(0.01);
      }
      state.piloting = state.watching = false;
      state.autonomousFlight = true;
      state.mode = 'manual';
      state.landingTarget = state.commandedLandingTarget;
      const flat = WorldManager.toEngine(site).add(new Vector3(0, 0.51, 0));
      render();
      expect(marker.position.equalsWithEpsilon(flat, 1e-6)).toBe(true);
      expect(marker.rotationQuaternion).toBeNull();
      state.flight = null;
      state.autonomousFlight = false;
      render();
      expect(marker.position.equalsWithEpsilon(flat, 1e-6)).toBe(true);
      state.landingTarget = null;
      render();
      expect(marker.isEnabled()).toBe(false);
    } finally {
      ship.dispose();
      globe.dispose();
      scene.dispose();
      engine.dispose();
      WorldManager.setGlobalPlayerPosition(previous, chart);
      vi.unstubAllGlobals();
    }
  }
);
