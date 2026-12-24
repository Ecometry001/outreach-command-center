import { useEffect, useRef, useState } from 'react';
import { CloudSun, Moon, Sparkles, Sun, Sunset } from 'lucide-react';
import { fetchSky, roughPlace, type Look, type LookPrefs } from '@/lib/look';

const LOOKS: { id: Look; name: string; icon: typeof Sun }[] = [{ id: 'day', name: 'Day', icon: Sun }, { id: 'evening', name: 'Evening', icon: Sunset }, { id: 'night', name: 'Night', icon: Moon }];

/** The small button at the top: change with the day by itself, or keep one look. */
export function LookMenu() {
  const [prefs, setPrefs] = useState<LookPrefs>({ mode: 'auto', weather: false });
  const [look, setLook] = useState<Look>('night');
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const box = useRef<HTMLDivElement>(null);

  const refresh = () => { if (window.__look) { setPrefs(window.__look.read()); setLook(window.__look.apply()); } };
  const update = (p: Partial<LookPrefs>) => { if (window.__look) { window.__look.save({ ...window.__look.read(), ...p }); refresh(); } };

  useEffect(() => {
    let off = false, trying = false;
    const tick = async () => {
      if (document.hidden) return;
      refresh();
      const p = window.__look?.read();
      if (!p?.weather || !p.place || trying || (p.until ?? 0) > Date.now()) return;
      trying = true;
      // On a failed answer, wait 15 minutes before asking again.
      const next = await fetchSky(p.place).catch(() => ({ sky: p.sky, until: Date.now() + 900_000 }));
      trying = false;
      if (!off && window.__look?.read().weather) update(next as Partial<LookPrefs>);
    };
    void tick();
    const timer = setInterval(tick, 60_000);
    document.addEventListener('visibilitychange', tick);
    return () => { off = true; clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); box.current?.querySelector('button')?.focus(); } };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); };
  }, [open]);

  function weather(on: boolean) {
    setNote('');
    if (!on) return update({ weather: false, place: undefined, sky: undefined, until: undefined });
    if (!('geolocation' in navigator)) return setNote('This device cannot share a location, so weather is not available.');
    setNote('Allow location when your browser asks…');
    navigator.geolocation.getCurrentPosition(async at => {
      const place = roughPlace(at.coords.latitude, at.coords.longitude);
      try { update({ weather: true, place, ...(await fetchSky(place)) }); setNote(''); }
      catch { update({ weather: true, place, until: Date.now() + 900_000 }); setNote('The weather could not load just now. It will try again.'); }
    }, () => setNote('Location was not allowed, so the look follows the time only.'), { timeout: 15_000, maximumAge: 3_600_000 });
  }

  const auto = prefs.mode === 'auto';
  const Icon = LOOKS.find(l => l.id === look)!.icon;
  return (
    <div className="look-menu" ref={box}>
      <button type="button" className="look-button" aria-label="Change the look" aria-expanded={open} title="Change the look" onClick={() => setOpen(!open)}><Icon size={17} />{auto && <i aria-hidden="true" />}</button>
      {open && <div className="look-panel" role="group" aria-label="App look">
        <label className="look-row"><span><Sparkles size={15} /><b>Change by itself</b><small>Bright in the day, warm at sunset, dark at night</small></span><input type="checkbox" role="switch" checked={auto} onChange={e => update({ mode: e.target.checked ? 'auto' : look })} /></label>
        <div className="look-choices">{LOOKS.map(({ id, name, icon: I }) => <button key={id} type="button" className={`look-choice ${id}`} aria-pressed={!auto && prefs.mode === id} onClick={() => update({ mode: id })}><span><I size={18} /></span>{name}</button>)}</div>
        <p>{auto ? `Now showing: ${LOOKS.find(l => l.id === look)!.name}. Pick one to keep it.` : 'Staying on this look until you change it.'}</p>
        <label className="look-row"><span><CloudSun size={15} /><b>Match my weather</b><small>Uses your rough location, kept on this device</small></span><input type="checkbox" role="switch" checked={prefs.weather} onChange={e => weather(e.target.checked)} /></label>
        {note && <p role="status">{note}</p>}
        {prefs.weather && <p className="look-credit">Weather from <a href="https://api.met.no/" target="_blank" rel="noreferrer">MET Norway</a> (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>)</p>}
      </div>}
    </div>
  );
}
