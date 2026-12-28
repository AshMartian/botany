<template>
  <div
    v-if="isBuildModeActive"
    class="build-menu-overlay creation-dock"
    :class="{ 'in-drone': buildingStore.worldBuild, 'site-recipe': worksiteTarget }"
    data-testid="build-menu-overlay"
    @click.self="closeMenu"
  >
    <div
      v-if="worksiteTarget"
      ref="dialogRef"
      class="build-menu-container"
      @keydown="trapDialogFocus"
      role="dialog"
      aria-modal="true"
      aria-labelledby="site-recipe-title"
    >
      <WorksiteRecipe :target="worksiteTarget" @close="closeMenu" />
    </div>
    <div
      v-else
      ref="dialogRef"
      class="build-menu-container"
      @keydown="trapDialogFocus"
      role="dialog"
      aria-modal="true"
      aria-labelledby="build-menu-title"
    >
      <!-- Header -->
      <header class="hub-header">
        <div class="hub-title-row">
          <div class="hub-title-group">
            <span v-if="!buildingStore.worldBuild" class="hub-eyebrow"
              >ARES COLONY FABRICATION NETWORK</span
            >
            <h2 id="build-menu-title">
              {{ buildingStore.worldBuild ? 'Craft & refine' : 'Colony Build & Craft Hub' }}
            </h2>
          </div>
          <button
            type="button"
            class="world-launch"
            data-testid="world-build"
            @click="returnToWorld"
          >
            <WorldBuildIcon name="manage" />
            {{ buildingStore.worldBuild ? 'Back to drone' : 'Build in 3D' }}
          </button>
          <button
            type="button"
            class="close-button"
            aria-label="Close build menu"
            @click="closeMenu"
          >
            <WorldBuildIcon name="cancel" />
            <span>Close</span>
            <kbd>[Esc]</kbd>
          </button>
        </div>

        <div class="mode-tabs" role="tablist" aria-label="Hub modes">
          <button
            type="button"
            role="tab"
            class="mode-tab"
            :class="{ active: activeTab === 'build' }"
            :aria-selected="activeTab === 'build'"
            data-testid="tab-build"
            @click="openCatalog"
          >
            <WorldBuildIcon name="structures" />
            {{ buildingStore.worldBuild ? 'Catalog & guide' : 'Build Structures' }}
            <span class="tab-count">{{ availableBlueprints.length }}</span>
          </button>
          <button
            type="button"
            role="tab"
            class="mode-tab"
            :class="{ active: activeTab === 'craft' }"
            :aria-selected="activeTab === 'craft'"
            data-testid="tab-craft"
            @click="activeTab = 'craft'"
          >
            <WorldBuildIcon name="build" />
            Craft &amp; Refine
            <span class="tab-count">{{ availableRecipes.length }}</span>
          </button>
          <button
            type="button"
            role="tab"
            class="mode-tab"
            :class="{ active: activeTab === 'plan' }"
            :aria-selected="activeTab === 'plan'"
            v-if="!buildingStore.worldBuild"
            data-testid="tab-plan"
            @click="plan.open()"
          >
            <WorldBuildIcon name="plan" />
            Site Plan
          </button>
        </div>
        <FactoryPowerSummary v-if="!buildingStore.worldBuild" />
      </header>

      <section
        v-if="activeTab !== 'plan' && !buildingStore.worldBuild"
        class="quest-in-hub"
        aria-label="Quest journal shortcut"
      >
        <button
          data-testid="quest-guide-toggle"
          :disabled="buildingStore.isPlacementPending"
          @click="openQuestJournal"
        >
          Quest journal · {{ guidance.trackedObjective?.title || 'Review colony milestones' }}
        </button>
      </section>

      <!-- Toolbar -->
      <section v-if="activeTab !== 'plan'" class="hub-toolbar" aria-label="Filters">
        <div class="category-pills" role="group" aria-label="Categories">
          <button
            type="button"
            class="category-pill"
            :class="{ active: activeCategory === 'all' }"
            :aria-pressed="activeCategory === 'all'"
            data-testid="category-pill-all"
            @click="activeCategory = 'all'"
          >
            <WorldBuildIcon name="grid" />
            All
          </button>
          <button
            v-for="cat in BUILD_CATEGORIES"
            :key="cat.id"
            type="button"
            class="category-pill"
            :class="{ active: activeCategory === cat.id }"
            :aria-pressed="activeCategory === cat.id"
            :title="cat.description"
            :data-testid="`category-pill-${cat.id}`"
            @click="activeCategory = cat.id"
          >
            <WorldBuildIcon :name="categoryIcons[cat.id]" />
            {{ cat.label }}
          </button>
        </div>

        <div class="toolbar-controls">
          <div class="search-wrapper">
            <input
              v-model="searchQuery"
              type="search"
              class="search-input"
              placeholder="Search blueprints & recipes..."
              aria-label="Search blueprints and recipes"
            />
          </div>

          <QuantityControl
            v-if="activeTab === 'craft'"
            class="batch-picker"
            v-model="buildingStore.craftBatches"
            label="Craft batches"
            :min="1"
            :max="100"
            :increments="[5, 10, 100]"
          />
          <label class="affordable-toggle"
            ><input v-model="materials.useStorage" type="checkbox" />Use Storage Zones within
            {{ STORAGE_ACCESS_RADIUS }} m</label
          >
          <label class="affordable-toggle" :class="{ active: showAffordableOnly }">
            <input v-model="showAffordableOnly" type="checkbox" />
            <span>Affordable Only</span>
          </label>
        </div>
      </section>

      <button
        v-if="lesson?.ready && !lesson.tank && (buildingStore.searchQuery !== lesson.ready.recipe.name || buildingStore.craftBatches !== lesson.ready.batches)"
        type="button"
        class="lesson-next"
        data-testid="quest-next-recipe"
        @click="focusQuestRecipe(lesson.ready.recipe.id, lesson.ready.batches)"
      >
        <WorldBuildIcon name="build" /> Next · {{ lesson.task }} <WorldBuildIcon name="back" style="transform: rotate(180deg)" />
      </button>
      <p v-else-if="activeTab !== 'plan'" class="journey-note">
        {{ lesson?.task || 'Suggested order · Storage within 300 m · Rover routes up to 80 m' }}
      </p>
      <button
        v-if="activeTab === 'craft'"
        type="button"
        class="kits-toggle"
        :aria-expanded="showPortableKits"
        @click="showPortableKits = !showPortableKits"
      >
        {{ showPortableKits ? 'Hide portable kits' : 'Show portable kits (optional)' }}
      </button>
      <!-- Inline Feedback Toast -->
      <div
        v-if="feedbackToast"
        class="feedback-toast"
        :class="feedbackToast.type"
        role="status"
        aria-live="polite"
        data-testid="craft-feedback-toast"
      >
        <span>{{ feedbackToast.message }}</span>
        <button
          type="button"
          class="toast-dismiss"
          aria-label="Dismiss message"
          @click="dismissFeedback"
        >
          <WorldBuildIcon name="cancel" />
        </button>
      </div>

      <!-- Content Area -->
      <main class="hub-content">
        <!-- Build Structures Tab -->
        <SitePlanner v-if="activeTab === 'plan'" />
        <div v-else-if="activeTab === 'build'" class="card-grid" data-testid="build-grid">
          <template v-for="(blueprint, index) in filteredBlueprints" :key="blueprint.id">
            <h3
              class="journey-group"
              v-if="
                !index ||
                blueprintJourney(filteredBlueprints[index - 1].id).stage !==
                  blueprintJourney(blueprint.id).stage
              "
            >
              {{ blueprintJourney(blueprint.id).stage }} ·
              {{ blueprintJourney(blueprint.id).label }}
            </h3>
            <article
              class="hub-card"
              :class="{
                unaffordable: !materials.canFund(blueprint.resourceCost) || materials.pending,
              }"
              :data-testid="`blueprint-card-${blueprint.id}`"
            >
              <div class="card-top">
                <div class="card-header-with-icon">
                  <div class="card-icon-frame">
                    <BlueprintTurntable :blueprint="blueprint" />
                  </div>
                  <div class="card-header-copy">
                    <div class="card-title-row">
                      <h3 class="card-title">{{ blueprint.name }}</h3>
                      <div class="card-badges">
                        <span class="badge tier-badge">Tier T{{ blueprint.tier }}</span>
                        <span class="badge category-badge">{{
                          getCategoryLabel(blueprint.category)
                        }}</span>
                      </div>
                    </div>
                    <p class="journey-hint">
                      <b
                        >{{ blueprintJourney(blueprint.id).stage }} ·
                        {{ blueprintJourney(blueprint.id).label }}</b
                      >
                      — {{ blueprintJourney(blueprint.id).hint }} {{ blueprintPower(blueprint) }}.
                    </p>
                    <p class="card-desc">{{ blueprint.description }}</p>
                  </div>
                </div>

                <div v-if="getBlueprintTags(blueprint).length > 0" class="tag-list">
                  <span
                    v-for="tag in getBlueprintTags(blueprint)"
                    :key="tag"
                    class="tag-chip"
                    :class="{ 'effect-tag': tag === 'Paints Moss' }"
                  >
                    {{ tag }}
                  </span>
                </div>
              </div>

              <fieldset
                v-if="blueprint.id === 'terrain_pad_01'"
                class="foundation-controls"
                data-testid="foundation-controls"
              >
                <legend>Foundation footprint</legend>
                <button class="world-launch" type="button" @click="buildingStore.drawPadInWorld()">
                  <WorldBuildIcon name="polygon" />
                  Draw polygon in 3D
                </button>
                <FoundationPlan
                  :shape="padDraft"
                  @change="buildingStore.configureFoundation($event)"
                />
                <label
                  >Shape
                  <select
                    :value="padDraft.shape"
                    @change="configurePad('shape', $event)"
                    aria-label="Foundation shape"
                  >
                    <option value="round">Round / oval</option>
                    <option value="rectangle">Rectangle</option>
                  </select>
                </label>
                <div class="foundation-dimensions">
                  <label
                    >Width (m)<input
                      type="number"
                      min="4"
                      max="18"
                      step="1"
                      :value="padDraft.width"
                      @change="configurePad('width', $event)"
                      aria-label="Foundation width"
                  /></label>
                  <label
                    >Depth (m)<input
                      type="number"
                      min="4"
                      max="18"
                      step="1"
                      :value="padDraft.depth"
                      @change="configurePad('depth', $event)"
                      aria-label="Foundation depth"
                  /></label>
                </div>
                <p>
                  {{ foundationArea(padDraft).toFixed(1) }} m² · 4–18 m per side. Mix 3 Regolith and
                  1 Water into 4 Concrete in Craft or the 3D view. Each Concrete covers 16 m². Fill
                  is extra.
                </p>
              </fieldset>
              <details v-if="blueprint.id === 'habitat_dome_01'" class="room-options">
                <summary>Arrange living quarters</summary>
                <HabitatPlan
                  :layout="buildingStore.habitatDraft"
                  @change="buildingStore.habitatDraft = $event"
                />
              </details>
              <p v-if="blueprint.id === 'industrial_factory_01'" class="card-desc">
                Connect a generator with Wire to charge the 0.25 kWh battery. Mills draw 5 kW,
                presses 6 kW, assemblers 8 kW and internal belts 0.5 kW each.
              </p>
              <p v-if="blueprint.id === 'replicator_01'" class="card-desc">
                After placement, open the console to schedule batches. Use Conveyor in the drone
                view to connect supply and delivery.
              </p>
              <div class="card-bottom">
                <div class="resource-pills">
                  <template
                    v-if="blueprint.resourceCost && Object.keys(blueprint.resourceCost).length > 0"
                  >
                    <span
                      v-for="(required, resource) in blueprint.resourceCost"
                      :key="resource"
                      class="resource-pill"
                      :class="getResourceStatusClass(String(resource), required)"
                    >
                      <img
                        :src="getItemIconByName(String(resource))"
                        :alt="String(resource)"
                        class="pill-icon"
                      />
                      <span>
                        {{ resource }}: {{ materials.count(String(resource)) }}/{{ required }}
                      </span>
                    </span>
                  </template>
                  <span v-else class="resource-pill no-cost">No cost</span>
                </div>

                <div class="place-actions">
                  <button
                    type="button"
                    class="action-button place-button"
                    :disabled="materials.pending || !materials.canFund(blueprint.resourceCost)"
                    :data-testid="`place-button-${blueprint.id}`"
                    @click="selectBlueprint(blueprint.id)"
                  >
                    <WorldBuildIcon name="place" />
                    {{ canPlaceOnFoot(blueprint.id) ? 'Place on foot' : 'Preview in 3D' }}
                  </button>
                  <button
                    v-if="!canPlaceOnFoot(blueprint.id)"
                    type="button"
                    class="action-button foot-button"
                    :disabled="!materials.canFund(blueprint.resourceCost) || materials.pending"
                    :data-testid="`foot-button-${blueprint.id}`"
                    @click="buildingStore.selectBlueprintToBuild(blueprint.id)"
                  >
                    On foot
                  </button>
                </div>
              </div>
            </article>
          </template>

          <div v-if="filteredBlueprints.length === 0" class="empty-state">
            <p>No blueprints match the current filters.</p>
          </div>
        </div>

        <!-- Craft & Refine Tab -->
        <div v-else class="card-grid" data-testid="craft-grid">
          <template v-for="(recipe, index) in filteredRecipes" :key="recipe.id">
            <h3
              class="journey-group"
              v-if="
                !index ||
                recipeJourney(filteredRecipes[index - 1]).stage !== recipeJourney(recipe).stage
              "
            >
              {{ recipeJourney(recipe).label }}
            </h3>
            <article
              class="hub-card"
              :class="{
                unaffordable: !buildingStore.canCraftRecipe(recipe.id, buildingStore.craftBatches)
                  .ok,
              }"
              :data-testid="`recipe-card-${recipe.id}`"
            >
              <div class="card-top">
                <div class="card-header-with-icon">
                  <div class="card-icon-frame">
                    <img
                      :src="getItemIconById(recipe.outputItemId)"
                      :alt="recipe.name"
                      class="card-icon-img"
                    />
                  </div>
                  <div class="card-header-copy">
                    <div class="card-title-row">
                      <h3 class="card-title">{{ recipe.name }}</h3>
                      <div class="card-badges">
                        <span class="badge output-badge">
                          +{{ recipe.outputQuantity * buildingStore.craftBatches }}
                          {{ formatOutputLabel(recipe.outputItemId) }}
                        </span>
                        <span class="badge tier-badge">Tier T{{ recipe.tier }}</span>
                      </div>
                    </div>
                    <p class="journey-hint">
                      <b>{{ recipeJourney(recipe).label }}</b> — {{ recipeJourney(recipe).hint }}
                    </p>
                    <p class="card-desc">{{ recipe.description }}</p>
                  </div>
                </div>

                <div v-if="recipe.requiresBuildingId" class="requirement-row">
                  <span
                    v-if="buildingStore.hasPlacedBuilding(recipe.requiresBuildingId)"
                    class="requirement-badge met"
                  >
                    &#10003; {{ getBlueprintName(recipe.requiresBuildingId) }} Ready
                  </span>
                  <span v-else class="requirement-badge missing">
                    &#9888; Requires {{ getBlueprintName(recipe.requiresBuildingId) }}
                  </span>
                </div>

                <div v-if="recipe.tags && recipe.tags.length > 0" class="tag-list">
                  <span v-for="tag in recipe.tags" :key="tag" class="tag-chip">
                    {{ tag }}
                  </span>
                </div>
              </div>

              <div class="card-bottom">
                <div class="resource-pills">
                  <span
                    v-for="(required, resource) in recipe.inputs"
                    :key="resource"
                    class="resource-pill"
                    :class="
                      getResourceStatusClass(
                        String(resource),
                        required * buildingStore.craftBatches
                      )
                    "
                  >
                    <img
                      :src="getItemIconByName(String(resource))"
                      :alt="String(resource)"
                      class="pill-icon"
                    />
                    <span>
                      {{ resource }}: {{ materials.count(String(resource)) }}/{{
                        required * buildingStore.craftBatches
                      }}
                    </span>
                  </span>
                </div>

                <button
                  type="button"
                  class="action-button craft-button"
                  :disabled="
                    !buildingStore.canCraftRecipe(recipe.id, buildingStore.craftBatches).ok ||
                    !!craftingRecipeId
                  "
                  :title="
                    buildingStore.canCraftRecipe(recipe.id, buildingStore.craftBatches).reason ||
                    `Craft ${recipe.name}`
                  "
                  :data-testid="`craft-button-${recipe.id}`"
                  @click="handleCraft(recipe.id)"
                >
                  <WorldBuildIcon name="build" />
                  {{
                    craftingRecipeId === recipe.id
                      ? 'Crafting...'
                      : `Craft ×${buildingStore.craftBatches}`
                  }}
                </button>
              </div>
            </article>
          </template>

          <div v-if="filteredRecipes.length === 0" class="empty-state">
            <p>No recipes match the current filters.</p>
          </div>
        </div>
      </main>

      <!-- Footer -->
      <footer v-if="activeTab !== 'plan'" class="hub-footer">
        <span>[B] Drone</span>
        <span class="sep">&bull;</span>
        <span>[Shift+B] Catalog</span>
        <span class="sep">&bull;</span>
        <span>[F] Place</span>
        <span class="sep">&bull;</span>
        <span>[R] Rotate</span>
        <span class="sep">&bull;</span>
        <span>[X / Esc] Cancel</span>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  orderBlueprints,
  orderRecipes,
  blueprintJourney,
  blueprintPower,
  recipeJourney,
  portableRecipe,
} from '@/models/building/BuildJourney';
import QuantityControl from './QuantityControl.vue';
import FactoryPowerSummary from './FactoryPowerSummary.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import SitePlanner from './SitePlanner.vue';
import FoundationPlan from './FoundationPlan.vue';
import HabitatPlan from './HabitatPlan.vue';
import { useSitePlanStore } from '@/stores/sitePlanStore';
import {
  normalizeFoundation,
  foundationArea,
  type FoundationFootprint,
} from '@/models/building/FoundationFootprint';
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import WorksiteRecipe from './WorksiteRecipe.vue';
import { hubCardTarget, finishHubCard, worksiteTarget } from './hubNavigation';
import BlueprintTurntable from './BlueprintTurntable.vue';
import { useDialogFocus } from './useDialogFocus';
import { storeToRefs } from 'pinia';
import { useQuestPlan, focusQuestRecipe } from './questPlan';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { STORAGE_ACCESS_RADIUS } from '@/models/machines/MaterialAccess';
import { useMaterialStore } from '@/stores/materialStore';
import { canPlaceOnFoot, useBuildingStore } from '@/stores/buildingStore';
import { categoryIcons } from './StructureIcons';
import { BUILD_CATEGORIES } from '@/models/building/BuildRegistry';
import { BuildCategory, IBuildObject } from '@/models/building/BuildObject';
import { ICraftingRecipe } from '@/models/building/CraftingRecipe';
import {
  getItemDisplayName,
  getItemIconById,
  getItemIconByName,
} from '@/models/inventory/ItemIconRegistry';

