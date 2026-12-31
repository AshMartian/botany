<template>
  <MenuCameraSurface
    v-if="isOpen && activeBlueprintId !== 'terr_a'"
    class="inspector-camera"
  />
  <aside
    v-if="isOpen && activeBlueprintId !== 'terr_a'"
    ref="buildingDrawer"
    class="building-drawer"
    :class="{ expanded: buildingSession?.expanded, collapsed: buildingSession?.collapsed }"
    aria-label="Building inspector"
    data-testid="machine-building-inspector"
  >
    <BuildingInspector
      v-if="inspectedSite"
      :site="inspectedSite"
      can-configure
      @configure="worldFromMachine"
      @close="closeMenu"
      @connect="connectBuilding"
      @rooms="worldFromMachine"
      @haul="worldFromMachine"
      @fit="worldFromMachine"
      @spatial="worldFromMachine"
      @console="openInspectedBuilding"
    >
    </BuildingInspector>
    <p v-if="inspectorNavigationError" class="missing-building" role="status">{{ inspectorNavigationError }}</p>
    <div v-else-if="!inspectedSite" class="missing-building" role="status">
      This building is no longer available.<button @click="closeMenu">Close inspector</button>
    </div>
  </aside>
  <div
    v-else-if="isOpen && activeDefinition"
    class="machine-menu-overlay"
    data-testid="machine-menu-overlay"
    :class="{ inspecting: machineStore.workshop }"
    @click.self="!machineStore.workshop && closeMenu()"
  >
    <div
      ref="dialogRef"
      class="machine-menu-container"
      :class="{ tabbed: hasTabs }"
      @keydown="trapDialogFocus"
      role="dialog"
      :aria-modal="!machineStore.workshop"
      aria-labelledby="machine-menu-title"
    >
      <!-- Header -->
      <header class="machine-header">
        <div class="machine-title-row">
          <div class="machine-title-with-icon">
            <div class="machine-header-icon">
              <img
                :src="
                  getBlueprintIcon(
                    activeDefinition.blueprintId === 'terr_a'
                      ? 'replicator_01'
                      : activeDefinition.blueprintId
                  )
                "
                :alt="activeDefinition.title"
                class="machine-header-icon-img"
              />
            </div>
            <div class="machine-title-group">
              <span class="machine-eyebrow">
                COLONY MACHINE INTERFACE &bull; {{ activeDefinition.category.toUpperCase() }}
              </span>
              <div class="console-heading">
                <h2 id="machine-menu-title">{{ activeDefinition.title }}</h2>
              </div>
            </div>
          </div>
          <div class="console-header-actions">
            <button
              type="button"
              class="close-button"
              aria-label="Close machine console"
              data-testid="machine-close-button"
              @click="closeMenu"
            >
              <WorldBuildIcon name="cancel" />
              <span>{{ activeBlueprintId === 'terr_a' ? 'Return to field' : 'Close' }}</span>
              <kbd>[Esc]</kbd>
            </button>
            <InfoTooltip
              v-if="activeBlueprintId !== 'terr_a'"
              label="Machine information"
              :text="activeDefinition.subtitle"
            />
          </div>
        </div>
      </header>
      <MachineTabs
        v-if="hasTabs && activeBuildingId"
        :key="activeBuildingId"
        :site-id="activeBuildingId"
        :blueprint="activeDefinition.blueprintId"
        v-model="mode"
        :queue="isReplicator ? queue : undefined"
      />
      <nav v-if="activeBlueprintId === 'terr_a'" class="terr-tabs" aria-label="Terr-A sections">
        <button @click="terra.openEquipment()">Equipment</button>
        <button :aria-pressed="!!machineStore.workshop" @click="terra.openWorkshop()">
          <WorldBuildIcon name="robot" /> Robot workshop
        </button>
        <button
          :aria-pressed="!machineStore.workshop && terra.tab === 'discoveries'"
          @click="terra.openDiscoveries()"
        >
          Discoveries
        </button>
        <button
          :aria-pressed="!machineStore.workshop && terra.tab !== 'discoveries'"
          @click="terra.openColony()"
        >
          <WorldBuildIcon name="structures" /> Colony
        </button>
      </nav>
      <div id="workshop-feedback"></div>

      <!-- Action / Craft Feedback Banner -->
      <div
        v-if="displayFeedback"
        class="feedback-banner"
        :class="displayFeedback.type"
        role="status"
        aria-live="polite"
        data-testid="machine-feedback-banner"
      >
        <span>{{ displayFeedback.message }}</span>
        <button
          type="button"
          class="feedback-dismiss"
          aria-label="Dismiss notification"
          @click="clearFeedback"
        >
          <WorldBuildIcon name="cancel" />
        </button>
      </div>

      <!-- Dynamic SDK Widgets -->
      <div class="console-workspace">
        <div ref="inventoryDock" class="inventory-dock" />
        <main
          v-if="machineStore.workshop"
          class="machine-content"
          @scroll.passive="terra.workshopScroll = $event.target.scrollTop"
        >
          <section class="ops" data-testid="colony-ops">
            <RobotWorkshop />
          </section>
        </main>
        <main
          v-else-if="activeBlueprintId === 'terr_a' && terra.tab === 'discoveries'"
          class="machine-content discoveries-content"
          @scroll.passive="terra.discoveriesScroll = $event.target.scrollTop"
        >
          <section class="discovery-layout">
            <aside class="discovery-preview">
              <EquipmentPreview /><button @click="terra.openEquipment()">Manage equipment</button>
            </aside>
            <OreSurveyPanel />
          </section>
        </main>
        <main
          v-else
          class="machine-content"
          :id="hasTabs ? 'machine-panel' : undefined"
          :role="hasTabs ? 'tabpanel' : undefined"
          :aria-labelledby="hasTabs ? 'machine-' + mode : undefined"
        >
          <ReplicatorQueue
            v-if="isReplicator && activeBuildingId && mode === 'queue'"
            :site-id="activeBuildingId"
            :queue="queue"
            @switch="mode = $event"
          />
          <MachineIdentity
            v-if="mode === 'manage' && activeBuildingId"
            :key="activeBuildingId"
            :site-id="activeBuildingId"
            :fallback="activeDefinition.title"
          />
          <div v-show="automation" class="operation-sections">
            <ServicePanel v-if="serviceFirst" />
            <OutpostBoard v-if="activeBlueprintId === 'terr_a'" />
            <ExcavationPanel
              v-if="activeBlueprintId === 'terr_a' || activeBlueprintId === 'terrain_pad_01'"
            />
            <OreSurveyPanel v-if="activeBlueprintId === 'terr_a'" />
            <BiologyPanel v-if="activeBuildingId" :key="activeBuildingId" :id="activeBuildingId" />
            <OutdoorStandPanel
              v-if="activeBuildingId && activeBlueprintId === SEEDER"
              :key="'field-' + activeBuildingId"
              :id="activeBuildingId"
              :powered="
                isActiveMachinePowered &&
                powerGridStats.efficiency >= 1 &&
                powerGridStats.totalGenerationKw > 0
              "
            />
            <TerrCDriveToggle v-if="activeBlueprintId === 'excavator_01' && activeBuildingId" :id="activeBuildingId" />
            <QuarryPanel
              v-if="mode === 'manage' && activeBlueprintId === 'excavator_01' && activeBuildingId"
              :id="activeBuildingId"
              :key="'quarry-' + activeBuildingId"
              @open="machineStore.openMachine($event, 'excavator_01')"
            />
            <ProductionPanel :shared-queue="isReplicator" />
            <ExcavatorWorkPanel v-if="activeBlueprintId === 'excavator_01'" />
          </div>
          <div v-if="automation || mode === 'manage'" class="machine-links">
            <button
              v-if="activeBuildingId"
              class="craft-button"
              type="button"
              data-testid="world-from-machine"
              @click="worldFromMachine"
            >
              <WorldBuildIcon name="manage" />
              Manage in 3D
            </button>
            <button
              v-if="canRoute"
              type="button"
              class="craft-button"
              data-testid="plan-from-machine"
              @click="planFromMachine"
            >
              <WorldBuildIcon name="plan" />
              Site Plan · Connect or edit {{ connected.length ? '(' + connected.length + ')' : '' }}
            </button>
          </div>
          <div v-show="automation" class="operation-sections">
            <UtilityPanel
              v-if="
                machineStore.activeBuildingId === 'terr_a' ||
                machineStore.activeBlueprintId === 'water_tank_01' ||
                machineStore.activeBlueprintId === 'water_extractor_01'
              "
            />
            <RecoveryPanel v-if="activeBuildingId === 'terr_a'" />
            <ColonyPanel />
            <TradePanel />
            <ServicePanel v-if="!serviceFirst" />

            <section v-if="circuit" class="sdk-panel irrigation" data-testid="irrigation">
              <div class="panel-header-row">
                <span class="panel-label">Irrigation · {{ circuit.status }}</span>
                <strong>{{ circuit.litresPerMinute.toFixed(2) }} L/min</strong>
              </div>
              <template v-if="activeBlueprintId === SEEDER">
                <button
                  v-if="inventory.loadout.hand?.id === 'nutrient_can' && litres < MATURE_LITRES"
                  class="craft-button"
                  :disabled="!isActiveMachinePowered || !inventory.getItemById('water') || feeding"
                  @click="feedMoss"
                >
                  <WorldBuildIcon name="leaf" />
                  {{
                    !isActiveMachinePowered
                      ? 'Power required'
                      : !inventory.getItemById('water')
                        ? 'Needs 1 water in inventory'
                        : 'Apply nutrients · 1 water'
                  }}
                </button>
                <progress aria-label="Moss growth" :value="litres" :max="MATURE_LITRES" />
                <span
                  >{{ Math.floor((litres / MATURE_LITRES) * 100) }}% grown ·
                  {{ litres.toFixed(2) }} / {{ MATURE_LITRES }} L delivered</span
                >
              </template>
              <span v-else-if="activeBlueprintId === TANK"
                >{{ (colony.data.stored[activeBuildingId || ''] || 0).toFixed(2) }} /
                {{
                  tankCapacity(buildingStore.placedBuildings.find((b) => b.id === activeBuildingId))
                }}
                L stored</span
              >
              <span v-else-if="ice"
                >{{ ice.left.toFixed(2) }} / {{ ice.capacity }} L in lens {{ ice.key }} ·
                {{ circuit.clients }} consumers</span
              >
              <span v-else>{{ circuit.clients }} consumers on network</span>
              <div v-if="dedicatedInlet" class="console-heading">
                <span>Dedicated pipe</span
                ><InfoTooltip
                  label="Dedicated pipe information"
                  text="Edit or pause the dedicated pipe in Site Plan to restore automatic routing."
                />
              </div>
              <IconSelect
                v-else-if="
                  activeBuildingId && (activeBlueprintId === SEEDER || activeBlueprintId === FARM)
                "
                v-model="selectedInlet"
                label="Water inlet"
                :options="inletOptions"
                :busy="inletBusy"
              />
        <p v-if="inletError" role="alert">{{ inletError }}</p>
              <InfoTooltip
                label="Irrigation information"
                :text="`Each span reaches ${HOSE_RANGE} m. Place junctions to extend a line or switch them off to isolate it.`"
              />
            </section>
          </div>
          <template v-for="(widget, index) in visibleWidgets" :key="`${widget.type}-${index}`">
            <!-- Widget: Status Banner -->
            <section
              v-if="widget.type === 'status-banner'"
              class="sdk-panel status-banner-panel"
              data-testid="widget-status-banner"
            >
              <div class="status-info">
                <span class="panel-label">{{ widget.title || 'Machine Status' }}</span>
                <div class="status-meta-row">
                  <span
                    class="status-badge"
                    :class="machineStatusVariant"
                    data-testid="machine-status-badge"
                  >
                    <span class="status-dot" />
                    {{ machineStatusLabel }}
                  </span>
                  <span v-if="activeBuildingId" class="instance-chip">
                    {{ colony.data.names[activeBuildingId] || activeBuildingId }}
                  </span>
                </div>
              </div>
              <button
                type="button"
                class="power-toggle-button"
                :class="{ enabled: isActiveMachineEnabled }"
                data-testid="status-power-toggle"
                :disabled="!!busyActionId"
                @click="handleAction('toggle-power')"
              >
                <WorldBuildIcon name="power" />
                {{ isActiveMachineEnabled ? 'Power Off' : 'Power On' }}
              </button>
            </section>

            <!-- Widget: Power Grid Panel -->
            <details
              v-else-if="widget.type === 'power-grid-panel'"
              :open="mode !== 'manage'"
              class="sdk-panel power-grid-panel"
              data-testid="widget-power-grid-panel"
            >
              <summary class="panel-header-row">
                <span class="panel-label">Colony Power Grid</span>
                <div class="power-pills-group">
                  <span class="machine-power-pill" :class="machinePowerPillClass">
                    {{ machinePowerSummary }}
                  </span>
                  <span
                    v-if="machineInternalPowerKw > 0"
                    class="machine-power-pill aux-rtg"
                    data-testid="machine-aux-rtg-pill"
                  >
                    Built-in {{ machineInternalPowerKw }} kW Aux RTG
                  </span>
                </div>
              </summary>
              <div class="power-metrics-grid">
                <div class="power-metric">
                  <span class="metric-label">Generation</span>
                  <span class="metric-value positive" data-testid="grid-total-generation">
                    {{ +machineStore.powerDispatch.generatedKw.toFixed(2) }} kW
                  </span>
                  <span class="metric-sub">{{ powerGridStats.generatorCount }} active gen</span>
                </div>

                <div class="power-metric">
                  <span class="metric-label">Demand</span>
                  <span class="metric-value demand" data-testid="grid-total-demand">
                    {{ +machineStore.powerDispatch.demandKw.toFixed(2) }} kW
                  </span>
                  <span class="metric-sub">{{ powerGridStats.consumerCount }} active load</span>
                </div>

                <div class="power-metric">
                  <span class="metric-label">Net Grid</span>
                  <span
                    class="metric-value"
                    :class="powerGridStats.netPowerKw >= 0 ? 'positive' : 'negative'"
                    data-testid="grid-net-power"
                  >
                    {{ formattedNetPower }}
                  </span>
                  <span class="metric-sub">
                    {{ powerGridStats.netPowerKw >= 0 ? 'Surplus' : 'Deficit' }}
                  </span>
                </div>

                <div class="power-metric">
                  <span class="metric-label">Efficiency</span>
                  <span class="metric-value" :class="efficiencyClass" data-testid="grid-efficiency">
                    {{ efficiencyPercent }}%
                  </span>
                  <span class="metric-sub">{{ efficiencyLabel }}</span>
                </div>
              </div>

              <div class="power-bar-wrapper">
                <div class="power-bar-labels">
                  <span>Grid Supply vs Demand</span>
                  <span
                    >{{ +machineStore.powerDispatch.generatedKw.toFixed(2) }} /
                    {{ +machineStore.powerDispatch.demandKw.toFixed(2) }} kW</span
                  >
                </div>
                <div
                  class="power-bar-track"
                  role="progressbar"
                  aria-label="Colony grid efficiency"
                  :aria-valuenow="efficiencyPercent"
                  aria-valuemin="0"
                  aria-valuemax="100"
                >
                  <div
                    class="power-bar-fill"
                    :class="efficiencyClass"
                    :style="{ width: `${efficiencyPercent}%` }"
                  />
                </div>
              </div>
            </details>

            <!-- Widget: Crafting Station -->
            <section
              v-else-if="widget.type === 'crafting-station'"
              class="sdk-panel crafting-station-panel"
              data-testid="widget-crafting-station"
            >
              <div class="panel-header-row">
                <span class="panel-label">Fabrication &amp; Refining</span>
                <span class="station-power-chip" :class="stationPowerChipClass">
                  {{ stationPowerChipLabel }}
                </span>
              </div>

              <div v-if="!isActiveMachinePowered" class="station-warning">
                {{
                  isActiveMachineEnabled
                    ? 'Connect power to craft now.'
                    : 'Standby · power on in Manage.'
                }}
              </div>

              <div
                v-else-if="activePowerMode === 'auxiliary'"
                class="station-aux-banner"
                data-testid="station-aux-banner"
              >
                Internal power · {{ machineInternalPowerKw }} kW
              </div>

              <div class="craft-sources">
                <span
                  ><WorldBuildIcon name="pack" />Craft from pack{{
                    materials.useStorage ? ' + storage within ' + STORAGE_ACCESS_RADIUS + ' m' : ''
                  }}</span
                >
                <span><WorldBuildIcon name="cargo" />Queued jobs use the buffer</span>
              </div>
              <QuantityControl
                v-if="mode === 'bulk'"
                v-model="bulkCount"
                label="Bulk cycles"
                :min="1"
                :max="100"
                :increments="[5, 10, 100]"
                class="bulk-count"
              />
              <div class="recipe-grid">
                <article
                  v-for="recipe in getStationRecipes(widget)"
                  :key="recipe.id"
                  class="recipe-card"
                  :class="{
                    unaffordable:
                      !isActiveMachinePowered ||
                      !buildingStore.canCraftRecipe(recipe.id, cycles).ok,
                  }"
                  :data-testid="`machine-recipe-${recipe.id}`"
                >
                  <div class="recipe-top">
                    <div class="recipe-header-with-icon">
                      <div class="recipe-icon-frame">
                        <ResourceItemIcon
                          :item="recipe.outputItemId"
                          decorative
                          class="recipe-icon-img"
                        />
                      </div>
                      <div class="recipe-header-copy">
                        <div class="recipe-title-row">
                          <h4>{{ recipe.name }}</h4>
                          <span class="output-badge">
                            +{{ recipe.outputQuantity * cycles }}
                            {{ formatOutputLabel(recipe.outputItemId) }}
                          </span>
                        </div>
                        <InfoTooltip
                          v-if="recipe.description"
                          :label="recipe.name + ' information'"
                          :text="recipe.description"
                        />
                      </div>
                    </div>
                  </div>

                  <div class="recipe-bottom">
                    <div class="resource-pills">
                      <span
                        v-for="(required, resource) in recipe.inputs"
                        :key="resource"
                        class="resource-pill"
                        :class="getResourceStatusClass(String(resource), required * cycles)"
                      >
                        <ResourceItemIcon :item="String(resource)" decorative class="pill-icon" />
                        <span>
                          {{ resource }}: {{ materials.count(String(resource)) }}/{{
                            required * cycles
                          }}
                        </span>
                      </span>
                    </div>

                    <div class="craft-actions">
                      <button
                        type="button"
                        class="craft-button"
                        :disabled="
                          !isActiveMachinePowered ||
                          !buildingStore.canCraftRecipe(recipe.id, cycles).ok ||
                          craftingRecipeId !== null
                        "
                        :title="
                          !isActiveMachinePowered
                            ? 'Machine requires power to craft.'
                            : buildingStore.canCraftRecipe(recipe.id, cycles).reason ||
                              `Craft ${recipe.name}`
                        "
                        :data-testid="`machine-craft-button-${recipe.id}`"
                        @click="handleCraft(recipe.id)"
                      >
                        <WorldBuildIcon name="build" />
                        {{
                          craftingRecipeId === recipe.id
                            ? 'Working…'
                            : mode === 'bulk'
                              ? 'Craft ×' + cycles
                              : 'Craft'
                        }}
                      </button>

                      <button
                        type="button"
                        v-if="mode !== 'bulk'"
                        class="craft-batch-button"
                        :class="{ boosted: isActiveMachineGridBoosted }"
                        :disabled="
                          !isActiveMachinePowered ||
                          !buildingStore.canCraftRecipe(recipe.id, cycles).ok ||
                          craftingRecipeId !== null
                        "
                        :title="getBatchCraftTooltip(recipe)"
                        :data-testid="`machine-craft-batch-${recipe.id}`"
                        @click="handleBatchCraft(recipe, 5)"
                      >
                        <WorldBuildIcon name="assembler" />
                        ×5
                      </button>
                      <button
                        v-if="isReplicator"
                        type="button"
                        class="craft-batch-button"
                        :aria-label="'Queue ' + recipe.name + ' ×' + cycles"
                        :disabled="
                          !production.ready ||
                          !!craftingRecipeId ||
                          !cycles ||
                          (recipe.level ?? 1) > colony.level ||
                          queueFull
                        "
                        title="Add timed batches to the machine buffer queue"
                        @click="enqueue(recipe)"
                      >
                        <WorldBuildIcon name="add" />
                        {{ queueFull ? 'Full' : mode === 'bulk' ? 'Queue ×' + cycles : 'Queue' }}
                      </button>
                    </div>
                  </div>
                </article>

                <div v-if="getStationRecipes(widget).length === 0" class="empty-recipes">
                  No recipes configured for this fabrication unit.
                </div>
              </div>
            </section>

            <!-- Widget: Action Buttons -->
            <section
              v-else-if="widget.type === 'action-buttons'"
              class="sdk-panel action-buttons-panel"
              data-testid="widget-action-buttons"
            >
              <div class="panel-header-row">
                <span class="panel-label">{{
                  mode === 'manage' ? 'Dismantling' : 'Unit controls'
                }}</span>
              </div>

              <div class="actions-list">
                <template v-for="action in widget.actions" :key="action.id">
                  <RecoveryActions
                    v-if="action.id === 'dismantle' && activeBuildingId"
                    :building-id="activeBuildingId"
                  />
                  <div v-else class="action-row">
                    <div class="action-copy">
                      <span class="action-name">{{ getActionLabel(action.id, action.label) }}</span>
                      <InfoTooltip
                        v-if="action.description"
                        :label="getActionLabel(action.id, action.label) + ' information'"
                        :text="action.description"
                      />
                    </div>
                    <button
                      type="button"
                      class="sdk-action-button"
                      :class="action.variant || 'secondary'"
                      :disabled="busyActionId === action.id"
                      :data-testid="`machine-action-${action.id}`"
                      @click="handleAction(action.id)"
                    >
                      <WorldBuildIcon :name="action.id === 'toggle-power' ? 'power' : 'build'" />
                      {{
                        busyActionId === action.id
                          ? 'Working...'
                          : getActionLabel(action.id, action.label)
                      }}
                    </button>
                  </div>
                </template>
              </div>
            </section>

            <!-- Widget: Automation Ports -->
            <details
              v-else-if="widget.type === 'automation-ports'"
              :open="mode !== 'manage'"
              class="sdk-panel automation-ports-panel"
              data-testid="widget-automation-ports"
            >
              <summary class="panel-header-row">
                <span class="panel-label">Automation I/O Ports</span>
                <span class="ports-count-chip">
                  {{ activeDefinition.ports.length }}
                  {{ activeDefinition.ports.length === 1 ? 'Port' : 'Ports' }}
                </span>
              </summary>

              <div class="ports-grid">
                <div
                  v-for="port in activeDefinition.ports"
                  :key="port.id"
                  class="port-card"
                  :data-testid="`machine-port-${port.id}`"
                >
                  <div class="port-top">
                    <span class="port-type-badge" :class="`port-${port.type}`">
                      {{ port.type.toUpperCase() }}
                    </span>
                    <span class="port-direction-badge" :class="`dir-${port.direction}`">
                      {{ formatPortDirection(port.direction) }}
                    </span>
                  </div>
                  <div class="port-label">{{ port.label }}</div>
                  <div class="port-meta">
                    <code class="port-id">{{ port.id }}</code>
                    <span v-if="port.maxRate" class="port-rate">{{ port.maxRate }}</span>
                  </div>
                </div>
              </div>

              <InfoTooltip
                label="Automation ports information"
                text="Use Site Plan to draw wires, pipes and conveyors. Automatic water hoses reach 18 m. Configure buffers and Terr-D routes in the production panel."
              />
            </details>
          </template>
          <RecoveryPanel v-if="mode === 'manage'" />
        </main>
      </div>
      <!-- Footer -->
      <footer v-if="!machineStore.workshop && !hasTabs" class="machine-footer">
        <span>[F] Inspect Machine</span>
        <span class="sep">&bull;</span>
        <span>[Esc] Close Console</span>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { tankCapacity } from '@/models/building/StructureUpgrades';
