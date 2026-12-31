import { hasCutaway } from '@/models/building/FactoryVisibility';
import {
  Color3,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  Quaternion,
  StandardMaterial,
  Vector3,
  type InstancedMesh,
  type Scene,
  type TransformNode,
} from '@babylonjs/core';
import { registerBuildingBounds } from '@/models/building/BuildingBounds';
import { signalMount } from './SignalMount';
import { pilotedExcavator } from '@/models/machines/ExcavatorDrive';
import { linePath, linePoints } from '@/models/building/SitePlan';
import type { Signal } from '@/models/machines/AutomationFlow';
import type { ProductionSite } from '@/models/machines/Production';
import type { FaultLeg } from '@/models/machines/FaultTrails';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';

const colors: Record<Signal, string> = {
  blocked: '#ff9d17',
  running: '#30ffc2',
  ready: '#67bbff',
  paused: '#c394ff',
};

// A single machined base, post and rain cap, shared by every station.
function housing(scene: Scene, head: boolean) {
  const parts = (
    head
      ? [
          [0.17, 0.08, -0.22],
          [0.32, 0.054, -0.159],
          [0.32, 0.05, 0.159],
          [0.235, 0.024, 0.19],
        ]
      : [
          [0.32, 0.065, 0.025],
          [0.22, 0.075, 0.08],
          [0.13, 0.08, 0.14],
        ]
  ).map(([diameter, height, y]) => {
    const m = MeshBuilder.CreateCylinder(
      'lamp-ring',
      { height, diameter, tessellation: 12 },
      scene
    );
    m.position.y = y;
    return m;
  });
  const shell = Mesh.MergeMeshes(parts, true);
  if (!shell) throw Error('Cannot assemble status lamp');
  shell.name = head ? 'status-housing' : 'status-foot';
  const material = new StandardMaterial(shell.name, scene);
  material.diffuseColor = Color3.FromHexString('#435766');
  material.emissiveColor.set(0.075, 0.106, 0.133);
  material.specularColor.set(0.18, 0.23, 0.25);
  shell.material = material;
  return shell;
}

// Camera-facing marks still use the scene depth buffer. No screen overlay,
// picking proxies, particle emitters or per-building point lights.
function symbol(scene: Scene, kind: 'glow' | 'warning' | 'arrow') {
  const tex = new DynamicTexture('signal-' + kind, 128, scene, true);
  const c = tex.getContext() as CanvasRenderingContext2D;
  c.clearRect(0, 0, 128, 128);
  if (kind === 'glow') {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'white');
    g.addColorStop(0.24, 'rgba(255,255,255,.56)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  } else {
    c.lineJoin = 'round';
    c.lineCap = 'round';
    c.fillStyle = '#ffbb39';
    c.strokeStyle = '#271d18';
    c.lineWidth = 9;
    c.beginPath();
    if (kind === 'warning') {
      c.moveTo(64, 7);
      c.lineTo(121, 64);
      c.lineTo(64, 121);
      c.lineTo(7, 64);
    } else {
      c.moveTo(22, 12);
      c.lineTo(56, 12);
      c.lineTo(110, 64);
      c.lineTo(56, 116);
      c.lineTo(22, 116);
      c.lineTo(74, 64);
    }
    c.closePath();
    c.fill();
    c.stroke();
    if (kind === 'warning') {
      c.lineWidth = 12;
      c.beginPath();
      c.moveTo(64, 39);
      c.lineTo(64, 67);
      c.stroke();
      c.beginPath();
      c.arc(64, 88, 7, 0, 2 * Math.PI);
      c.fillStyle = '#271d18';
      c.fill();
    }
  }
  tex.hasAlpha = true;
  tex.update();
  return tex;
}

function illuminated(scene: Scene, name: string, color: string, texture?: DynamicTexture) {
  const m = new StandardMaterial('signal-' + name, scene);
  m.disableLighting = true;
  m.emissiveColor = Color3.FromHexString(color);
  m.specularColor = Color3.Black();
  if (texture) {
    m.opacityTexture = texture;
    // Keep the signal lens and warning symbol legible. Limit the halo
    // around ordinary lamps so distant installations don't wash out.
    if (name.startsWith('glow') && !name.includes('blocked')) m.alpha = 0.54;
    if (!name.startsWith('glow')) {
      m.emissiveTexture = texture;
      m.emissiveColor = Color3.Black();
    }
  }
  const model = texture
    ? MeshBuilder.CreatePlane(m.name, { size: 1 }, scene)
    : MeshBuilder.CreateCylinder(
        m.name,
        { diameter: 0.276, height: 0.27, tessellation: 12 },
        scene
      );
  model.material = m;
  return model;
}

