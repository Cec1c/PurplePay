type Entry = { value: unknown; at: number; bytes: number };
type Pending = {
  controller: AbortController;
  promise: Promise<unknown>;
  revision: number;
  clearEpoch: number;
};
/** In-memory, bounded LRU for read-only views. No payment state or credentials. */
export class QueryCache {
  private entries = new Map<string, Entry>();
  private pending = new Map<string, Pending>();
  private keyRevisions = new Map<string, number>();
  private bytes = 0;
  private clearEpoch = 0;
  private capacity: number;
  private budget: number;
  private clock: () => number;
  constructor(
    capacity = 32,
    budget = 2 * 1024 * 1024,
    clock = () => Date.now(),
  ) {
    this.capacity = capacity;
    this.budget = budget;
    this.clock = clock;
  }
  private bumpRevision(key: string): number {
    const next = (this.keyRevisions.get(key) ?? 0) + 1;
    this.keyRevisions.set(key, next);
    return next;
  }
  peek<T>(key: string, age = 15000): T | undefined {
    const entry = this.entries.get(key);
    if (!entry || this.clock() - entry.at >= age) return;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return structuredClone(entry.value) as T;
  }
  peekAny<T>(
    key: string,
    freshAge = 15000,
  ): { value: T; fresh: boolean; at: number } | undefined {
    const entry = this.entries.get(key);
    if (!entry) return;
    return {
      value: structuredClone(entry.value) as T,
      fresh: this.clock() - entry.at < freshAge,
      at: entry.at,
    };
  }
  seed<T>(key: string, value: T, at = 0) {
    if (this.entries.has(key)) return;
    const bytes = new TextEncoder().encode(JSON.stringify(value)).length;
    if (bytes > this.budget) return;
    while (
      this.entries.size >= this.capacity ||
      this.bytes + bytes > this.budget
    ) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.bytes -= this.entries.get(oldest)!.bytes;
      this.entries.delete(oldest);
    }
    this.entries.set(key, {
      value: structuredClone(value),
      at,
      bytes,
    });
    this.bytes += bytes;
  }
  invalidate() {
    this.clearEpoch++;
    this.entries.clear();
    this.bytes = 0;
    for (const flight of this.pending.values()) flight.controller.abort();
    this.pending.clear();
  }
  async get<T>(
    key: string,
    load: (signal: AbortSignal) => Promise<T>,
    options: { force?: boolean } = {},
  ): Promise<T> {
    if (!options.force) {
      const value = this.peek<T>(key);
      if (value !== undefined) return value;
    }
    let flight = !options.force ? this.pending.get(key) : undefined;
    if (!flight) {
      const controller = new AbortController();
      const startClearEpoch = this.clearEpoch;
      const startRevision = options.force
        ? this.bumpRevision(key)
        : (this.keyRevisions.get(key) ?? 0);
      const owner: Pending = {
        controller,
        promise: Promise.resolve(),
        revision: startRevision,
        clearEpoch: startClearEpoch,
      };
      owner.promise = Promise.resolve()
        .then(() => load(controller.signal))
        .then((result) => {
          controller.signal.throwIfAborted();
          if (
            this.clearEpoch !== startClearEpoch ||
            (this.keyRevisions.get(key) ?? 0) !== startRevision
          ) {
            return result;
          }
          const bytes = new TextEncoder().encode(JSON.stringify(result)).length;
          const old = this.entries.get(key);
          if (old) {
            this.bytes -= old.bytes;
            this.entries.delete(key);
          }
          if (bytes <= this.budget) {
            while (
              this.entries.size >= this.capacity ||
              this.bytes + bytes > this.budget
            ) {
              const oldest = this.entries.keys().next().value!;
              this.bytes -= this.entries.get(oldest)!.bytes;
              this.entries.delete(oldest);
            }
            this.entries.set(key, {
              value: structuredClone(result),
              at: this.clock(),
              bytes,
            });
            this.bytes += bytes;
          }
          this.bumpRevision(key);
          return result;
        })
        .finally(() => {
          if (this.pending.get(key) === owner) this.pending.delete(key);
        });
      if (this.pending.size >= this.capacity) {
        const oldest = this.pending.keys().next().value!;
        this.pending.get(oldest)!.controller.abort();
        this.pending.delete(oldest);
      }
      this.pending.set(key, owner);
      flight = owner;
    }
    return structuredClone(await flight.promise) as T;
  }
}