import { provideInventoryDock } from './inventoryDock';
import { describeQueue } from './replicatorQueue';
import ReplicatorQueue from './ReplicatorQueue.vue';
import MachineTabs from './MachineTabs.vue';
import MachineIdentity from './MachineIdentity.vue';
import { consoleWidgets, type ConsoleMode } from './machineSections';
import QuantityControl from './QuantityControl.vue';
import InfoTooltip from './InfoTooltip.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import BiologyPanel from './BiologyPanel.vue';
import OutdoorStandPanel from './OutdoorStandPanel.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import IconSelect, { type IconSelectOption } from './IconSelect.vue';
import BuildingInspector from './BuildingInspector.vue';
import { useBuildingInspectorStore } from '@/stores/buildingInspectorStore';
import type { LineKind } from '@/models/building/SitePlan';
import { kinds, port } from '@/models/building/SitePlan';
import { useSitePlanStore } from '@/stores/sitePlanStore';
import UtilityPanel from './UtilityPanel.vue';
import RobotWorkshop from './RobotWorkshop.vue';
import EquipmentPreview from './EquipmentPreview.vue';
import { useTerraUiStore } from '@/stores/terraUiStore';
import { acceptsShortcut, gameplayCode } from '@/models/playerSelf/GameplayKeyboard';
import ExcavationPanel from './ExcavationPanel.vue';
import OreSurveyPanel from './OreSurveyPanel.vue';
import { machineSectionTarget, finishMachineSection } from './hubNavigation';
import RecoveryActions from './RecoveryActions.vue';
import OutpostBoard from './OutpostBoard.vue';
import TerrCDriveToggle from './TerrCDriveToggle.vue';

