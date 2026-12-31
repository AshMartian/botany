import type { Page } from '@playwright/test';

// Read the acknowledged row, including in tests against a compiled build.
// Do not consult the retained localStorage backup or create a missing store.
export function savedGameRecord(page: Page, key: string) {
  return page.evaluate(async (key) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('game-inventory');
      request.onupgradeneeded = () => request.transaction?.abort();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const text = await new Promise<string | undefined>((resolve, reject) => {
        const tx = db.transaction('game-json');
        const request = tx.objectStore('game-json').get(key);
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
      });
      return text === undefined ? undefined : JSON.parse(text);
    } finally {
      db.close();
    }
  }, key);
}