const buildingStore = useBuildingStore();
const plan = useSitePlanStore();
watch(
  () => buildingStore.isBuildModeActive,
  (open) => {
    if (!open) worksiteTarget.value = null;
    if (!open && buildingStore.activeTab === 'plan') buildingStore.activeTab = 'build';
  }
);
const guidance = useGuidanceStore();
const { plan: lesson } = useQuestPlan(computed(() =>
  buildingStore.isBuildModeActive && !buildingStore.worldBuild && buildingStore.activeTab === 'craft'
    ? guidance.trackedObjective : undefined
));

function openQuestJournal() {
  if (buildingStore.isPlacementPending) return;
  if (buildingStore.worldBuild) buildingStore.exitWorldBuild();
  buildingStore.exitBuildMode();
  guidance.openJournal(guidance.trackedObjective?.id);
}

const {
  isBuildModeActive,
  availableBlueprints,
  availableRecipes,
  activeTab,
  activeCategory,
  searchQuery,
  showAffordableOnly,
} = storeToRefs(buildingStore);

const materials = useMaterialStore();
const showPortableKits = ref(false);
const craftingRecipeId = ref<string | null>(null);
const feedbackToast = ref<{ type: 'success' | 'error'; message: string } | null>(null);
let toastTimer: ReturnType<typeof setTimeout> | null = null;