import QuarryPanel from './QuarryPanel.vue';
import ExcavatorWorkPanel from './ExcavatorWorkPanel.vue';
import TradePanel from './TradePanel.vue';
import ServicePanel from './ServicePanel.vue';
import RecoveryPanel from './RecoveryPanel.vue';
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import MenuCameraSurface from './MenuCameraSurface.vue';
import { useDialogFocus } from './useDialogFocus';
import { storeToRefs } from 'pinia';
import { lightingReading } from '@/stores/growLights';
import { lampKw } from '@/models/machines/GrowLights';
import { MachinePowerMode, useMachineStore } from '@/stores/machineStore';
import { STORAGE_ACCESS_RADIUS } from '@/models/machines/MaterialAccess';
import { useMaterialStore } from '@/stores/materialStore';
import { MAX_UPCOMING_ORDERS } from '@/models/machines/FactoryBays';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import {
  MachinePortDirection,
  MachineWidgetSpec,
  getMachineDemandKw,
  getMachineGenerationKw,
  getMachineInternalPowerKw,
  getMachineRelayRadius,
} from '@/models/machines/MachineSDK';
import {
  CraftableItemId,
  ICraftingRecipe,
  createCraftedItem,
} from '@/models/building/CraftingRecipe';
import { getBlueprintIcon } from '@/models/inventory/ItemIconRegistry';

import ColonyPanel from './ColonyPanel.vue';
import ProductionPanel from './ProductionPanel.vue';
import { useColonyStore } from '@/stores/colonyStore';
import {
  EXTRACTOR,
  FARM,
  PIPE,
  siteSeparation,
  TANK,
  surveyIntakeCells,
  SEEDER,
  MATURE_LITRES,
  HOSE_RANGE,
} from '@/models/machines/Irrigation';

