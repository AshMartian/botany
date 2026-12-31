<template>
  <canvas ref="canvas" class="atlas-landmarks" role="img" :aria-label="accessibleNames" />
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue';
import { usePerformanceStore } from '@/stores/performanceStore';
import { toGeographicDegrees } from '@/models/terrain/PlanetTopology';
import { marsLandmarks } from '@/models/navigation/MarsLandmarks';
import {
  layoutMarsLabels,
  type MarsLabel,
  type MarsLabelRect,
} from '@/models/navigation/MarsLabelLayout';
import {
  prepareMarsLandmark,
  projectMarsLandmark,
  type MarsAnnotationFrame,
} from '@/models/navigation/MarsLandmarkProjection';

const props = defineProps<{
  readFrame: () => MarsAnnotationFrame | null;
  anchors?: readonly { x: number; z: number }[];
}>();
const profile = usePerformanceStore();
const canvas = ref<HTMLCanvasElement>();
const accessibleNames = ref('Mars geographical names');
const prepared = marsLandmarks.map(prepareMarsLandmark);
const textWidths = new Map<string, number>();
type VisibleLabel = { label: MarsLabel; alpha: number; target: number };
const visible = new Map<string | number, VisibleLabel>();
let targets: MarsLabel[] = [];
let ctx: CanvasRenderingContext2D | null = null;
let observer: ResizeObserver | undefined;
let parent: HTMLElement | null = null;
let width = 0,
  height = 0,
  dpr = 1;
let raf = 0,
  idle: ReturnType<typeof setTimeout> | undefined;
let signature = '',
  previous = 0,
  interactionUntil = 0;
let disposed = false,
  fading = false,
  layouts = 0,
  paints = 0,
  layoutMs = 0;
let lastFrame: MarsAnnotationFrame | null = null;
let exclusions: MarsLabelRect[] = [];
const protectedElements = new Set<Element>();
let anchorPrepared: ReturnType<typeof prepareMarsLandmark>[] = [];
const layoutSamples: number[] = [],
  paintSamples: number[] = [];
