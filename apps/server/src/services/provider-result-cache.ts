/** Bounded cache that also shares simultaneous requests for the same key. */
export class ProviderResultCache<T> {
  private readonly entries = new Map<
    string,
    { promise: Promise<T>; expiresAt: number }
  >();

  constructor(
    private readonly now: () => Date,
    private readonly capacity: number,
  ) {}

  has(key: string): boolean {
    return (this.entries.get(key)?.expiresAt ?? 0) > this.now().getTime();
  }

  set(key: string, value: T, ttl: number): void {
    this.store(key, {
      promise: Promise.resolve(value),
      expiresAt: this.now().getTime() + ttl,
    });
  }

  delete(key: string): void {
    this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }

  load(
    key: string,
    fetch: () => Promise<T>,
    ttl: (result: T) => number,
    refresh = false,
  ): Promise<T> {
    const cached = this.entries.get(key);
    if (
      cached &&
      (cached.expiresAt === Number.POSITIVE_INFINITY ||
        (!refresh && cached.expiresAt > this.now().getTime()))
    )
      return cached.promise;

    const entry = {
      promise: Promise.resolve().then(fetch),
      expiresAt: Number.POSITIVE_INFINITY,
    };
    this.store(key, entry);
    void entry.promise.then(
      (result) => {
        entry.expiresAt = this.now().getTime() + ttl(result);
      },
      () => {
        if (this.entries.get(key) !== entry) return;
        if (cached && cached.expiresAt > this.now().getTime())
          this.entries.set(key, cached);
        else this.entries.delete(key);
      },
    );
    return entry.promise;
  }

  private store(
    key: string,
    entry: { promise: Promise<T>; expiresAt: number },
  ): void {
    this.entries.delete(key);
    this.entries.set(key, entry);
    if (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
  }
}
