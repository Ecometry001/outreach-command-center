import { beforeEach, describe, expect, it } from 'vitest';
import { LOOK_BOOT, roughPlace, skyFrom, type LookApi } from './look';
let api: LookApi, attrs: Record<string, string>, store: Record<string, string>, broken = false;
const boot = () => {
  attrs = {};
  const w = { localStorage: { getItem: (k: string) => { if (broken) throw new Error(); return store[k] ?? null; }, setItem: (k: string, v: string) => { if (broken) throw new Error(); store[k] = v; } } } as unknown as Window;
  const d = { documentElement: { setAttribute: (k: string, v: string) => { attrs[k] = v; }, removeAttribute: (k: string) => { delete attrs[k]; } }, querySelector: () => null, querySelectorAll: () => ['icon', 'icon2'].map(k => ({ getAttribute: () => attrs[k], setAttribute: (_: string, v: string) => { attrs[k] = v; } })) };
  new Function('window', 'document', LOOK_BOOT)(w, d); api = w.__look!;
};
beforeEach(() => { store = {}; broken = false; boot(); });
const auto = { mode: 'auto' as const, weather: false };
describe('look', () => {
  it('follows the clock, with or without a location', () => {
    const h = (hh: number, mm = 0) => [auto, { ...auto, weather: true, place: { lat: 6.5, lon: 3.4 } }].map(p => api.pick(new Date(2026, 11, 24, hh, mm), p)).join();
    const both = (l: string) => `${l},${l}`;
    expect([h(0), h(6, 29), h(6, 30), h(13, 59), h(14), h(19, 59), h(20), h(23, 59)]).toEqual(['night', 'night', 'day', 'day', 'evening', 'evening', 'night', 'night'].map(both));
  });
  it('keeps one look when asked, and remembers it', () => {
    api.save({ mode: 'evening', weather: false }); expect(attrs['data-look']).toBe('evening');
    boot(); expect(attrs['data-look']).toBe('evening');
  });
  it('changes the browser tab icon with the look', () => {
    const icons = (['day', 'evening', 'night'] as const).map(mode => { api.save({ mode, weather: false }); return decodeURIComponent(attrs['icon']!); });
    expect(icons[0]).toContain('#00a37a'); expect(new Set(icons).size).toBe(3); expect(attrs['icon2']).toBe(attrs['icon']);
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
