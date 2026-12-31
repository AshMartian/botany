<script setup lang="ts">
import { computed, ref } from 'vue';
import { useColonyStore } from '@/stores/colonyStore';
import { useQuestStore } from '@/stores/questStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { levelStart } from '@/models/ColonyLevels';
import { questReward } from '@/models/QuestProgress';
import { levels, milestones, parts } from '@/models/ColonyUnlocks';
import WorldBuildIcon from './WorldBuildIcon.vue';
import QuestIcon from './QuestIcon.vue';
import PassiveExperiencePanel from './PassiveExperiencePanel.vue';

const colony = useColonyStore(),
  guidance = useGuidanceStore(),
  quests = useQuestStore();
const tab = ref<'unlocks' | 'achievements'>('unlocks');
const progress = computed(() => colony.progress);
const achievements = computed(() =>
  quests.objectives
    .filter((q) => q.complete)
    .sort((a, b) => quests.completed.indexOf(b.id) - quests.completed.indexOf(a.id))
);
const earned = computed(
  () =>
    achievements.value.filter(
      (q) => guidance.submittedIds.includes(q.id) || colony.data.questAwards[q.id]
    ).length
);
const remaining = computed(
  () => new Set(Object.values(colony.equipment).flatMap((group) => Object.values(group)))
);
</script>
<template>
  <section class="progress-hub" data-testid="level-guide" aria-label="Colony progression">
    <div class="stats">
      <div class="badge"><WorldBuildIcon name="star" />{{ colony.level }}</div>
      <div class="meter">
        <div>
          <strong>Level {{ colony.level }}</strong
          ><span>{{ progress.current }} / {{ progress.required }} XP</span>
        </div>
        <progress :max="progress.required" :value="progress.current" aria-label="Level progress" />
        <div>
          <span>{{ progress.required - progress.current }} XP to level {{ colony.level + 1 }}</span
          ><span>{{ colony.data.xp }} XP to spend at Terr-A</span>
        </div>
      </div>
    </div>
    <div class="choices">
      <button @click="tab = 'unlocks'" :aria-pressed="tab === 'unlocks'">
        <WorldBuildIcon name="suit" />Unlocks
      </button>
      <button @click="tab = 'achievements'" :aria-pressed="tab === 'achievements'">
        <WorldBuildIcon name="star" /> Achievements · {{ achievements.length }}
      </button>
    </div>
    <div class="scroll" :key="tab">
      <template v-if="tab === 'unlocks'">
        <PassiveExperiencePanel />
        <details>
          <summary>How XP works · {{ colony.lifetimeXP }} lifetime XP</summary>
          <p>
            Surface iron and regolith earn 1 XP each; underground ore earns 2. Advanced crafts,
            directional surveys, pipes, conveyors and higher-tier buildings earn more. New deposit
            records earn 1 XP; quests show their reward.
          </p>
          <p>
            Levels cost about 20% more each time, up to 1,000 XP per level. Buying field upgrades
            keeps your level. Plant research uses Bio XP.
          </p>
        </details>
        <h3>Level rewards</h3>
        <article
          v-for="row in levels"
          :key="row.level"
          :class="{ earned: row.level <= colony.level, next: row.level === colony.level + 1 }"
        >
          <div class="token">{{ row.level }}</div>
          <div>
            <b>{{
              row.level <= colony.level
                ? 'Unlocked'
                : row.level === colony.level + 1
                  ? 'Up next'
                  : 'Level ' + row.level
            }}</b>
            <p v-if="row.tools.length">{{ row.tools.join(' · ') }}</p>
            <div class="tags">
              <span v-for="part in row.gear" :key="part">{{ part }}</span>
            </div>
          </div>
          <WorldBuildIcon v-if="row.level <= colony.level" name="check" /><small v-else
            >{{ levelStart(row.level) - colony.data.levelCredit - colony.lifetimeXP }} XP
            left</small
          >
        </article>
        <h3>Field milestones</h3>
        <article v-for="goal in milestones" :key="goal" :class="{ earned: !remaining.has(goal) }">
          <WorldBuildIcon :name="remaining.has(goal) ? 'suit' : 'check'" />
          <div>
            <b>{{ goal }}</b>
            <div class="tags">
              <span v-for="part in parts.filter((p) => p.gate === goal)" :key="part.name">{{
                part.name
              }}</span>
            </div>
          </div>
        </article>
      </template>
      <template v-else>
        <h3>{{ achievements.length }} completed · {{ earned }} turned in</h3>
        <p v-if="!achievements.length">Complete a quest to earn your first achievement.</p>
        <button
          v-for="q in achievements"
          :key="q.id"
          class="achievement"
          @click="guidance.openJournal(q.id)"
        >
          <QuestIcon :id="q.id" /><b>{{ q.title }}</b
          ><small>{{
            guidance.submittedIds.includes(q.id) || colony.data.questAwards[q.id]
              ? 'Turned in'
              : 'Turn in · +' + questReward(q) + ' XP'
          }}</small>
        </button>
      </template>
    </div>
  </section>