const categoryLabelMap = new Map<BuildCategory, string>(
  BUILD_CATEGORIES.map((cat) => [cat.id, cat.label])
);

const getCategoryLabel = (category: BuildCategory): string => {
  return categoryLabelMap.get(category) ?? category;
};

const getBlueprintName = (blueprintId: string): string => {
  const match = availableBlueprints.value.find((bp) => bp.id === blueprintId);
  return match?.name ?? blueprintId;
};

const formatOutputLabel = (outputItemId: string): string => {
  return getItemDisplayName(outputItemId);
};

const getBlueprintTags = (blueprint: IBuildObject): string[] => {
  const tags = [...(blueprint.tags ?? [])];
  if (blueprint.onPlacedEffect?.type === 'paint_moss' && !tags.includes('Paints Moss')) {
    tags.push('Paints Moss');
  }
  return tags;
};

const dialogRef = ref<HTMLElement | null>(null);
const trapDialogFocus = useDialogFocus(isBuildModeActive, dialogRef);
watch(
  [hubCardTarget, isBuildModeActive],
  async ([target, open]) => {
    if (!target || !open) return;
    if (target.kind !== 'build') showPortableKits.value = true;
    await nextTick();
    if (hubCardTarget.value !== target || !isBuildModeActive.value) return;
    const prefix = target.kind === 'build' ? 'blueprint-card-' : 'recipe-card-';
    const card = Array.from(
      dialogRef.value?.querySelectorAll<HTMLElement>('[data-testid]') ?? []
    ).find((element) => element.dataset.testid === prefix + target.id);
    if (card) {
      card.tabIndex = -1;
      card.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'auto' });
      card.focus({ preventScroll: true });
    }
    finishHubCard(target);
  },
  { flush: 'post' }
);

