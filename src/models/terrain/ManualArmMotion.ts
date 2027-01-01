export type ManualTool = 'bucket' | 'drill';
export interface ManualContact {
  y: number;
  z: number;
}
export interface ManualArmState {
  tool: ManualTool;
  deployment: number;
  stage: 'stowing' | 'deploying' | 'ready';
  stroke: number;
  cutting: boolean;
  recovery: number;
  recoverFrom?: ManualContact & { pitch: number };
  stowFrom?: ManualContact & { pitch: number; deployment: number };
  contact: ManualContact;
  pitch: number;
}
export interface ManualArmInput {
  tool: ManualTool;
  cutting: boolean;
  active: boolean;
  reach: number;
  floor: number;
}
const smooth = (t: number) => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * smooth(t);
const DOCK = { y: 2.05, z: 2.15 };
export function manualArmState(tool: ManualTool): ManualArmState {
  return {
    tool,
    deployment: 0,
    stage: 'deploying',
    stroke: 0,
    cutting: false,
    recovery: 1,
    contact: { ...DOCK },
    pitch: 0.42,
  };
}
/** Presentation only: an inward pull, lift clear, then return above the cut.
 * Pending work never implies carried material or a resource credit. */
export function manualBucketStroke(seconds: number, reach: number, floor: number) {
  const t = Math.max(0, Math.min(5, seconds));
  const far = reach + 0.55,
    near = reach - 0.55;
  if (t < 0.7) return { y: mix(floor + 1.1, floor, t / 0.7), z: far, pitch: -0.5 };
  if (t < 4.8) {
    const cut = (t - 0.7) / 4.1;
    return { y: floor, z: mix(far, near, cut), pitch: mix(-0.5, 0.42, cut) };
  }
  return { y: floor, z: near, pitch: 0.42 };
}
/** Keep the outgoing tool visible until fully docked; only then exchange it.
 * The latest requested selection wins, including a reversal during retraction. */
function advanceManualArmStep(state: ManualArmState, input: ManualArmInput, seconds: number) {
  const dt = input.active ? Math.max(0, Math.min(0.08, seconds)) : 0;
  if (input.tool !== state.tool && state.stage !== 'stowing') {
    state.stowFrom = {
      ...state.contact,
      pitch: state.pitch,
      deployment: state.deployment,
    };
    state.stage = 'stowing';
  } else if (input.tool === state.tool && state.stage === 'stowing') state.stage = 'deploying';
  if (state.stage === 'stowing') {
    state.cutting = false;
    state.deployment = Math.max(0, state.deployment - dt / 0.8);
    const from = state.stowFrom;
    if (dt > 0 && from) {
      const t = 1 - state.deployment / Math.max(0.001, from.deployment);
      state.contact = { y: mix(from.y, DOCK.y, t), z: mix(from.z, DOCK.z, t) };
      state.pitch = mix(from.pitch, 0.42, t);
    }
    if (state.deployment === 0 && dt > 0) {
      state.contact = { ...DOCK };
      state.pitch = 0.42;
      state.tool = input.tool;
      state.stage = 'deploying';
      state.stroke = 0;
      state.cutting = false;
      state.recovery = 1;
    }
    return state;
  } else if (state.stage === 'deploying') {
    state.deployment = Math.min(1, state.deployment + dt / 0.9);
    if (state.deployment === 1) state.stage = 'ready';
  }
  if (state.stage === 'ready' && input.cutting && !state.cutting) {
    state.stroke = 0;
    state.recovery = 1;
  }
  if (state.cutting && !input.cutting) {
    state.recoverFrom = { ...state.contact, pitch: state.pitch };
    state.recovery = 0;
  }
  state.cutting = state.stage === 'ready' && input.cutting;
  if (state.cutting) state.stroke = Math.min(5, state.stroke + dt);
  else state.recovery = Math.min(1, state.recovery + dt / 0.9);
  let desired =
    state.tool === 'bucket'
      ? { y: input.floor + 1.1, z: input.reach + 0.55, pitch: -0.5 }
      : { y: 1.95, z: Math.min(4, input.reach), pitch: 0 };
  if (state.tool === 'bucket' && state.cutting)
    desired = manualBucketStroke(state.stroke, input.reach, input.floor);
  else if (state.tool === 'bucket' && state.recovery < 1 && state.recoverFrom) {
    const from = state.recoverFrom,
      high = Math.max(from.y, input.floor + 1.25);
    const lift = Math.min(1, state.recovery / 0.35),
      swing = Math.max(0, (state.recovery - 0.35) / 0.65);
    desired = {
      y: mix(from.y, high, lift),
      z: mix(from.z, input.reach + 0.55, swing),
      pitch: mix(from.pitch, -0.5, swing),
    };
  }
  // Gate is a spatial blend, never scale-to-zero geometry or a distant swap.
  if (dt > 0) {
    const target = {
      y: mix(DOCK.y, desired.y, state.deployment),
      z: mix(DOCK.z, desired.z, state.deployment),
    };
    const dy = target.y - state.contact.y,
      dz = target.z - state.contact.z;
    const distance = Math.hypot(dy, dz),
      ratio = Math.min(1, (dt * 6) / Math.max(1e-8, distance));
    state.contact = {
      y: state.contact.y + dy * ratio,
      z: state.contact.z + dz * ratio,
    };
    const pitch = mix(0.42, desired.pitch, state.deployment);
    state.pitch +=
      Math.sign(pitch - state.pitch) * Math.min(Math.abs(pitch - state.pitch), dt * 1.6);
  }
  return state;
}

/** Consume the actual bounded simulation budget, including low frame rates. */
export function advanceManualArm(state: ManualArmState, input: ManualArmInput, seconds: number) {
  let remaining = input.active
    ? Math.max(0, Math.min(4, Number.isFinite(seconds) ? seconds : 0))
    : 0;
  if (!remaining) return advanceManualArmStep(state, input, 0);
  while (remaining > 1e-8) {
    const dt = Math.min(0.04, remaining);
    advanceManualArmStep(state, input, dt);
    remaining -= dt;
  }
  return state;
}
