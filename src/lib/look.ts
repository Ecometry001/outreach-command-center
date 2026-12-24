/**
 * The app's look: day (6:30 AM to 2 PM), evening (2 PM to 8 PM) or night, on the person's own clock. The weather only moves the background light.
 * LOOK_BOOT runs in <head> before the first paint, so pages never flash the wrong colours.
 * It keeps everything in one place on window.__look; the menu in the top bar only calls it.
 */
export type Look = 'day' | 'evening' | 'night';
export type Sky = 'clear' | 'cloudy' | 'rain' | 'snow';
export type LookPrefs = { mode: 'auto' | Look; weather: boolean; place?: { lat: number; lon: number } | undefined; sky?: Sky | undefined; until?: number | undefined };
export type LookApi = {
  read: () => LookPrefs;
  save: (p: LookPrefs) => void;
  pick: (now: Date, p: LookPrefs) => Look;
  apply: () => Look;
};
declare global { interface Window { __look?: LookApi } }

export const LOOK_BOOT = `(function(w,d){
var KEY='outreacher-look',LOOKS=['day','evening','night'],memory=null,BAR={day:'#eef7f2',evening:'#2a161b',night:'#06100c'};
var TILE={day:['#00a37a','#00a37a','#fff'],evening:['#ff9a3d','#e0301e','#fff'],night:['#0b3a2b','#041a12','#4ff0b8']};
function icon(look){var c=TILE[look];return 'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><linearGradient id="g" x2=".6" y2="1"><stop stop-color="'+c[0]+'"/><stop offset="1" stop-color="'+c[1]+'"/></linearGradient><rect width="64" height="64" rx="18" fill="url(#g)"/><path d="M17 27 47 16 36 47l-7-13-12-7Zm12 7 18-18" fill="none" stroke="'+c[2]+'" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>')}
function read(){var p=null;try{p=JSON.parse(w.localStorage.getItem(KEY)||'null')}catch(e){}p=p||memory||{};
return {mode:LOOKS.indexOf(p.mode)>-1?p.mode:'auto',weather:p.weather===true,place:p.place&&isFinite(p.place.lat)&&isFinite(p.place.lon)?p.place:undefined,sky:p.sky,until:p.until}}
function save(p){memory=p;try{w.localStorage.setItem(KEY,JSON.stringify(p))}catch(e){}apply()}
function pick(now,p){if(p.mode!=='auto')return p.mode;
var m=now.getHours()*60+now.getMinutes();return m>=390&&m<840?'day':m>=840&&m<1200?'evening':'night'}
function apply(){var p=read(),look=pick(new Date(),p),h=d.documentElement;h.setAttribute('data-look',look);
var sky=p.weather&&p.sky&&p.until>Date.now()-72e5?p.sky:'';if(sky)h.setAttribute('data-sky',sky);else h.removeAttribute('data-sky');
var t=d.querySelector('meta[name="theme-color"]');if(t)t.setAttribute('content',BAR[look]);
// React may add its own copy of the icon link after load, so every one is set.
var src=icon(look),all=d.querySelectorAll('link[rel="icon"]');for(var i=0;i<all.length;i++)if(all[i].getAttribute('href')!==src)all[i].setAttribute('href',src);return look}
w.__look={read:read,save:save,pick:pick,apply:apply};apply()})(window,document)`;

/** "lightrainshowers_day" → rain, "partlycloudy_night" → clear, "fog" → cloudy. */
export function skyFrom(code: string): Sky {
  if (/snow|sleet/.test(code)) return 'snow';
  if (/rain|thunder/.test(code)) return 'rain';
  return /^(cloudy|fog)/.test(code) ? 'cloudy' : 'clear';
}

/** Gets the weather now. The place is rounded to about 10 km, and the answer is kept until the service says to ask again. */
export async function fetchSky(place: { lat: number; lon: number }): Promise<{ sky: Sky; until: number }> {
  const res = await fetch(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${place.lat}&lon=${place.lon}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`weather ${res.status}`);
  const body = await res.json() as { properties: { timeseries: { data: { next_1_hours?: { summary: { symbol_code: string } } } }[] } };
  const code = body.properties.timeseries[0]?.data.next_1_hours?.summary.symbol_code ?? '';
  return { sky: skyFrom(code), until: Math.max(Date.now() + 3_600_000, Date.parse(res.headers.get('expires') ?? '') || 0) };
}
export const roughPlace = (lat: number, lon: number) => ({ lat: Math.round(lat * 10) / 10, lon: Math.round(lon * 10) / 10 });
