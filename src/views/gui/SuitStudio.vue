<template>
  <Teleport to="body">
    <dialog
      ref="dialog"
      aria-label="Aster wardrobe"
      @keydown.stop
      @keyup.stop
      @cancel.prevent="close"
    >
      <header>
        <div>
          <small>ASTER &nbsp; / &nbsp; RESIDENT 0{{ index + 1 }}</small>
          <h2>Suit atelier</h2>
        </div>
        <button @click="shuffle">
          <WorldBuildIcon name="shuffle" />
          Shuffle</button
        ><button aria-label="Close wardrobe" @click="close">
          <WorldBuildIcon name="cancel" />
        </button>
      </header>
      <main>
        <section>
          <canvas
            @touchmove.capture.prevent
            @mousedown.prevent
            @contextmenu.prevent
            ref="canvas"
            aria-label="Drag to orbit the suit"
          />
          <div class="camera">
            <button @click="frame(!portrait)">
              <WorldBuildIcon :name="portrait ? 'suit' : 'portrait'" />
              {{ portrait ? 'Full suit' : 'Portrait' }}
            </button>
            <button @click="camera.alpha += Math.PI" :disabled="!ready">
              <WorldBuildIcon name="rotate" />
              Turn
            </button>
          </div>
          <div class="motion">
            <button :aria-pressed="sealed" @click="sealed = !sealed">
              <WorldBuildIcon name="helmet" />
              Helmet
            </button>
            <select aria-label="Motion" v-model="clip">
              <option>Idle</option>
              <option>Walk</option>
              <option>Run</option>
            </select>
          </div>
        </section>
        <article>
          <small>01 &nbsp; Identity</small>
          <div class="pair">
            <label v-for="key in identity" :key="key"
              >{{ key === 'profile' ? 'Profile' : 'Hair' }}
              <select v-model="form[key]">
                <option v-for="opt in catalog[key]" :key="opt">{{ opt }}</option>
              </select></label
            >
            <label v-for="key in dimensions" :key="key"
              >{{ key }} · {{ Math.round(form[key] * 100) }}%
              <input type="range" min=".9" max="1.1" step=".01" v-model.number="form[key]"
            /></label>
          </div>
          <small>02 &nbsp; Silhouette</small>
          <div v-for="(names, key) in parts" :key="key" class="row">
            <span>{{ key }}</span>
            <button
              v-for="(opt, i) in catalog[key]"
              :key="opt"
              :aria-pressed="form[key] === opt"
              @click="form[key] = opt"
            >
              <WorldBuildIcon :name="partIcons[key]" />
              {{ names[i] }}
            </button>
          </div>
          <small>03 &nbsp; Finish</small>
          <div class="row">
            <button
              v-for="(palette, name) in palettes"
              :key="name"
              @click="
                Object.assign(form, palette);
                if (name === 'Eclipse') sealed = true;
              "
            >
              <WorldBuildIcon name="palette" />
              <i :style="{ background: palette.uniform }" />{{ name }}
            </button>
          </div>
          <div class="swatches">
            <label v-for="(name, key) in colors" :key="key"
              ><input type="color" v-model="form[key]" />{{ name }}</label
            >
          </div>
        </article>
      </main>
      <footer>
        <span role="status">{{
          error || (ready ? 'Drag to orbit · Scroll to zoom' : 'Fitting…')
        }}</span>
        <button :disabled="!ready || saving" @click="save(false)">
          <WorldBuildIcon name="collect" />
          Export GLB
        </button>
        <button class="primary" :disabled="!ready || saving" @click="save(true)">
          <WorldBuildIcon name="suit" />
          Equip suit
        </button>
      </footer>
    </dialog>
  </Teleport>
