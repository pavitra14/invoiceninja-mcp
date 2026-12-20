/**
 * In-memory limiter for failed sign-ins: a per-IP window plus a global cap,
 * so spoofed IPs cannot brute-force the password either.
 */
export class FailureLimiter {
  private readonly perIp = new Map<string, number[]>();
  private global: number[] = [];

  constructor(
    private readonly perIpMax = 5,
    private readonly perIpWindowMs = 15 * 60_000,
    private readonly globalMax = 30,
    private readonly globalWindowMs = 60 * 60_000,
    private readonly clock: () => number = Date.now,
  ) {}

  blocked(ip: string): boolean {
    const t = this.clock();
    this.global = this.global.filter((x) => t - x < this.globalWindowMs);
    const mine = (this.perIp.get(ip) ?? []).filter((x) => t - x < this.perIpWindowMs);
    if (mine.length) this.perIp.set(ip, mine);
    else this.perIp.delete(ip);
    return mine.length >= this.perIpMax || this.global.length >= this.globalMax;
  }

  fail(ip: string): void {
    const t = this.clock();
    this.perIp.set(ip, [...(this.perIp.get(ip) ?? []), t]);
    this.global.push(t);
  }
}

/** Remembers used one-time values (auth code ids) until they expire. */
export class UsedSet {
  private readonly items = new Map<string, number>();

  has(id: string): boolean {
    this.prune();
    return this.items.has(id);
  }

  add(id: string, expiresAtSec: number): void {
    this.items.set(id, expiresAtSec);
  }

  private prune() {
    const t = Math.floor(Date.now() / 1000);
    for (const [k, exp] of this.items) if (exp < t) this.items.delete(k);
  }
}
