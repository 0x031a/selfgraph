export class EmbeddingCache {
  private readonly entries = new Map<string, readonly [string, Float64Array, number]>();
  private usedBytes = 0;

  constructor(private readonly maxBytes = 64 * 1024 ** 2) {}

  get bytesUsed(): number {
    return this.usedBytes;
  }

  get size(): number {
    return this.entries.size;
  }

  /**
   * Return a cached vector only if its text, model and width still match.
   *
   * @param key (string): the encoded namespace and entity id.
   * @param fingerprint (string): the digest of the entity text and embedder model.
   * @param width (number): the number of coordinates the query vector has.
   * @return (Float64Array | undefined): the cached vector, when usable.
   */
  get(key: string, fingerprint: string, width: number): Float64Array | undefined {
    const entry = this.entries.get(key);
    if (entry?.[0] === fingerprint && entry[1].length === width) return entry[1];
    return undefined;
  }

  /**
   * Keep a packed vector, charging for its coordinates, keys and entry overhead.
   *
   * @param key (string): the encoded namespace and entity id.
   * @param fingerprint (string): the digest of the entity text and embedder model.
   * @param vector (ArrayLike<number>): the full precision coordinates to cache.
   * @param evict (boolean): whether a newly embedded vector can displace existing entries.
   * @return (void): nothing.
   */
  put(key: string, fingerprint: string, vector: ArrayLike<number>, evict: boolean): void {
    const old = this.entries.get(key);
    if (old !== undefined) {
      this.entries.delete(key);
      this.usedBytes -= old[2];
    }
    const charge = Float64Array.BYTES_PER_ELEMENT * vector.length + 2 * (key.length + fingerprint.length) + 256;
    if (charge > this.maxBytes || (!evict && this.usedBytes + charge > this.maxBytes)) return;
    for (const [id, entry] of this.entries) {
      if (this.usedBytes + charge <= this.maxBytes) break;
      this.entries.delete(id);
      this.usedBytes -= entry[2];
    }
    this.entries.set(key, [fingerprint, new Float64Array(vector), charge]);
    this.usedBytes += charge;
  }
}