const getResourceStatusClass = (resourceName: string, requiredAmount: number): string => {
  const have = materials.count(resourceName);
  return have >= requiredAmount ? 'met' : 'short';
};

const padDraft = computed(() => normalizeFoundation(buildingStore.foundationDraft ?? undefined));
const configurePad = (key: keyof FoundationFootprint, event: Event) => {
  const input = event.target as HTMLInputElement;
  buildingStore.configureFoundation({
    ...padDraft.value,
    [key]: key === 'shape' ? input.value : Number(input.value),
  });
};

const normalizedQuery = computed(() => searchQuery.value.trim().toLowerCase());

const filteredBlueprints = computed<IBuildObject[]>(() => {
  const query = normalizedQuery.value;
  return orderBlueprints(availableBlueprints.value)
    .map((bp) => buildingStore.configuredBlueprint(bp))
    .filter((bp) => {
      if (activeCategory.value !== 'all' && bp.category !== activeCategory.value) {
        return false;
      }

      if (showAffordableOnly.value && !materials.canFund(bp.resourceCost)) {
        return false;
      }

      if (query) {
        const searchable = [
          bp.name,
          bp.description,
          bp.category,
          getCategoryLabel(bp.category),
          ...getBlueprintTags(bp),
          ...Object.keys(bp.resourceCost ?? {}),
        ]
          .join(' ')
          .toLowerCase();

        if (!searchable.includes(query)) {
          return false;
        }
      }

      return true;
    });
});