</template>
<style scoped>
.progress-hub {
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  font:
    14px/1.4 system-ui,
    sans-serif;
  background: #0a1f2bcb;
}
.stats,
.choices,
.meter > div,
.tags {
  display: flex;
  gap: 10px;
  align-items: center;
}
.stats,
.choices,
.scroll {
  padding: 14px clamp(10px, 3vw, 32px);
}
.stats {
  background: linear-gradient(105deg, #124760, #123044);
  gap: 18px;
}
.meter {
  flex: 1;
  min-width: 0;
}
.meter > div {
  justify-content: space-between;
  font-size: 12px;
  color: #b3daeb;
}
strong {
  font-size: 20px;
  color: #fff;
}
progress {
  appearance: none;
  width: 100%;
  height: 7px;
  margin: 8px 0;
  accent-color: #76e1ff;
  border: none;
  border-radius: 5px;
  background: #516775;
  overflow: hidden;
}
progress::-webkit-progress-bar {
  background: #516775;
}
progress::-webkit-progress-value {
  background: #76e1ff;
}
.badge,
.token {
  display: grid;
  place-items: center;
  color: #85edff;
  font-weight: 700;
  background: #0d2b3a;
  border: 1px solid #548aa4;
  border-radius: 12px;
}
.badge {
  width: 60px;
  height: 64px;
  font-size: 24px;
}
.token {
  width: 32px;
  height: 32px;
}
.choices {
  padding-block: 6px;
  border-bottom: 1px solid #2c5165;
}
button {
  min-height: 44px;
  border: 1px solid #35596b;
  background: #163447;
  color: #def4fb;
  border-radius: 8px;
  cursor: pointer;
  font: inherit;
  padding: 6px 12px;
}
button:hover,
button[aria-pressed='true'] {
  background: #194a62;
  border-color: #7bdcff;
  color: #87ebff;
}
.scroll {
  overflow-y: auto;
  min-height: 0;
  overscroll-behavior: contain;
}
summary {
  cursor: pointer;
  line-height: 36px;
  color: #a2cce2;
}
h3 {
  font-size: 13px;
  color: #9ed2ee;
  text-transform: uppercase;
  letter-spacing: 1px;
  margin: 14px 0 8px;
}
article,
.achievement {
  display: grid;
  grid-template-columns: auto 1fr auto;
  gap: 12px;
  align-items: center;
  padding: 12px;
  background: #112c3c;
  border: 1px solid #29495c;
  border-radius: 10px;
  margin-bottom: 6px;
  text-align: left;
  width: 100%;
  box-sizing: border-box;
}
.achievement {
  background: #c1ebd2;
  color: #103e32;
}
.achievement:hover {
  background: #d7f8e4;
}
.achievement small {
  color: #235847;
}
.achievement .quest-emblem {
  background: #17453f;
}
.earned b,
.earned > .build-icon {
  color: #8de6c1;
}
.next {
  border-color: #7be2ff;
  background: #163e50;
}
small {
  color: #a1ecff;
}
p {
  margin: 4px 0;
  color: #c3dce9;
}
.tags {
  flex-wrap: wrap;
  gap: 5px;
}
.tags span {
  font-size: 12px;
  color: #c4e5f2;
  background: #203f51;
  padding: 3px 7px;
  border-radius: 4px;
  margin-top: 4px;
}
@media (max-width: 500px), (max-height: 500px) {
  .progress-hub {
    font-size: 12px;
  }
  .stats {
    padding-block: 7px;
  }
  .badge {
    display: none;
  }
  .choices button {
    padding: 4px 8px;
  }
  .meter > div {
    font-size: 11px;
  }
  .scroll {
    padding-block: 6px;
  }
  article,
  .achievement {
    gap: 7px;
    padding: 8px;
  }
  small {
    max-width: 78px;
  }
}
@media (orientation: landscape) and (max-height: 460px) {
  .stats { padding-block: 4px; }
  .meter progress { margin: 3px 0; }
}
</style>
