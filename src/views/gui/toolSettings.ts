import { useSurveyToolStore } from '@/stores/surveyToolStore';
import type { EquipmentId } from '@/models/inventory/Equipment';
import { shovelModes } from '@/models/terrain/ShovelBrush';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useExcavationToolStore } from '@/stores/excavationToolStore';
import { useAppStore } from '@/stores/appStore';

type Setting =
  | {
      kind: 'choice';
      label: string;
      options: readonly string[];
      value: string;
      select: (value: string) => void;
    }
  | {
      kind: 'range';
      label: string;
      value: number;
      min: number;
      max: number;
      step: number;
      unit: string;
      set: (value: number) => void;
    };
export interface ToolPanel {
  controls: Setting[];
  actions?: { label: string; run: () => unknown; disabled?: boolean }[];
  progress?: number;
  hint: string;
  keyboardHint?: boolean;
  controllerHint?: string;
  status?: string;
}

// Each provider reads live tool state. Gameplay and keyboard shortcuts use the same stores.
export const toolSettings: Partial<Record<EquipmentId, () => ToolPanel>> = {
  scanner() {
    const survey = useSurveyToolStore();
    return {
      controls: [
        {
          kind: 'choice',
          label: 'Scanner mode',
          value: survey.mode,
          options: ['Nearby', 'Directional'],
          select(value) {
            if (!survey.busy) survey.mode = value as 'Nearby' | 'Directional';
          },
        },
      ],
      keyboardHint: true,
      controllerHint:
        survey.mode === 'Nearby'
          ? '24 m ore sweep · water ' + survey.waterRadius + ' m'
          : '48 m / 30° cone',
      hint:
        survey.mode === 'Nearby'
          ? 'F · 24 m ore sweep · water ' + survey.waterRadius + ' m'
          : 'F · 48 m / 30° cone · R changes mode',
      status: survey.charge.toFixed(1) + ' / 8 charges · ' + survey.status,
      progress: survey.busy ? survey.progress : undefined,
      actions: [
        {
          label: survey.busy ? 'Scanning…' : 'Scan',
          run: () => survey.scan(),
          disabled: survey.busy || survey.charge < 1,
        },
        {
          label: 'Recharge at station',
          run: () => survey.recharge(),
          disabled: survey.busy || survey.charge >= 8,
        },
      ],
    } as ToolPanel;
  },
  survey_controller() {
    const survey = useSurveyToolStore();
    return {
      controls: [],
      keyboardHint: true,
      controllerHint: 'Aim at terrain to launch a scout',
      hint: 'Aim at terrain · F launches a scout',
      status:
        survey.scouts.filter((s) => s.status === 'Ready').length +
        ' ready · ' +
        survey.scouts.filter((s) => s.mission).length +
        ' away / ' +
        survey.slots +
        ' missions · ' +
        survey.status,
      actions: [
        {
          label: 'Launch scout',
          run: () => survey.launch(),
          disabled: survey.busy || !survey.target,
        },
        ...survey.scouts.flatMap((s, index) =>
          s.mission
            ? [{ label: 'Recall scout ' + (index + 1), run: () => survey.recall(s.stackId) }]
            : s.charge < 100
              ? [
                  {
                    label: 'Charge scout ' + (index + 1) + ' · ' + s.charge.toFixed(0) + '%',
                    run: () => survey.recharge(s.stackId),
                  },
                ]
              : []
        ),
      ],
    } as ToolPanel;
  },
  auger() {
    const tool = useExcavationToolStore();
    return {
      controls: [
        {
          kind: 'range',
          label: 'Dig radius',
          value: tool.radius,
          min: 0.75,
          max: 2.5,
          step: 0.05,
          unit: 'm',
          set: tool.setRadius,
        },
      ],
      keyboardHint: true,
      controllerHint: 'Bore into ground or walls',
      hint: useAppStore().isMobile ? 'Aim at ground or walls' : 'F · Bore into ground or walls',
      status: tool.status || (!tool.ready ? 'Preparing terrain…' : ''),
    };
  },
  shovel() {
    const inv = useInventoryStore();
    const stock = inv.items.reduce((n, i) => n + (i.id === 'regolith' ? i.quantity : 0), 0);
    return {
      controls: [
        {
          kind: 'choice',
          label: 'Shovel mode',
          value: inv.shovelMode,
          options: shovelModes,
          select(value) {
            const mode = shovelModes.find((m) => m === value);
            if (mode) inv.shovelMode = mode;
          },
        },
      ],
      keyboardHint: true,
      hint: useAppStore().isMobile ? 'Hold action to work' : 'Hold F · R to cycle',
      status:
        stock +
        ' regolith' +
        (inv.shovelMode === 'Raise'
          ? ' · Fill cost shown at aim'
          : inv.shovelMode === 'Flatten'
            ? ' · Hold to keep grade'
            : ''),
    };
  },
  pickaxe() {
    const tool = useExcavationToolStore();
    return {
      controls: [
        {
          kind: 'choice',
          label: 'Pickaxe targets',
          value: tool.oreOnly ? 'Ore only' : 'All',
          options: ['All', 'Ore only'],
          select(value) {
            tool.oreOnly = value === 'Ore only';
          },
        },
      ],
      keyboardHint: true,
      controllerHint: tool.oreOnly ? 'Mine deposits only' : 'Mine deposits or dig',
      hint: tool.oreOnly ? 'F · Mine deposits only' : 'F · Mine deposits or dig',
    };
  },
  nutrient_can: () => ({
    controls: [],
    hint: 'Feed a powered Moss Seeder',
    status: '1 water per litre',
  }),
};