const filteredRecipes = computed<ICraftingRecipe[]>(() => {
  const query = normalizedQuery.value;
  return orderRecipes(availableRecipes.value).filter((recipe) => {
    if (portableRecipe(recipe) && !showPortableKits.value && !query) return false;
    if (activeCategory.value !== 'all' && recipe.category !== activeCategory.value) {
      return false;
    }

    if (
      showAffordableOnly.value &&
      !buildingStore.canCraftRecipe(recipe.id, buildingStore.craftBatches).ok
    ) {
      return false;
    }

    if (query) {
      const searchable = [
        recipe.name,
        recipe.description,
        recipe.category,
        getCategoryLabel(recipe.category),
        recipe.outputItemId,
        ...(recipe.tags ?? []),
        ...Object.keys(recipe.inputs ?? {}),
      ]
        .join(' ')
        .toLowerCase();

      if (!searchable.includes(query)) {
        return false;
      }
    }

    return true;
  });
});

const showFeedback = (type: 'success' | 'error', message: string) => {
  feedbackToast.value = { type, message };
  if (toastTimer) {
    clearTimeout(toastTimer);
  }
  toastTimer = setTimeout(() => {
    feedbackToast.value = null;
    toastTimer = null;
  }, 3500);
};

const dismissFeedback = () => {
  feedbackToast.value = null;
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
};

const selectBlueprint = (blueprintId: string) => {
  if (!canPlaceOnFoot(blueprintId)) {
    buildingStore.openConstruction(blueprintId);
  } else if (!buildingStore.placeOnFoot(blueprintId)) {
    showFeedback(
      'error',
      'Missing construction materials in your pack and eligible Storage Zones.'
    );
  }
};

const handleCraft = async (recipeId: string) => {
  if (craftingRecipeId.value) return;
  craftingRecipeId.value = recipeId;
  try {
    const result = await buildingStore.craftRecipe(recipeId, buildingStore.craftBatches);
    showFeedback(result.success ? 'success' : 'error', result.message);
  } finally {
    craftingRecipeId.value = null;
  }
};

// Crafting is a temporary drawer while flying. Returning keeps the draft,
// held kit and camera, whereas opening the full catalog ends the drone session.
function openCatalog() {
  if (buildingStore.worldBuild) buildingStore.exitWorldBuild();
  buildingStore.activeTab = 'build';
}
function returnToWorld() {
  if (buildingStore.worldBuild) closeMenu();
  else buildingStore.openConstruction();
}
const closeMenu = () => {
  if (buildingStore.worldBuild) {
    buildingStore.isBuildModeActive = false;
    void nextTick(() =>
      document.querySelector<HTMLElement>('.world .surface')?.focus({ preventScroll: true })
    );
    return;
  }
  buildingStore.exitBuildMode();
  document.getElementById('canvas')?.focus();
};

const handleKeyPress = (event: KeyboardEvent) => {
  if (!isBuildModeActive.value || event.defaultPrevented || event.repeat) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    closeMenu();
  } else if (
    event.code === 'KeyB' &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.metaKey &&
    !(event.target as HTMLElement)?.closest?.('input,select,textarea,[contenteditable]')
  ) {
    event.preventDefault();
    if (event.shiftKey) closeMenu();
    else returnToWorld();
  }
};

onMounted(() => {
  window.addEventListener('keydown', handleKeyPress);
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeyPress);
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
});
</script>

<style scoped>
.foundation-controls {
  min-width: 0;
  margin: 0 0 1rem;
  padding: 0.75rem;
  border: 1px solid #476477;
  border-radius: 0.6rem;
}
.foundation-controls label {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  min-width: 0;
  font-size: 0.85rem;
}
.foundation-controls select,
.foundation-controls input {
  min-width: 0;
  width: 100%;
  box-sizing: border-box;
  min-height: 44px;
  padding: 0.5rem;
  color: #edf6ff;
  background: #172b3d;
  border: 1px solid #6d879c;
  border-radius: 0.3rem;
}
.foundation-dimensions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.65rem;
  margin-top: 0.65rem;
}
.foundation-controls p {
  font-size: 0.8rem;
  line-height: 1.5;
  margin: 0.65rem 0 0;
}

.quest-in-hub {
  padding: 8px 24px;
  max-height: 30vh;
  overflow-y: auto;
  flex-shrink: 0;
}
.quest-in-hub > button {
  cursor: pointer;
  min-height: 44px;
  width: 100%;
  padding: 10px 12px;
  border: 1px solid #4b7284;
  border-radius: 6px;
  background: #163b49;
  color: #bedee4;
  font-size: 13px;
  text-align: left;
}
.build-menu-overlay {
  position: fixed;
  inset: 0;
  background: radial-gradient(circle at 50% 25%, rgba(45, 22, 16, 0.72), rgba(7, 10, 16, 0.86));
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 20px;
  z-index: 120;
  backdrop-filter: blur(6px);
}

.build-menu-container {
  font-family: system-ui, sans-serif;
  width: min(980px, 95vw);
  max-height: 88vh;
  display: flex;
  flex-direction: column;
  background: linear-gradient(165deg, rgba(18, 24, 34, 0.97) 0%, rgba(12, 16, 24, 0.98) 100%);
  color: #e6edf5;
  border: 1px solid rgba(235, 118, 66, 0.38);
  border-radius: 14px;
  box-shadow:
    0 24px 60px rgba(0, 0, 0, 0.65),
    0 0 0 1px rgba(86, 204, 242, 0.12) inset;
  overflow: hidden;
}

/* Header */
.hub-header {
  padding: 20px 24px 0 24px;
  background: linear-gradient(90deg, rgba(235, 118, 66, 0.12), rgba(56, 189, 248, 0.08));
  border-bottom: 1px solid rgba(148, 163, 184, 0.18);
}

.hub-title-row {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  margin-bottom: 16px;
}

.hub-title-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.hub-eyebrow {
  font-size: 0.7rem;
  font-weight: 700;
  letter-spacing: 0.16em;
  color: #f59e0b;
  text-transform: uppercase;
}

.hub-header h2 {
  margin: 0;
  font-size: 1.45rem;
  font-weight: 700;
  letter-spacing: 0.03em;
  color: #f8fafc;
}

.world-launch {
  margin-left: auto;
  color: #a3edff;
  border: 1px solid #428da6;
  border-radius: 8px;
  background: #143948;
  padding: 8px 12px;
  min-height: 44px;
  cursor: pointer;
  flex-shrink: 0;
}
@media (max-width: 520px) {
  .world-launch {
    padding: 6px;
  }
}
.close-button {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  background: rgba(30, 41, 59, 0.85);
  border: 1px solid rgba(148, 163, 184, 0.3);
  border-radius: 8px;
  color: #e2e8f0;
  font-size: 0.85rem;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease;
}