const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
const mobile = () => width < 701 || window.matchMedia?.('(pointer: coarse)')?.matches === true;
const cap = () => (mobile() ? 12 : 24);
const font = (size: number) => `500 ${size}px Arial, sans-serif`;
function measure(name: string, size: number): number {
  const key = `${size}:${name}`;
  let value = textWidths.get(key);
  if (value === undefined && ctx) {
    ctx.font = font(size);
    value = ctx.measureText(name).width;
    textWidths.set(key, value);
  }
  return value ?? name.length * size * 0.6;
}
function protectedRects(frame: MarsAnnotationFrame): MarsLabelRect[] {
  const box = parent?.getBoundingClientRect(),
    result: MarsLabelRect[] = [];
  const elements = parent
    ? [
        ...parent.querySelectorAll(
          '.planet-caption, .survey-toolbar, .survey-status, .render-error'
        ),
      ]
    : [];
  for (const element of protectedElements)
    if (!elements.includes(element)) {
      observer?.unobserve(element);
      protectedElements.delete(element);
    }
  if (box && parent)
    for (const element of elements) {
      if (!protectedElements.has(element)) {
        observer?.observe(element);
        protectedElements.add(element);
      }
      const rect = element.getBoundingClientRect();
      if (rect.width && rect.height)
        result.push({
          left: rect.left - box.left - 6,
          top: rect.top - box.top - 6,
          width: rect.width + 12,
          height: rect.height + 12,
        });
    }
  // Structures, destination and body keep visual priority over geography.
  for (const item of anchorPrepared) {
    const p = projectMarsLandmark(item, frame, width, height);
    if (p && p.x > -90 && p.x < width + 90 && p.y > -24 && p.y < height + 24)
      result.push({ left: p.x - 90, top: p.y - 20, width: 180, height: 40 });
  }
  return result;
}
function frameSignature(frame: MarsAnnotationFrame | null): string {
  if (!frame) return 'none';
  return frame.kind === 'surface'
    ? `surface:${frame.center.x}:${frame.center.z}:${frame.span}:${frame.latitudeScale}:${frame.opacity}`
    : `globe:${Array.from(frame.globe.matrix).join(',')}:${frame.globe.relief?.width ?? 0}:${frame.opacity}`;
}
function overlap(a: MarsLabelRect, b: MarsLabelRect) {
  return (
    a.left < b.left + b.width + 4 &&
    a.left + a.width + 4 > b.left &&
    a.top < b.top + b.height + 4 &&
    a.top + a.height + 4 > b.top
  );
}
function arrange(frame: MarsAnnotationFrame | null): void {
  const start = window.performance.now();
  // Keep projected anchors during a handoff's temporal fade, including opacity0.
  const projection = frame ? { ...frame, opacity: 1 } : null;
  const projected: NonNullable<ReturnType<typeof projectMarsLandmark>>[] = [];
  if (projection)
    for (const item of prepared) {
      const p = projectMarsLandmark(item, projection, width, height);
      if (p && p.x >= -96 && p.x <= width + 96 && p.y >= -48 && p.y <= height + 48)
        projected.push(p);
    }
  exclusions = projection ? protectedRects(projection) : [];
  targets = layoutMarsLabels(projected, {
    width,
    height,
    mobile: mobile(),
    exclusionRects: exclusions,
    measureText: measure,
  }).map((label) => ({ ...label, alpha: label.alpha * (frame?.opacity ?? 0) }));
  const byId = new Map(projected.map((item) => [item.id, item]));
  const wanted = new Map(targets.map((label) => [label.id, label]));
  for (const [id, item] of visible) {
    const next = wanted.get(id),
      p = byId.get(Number(id));
    if (!p || p.horizonAlpha <= 0) {
      visible.delete(id);
      continue;
    }
    if (next) {
      item.label = next;
      item.target = next.alpha;
    } else {
      const dx = p.x - item.label.anchorX,
        dy = p.y - item.label.anchorY;
      item.label = {
        ...item.label,
        anchorX: p.x,
        anchorY: p.y,
        x: item.label.x + dx,
        y: item.label.y + dy,
        left: item.label.left + dx,
        top: item.label.top + dy,
      };
      item.target = 0;
    }
  }
  if (visible.size > cap()) {
    const keep = [...visible]
      .sort(
        (a, b) => Number(wanted.has(b[0])) - Number(wanted.has(a[0])) || b[1].alpha - a[1].alpha
      )
      .slice(0, cap());
    visible.clear();
    for (const [id, item] of keep) visible.set(id, item);
  }
  // A retiring name follows its geographic anchor, but yields immediately if
  // that motion would cover a control or an already visible higher-priority name.
  const occupied: MarsLabelRect[] = [];
  const ordered = [...visible].sort(
    (a, b) => Number(wanted.has(b[0])) - Number(wanted.has(a[0])) || b[1].alpha - a[1].alpha
  );
  for (const [id, item] of ordered) {
    const b = item.label;
    const blocked = exclusions.some(
      (a) =>
        a.left < b.left + b.width &&
        a.left + a.width > b.left &&
        a.top < b.top + b.height &&
        a.top + a.height > b.top
    );
    if (blocked || occupied.some((a) => overlap(a, b))) visible.delete(id);
    else occupied.push(b);
  }
  accessibleNames.value = targets.length
    ? `Mars geographical names: ${targets.map((item) => item.name).join(', ')}`
    : 'Mars geographical names';
  layouts++;
  layoutMs = window.performance.now() - start;
  layoutSamples.push(layoutMs);
  if (layoutSamples.length > 128) layoutSamples.shift();
}
function paint(now: number): boolean {
  if (!ctx) return false;
  const start = window.performance.now();
  const step = reducedMotion ? 1 : Math.min(50, previous ? Math.max(1, now - previous) : 16) / 180;
  previous = now;
  for (const target of targets) {
    if (visible.size >= cap()) break;
    if (
      target.alpha > 0 &&
      !visible.has(target.id) &&
      ![...visible.values()].some((item) => item.alpha > 0.01 && overlap(item.label, target))
    )
      visible.set(target.id, { label: target, alpha: 0, target: target.alpha });
  }
  ctx.clearRect(0, 0, width, height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3;
  let changing = false;
  for (const [id, item] of visible) {
    item.alpha =
      item.alpha < item.target
        ? Math.min(item.target, item.alpha + step)
        : Math.max(item.target, item.alpha - step);
    if (item.alpha <= 0.001 && !item.target) {
      visible.delete(id);
      changing = true;
      continue;
    }
    changing ||= Math.abs(item.alpha - item.target) > 0.001;
    ctx.font = font(item.label.fontSize);
    ctx.globalAlpha = item.alpha * 0.92;
    ctx.strokeStyle = 'rgba(18, 26, 32, 0.8)';
    ctx.strokeText(item.label.name, item.label.x, item.label.y);
    ctx.fillStyle = '#f1e7d5';
    ctx.fillText(item.label.name, item.label.x, item.label.y);
  }
  ctx.globalAlpha = 1;
  paints++;
  paintSamples.push(window.performance.now() - start);
  if (paintSamples.length > 128) paintSamples.shift();
  return changing || targets.some((item) => item.alpha > 0 && !visible.has(item.id));
}
function tick(now: number) {
  raf = 0;
  if (disposed || document.hidden || !ctx || !width || !height) return;
  const frame = props.readFrame(),
    key = `${width}:${height}:${mobile()}:${frameSignature(frame)}`;
  const changed = key !== signature;
  lastFrame = frame;
  if (changed) {
    signature = key;
    arrange(frame);
  }
  if (changed || fading) fading = paint(now);
  if (changed || fading || now < interactionUntil) raf = requestAnimationFrame(tick);
  else idle = setTimeout(wake, 160);
}
function wake() {
  if (idle) clearTimeout(idle);
  idle = undefined;
  if (!disposed && !document.hidden && ctx && !raf) raf = requestAnimationFrame(tick);
}
function interaction() {
  interactionUntil = window.performance.now() + 240;
  wake();
}
function resize() {
  if (!canvas.value || !parent || !ctx) return;
  width = parent.clientWidth;
  height = parent.clientHeight;
  dpr = Math.min(
    window.devicePixelRatio || 1,
    profile.quality === 'low' ? 1.25 : 1.5,
    Math.sqrt(1_950_000 / Math.max(1, width * height)),
    4096 / Math.max(1, width, height)
  );
  const w = Math.max(1, Math.ceil(width * dpr)),
    h = Math.max(1, Math.ceil(height * dpr));
  if (canvas.value.width !== w) canvas.value.width = w;
  if (canvas.value.height !== h) canvas.value.height = h;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  signature = '';
  wake();
}
function visibility() {
  if (raf) cancelAnimationFrame(raf);
  if (idle) clearTimeout(idle);
  raf = 0;
  idle = undefined;
  if (!document.hidden) wake();
}
watchEffect(() => {
  props.readFrame();
  signature = '';
  wake();
});
watch(
  () =>
    (props.anchors ?? [])
      .slice(0, 96)
      .map((p) => `${p.x}:${p.z}`)
      .join(','),
  () => {
    anchorPrepared = (props.anchors ?? []).slice(0, 96).map((point) =>
      prepareMarsLandmark({
        id: -1,
        name: '',
        ...toGeographicDegrees(point),
        diameterKm: 1,
        kindCode: '',
        kind: '',
        source: '',
      })
    );
    signature = '';
    wake();
  },
  { immediate: true }
);
watch(() => profile.quality, resize);
onMounted(() => {
  const element = canvas.value;
  if (!element) return;
  ctx = element.getContext('2d');
  parent = element.parentElement;
  if (!ctx || !parent) return;
  Object.defineProperty(element, 'marsLandmarkDiagnostics', {
    configurable: true,
    value: () => ({
      catalogSize: prepared.length,
      cap: cap(),
      width,
      height,
      dpr,
      layouts,
      paints,
      layoutMs,
      layoutSamples: [...layoutSamples],
      paintSamples: [...paintSamples],
      canvasBytes: element.width * element.height * 4,
      maxCanvasBytes: 8_000_000,
      mode: lastFrame?.kind ?? 'none',
      labels: [...visible.values()]
        .filter((item) => item.alpha > 0.01)
        .map((item) => ({ ...item.label, alpha: item.alpha, target: item.target })),
      exclusions: exclusions.map((item) => ({ ...item })),
    }),
  });
  observer = new ResizeObserver(resize);
  observer.observe(parent);
  resize();
  for (const event of ['wheel', 'pointerdown', 'pointermove', 'pointerup'])
    parent.addEventListener(event, interaction, { capture: true, passive: true });
  document.addEventListener('visibilitychange', visibility);
});
onBeforeUnmount(() => {
  disposed = true;
  if (raf) cancelAnimationFrame(raf);
  if (idle) clearTimeout(idle);
  observer?.disconnect();
  for (const event of ['wheel', 'pointerdown', 'pointermove', 'pointerup'])
    parent?.removeEventListener(event, interaction, true);
  document.removeEventListener('visibilitychange', visibility);
  if (canvas.value) Reflect.deleteProperty(canvas.value, 'marsLandmarkDiagnostics');
  visible.clear();
  targets = [];
  textWidths.clear();
  protectedElements.clear();
  anchorPrepared = [];
});
</script>

<style scoped>
.atlas-landmarks {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 2;
}
</style>
