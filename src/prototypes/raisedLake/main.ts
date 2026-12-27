import { createLabView } from './view';
import { LakeBridge } from './bridge';
import { LakeRepository, type SavedLake } from './persistence';
import type { LabSnapshot } from './types';

const root = document.querySelector<HTMLElement>('#raised-lake');
if (!root) throw new Error('Raised-lake mount is missing.');
let last: LabSnapshot | null = null;
let loaded = false;
let busy = false;
let replacing = false;
let dirty = false;
let disposed = false;
let autoSaveEnabled = true;
let pendingOperations = 0;
let committedSaves = 0;
let lastSavedAt: string | null = null;
let sequence: Promise<unknown> = Promise.resolve();
const repository = new LakeRepository();

const view = createLabView(root, {
  dig: (dig) => {
    if (loaded && !replacing) {
      bridge.send({ type: 'dig', dig });
      dirty = true;
    }
  },
  pause: (paused) => {
    if (loaded && !replacing) bridge.send({ type: 'pause', paused });
  },
  speed: (speed) => {
    if (loaded && !replacing) bridge.send({ type: 'speed', speed });
  },
  save: () =>
    operate(async () => {
      view.status('Saving lake…');
      const save = await bridge.export();
      await commit(save);
      autoSaveEnabled = true;
      view.status('Saved on this browser. Reload restores this checkpoint, paused.');
    }),
  reload: () =>
    operate(async () => {
      const save = await repository.load();
      if (!save) throw new Error('No saved lake yet. Use Save first.');
      await bridge.replace({ type: 'init', save, paused: true });
      dirty = false;
      loaded = true;
      autoSaveEnabled = true;
      view.status('Saved lake restored, paused. No water advanced while the lab was closed.');
    }, true),
  reset: () =>
    operate(async () => {
      await bridge.replace({ type: 'reset', paused: true });
      loaded = true;
      dirty = true;
      const save = await bridge.export();
      await commit(save);
      autoSaveEnabled = true;
      view.status('Fresh lake saved. Dig the marked saddle, then press Play.');
    }, true),
});

const bridge = new LakeBridge(
  (snapshot) => {
    if (last && snapshot.revision !== last.revision) dirty = true;
    last = snapshot;
    view.update(snapshot);
  },
  (message) => {
    autoSaveEnabled = false;
    view.status(message, true);
  }
);

async function commit(save: SavedLake) {
  await repository.save(save);
  committedSaves++;
  lastSavedAt = save.savedAt;
  // A newer edit may be queued/applied before its throttled snapshot arrives.
  dirty = last?.revision !== save.revision || bridge.diagnostics().pendingCommands > 0;
}

function operate(action: () => Promise<void>, blocksInput = false): Promise<void> {
  pendingOperations++;
  const result = sequence
    .catch(() => undefined)
    .then(async () => {
      busy = true;
      replacing = blocksInput;
      try {
        await action();
      } catch (error) {
        autoSaveEnabled = false;
        view.status(error instanceof Error ? error.message : String(error), true);
        throw error;
      } finally {
        busy = false;
        replacing = false;
        pendingOperations--;
        queueMicrotask(saveHiddenIfNeeded);
      }
    });
  sequence = result;
  return result;
}

// Read-only validation hooks; all excavation and simulation control use normal UI.
Object.defineProperty(window, '__RAISED_LAKE__', {
  configurable: true,
  value: Object.freeze({
    getState: () => (last ? structuredClone(last) : null),
    getDiagnostics: () => ({
      ...bridge.diagnostics(),
      ready: loaded,
      busy,
      replacing,
      dirty,
      pendingSaves: pendingOperations,
      committedSaves,
      lastSavedAt,
      saveDatabase: 'terraform-raised-lake-v1',
      offlineAdvance: false,
    }),
  }),
});

async function start() {
  busy = true;
  view.status('Loading the lake…');
  try {
    const save = await repository.load();
    await bridge.replace({ type: 'init', save: save ?? undefined, paused: true });
    loaded = true;
    dirty = false;
    view.status(
      save
        ? 'Saved lake restored, paused.'
        : 'Finite lake ready. Dig the marked saddle, then press Play.'
    );
  } catch (error) {
    // Never silently replace an unreadable save with a fresh fixture.
    autoSaveEnabled = false;
    view.status(
      `${error instanceof Error ? error.message : String(error)} Use Reset lab to explicitly start a new lake.`,
      true
    );
  } finally {
    busy = false;
  }
}

const autosave = setInterval(() => {
  if (!loaded || busy || !dirty || !autoSaveEnabled || disposed) return;
  void operate(async () => {
    try {
      await commit(await bridge.export());
    } catch (error) {
      autoSaveEnabled = false;
      view.status(
        `Autosave failed; use Save to retry. ${error instanceof Error ? error.message : String(error)}`,
        true
      );
    }
  }).catch(() => undefined);
}, 10000);

function saveHiddenIfNeeded() {
  if (
    document.hidden &&
    loaded &&
    !busy &&
    pendingOperations === 0 &&
    (dirty || last?.paused === false) &&
    autoSaveEnabled
  )
    void operate(async () => {
      await commit(await bridge.export());
    }).catch(() => undefined);
}

const visibility = () => {
  if (!document.hidden || !loaded) return;
  bridge.send({ type: 'pause', paused: true });
  saveHiddenIfNeeded();
};
document.addEventListener('visibilitychange', visibility);
window.addEventListener('pagehide', () => {
  if (loaded) bridge.send({ type: 'pause', paused: true });
});

if (import.meta.hot)
  import.meta.hot.dispose(() => {
    disposed = true;
    clearInterval(autosave);
    document.removeEventListener('visibilitychange', visibility);
    bridge.dispose();
    view.dispose();
    void repository.close();
  });
sequence = start();