</template>
<script setup lang="ts">
import WorldBuildIcon from './WorldBuildIcon.vue';
import { onMounted, onBeforeUnmount, ref, reactive, watch } from 'vue';
import {
  ArcRotateCamera,
  AssetContainer,
  Color4,
  DirectionalLight,
  Engine,
  HemisphericLight,
  LoadAssetContainerAsync,
  Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { resident, catalog, dress, eclipse } from '@/models/common/character/wardrobe.mjs';
import { loadMaster } from '@/services/Outfit';
import { fitHelmet, headJoint } from '@/services/CrewHelmet';
import { rigs, changeRig, berths, type Berth } from '@/services/CrewService';
const props = defineProps<{ slotId: Berth; seed: string }>();
const emit = defineEmits<{ close: [] }>();
const index = berths.findIndex((k) => k === props.slotId);
const form = reactive({
  ...resident(props.seed.trim() || '42', index),
  ...rigs[props.slotId].recipe,
});
const identity = ['profile', 'hairStyle'] as const,
  dimensions = ['height', 'width'] as const;
const parts = {
  torso: ['Veil', 'Arc', 'Prism', 'Lunar'],
  shoulder: ['Flush', 'Fin', 'Halo'],
  pack: ['None', 'Spine', 'Twin', 'Cargo'],
  pattern: ['Plain', 'Bias', 'Grid', 'Dune'],
};
const partIcons = { torso: 'suit', shoulder: 'shapes', pack: 'pack', pattern: 'pattern' } as const;
const colors = {
  uniform: 'Weave',
  shell: 'Ceramic',
  panel: 'Panels',
  accent: 'Piping',
  trim: 'Metal',
  joint: 'Seals',
  signal: 'Light',
  hair: 'Hair',
};
const palettes = {
  Pearl: {
    uniform: '#b7c9d3',
    shell: '#f5f1e6',
    panel: '#324254',
    accent: '#e9c187',
    signal: '#84fff7',
  },
  Eclipse: eclipse,
  Glacier: {
    uniform: '#388997',
    shell: '#ccefed',
    panel: '#102436',
    accent: '#7cfafa',
    signal: '#65ffff',
  },
  Ember: {
    uniform: '#b65242',
    shell: '#ffdbb4',
    panel: '#322636',
    accent: '#f8ac62',
    signal: '#ffd09c',
  },
};
function shuffle() {
  Object.assign(
    form,
    resident(crypto.getRandomValues(new Uint32Array(1))[0].toString(), index, form.role)
  );
}
const canvas = ref<HTMLCanvasElement>(),
  dialog = ref<HTMLDialogElement>();
const portrait = ref(false),
  sealed = ref(false),
  clip = ref('Idle'),
  error = ref(''),
  ready = ref(false),
  saving = ref(false);
let engine: Engine, scene: Scene, camera: ArcRotateCamera, observer: ResizeObserver;
let rig: AssetContainer | undefined,
  root: TransformNode | undefined,
  helmet: TransformNode | undefined;
let master: Uint8Array | undefined,
  profile = '',
  version = 0,
  timer: ReturnType<typeof setTimeout>,
  file: File;
function frame(closeUp: boolean) {
  portrait.value = closeUp;
  if (!camera) return;
  camera.setTarget(new Vector3(0, (closeUp ? 1.56 : 0.94) * form.height, 0));
  camera.radius = (closeUp ? 1.32 : 3.65) * form.height;
}
function animate() {
  rig?.animationGroups.forEach((group) => {
    if (group.name === clip.value) group.start(true);
    else group.stop();
  });
}
watch(clip, animate);
watch(sealed, (on) => helmet?.setEnabled(on));
function schedule() {
  ready.value = false;
  clearTimeout(timer);
  const request = ++version;
  timer = setTimeout(async () => {
    try {
      const recipe = { ...form };
      const bytes =
        master && profile === recipe.profile ? master : await loadMaster(recipe.profile);
      if (request !== version) return;
      master = bytes;
      profile = recipe.profile;
      const data = dress(bytes, recipe);
      const next = await LoadAssetContainerAsync(data, scene, { pluginExtension: '.glb' });
      if (request !== version) {
        next.dispose();
        return;
      }
      rig?.dispose();
      root?.dispose();
      rig = next;
      rig.addAllToScene();
      root = new TransformNode('Fitting', scene);
      root.rotation.y = Math.PI;
      for (const n of rig.rootNodes) n.parent = root;
      const head = headJoint(rig);
      if (!head) throw Error('Missing head joint.');
      helmet = fitHelmet(root, head, false, recipe.signal, recipe.torso === 'eclipse');
      helmet.setEnabled(sealed.value);
      animate();
      file = new File([data], recipe.file, { type: 'model/gltf-binary' });
      error.value = '';
      ready.value = true;
    } catch (e) {
      if (request === version) error.value = e instanceof Error ? e.message : 'Fitting failed';
    }
  }, 100);
}
watch(form, schedule, { flush: 'sync' });
watch(
  () => form.height,
  () => frame(portrait.value)
);
onMounted(() => {
  if (!dialog.value || !canvas.value) return;
  dialog.value.showModal();
  try {
    engine = new Engine(canvas.value, true, { alpha: true });
    scene = new Scene(engine);
    scene.clearColor = new Color4(0, 0, 0, 0);
    camera = new ArcRotateCamera(
      'Wardrobe',
      -Math.PI / 2,
      Math.PI / 2 - 0.04,
      3.65,
      new Vector3(0, 0.94, 0),
      scene
    );
    camera.fov = 0.62;
    camera.minZ = 0.02;
    camera.lowerRadiusLimit = 0.65;
    camera.upperRadiusLimit = 6;
    camera.wheelPrecision = 65;
    camera.panningSensibility = 0;
    camera.attachControl(canvas.value, false);
    frame(false);
    new HemisphericLight('Softbox', Vector3.Up(), scene).intensity = 0.97;
    new DirectionalLight('Key', new Vector3(-0.7, -0.4, 1), scene).intensity = 1.6;
    new DirectionalLight('Rim', new Vector3(0.5, -0.25, -1), scene).intensity = 1.2;
    observer = new ResizeObserver(() => engine.resize());
    observer.observe(canvas.value);
    engine.runRenderLoop(() => scene.render());
    schedule();
  } catch {
    error.value = 'WebGL preview unavailable.';
  }
});
onBeforeUnmount(() => {
  version++;
  clearTimeout(timer);
  observer?.disconnect();
  engine?.dispose();
});
function close() {
  if (!saving.value) emit('close');
}
async function save(equip: boolean) {
  if (!equip) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    return;
  }
  saving.value = true;
  try {
    await changeRig(props.slotId, file);
    error.value = rigs[props.slotId].error;
    if (!error.value) emit('close');
  } finally {
    saving.value = false;
  }
}
</script>
<style scoped>
dialog {
  margin: auto;
  width: min(970px, 94vw);
  height: min(740px, 94dvh);
  background: #101c26;
  color: #e0ebf0;
  box-sizing: border-box;
  border: 1px solid #455f70;
  border-radius: 18px;
  padding: 0;
  font: 14px system-ui;
  overflow: auto;
}
dialog[open] {
  display: flex;
  flex-direction: column;
}
dialog::backdrop {
  background: #030a11cc;
}
header,
footer,
.row,
.motion,
.camera {
  display: flex;
  gap: 7px;
  align-items: center;
}
header,
footer {
  padding: 14px 22px;
  background: #13242f;
}
header div,
footer span {
  flex: 1;
}
footer span {
  color: #a2bdca;
  font-size: 12px;
}
small {
  display: block;
  font-size: 11px;
  letter-spacing: 2px;
  color: #81e0d5;
  text-transform: uppercase;
}
h2 {
  margin: 3px 0 0;
  font-size: 22px;
  font-weight: 500;
}
main {
  display: grid;
  grid-template-columns: 1fr 1.08fr;
  flex: 1;
  min-height: 0;
}
section {
  position: relative;
  background: radial-gradient(ellipse at 50% 44%, #476379, #152b3a 65%, #0c1723);
}
canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  touch-action: none;
  outline: none;
  cursor: grab;
}
.motion,
.camera {
  position: absolute;
  left: 14px;
  bottom: 12px;
}
.camera {
  bottom: auto;
  top: 12px;
}
article {
  overflow: auto;
  padding: 6px 22px 12px;
}
article small {
  margin: 12px 0 9px;
}
button,
select {
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  border: 1px solid #375261;
  color: inherit;
  background: #162b38;
  border-radius: 7px;
  padding: 9px 10px;
  text-transform: capitalize;
}
button:hover,
button[aria-pressed='true'] {
  background: #20454f;
  border-color: #77c8c5;
  color: #a4fff4;
}
button:disabled {
  opacity: 0.5;
}
button {
  min-height: 44px;
}
.primary {
  background: #9aede1;
  color: #112d32;
}
.row {
  margin: 6px 0;
}
.row span {
  width: 72px;
  color: #aec4d2;
  text-transform: capitalize;
  font-size: 13px;
}
.row button {
  flex: 1;
  padding: 8px 3px;
}
.row button i {
  margin: 0;
}
i {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  margin-right: 4px;
}
.pair,
.swatches {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
label {
  font-size: 12px;
  text-transform: capitalize;
  color: #bbd1dd;
}
.pair select,
input[type='range'] {
  display: block;
  width: 100%;
  margin: 5px 0;
  accent-color: #7ddacb;
}
.swatches {
  grid-template-columns: repeat(4, 1fr);
  margin-top: 10px;
  gap: 6px;
}
.swatches label {
  display: flex;
  align-items: center;
  gap: 6px;
}
input[type='color'] {
  padding: 0;
  border: 0;
  background: none;
  width: 28px;
  height: 30px;
  cursor: pointer;
}
@media (max-width: 780px) {
  main {
    display: block;
    overflow: auto;
  }
  section {
    height: 45dvh;
  }
  article {
    padding: 6px 12px 16px;
  }
  .swatches {
    grid-template-columns: 1fr 1fr;
  }
  header,
  footer {
    padding: 10px;
    flex-wrap: wrap;
  }
  footer > span {
    flex-basis: 100%;
  }
  .row {
    flex-wrap: wrap;
  }
  .row > span {
    flex-basis: 100%;
  }
  .row button {
    flex: 1 1 58px;
    flex-direction: column;
    gap: 2px;
    white-space: normal;
  }
}
</style>
