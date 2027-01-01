import { Quaternion, type Scene, type TransformNode, Vector3 } from '@babylonjs/core';
import { ARRIVAL_BUDGET } from '@/models/starship/ArrivalMission';
import {
  ARRIVAL_TIMES as t,
  arrivalEase,
  arrivalFrameAt,
  arrivalProgress,
  type ArrivalFrame,
} from '@/models/starship/ArrivalTimeline';
import { PIONEER_MOUNT, SATURN } from '@/models/starship/LaunchDimensions';
import { createSaturnV } from '@/models/starship/SaturnVModel';
import { createStarship } from '@/models/starship/StarshipModel';

export const smooth = (time: number, start: number, end: number) =>
  arrivalEase(arrivalProgress(time, start, end));
const roll = (radians: number) => Quaternion.RotationAxis(Vector3.Forward(), radians);
const yaw = (radians: number) => Quaternion.RotationAxis(Vector3.Up(), radians);
const up = (y: number, q: Quaternion) => new Vector3(0, y, 0).applyRotationQuaternionInPlace(q);
const { ascent } = ARRIVAL_BUDGET;
const ringRelease = t.secondStart + (t.secondCutoff - t.secondStart) *
  arrivalProgress(ascent.interstageRelease, ascent.secondStart, ascent.secondCutoff);
const payloadY = SATURN.couplingY - PIONEER_MOUNT.socketY;
const centreY = 4.6;
const au = 100;
export const SHOTS = {
  ascent: 4.6,
  second: 12,
  shroud: t.ascentChart,
  parking: t.parkingChart,
  restart: t.tmi,
  solar: t.departure,
  approach: t.approach,
  capture: t.captured,
  entry: t.entry,
} as const;
export const CHART = { au, earth: 100, mars: 42, pointer: { earth: 10, mars: 13 } } as const;

// Only the enlarged symbol is displaced. The chart's dot and orbit use true body radii.
function chartSymbol(local: NonNullable<ArrivalFrame['local']>) {
  const { body, ship } = local;
  const scale = CHART[body] + CHART.pointer[body] / Math.hypot(ship.x, ship.y);
  return new Vector3(ship.x * scale, ship.y * scale, -7);
}
export const padRise = (time: number) => 1.65 * Math.max(0, time - t.liftoff) ** 2.45;

/** Put a known station at the origin of each tracking shot. Distances remain model metres. */
function poseStack(root: TransformNode, time: number, frame: ArrivalFrame) {
  if (time < SHOTS.ascent) {
    root.position.set(0, padRise(time), 0);
    root.rotationQuaternion = Quaternion.Identity();
    return;
  }
  if (time >= SHOTS.parking && time < SHOTS.restart) {
    const local = frame.local!;
    const q = roll(local.headingRad - Math.PI / 2);
    root.rotationQuaternion = q;
    root.position.copyFrom(chartSymbol(local)).subtractInPlace(up(90, q));
    return;
  }
  // A tracking camera keeps local vertical up and holds attitude through each clearance.
  const first = time < SHOTS.second;
  const pitch = first
    ? 0.22 + 0.67 * smooth(time, SHOTS.ascent, t.firstCutoff)
    : time < SHOTS.shroud
      ? 1.15 + 0.2 * smooth(time, SHOTS.second, t.secondCutoff)
      : time < SHOTS.parking ? 1.26 : 0.86;
  const station = first ? SATURN.stageY[1] : time < SHOTS.shroud ? SATURN.stageY[2] : payloadY;
  root.rotationQuaternion = roll(-pitch);
  root.position.copyFrom(up(-station, root.rotationQuaternion));
}