import { useInventoryStore } from '@/stores/inventoryStore';
import { activeOreFrame } from '@/models/terrain/OreCoordinates';
const inventory = useInventoryStore();
const feeding = ref(false);
async function feedMoss() {
  if (!activeBuildingId.value || feeding.value) return;
  feeding.value = true;
  try {
    const ok = await machineStore.feedMoss(activeBuildingId.value);
    localFeedback.value = {
      type: ok ? 'success' : 'error',
      message: ok
        ? 'Nutrients delivered.'
        : 'Could not feed this bed. Check water, power and storage.',
    };
  } finally {
    feeding.value = false;
  }
}
const machineStore = useMachineStore();
const terra = useTerraUiStore();
const materials = useMaterialStore();
const buildingStore = useBuildingStore();
const {
  isOpen,
  activeBuildingId,
  activeBlueprintId,
  activeDefinition,
  powerGridStats,
  lastActionMessage,
} = storeToRefs(machineStore);
const inspector = useBuildingInspectorStore();
const inspectedSite = computed(() =>
  buildingStore.placedBuildings.find((s) => s.id === activeBuildingId.value)
);
const buildingSession = computed(() =>
  inspectedSite.value ? inspector.session(inspectedSite.value.id) : null
);
const buildingDrawer = ref<HTMLElement | null>(null);
const inspectorNavigationError = ref('');
function openInspectedBuilding(id?: string) {
  const target = buildingStore.placedBuildings.find((site) => site.id === id);
  if (!target) {
    inspectorNavigationError.value = 'That building is no longer available.';
    return;
  }
  inspectorNavigationError.value = '';
  machineStore.openMachine(target.id, target.blueprintId);
}
useDialogFocus(
  computed(() => isOpen.value && activeBlueprintId.value !== 'terr_a'),
  buildingDrawer
);
watch([isOpen, activeBuildingId], ([open, id]) => {
  if (open && id && activeBlueprintId.value !== 'terr_a') inspector.activate(id);
});
function connectBuilding(kind: LineKind, source: boolean, item?: string) {
  const site = inspectedSite.value;
  if (
    !site ||
    buildingStore.isPlacing ||
    buildingStore.isPlacementPending ||
    buildingStore.worldBuild
  )
    return;
  inspector.rememberConnectionSource(site.id);
  machineStore.closeMachine();
  buildingStore.enterWorldBuild(site.id, {
    kind,
    from: source ? site.id : '',
    to: source ? '' : site.id,
    item: item ?? 'regolith',
    auto: kind === 'belt' ? !item : undefined,
    bends: [],
    reserve: 0,
    fast: false,
  });
}

const colony = useColonyStore();
const production = useProductionStore();
const isReplicator = computed(() => activeBlueprintId.value === 'replicator_01');
const hasTabs = computed(() => !!activeBuildingId.value && activeBlueprintId.value !== 'terr_a');
const mode = ref<ConsoleMode>('automation');
const confirmingRemoval = ref(false);
const queue = computed(() => {
  const id = activeBuildingId.value ?? '';
  return describeQueue(
    production.data.units[id],
    machineStore.isMachineEnabled(id),
    machineStore.powerDispatch?.siteEfficiency?.get(id) ?? 1,
    colony.level
  );
});
const bulkCount = ref(5);
const cycles = computed(() =>
  mode.value !== 'bulk'
    ? 1
    : Number.isInteger(bulkCount.value) && bulkCount.value >= 1 && bulkCount.value <= 100
      ? bulkCount.value
      : 0
);
const automation = computed(() => mode.value === 'automation');
const inventoryDock = provideInventoryDock(
  () => hasTabs.value && automation.value && !machineStore.workshop
);
const visibleWidgets = computed(() =>
  consoleWidgets(activeDefinition.value?.widgets ?? [], mode.value, activeBlueprintId.value ?? '')
);
const queueFull = computed(
  () =>
    (production.data.units[activeBuildingId.value ?? '']?.upcoming?.length ?? 0) >=
    MAX_UPCOMING_ORDERS
);
watch(activeBuildingId, () => {
  confirmingRemoval.value = false;
  mode.value = 'automation';
  bulkCount.value = 5;
  localFeedback.value = null;
});
watch(
  mode,
  () => {
    confirmingRemoval.value = false;
    localFeedback.value = null;
    const content = dialogRef.value?.querySelector<HTMLElement>('.machine-content');
    if (content) content.scrollTop = 0;
  },
  { flush: 'post' }
);
const inlets = computed(() => {
  const current = buildingStore.placedBuildings.find((s) => s.id === activeBuildingId.value);
  if (!current) return [];
  return buildingStore.placedBuildings
    .filter(
      (s) =>
        [PIPE, TANK, EXTRACTOR].includes(s.blueprintId) &&
        siteSeparation(s, current, colony.waterContext()) <= HOSE_RANGE
    )
    .map((s) => ({
      id: s.id,
      name:
        (colony.data.names[s.id] || 'Unit') +
        ' · ' +
        (buildingStore.availableBlueprints.find((b) => b.id === s.blueprintId)?.name || 'Pipe') +
        ' · ' +
        siteSeparation(s, current, colony.waterContext()).toFixed(1) +
        ' m',
    }));
});
import { useWaterInlet } from './useWaterInlet';
const {selected:selectedInlet, busy:inletBusy,error:inletError} = useWaterInlet(()=>activeBuildingId.value);
const inletOptions = computed<IconSelectOption[]>(() => [
  { value: '', label: 'Automatic · nearest enabled', icon: 'pipe' },
  ...(selectedInlet.value && !inlets.value.some((source) => source.id === selectedInlet.value)
    ? [
        {
          value: String(selectedInlet.value),
          label: 'Saved inlet unavailable',
          description: 'Choose another source or Automatic routing',
          icon: 'warning' as const,
          disabled: true,
        },
      ]
    : []),
  ...inlets.value.map((source) => ({ value: source.id, label: source.name, item: 'water' })),
]);
const ice = computed(() => {
  const site = buildingStore.placedBuildings.find((b) => b.id === activeBuildingId.value);
  return site?.blueprintId === EXTRACTOR
    ? surveyIntakeCells(site, colony.data.spent, colony.waterContext()).find(
        (cell) => production.data.surveyEquipment?.waterSignals[activeOreFrame() + '/' + cell.key]
      )
    : null;
});
const plan = useSitePlanStore();
const canRoute = computed(() =>
  kinds.some(
    (k) =>
      port(k, activeBlueprintId.value ?? '', true) || port(k, activeBlueprintId.value ?? '', false)
  )
);
const connected = computed(() =>
  plan.lines.filter((l) => l.from === activeBuildingId.value || l.to === activeBuildingId.value)
);
const dedicatedInlet = computed(
  () =>
    [SEEDER, FARM].includes(activeBlueprintId.value ?? '') &&
    connected.value.some((l) => l.kind === 'pipe' && !l.paused && l.to === activeBuildingId.value)
);
function worldFromMachine() {
  const id = activeBuildingId.value;
  machineStore.closeMachine();
  buildingStore.enterWorldBuild(id && id !== 'terr_a' ? id : '');
}
function planFromMachine() {
  const id = activeBuildingId.value;
  if (!id) return;
  machineStore.closeMachine();
  plan.open(id);
}
const circuit = computed(() => machineStore.irrigation.get(activeBuildingId.value ?? ''));
const litres = computed(
  () =>
    buildingStore.placedBuildings.find((b) => b.id === activeBuildingId.value)?.irrigatedLitres ?? 0
);

const craftingRecipeId = ref<string | null>(null);
const urgentService = computed(() => {
  const unit = useProductionStore().data.units[activeBuildingId.value ?? ''];
  return (
    (unit?.condition ?? 100) < 25 ||
    (activeBlueprintId.value === 'hauler_01' && (!!unit?.service || (unit?.energyWh ?? 200) <= 50))
  );
});

const dialogRef = ref<HTMLElement | null>(null);
// Do not move a live form when a maintenance threshold changes mid-visit.
const serviceFirst = ref(urgentService.value);
const trapDialogFocus = useDialogFocus(
  computed(() => isOpen.value && activeBlueprintId.value === 'terr_a' && !machineStore.workshop),
  dialogRef
);

watch(
  [isOpen, activeBuildingId, machineSectionTarget, () => !!machineStore.workshop, () => terra.tab],
  async ([open, id, requested, editing, section], [wasOpen, oldId, , wasEditing, oldSection]) => {
    if (activeBlueprintId.value !== 'terr_a') return;
    const taskRequest = requested?.buildingId === id ? requested : null;
    if (
      !open ||
      (wasOpen && id === oldId && editing === wasEditing && section === oldSection && !taskRequest)
    )
      return;
    if (taskRequest && hasTabs.value) {
      mode.value =
        isReplicator.value && taskRequest.section === 'widget-crafting-station'
          ? 'craft'
          : ['widget-status-banner', 'machine-action-dismantle', 'recovery-panel'].includes(
                taskRequest.section
              )
            ? 'manage'
            : 'automation';
    }
    if (!wasOpen || id !== oldId) serviceFirst.value = urgentService.value;
    await nextTick();
    if (!isOpen.value || activeBuildingId.value !== id) return;
    const content = dialogRef.value?.querySelector<HTMLElement>('.machine-content');
    if (taskRequest && content) {
      const section = [...content.querySelectorAll<HTMLElement>('[data-testid]')].find(
        (element) => element.dataset.testid === taskRequest.section
      );
      if (section) {
        const heading = section.querySelector<HTMLElement>('h3,h2') ?? section;
        section.scrollIntoView({ block: 'start' });
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
        finishMachineSection(taskRequest);
        return;
      }
    }
    if (content)
      content.scrollTop = editing
        ? terra.workshopScroll
        : activeBlueprintId.value === 'terr_a' && terra.tab === 'discoveries'
          ? terra.discoveriesScroll
          : 0;
    if (wasOpen) {
      const task =
        content?.querySelector<HTMLElement>(':scope > [data-testid] h3') ??
        dialogRef.value?.querySelector<HTMLElement>('.close-button');
      if (task) {
        task.tabIndex = -1;
        task.focus({ preventScroll: true });
      }
    }
  },
  { flush: 'post' }
);

