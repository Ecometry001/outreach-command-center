import { beforeEach, describe, expect, it } from 'vitest';
import { LOOK_BOOT, roughPlace, skyFrom, type LookApi } from './look';
let api: LookApi, attrs: Record<string, string>, store: Record<string, string>, broken = false;
const boot = () => {
  attrs = {};
  const w = { localStorage: { getItem: (k: string) => { if (broken) throw new Error(); return store[k] ?? null; }, setItem: (k: string, v: string) => { if (broken) throw new Error(); store[k] = v; } } } as unknown as Window;
  const d = { documentElement: { setAttribute: (k: string, v: string) => { attrs[k] = v; }, removeAttribute: (k: string) => { delete attrs[k]; } }, querySelector: () => null };
  new Function('window', 'document', LOOK_BOOT)(w, d); api = w.__look!;
};
beforeEach(() => { store = {}; broken = false; boot(); });
const lagos = { lat: 6.5, lon: 3.4 }, auto = { mode: 'auto' as const, weather: false };
const at = (iso: string) => new Date(iso);
describe('look', () => {
  it('follows the clock without a location', () => {
    const h = (hh: number, mm = 0) => api.pick(new Date(2026, 11, 24, hh, mm), auto);
    expect([h(5), h(6, 30), h(12), h(17, 29), h(17, 30), h(19, 29), h(19, 30), h(23)]).toEqual(['night', 'day', 'day', 'day', 'evening', 'evening', 'night', 'night']);
  });
  it('follows the real sun with a location', () => {
    const p = { ...auto, place: lagos }; // sunrise about 05:55 UTC, sunset about 17:39 UTC
    expect(['2026-12-24T04:30Z', '2026-12-24T06:30Z', '2026-12-24T12:00Z', '2026-12-24T17:20Z', '2026-12-24T17:50Z', '2026-12-24T19:00Z'].map(t => api.pick(at(t), p))).toEqual(['night', 'day', 'day', 'evening', 'evening', 'night']);
    expect(Math.abs(api.height(at('2026-12-24T17:39Z'), 6.5, 3.4))).toBeLessThan(2);
    expect(api.height(at('2026-06-21T12:00Z'), 51.48, 0)).toBeCloseTo(62, 0);
  });
  it('keeps one look when asked, and remembers it', () => {
    api.save({ mode: 'evening', weather: false }); expect(attrs['data-look']).toBe('evening');
    boot(); expect(attrs['data-look']).toBe('evening');
  });
  it('shows weather only when on and fresh', () => {
    api.save({ mode: 'day', weather: true, sky: 'rain', until: Date.now() + 1000 }); expect(attrs['data-sky']).toBe('rain');
    api.save({ mode: 'day', weather: true, sky: 'rain', until: Date.now() - 3 * 3600e3 }); expect(attrs['data-sky']).toBeUndefined();
    api.save({ mode: 'day', weather: false, sky: 'rain', until: Date.now() + 1000 }); expect(attrs['data-sky']).toBeUndefined();
  });
  it('still works with bad or blocked storage', () => {
    store['outreacher-look'] = '{oops'; boot(); expect(['day', 'evening', 'night']).toContain(attrs['data-look']);
    broken = true; boot(); api.save({ mode: 'night', weather: false }); expect(attrs['data-look']).toBe('night');
  });
  it('reads weather codes and hides the exact place', () => {
    expect(['clearsky_day', 'partlycloudy_night', 'cloudy', 'fog', 'lightrainshowers_day', 'heavysnow', 'sleet', ''].map(skyFrom)).toEqual(['clear', 'clear', 'cloudy', 'cloudy', 'rain', 'snow', 'snow', 'clear']);
    expect(roughPlace(6.52437, 3.37921)).toEqual({ lat: 6.5, lon: 3.4 });
  });
});