interface Lamp {
  powerpackModules?: number;
  root: TransformNode;
  state: Signal;
  base: InstancedMesh;
  pole: InstancedMesh;
  cap: InstancedMesh;
  lens: InstancedMesh;
  glow: InstancedMesh;
  warning?: InstancedMesh;
  bracket?: InstancedMesh;
}
interface Direction {
  mesh: InstancedMesh;
  delta?: Vector3;
}

// Work from the dependent end, even when a pipe or belt was drawn in reverse.
function trailPoints(leg: FaultLeg, a: Vector3, b: Vector3) {
  const path = leg.line
    ? leg.line.from === leg.from
      ? linePath(leg.line, a, b)
      : linePath(leg.line, b, a).reverse()
    : [a, b];
  const lengths = path.slice(1).map((p, i) => Math.hypot(p.x - path[i].x, p.z - path[i].z));
  const total = lengths.reduce((n, l) => n + l, 0);
  if (total < 1 || total > 160) return [];
  const end = leg.stopOnLine ? total / 2 : total;
  const count = Math.max(1, Math.floor(end / 2.2));
  const result: { point: Vector3; delta?: Vector3 }[] = [];
  for (let i = 1; i <= count + Number(!!leg.stopOnLine); i++) {
    let t = (end * i) / (count + 1);
    const fraction = t / total;
    let j = 0;
    while (j < lengths.length - 1 && t > lengths[j]) t -= lengths[j++];
    const p = path[j],
      q = path[j + 1],
      dx = q.x - p.x,
      dz = q.z - p.z;
    const k = t / Math.max(0.001, lengths[j]),
      x = p.x + k * dx,
      z = p.z + k * dz;
    const ground = window.terrainManager?.sampleHeightAtEngine(x, z);
    if (!ground && leg.line) return [];
    const y = ground?.y ?? a.y + (b.y - a.y) * fraction;
    result.push({
      point: new Vector3(x, y + (i > count ? 1.45 : 1.05), z),
      delta: i > count ? undefined : new Vector3(dx, 0, dz).normalize(),
    });
  }
  return result;
}

