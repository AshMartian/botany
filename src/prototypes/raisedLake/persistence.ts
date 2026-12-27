export const LAKE_DATABASE = 'terraform-raised-lake-v1';
export const LAKE_STORE = 'saves';
export const LAKE_SAVE_KEY = 'current';

export interface SavedLake {
  version: 1;
  savedAt: string;
  model: unknown;
  paused: boolean;
  speed: 1 | 2 | 4;
  revision: number;
}

/** Model validation belongs to HydroModel.restore before any state is installed. */
export function readSavedLake(value: unknown): SavedLake {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('This is not a raised-lake save.');
  const save = value as Partial<SavedLake>;
  if (save.version !== 1) throw new Error('Unsupported raised-lake save version.');
  if (
    typeof save.savedAt !== 'string' ||
    !Number.isFinite(Date.parse(save.savedAt)) ||
    typeof save.paused !== 'boolean' ||
    ![1, 2, 4].includes(save.speed as number) ||
    !Number.isSafeInteger(save.revision) ||
    (save.revision as number) < 0 ||
    !save.model ||
    typeof save.model !== 'object' ||
    Array.isArray(save.model)
  )
    throw new Error('The raised-lake save is incomplete or damaged.');
  return save as SavedLake;
}

/** One atomic IndexedDB record; never touches mission saves or localStorage. */
export class LakeRepository {
  private opening?: Promise<IDBDatabase>;
  private expectedToken: string | null | undefined;

  constructor(private readonly factory: IDBFactory = indexedDB) {}

  private token(record: unknown): string | null {
    if (record === undefined) return null;
    if (!record || typeof record !== 'object') return 'damaged-record';
    const revision = (record as { _storageRevision?: unknown })._storageRevision;
    return revision === undefined ? 'legacy' : `revision:${JSON.stringify(revision)}`;
  }

  private open(): Promise<IDBDatabase> {
    if (this.opening) return this.opening;
    this.opening = new Promise<IDBDatabase>((resolve, reject) => {
      let rejected = false;
      const request = this.factory.open(LAKE_DATABASE, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(LAKE_STORE))
          request.result.createObjectStore(LAKE_STORE);
      };
      request.onerror = () => reject(request.error ?? new Error('Cannot open lake storage.'));
      request.onblocked = () => {
        rejected = true;
        reject(new Error('Lake storage is blocked. Close other copies of this lab and try again.'));
      };
      request.onsuccess = () => {
        const db = request.result;
        if (rejected) {
          db.close();
          return;
        }
        db.onversionchange = () => {
          db.close();
          this.opening = undefined;
        };
        resolve(db);
      };
    }).catch((error) => {
      this.opening = undefined;
      throw error;
    });
    return this.opening;
  }

  async load(): Promise<SavedLake | null> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(LAKE_STORE, 'readonly');
      const request = transaction.objectStore(LAKE_STORE).get(LAKE_SAVE_KEY);
      transaction.oncomplete = () => {
        try {
          const record = request.result;
          // Remember identity even for a damaged payload, allowing an explicit reset
          // while refusing to overwrite a checkpoint changed since that read.
          this.expectedToken = this.token(record);
          if (record === undefined) {
            resolve(null);
            return;
          }
          const storageRevision = record?._storageRevision;
          if (
            storageRevision !== undefined &&
            (!Number.isSafeInteger(storageRevision) || storageRevision < 0)
          )
            throw new Error('The lake checkpoint storage revision is damaged.');
          const saved = readSavedLake(record);
          resolve({
            version: saved.version,
            savedAt: saved.savedAt,
            model: saved.model,
            paused: saved.paused,
            speed: saved.speed,
            revision: saved.revision,
          });
        } catch (error) {
          reject(error);
        }
      };
      transaction.onabort = () =>
        reject(transaction.error ?? new Error('Lake load was interrupted.'));
      transaction.onerror = () => {
        /* onabort supplies the transaction result. */
      };
    });
  }

  async save(value: unknown): Promise<void> {
    const save = readSavedLake(value);
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(LAKE_STORE, 'readwrite');
      let failure: unknown;
      let committedToken: string | null = null;
      transaction.oncomplete = () => {
        this.expectedToken = committedToken;
        resolve();
      };
      transaction.onabort = () =>
        reject(
          failure ?? transaction.error ?? new Error('Lake save failed; the prior save is retained.')
        );
      transaction.onerror = () => {
        /* A failed put aborts the whole transaction. */
      };
      const store = transaction.objectStore(LAKE_STORE);
      const request = store.get(LAKE_SAVE_KEY);
      request.onsuccess = () => {
        try {
          const actualToken = this.token(request.result);
          if (
            (this.expectedToken === undefined && actualToken !== null) ||
            (this.expectedToken !== undefined && actualToken !== this.expectedToken)
          )
            throw new Error(
              'Another tab saved a newer lake. Reload save before saving or resetting here.'
            );
          const previous = request.result?._storageRevision;
          const revision = Number.isSafeInteger(previous) && previous >= 0 ? previous + 1 : 1;
          if (!Number.isSafeInteger(revision))
            throw new Error('Lake checkpoint storage revision is exhausted.');
          const record = { ...save, _storageRevision: revision };
          committedToken = this.token(record);
          store.put(record, LAKE_SAVE_KEY);
        } catch (error) {
          failure = error;
          transaction.abort();
        }
      };
    });
  }

  async close(): Promise<void> {
    const pending = this.opening;
    this.opening = undefined;
    if (pending) (await pending).close();
  }
}
