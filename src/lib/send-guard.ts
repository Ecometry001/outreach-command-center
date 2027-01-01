// Safety limits for one sending inbox. Counted over EVERY email the inbox sends (first emails and
// follow-ups, all campaigns together), so a big backlog of follow-ups can never push an inbox past
// what Gmail allows. Pure logic, no database: the engine supplies the counts.

const PER_HOUR = 25;

export const SEND_LIMITS = {
  /** Most emails one inbox may send in any rolling hour, across all campaigns. */
  perHour: PER_HOUR,
  /** Room above the inbox's own "new emails per day" setting, for follow-ups. */
  dayExtra: 100,
  /** Hard ceiling in any rolling 24 hours, whatever the inbox setting says. Gmail blocks at about 500. */
  dayMax: 350,
  /** No campaign should be set to send faster than this per inbox, so the campaign form never promises more than the hourly cap allows. */
  minIntervalSeconds: Math.ceil(3600 / PER_HOUR),
} as const;

/** Most emails of any kind an inbox may send in a rolling 24 hours. */
export const dayCap = (dailyLimit: number) =>
  Math.min(SEND_LIMITS.dayMax, Math.max(1, Math.floor(Number.isFinite(dailyLimit) ? dailyLimit : 1)) + SEND_LIMITS.dayExtra);

export type Counts = { lastHour: number; last24h: number };
export type Verdict = { ok: true } | { ok: false; reason: 'hour' | 'day' | 'error'; waitSeconds: number };

export function judge(counts: Counts, dailyLimit: number): Verdict {
  if (counts.last24h >= dayCap(dailyLimit)) return { ok: false, reason: 'day', waitSeconds: 30 * 60 };
  if (counts.lastHour >= SEND_LIMITS.perHour) return { ok: false, reason: 'hour', waitSeconds: 10 * 60 };
  return { ok: true };
}

export type GuardDeps = {
  dailyLimit: (inboxId: string) => Promise<number>;
  /** Must throw if the counts cannot be read. The guard then refuses to send, instead of guessing. */
  counts: (inboxId: string) => Promise<Counts>;
};

export function createSendGuard(deps: GuardDeps) {
  const cache = new Map<string, Counts>();
  return {
    async check(inboxId: string): Promise<Verdict> {
      try {
        let counts = cache.get(inboxId);
        if (!counts) {
          counts = await deps.counts(inboxId);
          cache.set(inboxId, counts);
        }
        return judge(counts, await deps.dailyLimit(inboxId));
      } catch {
        return { ok: false, reason: 'error', waitSeconds: 5 * 60 };
      }
    },
    /** Call after an email actually went out, so later checks in the same run see it. */
    recordSent(inboxId: string) {
      const counts = cache.get(inboxId);
      if (counts) { counts.lastHour += 1; counts.last24h += 1; }
    },
  };
}