/** A released body retains a position, velocity and attitude in that shot's inertial frame. */
function drift(node: TransformNode, velocity: Vector3, spin: number, pivotY = 0) {
  const orientation = node.rotationQuaternion!.clone();
  const centre = node.position.add(up(pivotY, orientation));
  return (dt: number, acceleratedSeconds = 0) => {
    node.rotationQuaternion = orientation.multiply(roll(dt * spin));
    node.position.copyFrom(centre)
      .addInPlace(velocity.scale(dt + 0.5 * acceleratedSeconds ** 2))
      .subtractInPlace(up(pivotY, node.rotationQuaternion));
  };
}

function attitudeAtMars(time: number, heading: number) {
  const turn = smooth(time, t.busRelease + 0.45, t.insertion - 0.08);
  const entryTurn = smooth(time, t.deorbitEnd, t.entry);
  return roll(heading - Math.PI / 2 + Math.PI * (turn - entryTurn));
}

function entryAttitude(time: number) {
  // The -Z ceramic face points windward. Bank to reveal it, then pitch past
  // vertical for horizontal braking before settling over the deployed supports.
  const bank = 0.63 - 0.28 * smooth(time, t.entry + 1, t.landing);
  const aerodynamic = roll(-1.02).multiply(yaw(-Math.PI / 2 + bank));
  const braking = roll(1.04).multiply(yaw(-Math.PI + 0.36));
  const landing = roll(0).multiply(yaw(-Math.PI + 0.5));
  return Quaternion.Slerp(
    Quaternion.Slerp(aerodynamic, braking, smooth(time, t.landing - 0.7, t.landing + 1.1)),
    landing, smooth(time, t.landing + 1.1, t.end - 0.28)
  );
}