const busyActionId = ref<string | null>(null);
let actionRevision = 0;
watch(
  activeBuildingId,
  () => {
    actionRevision++;
    busyActionId.value = null;
  },
  { flush: 'sync' }
);
const localFeedback = ref<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

const isActiveMachineEnabled = computed(() => {
  if (!activeBuildingId.value) return false;
  return machineStore.isMachineEnabled(activeBuildingId.value);
});

const activePowerMode = computed<MachinePowerMode>(() => {
  if (!activeBuildingId.value) return 'unpowered';
  return machineStore.getMachinePowerMode(
    activeBuildingId.value,
    activeBlueprintId.value ?? undefined
  );
});

const isActiveMachinePowered = computed(() => {
  if (!activeBuildingId.value) return false;
  return machineStore.isMachinePowered(
    activeBuildingId.value,
    activeBlueprintId.value ?? undefined
  );
});

const isActiveMachineGridBoosted = computed(() => {
  if (!activeBuildingId.value) return false;
  return machineStore.isMachineGridBoosted(
    activeBuildingId.value,
    activeBlueprintId.value ?? undefined
  );
});

const machineStatusLabels: Record<MachinePowerMode, string> = {
  standby: 'STANDBY',
  unpowered: 'NO POWER',
  auxiliary: 'AUX POWER',
  battery: 'BATTERY',
  grid: 'ONLINE',
};
const machineStatusLabel = computed(() => machineStatusLabels[activePowerMode.value]);
const machineStatusVariant = computed(() =>
  activePowerMode.value === 'grid' ? 'online' : activePowerMode.value
);

const machineGenerationKw = computed(() =>
  activeDefinition.value ? getMachineGenerationKw(activeDefinition.value) : 0
);

const factoryMeter = computed(() => {
  if (activeBlueprintId.value !== 'industrial_factory_01') return;
  const id = activeBuildingId.value;
  if (!id || !buildingStore.placedBuildings.some((b) => b.id === id && b.factoryLayout === 1))
    return;
  return useProductionStore().data.units[id]?.meter ?? { demandKw: 0, drawKw: 0 };
});

const machineDemandKw = computed(
  () =>
    factoryMeter.value?.demandKw ??
    (activeDefinition.value ? getMachineDemandKw(activeDefinition.value) : 0)
);

const machineInternalPowerKw = computed(() =>
  activeDefinition.value ? getMachineInternalPowerKw(activeDefinition.value) : 0
);

const machineRelayRadius = computed(() =>
  activeDefinition.value ? getMachineRelayRadius(activeDefinition.value) : 0
);

const stationPowerChipClass = computed(() => {
  if (activePowerMode.value === 'grid') return 'powered';
  if (activePowerMode.value === 'auxiliary') return 'auxiliary';
  return 'unpowered';
});

const stationPowerChipLabel = computed(() => {
  if (activePowerMode.value === 'grid') return 'Power Nominal';
  if (activePowerMode.value === 'auxiliary') return `Aux RTG (${machineInternalPowerKw.value} kW)`;
  return 'Power Required';
});

const machinePowerSummary = computed(() => {
  const meter = factoryMeter.value;
  if (meter) return `${meter.drawKw.toFixed(1)} / ${meter.demandKw.toFixed(1)} kW drawn`;
  if (activeBlueprintId.value === 'hauler_01')
    return '200 Wh battery · 2 kW traction · Service Depot charging';
  if (machineGenerationKw.value > 0) {
    const kw = machineStore.powerDispatch.generationKw.get(activeBuildingId.value ?? '') ?? 0;
    return `Generating ${+kw.toFixed(2)} / ${machineGenerationKw.value} kW`;
  }
  if (activeBuildingId.value && lampKw(activeBlueprintId.value ?? '')) {
    const lights = lightingReading(activeBuildingId.value, activeBlueprintId.value ?? undefined);
    return lights.label + ' · ' + lights.power + ' supplied';
  }
  if (machineDemandKw.value > 0) {
    return `Draws ${machineDemandKw.value} kW`;
  }
  if (machineRelayRadius.value > 0) {
    return `Relay Radius ${machineRelayRadius.value} m`;
  }
  return 'Passive (0 kW)';
});

const machinePowerPillClass = computed(() => {
  if (machineGenerationKw.value > 0) return 'generator';
  if (machineDemandKw.value > 0) return 'consumer';
  if (machineRelayRadius.value > 0) return 'relay';
  return 'passive';
});

const efficiencyPercent = computed(() => Math.round(powerGridStats.value.efficiency * 100));

const efficiencyClass = computed(() => {
  if (efficiencyPercent.value >= 100) return 'positive';
  if (efficiencyPercent.value >= 50) return 'warning';
  return 'negative';
});

const efficiencyLabel = computed(() => {
  if (powerGridStats.value.totalDemandKw === 0) return 'Idle Grid';
  if (efficiencyPercent.value >= 100) return 'Optimal';
  if (efficiencyPercent.value > 0) return 'Brownout';
  return 'Offline';
});

const formattedNetPower = computed(() => {
  const net = powerGridStats.value.netPowerKw;
  return `${net >= 0 ? '+' : ''}${+net.toFixed(2)} kW`;
});

const displayFeedback = computed(() => {
  if (localFeedback.value) {
    return localFeedback.value;
  }
  if (lastActionMessage.value) {
    return { type: 'info' as const, message: lastActionMessage.value };
  }
  return null;
});

const clearFeedback = () => {
  localFeedback.value = null;
  machineStore.lastActionMessage = null;
};

const getStationRecipes = (
  widget: Extract<MachineWidgetSpec, { type: 'crafting-station' }>
): ICraftingRecipe[] => {
  const recipes = buildingStore.availableRecipes;
  if (!widget.filterByBuildingId) {
    return recipes;
  }

  return recipes.filter((recipe) => {
    if (recipe.requiresBuildingId === widget.filterByBuildingId) {
      return true;
    }
    if (widget.allowBasicRefining && !recipe.requiresBuildingId) {
      return true;
    }
    return false;
  });
};

const formatOutputLabel = (outputItemId: string): string => {
  if (!outputItemId) return '';
  try {
    return createCraftedItem(outputItemId as CraftableItemId, 1).name;
  } catch {
    return outputItemId
      .split(/[_-]+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ');
  }
};

const formatPortDirection = (direction: MachinePortDirection): string => {
  switch (direction) {
    case 'in':
      return 'IN ←';
    case 'out':
      return 'OUT →';
    case 'bidirectional':
      return 'BI ↔';
  }
};

const getResourceStatusClass = (resourceName: string, requiredAmount: number): string => {
  const have = materials.count(resourceName);
  return have >= requiredAmount ? 'met' : 'short';
};

const getActionLabel = (actionId: string, defaultLabel: string): string => {
  if (actionId === 'toggle-power') {
    return isActiveMachineEnabled.value ? 'Power Off' : 'Power On';
  }
  return defaultLabel;
};

const handleAction = async (actionId: string) => {
  if (busyActionId.value) return;
  const request = ++actionRevision;
  confirmingRemoval.value = false;
  busyActionId.value = actionId;
  localFeedback.value = null;
  try {
    await machineStore.executeAction(actionId);
  } finally {
    if (request === actionRevision) busyActionId.value = null;
  }
};

const getBatchCraftTooltip = (recipe: ICraftingRecipe): string => {
  if (!isActiveMachinePowered.value) return 'Machine requires power to craft.';
  return (
    buildingStore.canCraftRecipe(recipe.id).reason ||
    `Batch fabricate up to 5 cycles of ${recipe.name}`
  );
};

async function enqueue(recipe: ICraftingRecipe) {
  const id = activeBuildingId.value;
  if (!id || craftingRecipeId.value || !cycles.value || !production.ready) return;
  const count = cycles.value;
  craftingRecipeId.value = recipe.id;
  try {
    const saved = await production.configureProcessor(id, recipe.id, count, 'append');
    if (activeBuildingId.value === id)
      localFeedback.value = saved ? null : { type: 'error', message: production.message };
  } finally {
    craftingRecipeId.value = null;
  }
}

const handleCraft = async (recipeId: string) => {
  if (craftingRecipeId.value || !isActiveMachinePowered.value) return;
  craftingRecipeId.value = recipeId;
  try {
    const result = await buildingStore.craftRecipe(recipeId, cycles.value);
    localFeedback.value = {
      type: result.success ? 'success' : 'error',
      message: result.message,
    };
  } finally {
    craftingRecipeId.value = null;
  }
};

const handleBatchCraft = async (recipe: ICraftingRecipe, maxCycles = 5) => {
  if (craftingRecipeId.value || !isActiveMachinePowered.value) return;
  craftingRecipeId.value = recipe.id;
  try {
    let cycles = maxCycles;
    while (cycles > 0 && !buildingStore.canCraftRecipe(recipe.id, cycles).ok) cycles--;
    if (!cycles) {
      localFeedback.value = {
        type: 'error',
        message: buildingStore.canCraftRecipe(recipe.id).reason || 'Cannot craft this order.',
      };
      return;
    }
    const result = await buildingStore.craftRecipe(recipe.id, cycles);
    localFeedback.value = {
      type: result.success ? 'success' : 'error',
      message: result.success
        ? `Batch fabricated ${cycles * recipe.outputQuantity}x ${formatOutputLabel(recipe.outputItemId)} (${cycles} ${cycles === 1 ? 'cycle' : 'cycles'}).`
        : result.message,
    };
  } finally {
    craftingRecipeId.value = null;
  }
};
const closeMenu = () => {
  localFeedback.value = null;
  terra.captureVisibleState();
  inspector.close();
  machineStore.closeMachine();
  document.getElementById('canvas')?.focus();
};

const handleKeyDown = (event: KeyboardEvent) => {
  if (document.querySelector('[data-testid="excavator-cab"], [data-testid="terr-c-control"]')) return;
  const code = gameplayCode(event);
  if (
    isOpen.value &&
    activeBlueprintId.value === 'terr_a' &&
    !event.repeat &&
    acceptsShortcut(event)
  ) {
    if (code === 'KeyI' || code === 'KeyT') {
      event.preventDefault();
      if (code === 'KeyI') terra.openEquipment();
      else terra.openWorkshop();
      return;
    }
  }
  if (code === 'Escape' && isOpen.value && !event.defaultPrevented) {
    event.preventDefault();
    closeMenu();
  }
};

onMounted(() => {
  window.addEventListener('keydown', handleKeyDown);
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeyDown);
});
</script>