.close-button:hover {
  background: rgba(51, 65, 85, 0.95);
  border-color: rgba(248, 113, 113, 0.6);
  color: #ffffff;
}

.close-button kbd {
  font-family: inherit;
  font-size: 0.75rem;
  color: #94a3b8;
}

.room-options {
  margin: 12px 0;
}
.room-options summary {
  cursor: pointer;
  color: #86dafa;
  padding: 12px 0;
}
@media (max-width: 600px) {
  .mode-tabs .tab-count {
    display: none;
  }
  .mode-tabs .mode-tab {
    flex: 1 1 0;
    justify-content: center;
    padding: 6px 2px;
    min-width: 0;
  }
}
/* Primary Mode Tabs */
.mode-tabs {
  display: flex;
  gap: 8px;
}

.mode-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 10px 18px;
  background: transparent;
  border: none;
  border-bottom: 2px solid transparent;
  color: #94a3b8;
  font-size: 0.95rem;
  font-weight: 600;
  cursor: pointer;
  transition:
    color 0.15s ease,
    border-color 0.15s ease,
    background-color 0.15s ease;
}

.mode-tab:hover {
  color: #e2e8f0;
  background: rgba(148, 163, 184, 0.06);
}

.mode-tab.active {
  color: #38bdf8;
  border-bottom-color: #38bdf8;
  background: rgba(56, 189, 248, 0.08);
}

.tab-count {
  font-size: 0.75rem;
  padding: 1px 7px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.16);
  color: #cbd5e1;
}

.mode-tab.active .tab-count {
  background: rgba(56, 189, 248, 0.2);
  color: #7dd3fc;
}

/* Toolbar */
.hub-toolbar {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 24px;
  background: rgba(15, 23, 42, 0.6);
  border-bottom: 1px solid rgba(148, 163, 184, 0.14);
}

.category-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.category-pill {
  padding: 6px 12px;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.25);
  background: rgba(30, 41, 59, 0.65);
  color: #cbd5e1;
  font-size: 0.82rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
}

.category-pill:hover {
  border-color: rgba(235, 118, 66, 0.55);
  color: #f8fafc;
}

.category-pill.active {
  background: linear-gradient(135deg, rgba(235, 118, 66, 0.28), rgba(245, 158, 11, 0.22));
  border-color: #f97316;
  color: #fff7ed;
}

.toolbar-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.search-wrapper {
  flex: 1 1 260px;
}

.search-input {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid rgba(148, 163, 184, 0.25);
  background: rgba(15, 23, 42, 0.9);
  color: #f8fafc;
  font-size: 0.9rem;
  outline: none;
  transition: border-color 0.15s ease;
}

.search-input::placeholder {
  color: #64748b;
}

.search-input:focus {
  border-color: #38bdf8;
}

.affordable-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  border-radius: 8px;
  border: 1px solid rgba(148, 163, 184, 0.25);
  background: rgba(30, 41, 59, 0.65);
  color: #cbd5e1;
  font-size: 0.85rem;
  font-weight: 600;
  cursor: pointer;
  user-select: none;
  transition: all 0.15s ease;
}

.affordable-toggle.active {
  border-color: rgba(74, 222, 128, 0.6);
  background: rgba(22, 101, 52, 0.35);
  color: #bbf7d0;
}

.affordable-toggle input {
  accent-color: #22c55e;
  cursor: pointer;
}

/* Feedback Toast */
.feedback-toast {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 12px 24px 0 24px;
  padding: 10px 14px;
  border-radius: 8px;
  font-size: 0.88rem;
  font-weight: 600;
}

.feedback-toast.success {
  background: rgba(22, 101, 52, 0.45);
  border: 1px solid rgba(74, 222, 128, 0.5);
  color: #bbf7d0;
}

.feedback-toast.error {
  background: rgba(127, 29, 29, 0.5);
  border: 1px solid rgba(248, 113, 113, 0.55);
  color: #fecaca;
}

.toast-dismiss {
  background: transparent;
  border: none;
  color: inherit;
  font-size: 1.1rem;
  line-height: 1;
  cursor: pointer;
  padding: 0 4px;
}

/* Content Grid */
.hub-content {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 18px 24px;
}

.hub-content::-webkit-scrollbar {
  width: 8px;
}

.hub-content::-webkit-scrollbar-track {
  background: rgba(15, 23, 42, 0.6);
}

.hub-content::-webkit-scrollbar-thumb {
  background: rgba(100, 116, 139, 0.45);
  border-radius: 4px;
}

.card-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

@media (max-width: 720px) {
  .card-grid {
    grid-template-columns: 1fr;
  }
}

.hub-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 14px;
  padding: 16px;
  border-radius: 10px;
  background: linear-gradient(180deg, rgba(30, 41, 59, 0.72) 0%, rgba(15, 23, 42, 0.84) 100%);
  border: 1px solid rgba(148, 163, 184, 0.22);
  transition:
    border-color 0.15s ease,
    transform 0.15s ease,
    box-shadow 0.15s ease;
}

.hub-card:hover {
  border-color: rgba(56, 189, 248, 0.45);
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.28);
}

[data-testid='build-grid'] .hub-card.unaffordable {
  filter: saturate(0);
}

.hub-card.unaffordable {
  border-color: rgba(148, 163, 184, 0.14);
}

