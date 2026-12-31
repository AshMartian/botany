<script setup lang="ts">
import { cycleSeconds } from '@/models/machines/ProcessorQueue';
import {
  outstanding,
  progressOf,
  orderId,
  type ConstructionOrder,
} from '@/models/machines/Worksite';
import { useSitePlanStore } from '@/stores/sitePlanStore';
import FlowGlyph from './FlowGlyph.vue';
import { computed, ref } from 'vue';
import { useProductionStore } from '@/stores/productionStore';
import LineDispatch from './LineDispatch.vue';
import WorksiteActions from './WorksiteActions.vue';
import WorksiteMaterials from './WorksiteMaterials.vue';
import { useInventoryStore } from '@/stores/inventoryStore';
import { worksiteDelivery } from '@/models/machines/WorksiteDelivery';
import { useMaterialStore } from '@/stores/materialStore';
import { productionItem } from '@/models/machines/Production';
import { bayCatalog } from '@/models/machines/FactoryBays';
import InfoTooltip from './InfoTooltip.vue';
import { getItemDisplayName as name } from '@/models/inventory/ItemIconRegistry';
import { gatheringAdvice } from '@/models/machines/AutomationGuidance';
import WorldBuildIcon from './WorldBuildIcon.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
const props = defineProps<{
  title: string;
  work?: ConstructionOrder;
  cost: Record<string, number>;
  report: ReturnType<ReturnType<typeof useProductionStore>['supplyPlan']>;
  siteName: (id: string) => string | undefined;
  highlight?: string;
}>();
defineEmits<{
  relocate: [id: string];
  light: [id?: string];
  center: [id: string];
  route: [id: string];
  manage: [id: string];
  back: [];
  place: [];
}>();
const plan = useSitePlanStore();
const production = useProductionStore(),
  materials = useMaterialStore();
const ready = computed(() => !props.work && materials.canFund(props.cost));
const receipt = computed(() => props.work && progressOf(props.work));
const inventory = useInventoryStore();
const delivery = computed(() =>
  props.work
    ? worksiteDelivery(props.work, production.data, inventory.items, materials.sources())
    : []
);
const dispatchItem = ref('');
const grid = ref<InstanceType<typeof WorksiteMaterials>>();
const short = computed(() =>
  delivery.value
    .filter((row) => row.need > row.send)
    .map((row) => ({ id: row.item, missing: row.need - row.send }))
);
const selectedRow = computed(() =>
  delivery.value.find((row) => row.item === dispatchItem.value && row.need > row.send)
);
async function refreshDelivery() {
  await run(() => production.supplyWorksite(workId.value));
  if (!error.value) dispatchItem.value = '';
}
const canDeliver = computed(() => delivery.value.some((row) => row.send > 0));

const workId = computed(() => (props.work ? orderId(props.work) : ''));
const notice = computed(() => {
  if (!props.work) return '';
  const r = props.report;
  if ('line' in props.work) {
    if (props.work.issue) return props.work.issue;
    const { from, to } = props.work.line;
    const needs = [from, to].filter((id) => production.data.worksites?.[id]);
    if (needs.length) return 'Waiting for ' + needs.map((id) => props.siteName(id)).join(' + ');
  }
  if (receipt.value?.complete) return production.siteMessages[workId.value] || 'Finishing…';
  if (!delivery.value.length) return 'Delivery in transit';
  if (!r.rover) return 'No free Terr-D · deliver by hand';
  if (!r.stores.length && canDeliver.value) return 'No storage dock · deliver by hand';
  if (!r.routes.length && !r.steps.length && !Object.keys(r.gather).length)
    return 'Waiting for pickup';
  return '';
});
const blocked = computed(
  () =>
    !!(
      props.work &&
      (('line' in props.work && props.work.issue) ||
        (production.siteMessages[workId.value] &&
          production.siteMessages[workId.value] !== 'Finishing…'))
    )
);
const overrides = ref(false);
const automatic = computed(
  () => !!props.report.request && !overrides.value && (!props.work || props.report.rover)
);
const alertRoute = computed(() => props.report.routes.find((r) => r.blocked));
const pending = ref(false),
  error = ref('');
