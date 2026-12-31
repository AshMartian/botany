export interface ExclusiveTestLock {
  readonly name: string;
  readonly mode: 'exclusive';
}

type Callback<T> = (lock: ExclusiveTestLock) => T | PromiseLike<T>;

// The default-exclusive request signature used by saves/mutex. This is a
// named FIFO, not a no-op lock or a complete implementation of LockManager.
// Unsupported overloads fail rather than silently dropping their semantics.
export class ExclusiveTestLocks {
  private readonly tails = new Map<string, Promise<void>>();

  request<T>(name: string, callback: Callback<T>): Promise<T>;
  request(name: unknown, callback: unknown, ...unsupported: unknown[]): Promise<unknown> {
    if (typeof name !== 'string' || typeof callback !== 'function' || unsupported.length) {
      return Promise.reject(
        new TypeError('ExclusiveTestLocks supports only request(name, callback).')
      );
    }
    const previous = this.tails.get(name) ?? Promise.resolve();
    const run = callback as Callback<unknown>;
    const result = previous.then(() => run(Object.freeze({ name, mode: 'exclusive' })));
    // A rejected callback releases ownership without poisoning its successors.
    const finished = result.then(
      () => undefined,
      () => undefined
    );
    this.tails.set(name, finished);
    void finished.then(() => {
      if (this.tails.get(name) === finished) this.tails.delete(name);
    });
    return result;
  }
}
