/** Opt-in save namespace. A room never reads or overwrites the solo save. */
const selected =
  typeof location === 'undefined' ? '' : (new URL(location.href).searchParams.get('colony') ?? '');
export const worldScope = {
  code: /^[A-Z2-9]{8}$/.test(selected) ? selected : '',
  writing: false,
  receiving: false,
  booting: true,
  dirty: new Map<string, { db: string; store: string; key: string | number }>(),
  pending: new Set<Promise<unknown>>(),
  failures: [] as unknown[],
};
export const sharedActive = () => !!worldScope.code;
export const worldDatabaseName = (name: string) =>
  sharedActive() && ['game-inventory', 'game-buildings', 'game-terrain'].includes(name)
    ? `terraform-room-${worldScope.code}-${name}`
    : name;
export const sharedStorageKey = (key: string) =>
  /^terraform-(colony|quests?|experience|playtest|guidance)/.test(key);
const localWorldKey = (key: string) =>
  sharedStorageKey(key) ||
  [
    'playerGlobalPosition',
    'terraform_together_player_id',
    'terraform-personal-starship-v1',
    'terraform-navigation-v1',
  ].includes(key);
export function dirtyRecord(db: string, store: string, key: string | number) {
  if (!sharedActive() || worldScope.receiving || !worldScope.writing) return;
  worldScope.dirty.set(JSON.stringify([db, store, key]), { db, store, key });
}
export function assertSharedWrite() {
  if (sharedActive() && !worldScope.writing && !worldScope.booting)
    throw Error('This colony change needs a shared save. Retry when connected.');
}
export function trackSharedTask<T>(promise: Promise<T>, propagateFailure = true): Promise<T> {
  if (sharedActive() && worldScope.writing) {
    worldScope.pending.add(promise);
    void promise.then(
      () => worldScope.pending.delete(promise),
      (error) => {
        worldScope.pending.delete(promise);
        if (propagateFailure) worldScope.failures.push(error);
      }
    );
  }
  return promise;
}
if (sharedActive() && typeof Storage !== 'undefined') {
  const get = Storage.prototype.getItem,
    set = Storage.prototype.setItem,
    remove = Storage.prototype.removeItem;
  const keyFor = (storage: Storage, key: string) =>
    storage === localStorage && localWorldKey(key)
      ? `terraform-room-${worldScope.code}:${key}`
      : key;
  Storage.prototype.getItem = function (key) {
    return get.call(this, keyFor(this, key));
  };
  Storage.prototype.setItem = function (key, value) {
    set.call(this, keyFor(this, key), value);
    if (this === localStorage && sharedStorageKey(key)) dirtyRecord('local', 'state', key);
  };
  Storage.prototype.removeItem = function (key) {
    remove.call(this, keyFor(this, key));
    if (this === localStorage && sharedStorageKey(key)) dirtyRecord('local', 'state', key);
  };
}