.card-top {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.card-title-row {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10px;
}

.card-title {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 700;
  color: #f8fafc;
}

.card-badges {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}

.badge {
  font-size: 0.72rem;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 6px;
  white-space: nowrap;
}

.tier-badge {
  background: rgba(56, 189, 248, 0.16);
  border: 1px solid rgba(56, 189, 248, 0.35);
  color: #7dd3fc;
}

.category-badge {
  background: rgba(235, 118, 66, 0.16);
  border: 1px solid rgba(235, 118, 66, 0.35);
  color: #fdba74;
}

.output-badge {
  background: rgba(34, 197, 94, 0.18);
  border: 1px solid rgba(74, 222, 128, 0.4);
  color: #86efac;
}

.card-desc {
  margin: 0;
  font-size: 0.86rem;
  line-height: 1.45;
  color: #94a3b8;
}

.requirement-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.requirement-badge {
  font-size: 0.76rem;
  font-weight: 600;
  padding: 3px 9px;
  border-radius: 6px;
}

.requirement-badge.met {
  background: rgba(22, 101, 52, 0.35);
  border: 1px solid rgba(74, 222, 128, 0.45);
  color: #86efac;
}

.requirement-badge.missing {
  background: rgba(146, 64, 14, 0.35);
  border: 1px solid rgba(251, 191, 36, 0.5);
  color: #fde68a;
}

.tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.tag-chip {
  font-size: 0.72rem;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(51, 65, 85, 0.65);
  color: #cbd5e1;
  border: 1px solid rgba(148, 163, 184, 0.18);
}

.tag-chip.effect-tag {
  background: rgba(20, 83, 45, 0.45);
  border-color: rgba(74, 222, 128, 0.45);
  color: #86efac;
}

.card-bottom {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding-top: 10px;
  border-top: 1px solid rgba(148, 163, 184, 0.14);
}

.resource-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.card-header-with-icon {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.card-icon-frame {
  flex-shrink: 0;
  width: 52px;
  height: 52px;
  border-radius: 10px;
  background: #000000;
  border: 1px solid rgba(148, 163, 184, 0.28);
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: inset 0 0 12px rgba(56, 189, 248, 0.08);
}

.card-icon-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.card-header-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.resource-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.pill-icon {
  width: 16px;
  height: 16px;
  border-radius: 3px;
  object-fit: cover;
  background: #000000;
  flex-shrink: 0;
}

.resource-pill {
  font-size: 0.78rem;
  font-weight: 600;
  padding: 4px 9px;
  border-radius: 6px;
  white-space: nowrap;
}

.resource-pill.met {
  background: rgba(22, 101, 52, 0.35);
  border: 1px solid rgba(74, 222, 128, 0.45);
  color: #86efac;
}

.resource-pill.short {
  background: rgba(127, 29, 29, 0.38);
  border: 1px solid rgba(248, 113, 113, 0.45);
  color: #fca5a5;
}

.resource-pill.no-cost {
  background: rgba(51, 65, 85, 0.5);
  border: 1px solid rgba(148, 163, 184, 0.25);
  color: #94a3b8;
  font-style: italic;
}

.action-button {
  min-height: 44px;
  padding: 8px 14px;
  border-radius: 8px;
  border: 1px solid transparent;
  font-size: 0.85rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.15s ease;
}

.place-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.foot-button {
  color: #c9eafe;
  border-color: #5b8296;
  background: #122c3c;
}
.foot-button:hover:not(:disabled) {
  background: #1e475e;
}
.place-button {
  background: linear-gradient(135deg, #ea580c, #f97316);
  color: #ffffff;
  border-color: rgba(253, 186, 116, 0.4);
}

.place-button:hover:not(:disabled) {
  background: linear-gradient(135deg, #f97316, #fb923c);
}

.craft-button {
  background: linear-gradient(135deg, #0284c7, #0ea5e9);
  color: #ffffff;
  border-color: rgba(125, 211, 252, 0.4);
}

.craft-button:hover:not(:disabled) {
  background: linear-gradient(135deg, #0ea5e9, #38bdf8);
}

.action-button:disabled {
  background: rgba(51, 65, 85, 0.6);
  border-color: rgba(148, 163, 184, 0.2);
  color: #64748b;
  cursor: not-allowed;
}

.empty-state {
  grid-column: 1 / -1;
  text-align: center;
  padding: 36px 16px;
  color: #94a3b8;
  font-style: italic;
}

/* Footer */
.hub-footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: center;
  gap: 8px;
  padding: 12px 24px;
  background: rgba(10, 14, 22, 0.9);
  border-top: 1px solid rgba(148, 163, 184, 0.16);
  font-size: 0.8rem;
  color: #94a3b8;
  letter-spacing: 0.02em;
}

.hub-footer .sep {
  color: #475569;
}
@media (max-width: 600px) {
  .build-menu-overlay {
    padding: 10px;
  }
  .build-menu-container {
    width: 100%;
    max-height: 94dvh;
  }
  .hub-header {
    padding: 12px 12px 0;
  }
  .hub-title-row {
    gap: 8px;
    margin-bottom: 10px;
  }
  .hub-header h2 {
    font-size: 1.1rem;
  }
  .hub-eyebrow,
  .close-button kbd {
    display: none;
  }
  .mode-tab {
    font-size: 0.8rem;
    padding: 10px;
  }
  .quest-in-hub {
    padding: 6px 12px;
  }
  .hub-toolbar {
    padding: 10px 12px;
    gap: 8px;
  }
  .category-pills {
    flex-wrap: nowrap;
    overflow-x: auto;
    padding-bottom: 4px;
  }
  .category-pill {
    flex-shrink: 0;
  }
  .toolbar-controls {
    gap: 8px;
  }
  .hub-content {
    padding: 12px;
  }
}

/* Compact screens use one vertical reading path; opening guidance never collapses the catalog. */
.build-menu-container,
.hub-title-group,
.hub-content {
  min-width: 0;
}
.hub-content {
  min-height: 0;
}
.hub-header,
.hub-toolbar,
.hub-footer {
  flex-shrink: 0;
}
.hub-title-group {
  overflow-wrap: anywhere;
}
.close-button {
  flex-shrink: 0;
  min-height: 44px;
}
.category-pill,
.mode-tab,
.search-input,
.affordable-toggle,
.batch-picker {
  min-height: 44px;
  box-sizing: border-box;
}
.affordable-toggle {
  min-width: 0;
  max-width: 100%;
}
.affordable-toggle input {
  flex-shrink: 0;
  width: 18px;
  height: 18px;
}
@media (max-width: 600px), (max-height: 850px) {
  .build-menu-overlay {
    padding: max(8px, env(safe-area-inset-top)) max(8px, env(safe-area-inset-right))
      max(8px, env(safe-area-inset-bottom)) max(8px, env(safe-area-inset-left));
    box-sizing: border-box;
  }
  .build-menu-container {
    display: block;
    max-height: calc(100dvh - 16px);
    overflow-y: auto;
    overscroll-behavior: contain;
    scroll-padding-top: 145px;
  }
  .hub-header {
    position: sticky;
    top: 0;
    z-index: 2;
    background: linear-gradient(90deg, rgba(235, 118, 66, 0.12), rgba(56, 189, 248, 0.08)), #121822;
  }
  .quest-in-hub {
    max-height: none;
    overflow: visible;
  }
  .quest-in-hub > summary {
    min-height: 44px;
    padding: 12px 0;
    box-sizing: border-box;
  }
  .hub-content {
    overflow: visible;
    flex: none;
  }
  .hub-footer {
    display: none;
  }
}

.card-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.hub-card,
.card-top,
.card-title-row,
.card-title,
.card-badges,
.search-wrapper {
  min-width: 0;
}
.card-title-row {
  flex-wrap: wrap;
}
.card-title,
.badge {
  overflow-wrap: anywhere;
}
.card-badges {
  max-width: 100%;
  justify-content: flex-start;
}
.badge {
  max-width: 100%;
  box-sizing: border-box;
  white-space: normal;
}
@media (max-width: 720px) {
  .card-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 600px) {
  .hub-title-row {
    flex-wrap: wrap;
  }
  .hub-title-group {
    flex-basis: 100%;
  }
  .mode-tab {
    flex-direction: column;
    gap: 3px;
    white-space: normal;
  }
  .category-pills {
    flex-wrap: wrap;
    overflow: visible;
    padding-bottom: 0;
  }
  .category-pill {
    max-width: 100%;
    white-space: normal;
  }
}

.hub-card:focus {
  outline: 2px solid #72c9eb;
  outline-offset: 3px;
}
.build-menu-overlay.creation-dock {
  box-sizing: border-box;
  z-index: 151;
  padding: max(6px, env(safe-area-inset-top)) max(6px, env(safe-area-inset-right))
    max(6px, env(safe-area-inset-bottom)) max(6px, env(safe-area-inset-left));
  justify-content: flex-end;
  backdrop-filter: none;
  background: linear-gradient(90deg, transparent 35%, #06111b66);
}
.creation-dock .build-menu-container {
  box-sizing: border-box;
  display: block;
  width: min(440px, 100%);
  height: 100%;
  max-height: calc(
    100dvh - max(6px, env(safe-area-inset-top)) - max(6px, env(safe-area-inset-bottom))
  );
  overflow-y: auto;
  overscroll-behavior: contain;
  background: #0c202c;
  border-color: #46687c;
  scrollbar-width: thin;
}
.creation-dock .hub-header {
  position: sticky;
  top: 0;
  z-index: 3;
  padding: 12px 12px 0;
  background: #0a1b27;
}
.creation-dock .hub-title-row {
  gap: 6px;
  align-items: center;
  margin-bottom: 10px;
}
.creation-dock .hub-title-group h2 {
  font: 600 15px system-ui;
  margin: 0;
}
.creation-dock .mode-tabs {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}
.creation-dock .mode-tab {
  padding: 6px 9px;
  font-size: 13px;
}
.creation-dock .card-grid {
  grid-template-columns: 1fr;
}
.creation-dock .hub-toolbar,
.creation-dock .toolbar-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.creation-dock .category-pills {
  flex-wrap: wrap;
}
.creation-dock .hub-toolbar,
.creation-dock .hub-content {
  padding: 14px;
}
.creation-dock .hub-content {
  overflow: visible;
}
.creation-dock .world-launch {
  margin: 0 0 0 auto;
  min-height: 44px;
}
.creation-dock .tab-count,
.creation-dock .hub-footer,
.creation-dock .close-button kbd {
  display: none;
}
@media (max-width: 440px) {
  .creation-dock .hub-title-group {
    position: static;
    clip-path: none;
  }
  .creation-dock .world-launch {
    margin: 0;
  }
}
.build-menu-overlay.site-recipe {
  z-index: 155;
  justify-content: flex-end;
  align-items: center;
  background: #03131e72;
  backdrop-filter: none;
  padding: 12px;
}
.site-recipe .build-menu-container {
  width: min(440px, 100%);
  height: auto;
  max-height: calc(100dvh - 32px);
  overflow-y: auto;
  overscroll-behavior: contain;
  color: #e5f6ff;
  border-color: #456677;
  background: #0b1e2a;
}
</style>

<style scoped>
.lesson-next {
  display:flex;
  align-items:center;
  justify-content:center;
  gap:8px;
  margin:6px 12px;
  padding:6px;
  min-height:44px;
  color:#bcf8ff;
  background:#124057;
  border:1px solid #5fcbe5;
  border-radius:8px;
  cursor:pointer;
}
.journey-group {
  grid-column: 1 / -1;
  margin: 8px 0 0;
  color: #ccecff;
  font-size: 15px;
}
.journey-note,
.journey-hint {
  font-size: 12px;
  color: #bdd4e0;
  line-height: 1.4;
  margin: 6px 12px;
}
.journey-hint {
  margin-inline: 0;
}
.kits-toggle {
  min-height: 44px;
  margin-inline: 12px;
}
</style>

<style scoped>
.creation-dock .card-header-with-icon {
  flex-wrap: wrap;
}
.creation-dock .card-header-copy {
  min-width: 0;
  flex: 1 1 180px;
}
.creation-dock .toolbar-controls {
  width: 100%;
  min-width: 0;
}
.creation-dock .search-wrapper {
  width: 100%;
  flex: 1 1 100%;
}
.creation-dock .hub-title-row {
  flex-wrap: wrap;
}
.creation-dock .close-button,
.creation-dock .category-pill,
.creation-dock .action-button,
.creation-dock .mode-tab {
  min-height: 44px;
}
.creation-dock .hub-eyebrow {
  display: none;
}
.creation-dock .hub-footer {
  display: none;
}
</style>