<style scoped>
.console-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.console-heading {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.console-heading h2 {
  flex: 1;
  min-width: 0;
}
.action-copy {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.recipe-header-copy {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.recipe-header-copy .recipe-title-row {
  flex: 1;
  min-width: 0;
}

.machine-menu-overlay {
  position: fixed;
  inset: 0;
  background: radial-gradient(circle at 50% 25%, rgba(45, 22, 16, 0.72), rgba(7, 10, 16, 0.86));
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 20px;
  z-index: 125;
  backdrop-filter: blur(6px);
}

.machine-menu-container {
  font-family: system-ui, sans-serif;
  width: min(860px, 95vw);
  max-height: 88vh;
  display: flex;
  flex-direction: column;
  background: linear-gradient(165deg, rgba(18, 24, 34, 0.97) 0%, rgba(12, 16, 24, 0.98) 100%);
  color: #e6edf5;
  border: 1px solid rgba(235, 118, 66, 0.42);
  border-radius: 14px;
  box-shadow:
    0 24px 60px rgba(0, 0, 0, 0.65),
    0 0 0 1px rgba(86, 204, 242, 0.14) inset;
  overflow: hidden;
}

.machine-header {
  padding: 20px 24px 16px 24px;
  background: linear-gradient(90deg, rgba(235, 118, 66, 0.14), rgba(56, 189, 248, 0.08));
  border-bottom: 1px solid rgba(148, 163, 184, 0.18);
}

.machine-title-row {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
}

.machine-title-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.machine-eyebrow {
  font-size: 0.7rem;
  font-weight: 700;
  letter-spacing: 0.16em;
  color: #f59e0b;
  text-transform: uppercase;
}

.machine-header h2 {
  margin: 0;
  font-size: 1.4rem;
  font-weight: 700;
  color: #f8fafc;
}

.machine-subtitle {
  margin: 0;
  font-size: 0.88rem;
  color: #94a3b8;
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

.feedback-banner {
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

.feedback-banner.success {
  background: rgba(22, 101, 52, 0.45);
  border: 1px solid rgba(74, 222, 128, 0.5);
  color: #bbf7d0;
}

.feedback-banner.error {
  background: rgba(127, 29, 29, 0.5);
  border: 1px solid rgba(248, 113, 113, 0.55);
  color: #fecaca;
}

.feedback-banner.info {
  background: rgba(14, 116, 144, 0.32);
  border: 1px solid rgba(56, 189, 248, 0.45);
  color: #bae6fd;
}

.feedback-dismiss {
  background: transparent;
  border: none;
  color: inherit;
  font-size: 1.15rem;
  line-height: 1;
  cursor: pointer;
}

.machine-content {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 18px 24px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.sdk-panel {
  padding: 16px;
  border-radius: 10px;
  background: linear-gradient(180deg, rgba(30, 41, 59, 0.72) 0%, rgba(15, 23, 42, 0.86) 100%);
  border: 1px solid rgba(148, 163, 184, 0.22);
}

.panel-header-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}

.panel-label {
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: #94a3b8;
}

/* Status Banner */
.status-banner-panel {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.status-info {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.status-meta-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.status-badge {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 4px 11px;
  border-radius: 999px;
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.08em;
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: currentColor;
}

.status-badge.online {
  background: rgba(22, 101, 52, 0.45);
  border: 1px solid rgba(74, 222, 128, 0.55);
  color: #86efac;
}

.status-badge.auxiliary {
  background: linear-gradient(135deg, rgba(14, 116, 144, 0.45), rgba(180, 83, 9, 0.38));
  border: 1px solid rgba(56, 189, 248, 0.6);
  color: #7dd3fc;
  box-shadow: 0 0 12px rgba(56, 189, 248, 0.22);
}

.status-badge.unpowered {
  background: rgba(127, 29, 29, 0.48);
  border: 1px solid rgba(248, 113, 113, 0.55);
  color: #fca5a5;
}

.status-badge.standby {
  background: rgba(120, 53, 15, 0.45);
  border: 1px solid rgba(251, 191, 36, 0.5);
  color: #fde68a;
}

.instance-chip {
  font-size: 0.76rem;
  color: #94a3b8;
  background: rgba(15, 23, 42, 0.7);
  border: 1px solid rgba(148, 163, 184, 0.2);
  border-radius: 6px;
  padding: 3px 8px;
  font-family: monospace;
}

.power-toggle-button {
  min-height: 44px;
  padding: 8px 14px;
  border-radius: 8px;
  border: 1px solid rgba(56, 189, 248, 0.45);
  background: rgba(14, 116, 144, 0.28);
  color: #e0f2fe;
  font-size: 0.84rem;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.15s ease;
}

.power-toggle-button.enabled {
  border-color: rgba(251, 191, 36, 0.45);
  background: rgba(180, 83, 9, 0.28);
  color: #fef3c7;
}

.power-toggle-button:hover {
  filter: brightness(1.15);
}

/* Power Grid Panel */
.power-pills-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.machine-power-pill {
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 0.78rem;
  font-weight: 700;
}

.machine-power-pill.aux-rtg {
  background: linear-gradient(135deg, rgba(14, 116, 144, 0.36), rgba(217, 119, 6, 0.28));
  border: 1px solid rgba(56, 189, 248, 0.52);
  color: #bae6fd;
}

.machine-power-pill.generator {
  background: rgba(22, 101, 52, 0.42);
  border: 1px solid rgba(74, 222, 128, 0.5);
  color: #86efac;
}

.machine-power-pill.consumer {
  background: rgba(180, 83, 9, 0.35);
  border: 1px solid rgba(251, 146, 60, 0.5);
  color: #fed7aa;
}

.machine-power-pill.relay {
  background: rgba(14, 116, 144, 0.35);
  border: 1px solid rgba(56, 189, 248, 0.5);
  color: #bae6fd;
}

.machine-power-pill.passive {
  background: rgba(51, 65, 85, 0.6);
  border: 1px solid rgba(148, 163, 184, 0.3);
  color: #cbd5e1;
}

.power-metrics-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 14px;
}

@media (max-width: 640px) {
  .power-metrics-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.power-metric {
  padding: 10px 12px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.72);
  border: 1px solid rgba(148, 163, 184, 0.16);
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.metric-label {
  font-size: 0.72rem;
  color: #94a3b8;
  text-transform: uppercase;
  letter-spacing: 0.08em;
}

.metric-value {
  font-size: 1.15rem;
  font-weight: 700;
  color: #f8fafc;
}

.metric-value.positive {
  color: #4ade80;
}

.metric-value.demand {
  color: #fb923c;
}

.metric-value.warning {
  color: #fbbf24;
}

.metric-value.negative {
  color: #f87171;
}

.metric-sub {
  font-size: 0.74rem;
  color: #64748b;
}

.power-bar-wrapper {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.power-bar-labels {
  display: flex;
  justify-content: space-between;
  font-size: 0.78rem;
  color: #94a3b8;
}

.power-bar-track {
  height: 10px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.9);
  border: 1px solid rgba(148, 163, 184, 0.2);
  overflow: hidden;
}

.power-bar-fill {
  height: 100%;
  border-radius: 999px;
  transition: width 0.25s ease;
}

.power-bar-fill.positive {
  background: linear-gradient(90deg, #22c55e, #4ade80);
}

.power-bar-fill.warning {
  background: linear-gradient(90deg, #f59e0b, #fbbf24);
}

.power-bar-fill.negative {
  background: linear-gradient(90deg, #dc2626, #f87171);
}

/* Crafting Station */
.station-power-chip {
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 700;
}

.station-power-chip.powered {
  background: rgba(22, 101, 52, 0.42);
  color: #86efac;
  border: 1px solid rgba(74, 222, 128, 0.45);
}

.station-power-chip.auxiliary {
  background: linear-gradient(135deg, rgba(14, 116, 144, 0.42), rgba(180, 83, 9, 0.34));
  color: #bae6fd;
  border: 1px solid rgba(56, 189, 248, 0.55);
}

.station-power-chip.unpowered {
  background: rgba(127, 29, 29, 0.48);
  color: #fca5a5;
  border: 1px solid rgba(248, 113, 113, 0.5);
}

.station-warning {
  margin-bottom: 12px;
  padding: 9px 12px;
  border-radius: 8px;
  background: rgba(127, 29, 29, 0.35);
  border: 1px solid rgba(248, 113, 113, 0.42);
  color: #fecaca;
  font-size: 0.84rem;
}

.station-aux-banner {
  margin-bottom: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  background: linear-gradient(90deg, rgba(14, 116, 144, 0.28), rgba(180, 83, 9, 0.24));
  border: 1px solid rgba(56, 189, 248, 0.45);
  color: #e0f2fe;
  font-size: 0.83rem;
  line-height: 1.45;
}

.machine-links {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.machine-links .craft-button {
  flex: 1 1 180px;
  min-height: 44px;
  margin: 0;
}
.tabbed details.sdk-panel {
  padding: 6px 14px;
}
.tabbed details.sdk-panel > summary {
  min-height: 44px;
  cursor: pointer;
  margin: 0;
}
.tabbed details.sdk-panel > summary::after {
  content: '';
  width: 8px;
  height: 8px;
  border-right: 2px solid #a2e4ff;
  border-bottom: 2px solid #a2e4ff;
  transform: rotate(45deg);
  margin: 0 6px 5px;
  flex: none;
}
.tabbed details[open].sdk-panel > summary::after {
  transform: rotate(225deg);
  margin-bottom: -5px;
}
.tabbed .sdk-action-button,
.tabbed .power-toggle-button {
  min-height: 44px;
}
.tabbed .action-row {
  flex-wrap: wrap;
}
.tabbed .action-copy {
  flex: 1 1 220px;
}
.tabbed .status-banner-panel {
  flex-wrap: wrap;
  gap: 10px;
}
.tabbed .status-info {
  min-width: 0;
}
.tabbed .instance-chip {
  overflow-wrap: anywhere;
  white-space: normal;
}
.console-workspace {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}
.inventory-dock {
  display: none;
}
.inventory-dock:has([data-shelf]) {
  display: flex;
  flex-direction: column;
  width: clamp(190px, 26%, 270px);
  box-sizing: border-box;
  padding: 14px 0 14px 14px;
  flex: none;
  min-height: 0;
}
.inventory-dock:has([data-shelf]) + .machine-content {
  padding: 14px;
  gap: 10px;
}
.machine-menu-container:has(.inventory-dock [data-shelf]) {
  width: min(1090px, 96vw);
}
.operation-sections {
  display: contents;
}
.operation-sections > * {
  flex-shrink: 0;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
}
.machine-menu-container.tabbed {
  height: min(100dvh, 920px);
}
.tabbed .machine-header {
  padding-block: 10px;
}
.tabbed .machine-eyebrow {
  display: none;
}
.tabbed .station-aux-banner {
  background: none;
  border: 0;
  padding: 0;
  margin-bottom: 4px;
}
.craft-sources,
.craft-sources span {
  display: flex;
  align-items: center;
  gap: 6px;
}
.craft-sources {
  flex-wrap: wrap;
  justify-content: space-between;
  margin-bottom: 12px;
  font-size: 13px;
  color: #b3d7ea;
}
.craft-sources .build-icon {
  width: 16px;
  color: #91e0ec;
}
@media (max-height: 450px), (max-width: 365px) {
  .tabbed .machine-header {
    padding: 4px 10px;
  }
  .tabbed .machine-header-icon {
    display: none;
  }
  .tabbed .machine-header h2 {
    font-size: 15px;
  }
  .tabbed .machine-title-row {
    align-items: center;
  }
  .tabbed .feedback-banner {
    margin: 0;
    max-height: 44px;
    overflow: auto;
    padding: 5px;
  }
  .tabbed .machine-content {
    padding: 6px;
  }
}
.bulk-count {
  max-width: 380px;
  margin: 12px auto;
}
.craft-actions {
  flex-wrap: wrap;
}
.craft-actions .craft-batch-button {
  min-height: 44px;
}
.recipe-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

@media (max-width: 680px) {
  .recipe-grid {
    grid-template-columns: 1fr;
  }
}

.recipe-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 12px;
  padding: 13px;
  border-radius: 9px;
  background: rgba(15, 23, 42, 0.76);
  border: 1px solid rgba(148, 163, 184, 0.22);
}

.recipe-card.unaffordable {
  border-color: rgba(148, 163, 184, 0.14);
}

.recipe-title-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.recipe-title-row h4 {
  margin: 0;
  font-size: 0.95rem;
  color: #f8fafc;
}

.output-badge {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.74rem;
  font-weight: 700;
  background: rgba(14, 116, 144, 0.35);
  border: 1px solid rgba(56, 189, 248, 0.4);
  color: #bae6fd;
  white-space: nowrap;
}

.recipe-desc {
  margin: 6px 0 0 0;
  font-size: 0.82rem;
  color: #94a3b8;
  line-height: 1.4;
}

.recipe-bottom {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.resource-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.resource-pill {
  font-size: 0.76rem;
  font-weight: 600;
  padding: 3px 8px;
  border-radius: 6px;
}

.resource-pill.met {
  background: rgba(22, 101, 52, 0.38);
  border: 1px solid rgba(74, 222, 128, 0.4);
  color: #bbf7d0;
}

.resource-pill.short {
  background: rgba(127, 29, 29, 0.38);
  border: 1px solid rgba(248, 113, 113, 0.45);
  color: #fecaca;
}

.craft-actions {
  display: flex;
  gap: 8px;
  width: 100%;
}

.craft-button {
  min-height: 44px;
  flex: 1 1 auto;
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid rgba(56, 189, 248, 0.5);
  background: linear-gradient(135deg, rgba(14, 165, 233, 0.32), rgba(37, 99, 235, 0.28));
  color: #f0f9ff;
  font-size: 0.85rem;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.15s ease;
}

.craft-button:hover:not(:disabled) {
  filter: brightness(1.15);
}

.craft-button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.craft-batch-button {
  flex: 0 0 auto;
  min-width: 52px;
  padding: 8px 11px;
  border-radius: 8px;
  border: 1px solid rgba(148, 163, 184, 0.35);
  background: rgba(30, 41, 59, 0.72);
  color: #cbd5e1;
  font-size: 0.84rem;
  font-weight: 800;
  cursor: pointer;
  transition: all 0.15s ease;
}

.craft-batch-button.boosted {
  border-color: rgba(74, 222, 128, 0.55);
  background: linear-gradient(135deg, rgba(22, 163, 74, 0.38), rgba(14, 165, 233, 0.32));
  color: #dcfce7;
}

.craft-batch-button:hover:not(:disabled) {
  filter: brightness(1.15);
}

.craft-batch-button:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.empty-recipes {
  grid-column: 1 / -1;
  text-align: center;
  padding: 16px;
  color: #64748b;
  font-size: 0.85rem;
}

/* Action Buttons */
.actions-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.action-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 14px;
  padding: 10px 12px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.72);
  border: 1px solid rgba(148, 163, 184, 0.16);
}

.action-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.action-name {
  font-size: 0.9rem;
  font-weight: 700;
  color: #f1f5f9;
}

.action-desc {
  margin: 0;
  font-size: 0.8rem;
  color: #94a3b8;
}

.sdk-action-button {
  min-height: 44px;
  padding: 8px 14px;
  border-radius: 8px;
  font-size: 0.84rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.15s ease;
}

.sdk-action-button.primary {
  background: linear-gradient(135deg, rgba(234, 88, 12, 0.85), rgba(245, 158, 11, 0.75));
  border: 1px solid rgba(251, 146, 60, 0.75);
  color: #fff7ed;
}

.sdk-action-button.secondary {
  background: rgba(30, 41, 59, 0.85);
  border: 1px solid rgba(148, 163, 184, 0.35);
  color: #e2e8f0;
}

.sdk-action-button.danger {
  background: rgba(127, 29, 29, 0.55);
  border: 1px solid rgba(248, 113, 113, 0.55);
  color: #fecaca;
}

.sdk-action-button:hover:not(:disabled) {
  filter: brightness(1.15);
}

.sdk-action-button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* Automation Ports */
.ports-count-chip {
  font-size: 0.74rem;
  font-weight: 700;
  padding: 3px 9px;
  border-radius: 999px;
  background: rgba(51, 65, 85, 0.65);
  border: 1px solid rgba(148, 163, 184, 0.28);
  color: #cbd5e1;
}

.ports-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(175px, 1fr));
  gap: 10px;
}

.port-card {
  padding: 10px 12px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.76);
  border: 1px solid rgba(148, 163, 184, 0.18);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.port-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
}

.port-type-badge {
  font-size: 0.68rem;
  font-weight: 800;
  letter-spacing: 0.08em;
  padding: 2px 7px;
  border-radius: 4px;
}

.port-type-badge.port-power {
  background: rgba(245, 158, 11, 0.22);
  color: #fcd34d;
  border: 1px solid rgba(251, 191, 36, 0.45);
}

.port-type-badge.port-item {
  background: rgba(249, 115, 22, 0.22);
  color: #fdba74;
  border: 1px solid rgba(251, 146, 60, 0.45);
}

.port-type-badge.port-fluid {
  background: rgba(56, 189, 248, 0.22);
  color: #7dd3fc;
  border: 1px solid rgba(56, 189, 248, 0.45);
}

.port-type-badge.port-data {
  background: rgba(168, 85, 247, 0.22);
  color: #d8b4fe;
  border: 1px solid rgba(192, 132, 252, 0.45);
}

.port-direction-badge {
  font-size: 0.7rem;
  font-weight: 700;
  color: #cbd5e1;
}

.port-label {
  font-size: 0.85rem;
  font-weight: 600;
  color: #f1f5f9;
}

.port-meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
  font-size: 0.74rem;
  color: #94a3b8;
}

.port-id {
  font-family: monospace;
  color: #64748b;
}

.port-rate {
  font-weight: 600;
  color: #cbd5e1;
}

.automation-footnote {
  margin: 12px 0 0 0;
  font-size: 0.78rem;
  color: #64748b;
}

/* Footer */
.machine-footer {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 10px;
  padding: 11px 24px;
  background: rgba(15, 23, 42, 0.82);
  border-top: 1px solid rgba(148, 163, 184, 0.16);
  font-size: 0.78rem;
  color: #94a3b8;
}

.sep {
  opacity: 0.45;
}

/* Standardized Item & Machine Icons */
.machine-title-with-icon {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}

.machine-header-icon {
  flex-shrink: 0;
  width: 56px;
  height: 56px;
  border-radius: 10px;
  background: #000000;
  border: 1px solid rgba(56, 189, 248, 0.32);
  overflow: hidden;
  box-shadow: inset 0 0 12px rgba(56, 189, 248, 0.12);
}

.machine-header-icon-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.recipe-header-with-icon {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.recipe-icon-frame {
  flex-shrink: 0;
  width: 40px;
  height: 40px;
  border-radius: 8px;
  background: #000000;
  border: 1px solid rgba(148, 163, 184, 0.28);
  overflow: hidden;
}

.recipe-icon-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.recipe-header-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.resource-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.pill-icon {
  width: 15px;
  height: 15px;
  border-radius: 3px;
  object-fit: cover;
  background: #000000;
  flex-shrink: 0;
}
.irrigation {
  display: grid;
  gap: 8px;
  color: #c3e7e5;
}
.irrigation select {
  color: #c3e7e5;
  background: #102033;
  border: 1px solid #426672;
  border-radius: 5px;
  padding: 6px;
  margin-left: 8px;
}
.irrigation progress {
  width: 100%;
  accent-color: #6ed5ac;
}
/* Keep the world interactive only while the robot editor is expanded. */
.machine-menu-overlay.inspecting {
  pointer-events: none;
  background: transparent;
  backdrop-filter: none;
  padding: 12px;
  justify-content: flex-start;
}
.inspecting .machine-menu-container {
  pointer-events: auto;
  width: min(42vw, 500px);
  font:
    14px/1.4 system-ui,
    sans-serif;
  max-height: calc(100dvh - 24px);
}
.inspecting .machine-header {
  padding: 10px 14px;
}
.inspecting .machine-title-row {
  align-items: center;
}
.inspecting .machine-eyebrow,
.inspecting .machine-subtitle,
.inspecting .machine-header-icon,
.inspecting .machine-content > :not(.ops),
.inspecting :deep(.ops > :not(.workshop)) {
  display: none;
}
.inspecting .machine-content {
  padding: 0;
  overscroll-behavior: contain;
}
.inspecting :deep(.ops) {
  padding: 0;
  display: block;
}
.inspecting :deep(.workshop) {
  margin: 0;
  padding: 0 14px 14px;
  border: 0;
}
@media (max-width: 640px) and (orientation: portrait) {
  .machine-menu-overlay.inspecting {
    align-items: flex-start;
    padding: 6px;
  }
  .inspecting .machine-menu-container {
    width: 100%;
    max-height: 36dvh;
  }
}
@media (max-width: 850px), (max-height: 560px) {
  .inspecting .machine-footer,
  .inspecting kbd {
    display: none;
  }
  .inspecting .machine-header {
    padding: 4px 12px;
  }
}
@media (max-width: 600px) {
  .machine-menu-overlay {
    padding: 10px;
  }
  .machine-menu-container {
    width: 100%;
    max-height: 94dvh;
  }
  .machine-header {
    padding: 12px;
  }
  .machine-title-row {
    gap: 8px;
  }
  .machine-title-with-icon {
    gap: 8px;
  }
  .machine-title-group {
    min-width: 0;
  }
  .machine-header-icon {
    width: 36px;
    height: 36px;
  }
  .machine-header h2 {
    font-size: 1rem;
  }
  .machine-eyebrow,
  .close-button kbd {
    display: none;
  }
  .machine-subtitle {
    font-size: 0.75rem;
  }
  .close-button {
    min-height: 40px;
    padding: 8px;
  }
  .machine-content {
    padding: 12px;
  }
  .feedback-banner {
    margin: 8px 12px 0;
  }
}

.machine-menu-container,
.machine-title-with-icon,
.machine-title-group,
.machine-content {
  min-width: 0;
}
.machine-header,
.machine-footer,
.feedback-banner {
  flex-shrink: 0;
}
.machine-content {
  min-height: 0;
  overscroll-behavior: contain;
}
.machine-content > * {
  flex-shrink: 0;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
}
.machine-title-with-icon {
  flex: 1 1 auto;
}
.machine-header h2,
.machine-subtitle,
.feedback-banner,
.instance-chip {
  overflow-wrap: anywhere;
}
.machine-header-icon,
.close-button {
  flex-shrink: 0;
}
.close-button {
  min-height: 44px;
}
.status-info,
.status-meta-row,
.action-copy {
  min-width: 0;
}
.instance-chip {
  white-space: normal;
}
.action-row {
  flex-wrap: wrap;
}
.action-row .action-copy {
  flex: 1 1 160px;
}
.action-row button {
  max-width: 100%;
  white-space: normal;
}
.recipe-title-row,
.panel-header-row {
  flex-wrap: wrap;
}
.output-badge,
.station-power-chip {
  white-space: normal;
  overflow-wrap: anywhere;
}
@media (max-width: 600px), (max-height: 600px) {
  .machine-menu-overlay:not(.inspecting) {
    padding: max(8px, env(safe-area-inset-top)) max(8px, env(safe-area-inset-right))
      max(8px, env(safe-area-inset-bottom)) max(8px, env(safe-area-inset-left));
    box-sizing: border-box;
  }
  .machine-menu-overlay:not(.inspecting) .machine-menu-container {
    max-height: calc(100dvh - 16px);
  }
  .machine-footer {
    display: none;
  }
  .machine-header {
    padding: 12px;
  }
  .machine-eyebrow {
    display: none;
  }
  .sdk-panel {
    padding: 12px;
  }
  .power-metric {
    padding: 8px;
  }
}
.terr-tabs {
  display: flex;
  padding: 4px 12px;
  flex-shrink: 0;
  gap: 6px;
  background: #0e1c2c;
}
.terr-tabs button {
  flex: 1;
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 6px;
  border: 1px solid transparent;
  font: 600 14px system-ui;
  color: #b3c9d6;
  border-radius: 7px;
  background: none;
  cursor: pointer;
  min-height: 38px;
}
.terr-tabs button[aria-pressed='true'] {
  color: #99f6e7;
  border-color: #376876;
  background: #183e4a;
}
.terr-tabs button:hover {
  background: #254057;
}
.terr-tabs svg {
  width: 19px;
  flex: none;
}
@media (max-height: 560px), (max-width: 640px) {
  .terr-tabs {
    padding: 2px 6px;
  }
  .terr-tabs button {
    font-size: 12px;
    min-height: 34px;
    white-space: nowrap;
  }
}
.discovery-layout {
  display: grid;
  grid-template-columns: 170px minmax(0, 1fr);
  gap: 18px;
  align-items: start;
}
.discovery-preview {
  position: sticky;
  top: 0;
  display: grid;
  gap: 10px;
  background: #102b3b;
  border-radius: 10px;
  padding: 8px;
}
.discovery-preview canvas {
  width: 100%;
  height: 245px;
  object-fit: contain;
}
.discovery-preview button {
  color: #a7e6e1;
  border: 1px solid #416775;
  border-radius: 6px;
  background: #173b4a;
  padding: 9px;
  cursor: pointer;
}
@media (max-width: 640px) {
  .discovery-layout {
    grid-template-columns: 1fr;
  }
  .discovery-preview {
    display: none;
  }
  .terr-tabs {
    gap: 3px;
  }
  .terr-tabs button {
    font-size: 11px;
    padding: 3px;
  }
  .terr-tabs svg {
    display: none;
  }
}
</style>

<style scoped>
.inspector-camera {
  z-index: 3;
}
.building-drawer {
  position: fixed;
  z-index: 260;
  right: max(8px, env(safe-area-inset-right));
  top: max(8px, env(safe-area-inset-top));
  bottom: max(8px, env(safe-area-inset-bottom));
  width: min(440px, calc(100vw - 16px));
  min-width: 0;
  pointer-events: auto;
}
.building-drawer.expanded {
  width: min(640px, calc(100vw - 16px));
}
@media (max-width: 540px) {
  .building-drawer {
    top: calc(max(8px, env(safe-area-inset-top)) + clamp(80px, 16dvh, 140px));
  }
}
.building-drawer.collapsed {
  bottom: auto;
}
.inspect-in-world,
.missing-building button {
  min-height: 44px;
  min-width: 44px;
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
  padding: 8px 12px;
}
.inspect-in-world svg {
  width: 20px;
  height: 20px;
}
.missing-building {
  background: #102331;
  color: #e3f0f7;
  padding: 16px;
  border-radius: 10px;
}
</style>