const panel = ref<HTMLElement>();
function reveal(id: string) {
  Array.from(panel.value?.querySelectorAll<HTMLElement>('[data-supply-site]') ?? [])
    .find((el) => el.dataset.supplySite === id)
    ?.scrollIntoView({ block: 'nearest' });
}
defineExpose({ reveal });
async function resume(id: string) {
  const line = plan.lines.find((l) => l.id === id);
  if (!line?.paused) return;
  await run(() => plan.changeLine(id, false, line));
}
function machine(id: string, i: number) {
  const bay = production.data.units[id]?.bays?.[i];
  return props.siteName(id) + (bay ? ' · ' + bayCatalog[bay.kind].name + ' ' + (i + 1) : '');
}
async function run(fn: () => Promise<boolean>) {
  if (pending.value) return;
  pending.value = true;
  error.value = '';
  try {
    if (!(await fn())) error.value = production.message;
  } catch (e) {
    error.value = String(e);
  } finally {
    pending.value = false;
  }
}
</script>
<template>
  <section class="tracker" :class="{ delivering: work }" ref="panel" data-testid="supply-tracker">
    <header>
      <button :aria-label="work ? 'Back to Manage' : 'Back to Structures'" @click="$emit('back')">
        <WorldBuildIcon name="back" />
      </button>
      <div>
        <small>{{ work ? 'Construction site' : 'Construction supply' }}</small
        ><strong>{{ title }}</strong>
      </div>
      <div v-if="work && receipt" class="site-progress">
        <button aria-label="Center on construction site" @click="$emit('center', workId)">
          <WorldBuildIcon name="center" />
          <span class="delivered-label">Delivered</span>
        </button>
        <strong v-if="blocked && receipt.complete" class="blocked">Blocked</strong>
        <template v-else>
          <progress :value="receipt.received" :max="receipt.total" aria-label="Site deliveries" />
          <strong>{{ Math.floor(receipt.fraction * 100) }}%</strong>
        </template>
      </div>
    </header>
    <slot />
    <template v-if="work && receipt">
      <article
        class="work-order"
        :data-supply-site="workId"
        :class="{ lit: highlight === workId }"
        @mouseenter="$emit('light', workId)"
        @mouseleave="$emit('light')"
      >
        <WorksiteMaterials
          ref="grid"
          :rows="delivery"
          :site-id="workId"
          :inline="'line' in work"
          @preview="dispatchItem = dispatchItem === $event ? '' : $event"
        />
        <LineDispatch
          v-if="selectedRow && 'line' in work"
          :existing="report"
          :cost="cost"
          :selected="dispatchItem"
          :missing="short"
          :site-name="siteName"
          :disabled="pending"
          @queue="refreshDelivery"
          @close="dispatchItem = ''"
        >
          <button :disabled="pending" @click="grid?.openMaterial(selectedRow)">
            <WorldBuildIcon name="build" />Craft {{ name(dispatchItem) }} by hand
          </button>
        </LineDispatch>
        <WorksiteActions
          :work="work"
          :title="title"
          :disabled="pending"
          detail
          @relocate="$emit('relocate', $event)"
          @choose="$emit('manage', $event)"
          @center="$emit('center', $event)"
        >
          <button
            v-if="canDeliver"
            class="deliver"
            :disabled="pending"
            @click="run(() => production.deliverWorksite(workId))"
          >
            <FlowGlyph kind="load" decorative />Deliver now
          </button>
          <small v-if="notice" role="status" :class="{ blocked }">
            <FlowGlyph :kind="blocked ? 'blocked' : receipt.complete ? 'work' : 'idle'" />
            {{ notice }}
          </small>
          <small v-else-if="!canDeliver">Supplies</small>
          <template #controls>
            <button
              v-if="report.rover && report.request && !receipt.complete"
              :aria-pressed="overrides"
              @click="overrides = !overrides"
            >
              <WorldBuildIcon name="transfer" />Manual controls
            </button>
          </template>
        </WorksiteActions>
      </article>
    </template>
    <template v-else>
      <small>{{ ready ? 'Materials ready' : 'Pack + storage · available / required' }}</small>
      <div class="stock" aria-label="Available materials">
        <span
          v-for="(q, item) of cost"
          :key="item"
          :class="{ enough: materials.count(String(item)) >= q }"
        >
          <ResourceItemIcon :item="String(item)" decorative />{{
            materials.count(String(item)) + ' / ' + q
          }}
          {{ item }}
        </span>
      </div>
    </template>
    <small v-if="error" role="alert">{{ error }}</small>
    <button class="primary" v-if="ready" @click="$emit('place')">
      <WorldBuildIcon name="place" />Ready to place
    </button>
    <template v-else>
      <!-- Production can need ingredients already delivered to the site. Keep these
           hints separate from the list of materials the player can deposit. -->
      <details v-if="work && report.issues.length" class="production-help">
        <summary>Crafting &amp; supply guidance ({{ report.issues.length }})</summary>
        <small v-for="reason of report.issues" :key="reason">{{ reason }}</small>
      </details>
      <template v-else-if="!work">
        <small v-for="reason of report.issues" :key="reason">{{ reason }}</small>
      </template>
      <button
        v-if="!work && report.planned.length && !report.issues.length"
        :disabled="pending"
        @click="run(() => production.queueSupply(cost))"
      >
        Queue missing materials
      </button>
      <template v-if="!work">
        <header v-if="report.request">
          <strong class="locate"
            ><WorldBuildIcon :name="report.rover ? 'rover' : 'belt'" />Auto haul</strong
          >
          <button
            aria-label="Manual controls"
            title="Show manual loading and collection"
            :aria-pressed="overrides"
            @click="overrides = !overrides"
          >
            <WorldBuildIcon name="transfer" />
          </button>
          <button
            aria-label="Stop hauling"
            title="Stop hauling. Finish loaded trips and keep production queued."
            :disabled="pending"
            @click="run(() => production.stopBuildHaul(cost))"
          >
            <WorldBuildIcon name="cancel" />
          </button>
        </header>
        <button
          v-else-if="report.canHaul && !report.planned.length && !report.issues.length"
          :disabled="pending"
          @click="run(() => production.queueSupply(cost))"
        >
          <WorldBuildIcon name="rover" />Start hauling
        </button>
        <small v-if="report.request && !report.stores.length"
          ><FlowGlyph kind="blocked" />No storage · collect by hand</small
        >
        <small v-else-if="report.request && !report.canHaul"
          ><FlowGlyph kind="blocked" />Assign Terr-D or connect a belt</small
        >
        <small v-else-if="report.request && report.storageFull && report.collect.length"
          ><FlowGlyph kind="blocked" />Free space in storage</small
        >
      </template>
      <article
        v-for="r in report.routes"
        :key="r.id"
        :data-supply-site="r.id"
        :class="{ lit: highlight === r.id, stuck: r.blocked }"
        @mouseenter="$emit('light', r.id)"
        @mouseleave="$emit('light')"
        @focusin="$emit('light', r.id)"
        @focusout="$emit('light')"
      >
        <header>
          <button class="locate" :title="r.status" @click="$emit('center', r.id)">
            <WorldBuildIcon :name="r.kind" />{{ r.kind === 'rover' ? 'Terr-D' : 'Belt' }}
            <template v-if="r.item"
              ><ResourceItemIcon :item="r.item" decorative />{{ name(r.item)
              }}{{ r.amount ? ' ×' + r.amount : '' }}</template
            >
            <FlowGlyph :kind="r.blocked ? 'blocked' : r.active ? 'go' : 'idle'" :label="r.status" />
          </button>
          <button
            v-if="r.kind === 'belt' && r.status === 'Paused'"
            aria-label="Resume belt"
            title="Resume belt"
            :disabled="pending || plan.pending"
            @click="resume(r.id)"
          >
            <WorldBuildIcon name="play" />
          </button>
          <button
            @click="$emit('route', r.id)"
            :aria-label="r.kind === 'rover' ? 'Manage Terr-D' : 'Manage belt'"
          >
            <WorldBuildIcon name="manage" />
          </button>
        </header>
        <small v-if="r.from && r.to">{{ siteName(r.from) }} → {{ siteName(r.to) }}</small>
        <strong v-if="!r.active || (!r.amount && r.kind === 'rover')">{{ r.status }}</strong>
      </article>
      <div v-for="(q, item) in report.gather" :key="item" class="gather">
        <strong>Gather {{ q }} {{ item }}</strong
        ><InfoTooltip :label="'Find ' + item" :text="gatheringAdvice(String(item))" />
      </div>
      <article
        v-for="s in report.sources"
        :key="s.id"
        :data-supply-site="s.id"
        :class="{ lit: highlight === s.id }"
        @mouseenter="$emit('light', s.id)"
        @mouseleave="$emit('light')"
        @focusin="$emit('light', s.id)"
        @focusout="$emit('light')"
      >
        <header>
          <button class="locate" @click="$emit('center', s.id)">
            <WorldBuildIcon name="center" />{{ siteName(s.id) }}
          </button>
          <button @click="$emit('manage', s.id)" :aria-label="'Manage ' + siteName(s.id)">
            <WorldBuildIcon name="manage" />
          </button>
        </header>
        <strong
          ><ResourceItemIcon :item="s.item" decorative />{{ name(s.item) }} · {{ s.status }}</strong
        >
      </article>
      <article
        v-for="c in report.collect.filter(
          (c) =>
            !automatic ||
            alertRoute ||
            (!work &&
              (!report.stores.length ||
                !report.routes.some((r) => r.from === c.id && r.item === c.item)))
        )"
        :key="c.id + c.item"
        :data-supply-site="c.id"
        :class="{ lit: highlight === c.id }"
        @mouseenter="$emit('light', c.id)"
        @mouseleave="$emit('light')"
        @focusin="$emit('light', c.id)"
        @focusout="$emit('light')"
      >
        <button class="locate" @click="$emit('center', c.id)">
          <WorldBuildIcon name="center" />{{ siteName(c.id) }}
        </button>
        <button
          class="primary"
          :disabled="pending"
          @click="run(() => production.transfer(c.id, c.item, c.amount, 'withdraw'))"
        >
          <ResourceItemIcon :item="c.item" decorative /><FlowGlyph
            kind="collect"
            decorative
          />Collect {{ c.amount }} {{ name(c.item) }}
        </button>
      </article>
      <article
        v-for="(s, i) in report.steps"
        :key="s.id + s.index + s.recipeId + i"
        :data-supply-site="s.id"
        :class="{ lit: highlight === s.id }"
        @mouseenter="$emit('light', s.id)"
        @mouseleave="$emit('light')"
        @focusin="$emit('light', s.id)"
        @focusout="$emit('light')"
      >
        <header>
          <button class="locate" @click="$emit('center', s.id)">
            <WorldBuildIcon name="center" />{{ machine(s.id, s.index) }}
          </button>
          <button @click="$emit('manage', s.id)" :aria-label="'Manage ' + machine(s.id, s.index)">
            <WorldBuildIcon name="manage" />
          </button>
        </header>
        <strong
          ><ResourceItemIcon :item="s.item" decorative />{{ s.amount }} {{ name(s.item) }} ·
          <FlowGlyph v-if="s.status === 'Processing'" kind="work" /><template v-else
            ><FlowGlyph
              v-if="/power|full|off|paused/i.test(s.status)"
              kind="blocked"
              decorative
            />{{ s.status }}</template
          ></strong
        >
        <progress
          v-if="s.progress"
          aria-label="Current batch"
          :value="s.progress"
          :max="cycleSeconds(s.recipeId)"
        />
        <button
          v-if="
            Object.keys(s.load).length &&
            (!automatic ||
              alertRoute ||
              ((!work || !report.stores.length) &&
                !report.routes.some((r) => r.to === s.id && s.load[r.item])))
          "
          class="primary"
          :disabled="pending"
          @click="
            run(() =>
              production.loadSupply(
                work
                  ? Object.fromEntries(
                      Object.entries(outstanding(work, production.data)).map(([k, q]) => [
                        productionItem(k).name,
                        q,
                      ])
                    )
                  : cost,
                s
              )
            )
          "
        >
          <FlowGlyph kind="load" decorative />Load
          {{
            Object.entries(s.load)
              .map(([id, q]) => q + ' ' + name(id))
              .join(' + ')
          }}
        </button>
      </article>
    </template>
  </section>