export function machineSignals(scene: Scene) {
  const lamps = new Map<string, Lamp>(),
    paths = new Map<string, Direction[]>(),
    models = new Map<string, Mesh>();
  const textures = new Map<string, DynamicTexture>();
  const glance = useMachineGlanceStore();
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  function make(
    kind: 'pole' | 'cap' | 'base' | 'lens' | 'glow' | 'warning' | 'arrow',
    id: string,
    state?: Signal
  ) {
    const key = kind + (state ?? '');
    let model = models.get(key);
    if (!model) {
      if (kind === 'base' || kind === 'cap') model = housing(scene, kind === 'cap');
      else if (kind === 'pole') {
        model = MeshBuilder.CreateCylinder(
          'signal-post',
          { height: 1, diameter: 0.092, tessellation: 10 },
          scene
        );
        const metal = new StandardMaterial('signal-alloy', scene);
        metal.diffuseColor.set(0.48, 0.58, 0.61);
        metal.emissiveColor.set(0.14, 0.18, 0.21);
        model.material = metal;
      } else {
        if (kind !== 'lens' && !textures.has(kind)) textures.set(kind, symbol(scene, kind));
        model = illuminated(scene, key, state ? colors[state] : '#ffffff', textures.get(kind));
      }
      model.isPickable = false;
      model.isVisible = false;
      models.set(key, model);
    }
    const instance = model.createInstance('status-' + kind + '-' + id);
    instance.isPickable = false;
    instance.isVisible = kind === 'base' || kind === 'cap' || kind === 'pole' || kind === 'lens';
    instance.metadata = { machineSignal: kind, signalId: id, state };
    instance.rotationQuaternion = Quaternion.Identity();
    return instance;
  }
  const facing = Quaternion.Identity(),
    roll = Quaternion.Identity(),
    view = Vector3.Zero();
  let time = 0;
  const observer = scene.onBeforeRenderObservable.add(() => {
    const camera = scene.activeCamera;
    if (!camera || !lamps.size) return;
    time += Math.min(0.1, scene.getEngine().getDeltaTime() / 1000);
    const pulse = reduced?.matches ? 1 : 0.5 + 0.5 * Math.sin(time * 3.8);
    camera.getWorldMatrix().decompose(undefined, facing);
    const cam = camera.globalPosition;
    for (const l of lamps.values()) {
      const roof = !hasCutaway(l.root);
      l.base.isVisible = l.pole.isVisible = l.cap.isVisible = l.lens.isVisible = roof;
      if (!roof || l.root.isDisposed() || !l.root.isEnabled()) {
        if (l.bracket) l.bracket.isVisible = false;
        l.glow.isVisible = false;
        if (l.warning) l.warning.isVisible = false;
        continue;
      }
      const distance = Vector3.Distance(cam, l.root.getAbsolutePosition());
      l.glow.isVisible = distance < 130;
      if (l.warning && l.bracket)
        l.warning.isVisible = l.bracket.isVisible =
          l.glow.isVisible && l.warning.metadata.signalId !== pilotedExcavator.value;
      if (!l.glow.isVisible) continue;
      const scale = Math.max(1, Math.min(3, distance / 20));
      l.glow.position.copyFrom(l.lens.getAbsolutePosition());
      l.glow.rotationQuaternion?.copyFrom(facing);
      l.glow.scaling.setAll(
        scale * (l.state === 'blocked' ? 1.25 + pulse * 0.8 : l.state === 'ready' ? 0.54 : 0.68)
      );
      if (l.warning && l.bracket) {
        // Keep the lower tip seated on the cap bracket as the sign grows
        // for distance. Only the face turns toward the player.
        Vector3.TransformCoordinatesFromFloatsToRef(
          0,
          0.37,
          0,
          l.cap.computeWorldMatrix(),
          l.warning.position
        );
        l.warning.position.y += 0.29 * scale;
        l.warning.scaling.setAll(0.62 * scale);
        l.warning.rotationQuaternion?.copyFrom(facing);
      }
    }
    for (const row of paths.values())
      for (const { mesh, delta } of row) {
        const d = Vector3.Distance(cam, mesh.position);
        mesh.isVisible = d < 110;
        if (!mesh.isVisible) continue;
        mesh.scaling.setAll((delta ? 0.55 : 0.85) * Math.max(1, Math.min(2.6, d / 24)));
        if (delta && mesh.rotationQuaternion) {
          Vector3.TransformNormalToRef(delta, camera.getViewMatrix(), view);
          Quaternion.RotationYawPitchRollToRef(0, 0, Math.atan2(view.y, view.x), roll);
          facing.multiplyToRef(roll, mesh.rotationQuaternion);
        } else mesh.rotationQuaternion?.copyFrom(facing);
      }
  });
  function remove(l: Lamp) {
    l.base.dispose();
    l.pole.dispose();
    l.cap.dispose();
    l.lens.dispose();
    l.glow.dispose();
    l.bracket?.dispose();
    l.warning?.dispose();
  }
  scene.onDisposeObservable.addOnce(() => {
    scene.onBeforeRenderObservable.remove(observer);
    lamps.clear();
    paths.clear();
    models.clear();
    textures.clear();
  });
  return (sites: readonly ProductionSite[]) => {
    const { network, trails } = glance;
    const live = new Set<string>();
    for (const site of sites) {
      const id = site.id,
        state = network.machines.get(id)?.state;
      if (!state) continue;
      let lamp = lamps.get(id);
      // A newly stacked module replaces the roof supporting this lamp.
      if (lamp && (lamp.root.isDisposed() || lamp.powerpackModules !== lamp.root.metadata?.powerpackModules)) {
        remove(lamp);
        lamps.delete(id);
        lamp = undefined;
      }
      if (!lamp) {
        const root = scene.getTransformNodeByName('placed_' + id + '_root');
        if (!root || !root.isEnabled()) continue;
        // Terr-C keeps its freight and line anchors at the dock. The lamp
        // rides on the moving chassis, clear of the telescoping drill head.
        const mount =
          site.blueprintId === 'excavator_01'
            ? scene.getTransformNodeByName('placed_' + id + '_crawler')
            : null;
        const anchor = mount
          ? { seat: new Vector3(-0.64, 1.13, -0.43), rise: 1.74 }
          : signalMount(root, site.blueprintId);
        if (!anchor) continue;
        const base = make('base', id),
          pole = make('pole', id),
          cap = make('cap', id),
          lens = make('lens', id, state),
          glow = make('glow', id, state);
        base.parent = pole.parent = cap.parent = lens.parent = mount ?? root;
        base.position.copyFrom(anchor.seat);
        pole.position.copyFrom(anchor.seat);
        pole.scaling.y = anchor.rise;
        pole.position.y += anchor.rise / 2;
        cap.position.copyFrom(anchor.seat);
        cap.position.y += anchor.rise + 0.18;
        lens.position.copyFrom(cap.position);
        // Keep the camera-facing glow and warning on their dynamic paths.
        const mounting = [base, pole, cap, lens];
        for (const part of mounting) part.computeWorldMatrix(true);
        registerBuildingBounds(root, mounting, 'status_mount');
        lamp = { root, state, base, pole, cap, lens, glow, powerpackModules: root.metadata?.powerpackModules };
        lamps.set(id, lamp);
      }
      if (lamp.state !== state) {
        lamp.lens.dispose();
        lamp.glow.dispose();
        lamp.state = state;
        lamp.lens = make('lens', id, state);
        lamp.glow = make('glow', id, state);
        lamp.lens.parent = lamp.cap.parent;
        lamp.lens.position.copyFrom(lamp.cap.position);
        lamp.lens.computeWorldMatrix(true);
        registerBuildingBounds(lamp.root, [lamp.lens], 'status_mount');
      }
      if (trails.sources.has(id)) {
        if (!lamp.warning) {
          lamp.warning = make('warning', id);
          const bracket = make('pole', id + '-bracket');
          bracket.parent = lamp.cap;
          bracket.scaling.set(0.8, 0.23, 0.8);
          bracket.position.y = 0.297;
          lamp.bracket = bracket;
        }
      } else if (lamp.warning) {
        lamp.warning.dispose();
        lamp.warning = undefined;
        lamp.bracket?.dispose();
        lamp.bracket = undefined;
      }
      // Only the reticle can inspect these parts. Construction, camera
      // obstruction and physics continue to use the original machine meshes.
      for (const part of [lamp.base, lamp.pole, lamp.cap, lamp.lens, lamp.bracket, lamp.warning]) {
        if (part && !part.metadata.station)
          part.metadata.station = {
            type: 'placedBuilding',
            buildingId: id,
            blueprintId: site.blueprintId,
          };
      }
      live.add(id);
    }
    for (const [id, l] of lamps)
      if (!live.has(id)) {
        remove(l);
        lamps.delete(id);
      }
    const active = new Set<string>();
    for (const [key, leg] of trails.legs) {
      const a = lamps.get(leg.from)?.root,
        b = lamps.get(leg.to)?.root;
      if (!a?.isEnabled() || !b?.isEnabled()) continue;
      const points = trailPoints(leg, a.position, b.position);
      const row = paths.get(key) ?? [];
      points.forEach(({ point, delta }, i) => {
        if (row[i] && !!row[i].delta !== !!delta) row[i].mesh.dispose();
        if (!row[i] || row[i].mesh.isDisposed())
          row[i] = { mesh: make(delta ? 'arrow' : 'warning', key) };
        if (leg.line) row[i].mesh.metadata.siteLineId = leg.line.id;
        else if (!delta) row[i].mesh.metadata.spanTarget = leg.from;
        row[i].mesh.position.copyFrom(point);
        row[i].delta = delta;
      });
      for (const d of row.splice(points.length)) d.mesh.dispose();
      paths.set(key, row);
      active.add(key);
    }
    for (const [key, row] of paths)
      if (!active.has(key)) {
        for (const d of row) d.mesh.dispose();
        paths.delete(key);
      }
  };
}
