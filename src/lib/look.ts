/**
 * The app's look: day, evening or night, and the weather mood on top of it.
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
  height: (now: Date, lat: number, lon: number) => number;
  apply: () => Look;
};
declare global { interface Window { __look?: LookApi } }

export const LOOK_BOOT = `(function(w,d){
var KEY='outreacher-look',LOOKS=['day','evening','night'],memory=null,BAR={day:'#eef7f2',evening:'#2a161b',night:'#06100c'};
function read(){var p=null;try{p=JSON.parse(w.localStorage.getItem(KEY)||'null')}catch(e){}p=p||memory||{};
return {mode:LOOKS.indexOf(p.mode)>-1?p.mode:'auto',weather:p.weather===true,place:p.place&&isFinite(p.place.lat)&&isFinite(p.place.lon)?p.place:undefined,sky:p.sky,until:p.until}}
function save(p){memory=p;try{w.localStorage.setItem(KEY,JSON.stringify(p))}catch(e){}apply()}
function height(now,lat,lon){var r=Math.PI/180,n=now.getTime()/864e5-10957.5,L=(280.46+.9856474*n)%360,g=(357.528+.9856003*n)*r,l=(L+1.915*Math.sin(g)+.02*Math.sin(2*g))*r,e=23.439*r,
dec=Math.asin(Math.sin(e)*Math.sin(l)),ra=Math.atan2(Math.cos(e)*Math.sin(l),Math.cos(l)),h=((280.46+360.9856474*n+lon)*r)-ra;
return Math.asin(Math.sin(lat*r)*Math.sin(dec)+Math.cos(lat*r)*Math.cos(dec)*Math.cos(h))/r}
function pick(now,p){if(p.mode!=='auto')return p.mode;
if(p.place){var a=height(now,p.place.lat,p.place.lon),later=height(new Date(now.getTime()+6e5),p.place.lat,p.place.lon);
if(later>=a)return a>-1?'day':'night';return a>8?'day':a>-7?'evening':'night'}
var m=now.getHours()*60+now.getMinutes();return m>=390&&m<1050?'day':m>=1050&&m<1170?'evening':'night'}
function apply(){var p=read(),look=pick(new Date(),p),h=d.documentElement;h.setAttribute('data-look',look);
var sky=p.weather&&p.sky&&p.until>Date.now()-72e5?p.sky:'';if(sky)h.setAttribute('data-sky',sky);else h.removeAttribute('data-sky');
var t=d.querySelector('meta[name="theme-color"]');if(t)t.setAttribute('content',BAR[look]);return look}
w.__look={read:read,save:save,pick:pick,height:height,apply:apply};apply()})(window,document)`;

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