</template>
<style scoped>
.work-order small[role='status'] {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.tracker .blocked {
  color: #ffc07e;
}
.work-order .deliver {
  flex: none;
}
.tracker,
article {
  display: grid;
  gap: 9px;
  padding: 12px;
  min-width: 0;
  box-sizing: border-box;
  width: 100%;
  font-size: 14px;
  text-align: left;
  color: #e5f6ff;
}
.tracker header,
.stock,
.stock span,
.tracker strong,
.tracker button {
  display: flex;
  align-items: center;
  gap: 7px;
  overflow-wrap: anywhere;
}
.tracker button {
  min-width: 44px;
  min-height: 44px;
  justify-content: center;
}
.tracker small {
  color: #b5d4e4;
  line-height: 1.45;
}
.tracker article {
  background: #081f2e;
  border: 1px solid #386075;
  border-radius: 10px;
  padding: 9px;
}
.gather {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.tracker button[aria-pressed='true'] {
  outline: 1px solid #8ceac5;
}
.tracker .stuck strong {
  color: #ffc075;
}
.tracker article.stuck {
  border-color: #d19755;
}
.tracker article.lit {
  background: #123f50;
  border-color: #7fffd8;
}
.tracker .locate {
  flex: 1;
  color: #84eaff;
  justify-content: flex-start;
}
.tracker progress {
  width: 100%;
  accent-color: #79ffcf;
}
.stock {
  flex-wrap: wrap;
}
.stock span,
.tracker [role='alert'],
.gather strong {
  color: #ffc075;
}
.stock .enough {
  color: #8ceac5;
}
.tracker :deep(img) {
  width: 20px;
  height: 20px;
}
.tracker.delivering {
  container-type: inline-size;
  gap: 5px;
  padding: 6px;
}
.tracker .site-progress {
  display: flex;
  gap: 6px;
  align-items: center;
  margin-left: auto;
  justify-content: flex-end;
  max-width: 280px;
  min-width: 110px;
  flex: 1;
}
.tracker .site-progress progress {
  width: auto;
  min-width: 0;
  flex: 1;
  height: 7px;
}
.work-order .dispatch {
  grid-column: 1 / -1;
}
.tracker .work-order {
  padding: 6px 9px;
  gap: 6px;
}
.production-help summary {
  cursor: pointer;
  color: #a4dcea;
  font-size: 12px;
  line-height: 24px;
}
.production-help small {
  display: block;
  margin: 5px 0;
}
.tracker .work-order .deliver {
  background: #155347;
  color: #ccfff0;
  border-color: #63d6af;
}
@container (max-width: 420px) {
  .delivered-label {
    display: none;
  }
}
@container (min-width: 570px) {
  .work-order:has(.delivery-preview) {
    grid-template-columns: minmax(0, 1fr) 260px;
    align-items: center;
  }
  .work-order .delivery-preview {
    grid-column: 1;
    grid-row: 1 / span 2;
    padding-right: 12px;
    border-right: 1px solid #bcecff28;
  }
  .work-order .site-actions {
    grid-column: 2;
    grid-row: 1;
  }
}
</style>