/** Seekable presentation only. No mutation of the gameplay shuttle, clocks or propellant. */
export function createArrivalVehicle(scene: Scene) {
  const rocket = createSaturnV(scene);
  const ship = createStarship(scene);
  const stack = rocket.root;
  const pioneer = ship.root;
  rocket.attachShip(ship);
  const mounted = [rocket.stages[0], rocket.stages[1], rocket.interstage,
    ...rocket.fairing, pioneer, rocket.cruiseBus].map((node) => ({
    node, parent: node.parent, position: node.position.clone(),
  }));
  type Motion = ReturnType<typeof drift>;
  const events: { time: number; until: number; ignition?: number; nodes: TransformNode[];
    release: () => Motion[]; motions?: Motion[] }[] = [];

  function dropStage(index: 0 | 1, time: number, ignition: number, until: number) {
    events.push({
      time, ignition, until, nodes: [rocket.stages[index]],
      release: () => [drift(rocket.releaseStage(index), up(-20, stack.rotationQuaternion!),
        index ? -0.14 : 0.1, index ? 16 : 21)],
    });
  }
  dropStage(0, t.firstSeparation, t.secondStart, SHOTS.second);
  events.push({
    time: ringRelease, until: SHOTS.second, ignition: ringRelease, nodes: [rocket.interstage],
    release: () => [drift(rocket.releaseInterstage(), up(-9, stack.rotationQuaternion!), 0.19, 1.4)],
  });
  dropStage(1, t.secondSeparation, t.thirdStart, SHOTS.shroud);
  events.push({
    time: t.fairingRelease, until: SHOTS.parking, nodes: [...rocket.fairing],
    release: () => {
      rocket.setFairingOpen(1);
      return rocket.releaseFairing().map((half, i) => {
        const side = 2 * i - 1;
        const velocity = new Vector3(9 * side, 0.5, 0).applyRotationQuaternionInPlace(stack.rotationQuaternion!);
        return drift(half, velocity, -0.72 * side);
      });
    },
  });
  events.push({
    time: t.shipRelease, until: t.escapeChart, nodes: [stack],
    release: () => {
      rocket.releaseShip();
      return [drift(stack, up(-7, stack.rotationQuaternion!), 0.04, 84)];
    },
  });
  events.push({
    time: t.busRelease, until: t.captured, nodes: [rocket.cruiseBus],
    release: () => {
      pioneer.scaling.setAll(1);
      pioneer.rotationQuaternion = attitudeAtMars(t.busRelease, arrivalFrameAt(t.busRelease).local!.headingRad);
      pioneer.position.copyFrom(up(-centreY, pioneer.rotationQuaternion));
      return [drift(rocket.releaseCruiseBus(), up(-8, pioneer.rotationQuaternion), -0.14, 1)];
    },
  });

  let previous = 0;
  function pose(time: number, frame: ArrivalFrame) {
    if (time < previous) {
      for (const { node, parent, position } of mounted) {
        node.parent = parent;
        node.position.copyFrom(position);
        node.rotationQuaternion = null;
        node.rotation.setAll(0);
        node.scaling.setAll(1);
        node.setEnabled(true);
      }
      events.forEach((event) => { event.motions = undefined; });
      stack.setEnabled(true);
    }
    previous = time;
    // Sample the exact mechanical event even when a slow frame straddles it.
    for (const event of events) {
      if (time < event.time) continue;
      if (!event.motions) {
        if (event.time <= t.shipRelease)
          poseStack(stack, event.time, arrivalFrameAt(event.time));
        event.motions = event.release();
      }
      const visible = time < event.until;
      for (const node of event.nodes) node.setEnabled(visible);
      if (visible) for (const move of event.motions)
        move(time - event.time, event.ignition ? Math.max(0, time - event.ignition) : 0);
    }
    if (time < t.shipRelease) poseStack(stack, time, frame);
    if (time < t.fairingRelease) rocket.setFairingOpen(smooth(time, t.fairingOpen, t.fairingRelease));

    const { burn, missionSeconds: mission, transfer, local } = frame;
    const centreOn = burn === 'sic' ? mission < ascent.firstCentreCutoff : mission < ascent.secondCentreCutoff;
    if (burn === 'sic') rocket.setThrust(smooth(time, 0, t.liftoff), 0, time, centreOn);
    else if (burn === 'sii') rocket.setThrust(smooth(time, t.secondStart, t.secondStart + 0.15), 1, time, centreOn);
    else if (burn === 'sivb' || burn === 'tmi') rocket.setThrust(1, 2, time);
    else rocket.setThrust(0);
    ship.setWingFold(1 - smooth(time, t.shipRelease + 0.48, t.escapeChart - 0.35));
    ship.setLanding(smooth(time, t.landing + 1.5, t.end - 0.35));
    ship.setThrust(burn === 'insertion' ? 1 : burn === 'deorbit' ? 0.2 :
      burn === 'landing' ? 0.85 - 0.35 * frame.progress : 0, time);
    // These three charts use a true-position marker alone. Keeping a single dot
    // also lets the magnified ascent show the thin gap above Earth's surface.
    if (time < t.shipRelease) {
      stack.setEnabled(frame.phase.id !== 'ascent');
      return;
    }
    pioneer.setEnabled(frame.phase.id !== 'outbound' && frame.phase.id !== 'inbound');
    if (time < t.departure) {
      pioneer.rotationQuaternion = roll(-0.86).multiply(yaw(0.38 * smooth(time, t.shipRelease, t.escapeChart)));
      pioneer.position.setAll(0);
    } else if (time < t.approach) {
      pioneer.scaling.setAll(2.1);
      pioneer.rotationQuaternion = roll(transfer.headingRad - Math.PI / 2);
      pioneer.position.set(au * transfer.ship.x, au * transfer.ship.y, -15)
        .subtractInPlace(up(centreY * 2.1, pioneer.rotationQuaternion));
    } else {
      pioneer.scaling.setAll(1);
      pioneer.rotationQuaternion = local ? attitudeAtMars(time, local.headingRad) : entryAttitude(time);
      pioneer.position.setAll(0);
      if (local && time >= SHOTS.capture) pioneer.position.copyFrom(chartSymbol(local));
      pioneer.position.subtractInPlace(up(centreY, pioneer.rotationQuaternion));
    }
  }
  return { rocket, ship, pose };
}
