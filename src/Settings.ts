const pendingPrefix = 'DroidBallon:pending:';
const defaults = [1000, 900, 800, 700, 600, 500, 400, 300, 200, 100];

function topTen(scores: number[]): number[] {
  return scores.sort((a, b) => b - a).slice(0, 10);
}

function readRanking(key: string): { highScores: number[]; mergedKeys: string[] } {
  const value = localStorage.getItem(key);
  const empty = { highScores: [], mergedKeys: [] };
  if (!value) return empty;
  try {
    const { highScores, mergedKeys } = JSON.parse(value);
    if (!Array.isArray(highScores)) return empty;
    return {
      highScores: highScores.filter((n): n is number =>
        typeof n === 'number' && Number.isFinite(n) && n >= 0),
      mergedKeys: Array.isArray(mergedKeys) ? mergedKeys : [],
    };
  } catch { return empty; }
}

/** Keeps the original localStorage key and reads legacy rankings without mergedKeys. */
export class Settings {
  private pendingScores: number[] = [];
  highScores = [...defaults];

  private refresh(): string[] {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(pendingPrefix)) keys.push(key);
    }
    const { highScores, mergedKeys } = readRanking('highScores');
    const unmerged = keys.filter(key => !mergedKeys.includes(key));
    this.highScores = topTen([
      ...(highScores.length ? highScores : defaults),
      ...unmerged.flatMap(key => readRanking(key).highScores),
      ...this.pendingScores,
    ]);
    return keys;
  }

  load(): void {
    try {
      this.refresh();
    } catch { /* Keep the current ranking when storage is blocked. */ }
  }

  addScore(score: number): void {
    this.pendingScores = topTen([...this.pendingScores, score]);
    this.highScores = topTen([...this.highScores, score]);
  }

  private writeRanking(keys: string[]): void {
    const highScores = this.highScores;
    try {
      // Commit the IDs with the ranking so interrupted cleanup cannot replay a score.
      localStorage.setItem('highScores', JSON.stringify({
        highScores, mergedKeys: keys.length ? keys : undefined,
      }));
    } catch (error) {
      if (!keys.length || !(error instanceof DOMException && error.name === 'QuotaExceededError')) {
        throw error;
      }
      // Only the legacy ranking may fit. Restore the journal if even that write fails.
      const backup = keys.map(key => [key, localStorage.getItem(key)] as const);
      try {
        for (const key of keys) localStorage.removeItem(key);
        localStorage.setItem('highScores', JSON.stringify({ highScores }));
      } catch (retryError) {
        for (const [key, value] of backup) {
          if (value !== null) localStorage.setItem(key, value);
        }
        throw retryError;
      }
    }
  }

  async save(): Promise<void> {
    const persist = () => {
      try {
        const keys = this.refresh();
        this.writeRanking(keys);
        this.pendingScores = [];
        for (const key of keys) localStorage.removeItem(key);
      } catch { /* Keep pending scores for the next save. */ }
    };
    try {
      const locks = globalThis.navigator?.locks;
      if (!locks) return persist();
      // A tab can close before its lock callback runs. Give each save its own durable key.
      if (this.pendingScores.length) {
        try {
          localStorage.setItem(pendingPrefix + crypto.randomUUID(),
            JSON.stringify({ highScores: this.pendingScores }));
          this.pendingScores = [];
        } catch { /* Updating the existing ranking may still fit the quota. */ }
      }
      await locks.request('DroidBallon:highScores', persist);
    } catch { /* Lock access may be blocked. Keep scores in memory. */ }
  }
}
