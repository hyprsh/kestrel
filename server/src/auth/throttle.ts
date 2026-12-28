const windowMs = 15 * 60_000;
const freeTries = 5;
const baseMs = 5000;

/**
 * Slows password guessing per client address, in memory. Five failures within 15 minutes start a backoff of 5 s that
 * doubles up to 15 minutes; a success forgets the address.
 */
export function createThrottle(now: () => number) {
  const clients = new Map<
    string,
    { failures: number; last: number; until: number }
  >();
  return {
    /** How long this address must still wait, in milliseconds. */
    wait: (ip: string) => Math.max(0, (clients.get(ip)?.until ?? 0) - now()),
    fail(ip: string): void {
      const at = now();
      // Forget quiet addresses, so the map cannot grow without bound.
      for (const [key, seen] of clients)
        if (at - seen.last > windowMs && at >= seen.until) clients.delete(key);
      const seen = clients.get(ip) ?? { failures: 0, last: at, until: 0 };
      seen.failures++;
      seen.last = at;
      if (seen.failures >= freeTries)
        seen.until =
          at + Math.min(baseMs * 2 ** (seen.failures - freeTries), windowMs);
      clients.set(ip, seen);
    },
    reset: (ip: string) => void clients.delete(ip),
  };
}
