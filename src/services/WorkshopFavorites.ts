import { reactive } from 'vue';
import { equipment, favoriteName, readFrame, type Frame } from '@/models/common/character/Workshop';
import { deviceSaves, gameSaves, inventorySchema } from './GameSaves';
import { publishRecord, savedRecord } from './GameRecords';

const key = 'terraform-terr-a-favorites-v1';
export type Favorite = { name: string; frame: Frame; revision?: string };
export const normalizedName = (title: string) => title.trim().toLowerCase();
function readRows(saved: Favorite[] = []) {
  const allowed = equipment(Infinity, true, true, true);
  return saved.map((row) => ({ ...row, frame: readFrame(row.frame, allowed) }));
}
function sameDesign(row: Favorite, approved: Favorite) {
  return (
    row.name === approved.name &&
    row.revision === approved.revision &&
    (Object.keys(approved.frame) as (keyof Frame)[]).every(
      (field) => row.frame[field] === approved.frame[field]
    )
  );
}

function createFavorites() {
  const world = gameSaves(),
    device = deviceSaves();
  const state = reactive({
    name: '',
    inputRevision: 0,
    saving: false,
    feedback: '',
    rows: readRows(savedRecord<Favorite[]>(key)),
  });
  async function persist(title: string, frame?: Frame, target?: Favorite, quick = false) {
    if (state.saving || gameSaves() !== world || device !== deviceSaves()) return;
    const input = state.inputRevision;
    const approved = target && { ...target, frame: { ...target.frame } };
    const finish = device.trackAction();
    state.saving = true;
    try {
      const result = await device.database(inventorySchema).transaction(async (tx) => {
        const previous = await tx.readJSON<Favorite[]>(key, 'favorites');
        const rows = previous ?? [];
        let name = title;
        if (!name) {
          if (!frame) throw Error('Missing favorite design.');
          name = favoriteName(
            frame.paint,
            rows.map((row) => row.name.trim())
          );
        }
        const matches = rows.filter((row) => normalizedName(row.name) === normalizedName(name));
        // A conflict is a successful read. Never stage a put or poison the
        // checkpoint just because another tab changed the displayed target.
        if (
          approved
            ? matches.length !== 1 || !sameDesign(readRows(matches)[0], approved)
            : matches.length
        )
          return { rows: previous, conflict: true, name };
        const next = rows.filter((row) => row !== matches[0]);
        if (frame) next.unshift({ name, frame, revision: crypto.randomUUID() });
        await tx.saveJSON(key, next, 'favorites');
        return { rows: next, conflict: false, name };
      });
      if (world !== gameSaves() || device !== deviceSaves()) return;
      publishRecord(key, result.rows, device);
      state.rows = readRows(result.rows);
      if (result.conflict) {
        state.feedback = 'Favorites changed. Review the list and try again.';
        return;
      }
      state.feedback = frame
        ? 'Saved ' + result.name + ' to Favorites.'
        : 'Removed ' + result.name + ' from Favorites.';
      if (frame && !quick && input === state.inputRevision) {
        state.name = '';
        return true;
      }
    } catch {
      if (world === gameSaves()) state.feedback = 'Favorites not saved. Try again.';
    } finally {
      state.saving = false;
      finish();
    }
  }
  return { state, persist };
}

// A remounted workshop observes the same intent until its worker reply.
const sessions = new WeakMap<object, ReturnType<typeof createFavorites>>();
export function workshopFavorites() {
  const client = gameSaves();
  const session = sessions.get(client) ?? createFavorites();
  sessions.set(client, session);
  return session;
}
