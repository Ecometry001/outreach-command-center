import { describe, expect, it } from 'vitest';
import { SEND_LIMITS, createSendGuard, dayCap, judge } from './send-guard';

describe('dayCap', () => {
  it('gives follow-ups room above the daily setting', () => {
    expect(dayCap(170)).toBe(270);
    expect(dayCap(200)).toBe(300);
  });
  it('never goes above the hard ceiling, even for a big setting', () => {
    expect(dayCap(500)).toBe(SEND_LIMITS.dayMax);
    expect(dayCap(2000)).toBe(SEND_LIMITS.dayMax);
  });
  it('copes with bad numbers', () => {
    expect(dayCap(0)).toBe(1 + SEND_LIMITS.dayExtra);
    expect(dayCap(Number.NaN)).toBe(1 + SEND_LIMITS.dayExtra);
  });
});

describe('minimum interval', () => {
  it('never lets a campaign promise more than the hourly cap allows', () => {
    expect(SEND_LIMITS.minIntervalSeconds).toBe(144);
    expect(3600 / SEND_LIMITS.minIntervalSeconds).toBeLessThanOrEqual(SEND_LIMITS.perHour);
  });
});

describe('judge', () => {
  it('lets a quiet inbox send', () => {
    expect(judge({ lastHour: 3, last24h: 80 }, 200)).toEqual({ ok: true });
  });
  it('holds an inbox that sent too much this hour', () => {
    expect(judge({ lastHour: SEND_LIMITS.perHour, last24h: 40 }, 200)).toMatchObject({ ok: false, reason: 'hour' });
  });
  it('holds an inbox that reached its 24-hour cap, follow-ups included', () => {
    expect(judge({ lastHour: 1, last24h: 300 }, 200)).toMatchObject({ ok: false, reason: 'day' });
    expect(judge({ lastHour: 1, last24h: 299 }, 200)).toEqual({ ok: true });
  });
  it('the 24-hour cap wins when both are reached', () => {
    expect(judge({ lastHour: 99, last24h: 999 }, 200)).toMatchObject({ reason: 'day' });
  });
});

describe('createSendGuard', () => {
  const make = (counts: (id: string) => Promise<{ lastHour: number; last24h: number }>) =>
    createSendGuard({ dailyLimit: async () => 200, counts });

  it('reads the counts once per inbox and then counts its own sends', async () => {
    let reads = 0;
    const guard = make(async () => { reads += 1; return { lastHour: SEND_LIMITS.perHour - 2, last24h: 10 }; });
    expect(await guard.check('a')).toEqual({ ok: true });
    guard.recordSent('a');
    expect(await guard.check('a')).toEqual({ ok: true });
    guard.recordSent('a');
    expect(await guard.check('a')).toMatchObject({ ok: false, reason: 'hour' });
    expect(reads).toBe(1);
  });

  it('keeps inboxes separate', async () => {
    const guard = make(async id => (id === 'busy' ? { lastHour: 25, last24h: 25 } : { lastHour: 0, last24h: 0 }));
    expect(await guard.check('busy')).toMatchObject({ ok: false });
    expect(await guard.check('quiet')).toEqual({ ok: true });
  });

  it('refuses to send when the counts cannot be read', async () => {
    const guard = make(async () => { throw new Error('database down'); });
    expect(await guard.check('a')).toEqual({ ok: false, reason: 'error', waitSeconds: 300 });
  });

  it('refuses to send when the daily setting cannot be read', async () => {
    const guard = createSendGuard({ dailyLimit: async () => { throw new Error('nope'); }, counts: async () => ({ lastHour: 0, last24h: 0 }) });
    expect(await guard.check('a')).toMatchObject({ ok: false, reason: 'error' });
  });

  it('ignores recordSent for an inbox it has not checked', () => {
    const guard = make(async () => ({ lastHour: 0, last24h: 0 }));
    expect(() => guard.recordSent('unknown')).not.toThrow();
  });
});
