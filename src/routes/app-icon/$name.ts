import { createFileRoute } from '@tanstack/react-router';

// Draws the app icon (brand green tile + white paper plane) as a PNG, for the installable home-screen app.
// Same design as /favicon.svg, in a 64-unit coordinate space.
const SEGMENTS: [number, number, number, number][] = [[17, 27, 47, 16], [47, 16, 36, 47], [36, 47, 29, 34], [29, 34, 17, 27], [29, 34, 47, 16]];
const BG = [0x00, 0xa3, 0x7a]; // --brand-green in styles.css

function distToSegment(px: number, py: number, [ax, ay, bx, by]: [number, number, number, number]) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function insideRoundedRect(x: number, y: number, r: number) {
  const cx = Math.min(Math.max(x, r), 64 - r), cy = Math.min(Math.max(y, r), 64 - r);
  return x >= 0 && y >= 0 && x <= 64 && y <= 64 && Math.hypot(x - cx, y - cy) <= r;
}

function draw(size: number, maskable: boolean) {
  const px = new Uint8Array(size * size * 4);
  const scale = maskable ? 0.78 : 1;
  const samples = [0.25, 0.75];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let bg = 0, fg = 0;
    for (const sy of samples) for (const sx of samples) {
      const ux = ((x + sx) / size) * 64, uy = ((y + sy) / size) * 64;
      if (!maskable && !insideRoundedRect(ux, uy, 18)) continue;
      bg++;
      const lx = 32 + (ux - 32) / scale, ly = 32 + (uy - 32) / scale;
      if (SEGMENTS.some(s => distToSegment(lx, ly, s) <= 1.65)) fg++;
    }
    const i = (y * size + x) * 4, f = bg ? fg / bg : 0;
    px[i] = Math.round(BG[0]! + (255 - BG[0]!) * f); px[i + 1] = Math.round(BG[1]! + (255 - BG[1]!) * f); px[i + 2] = Math.round(BG[2]! + (255 - BG[2]!) * f);
    px[i + 3] = Math.round((bg / 4) * 255);
  }
  return px;
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (const v of b) c = CRC[(c ^ v) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

async function deflate(data: Uint8Array) {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function png(size: number, maskable: boolean) {
  const rgba = draw(size, maskable);
  const raw = new Uint8Array(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) raw.set(rgba.subarray(y * size * 4, (y + 1) * size * 4), y * (size * 4 + 1) + 1);
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length), view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13), hv = new DataView(ihdr.buffer);
  hv.setUint32(0, size); hv.setUint32(4, size); ihdr.set([8, 6, 0, 0, 0], 8);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', await deflate(raw)), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const SIZES: Record<string, [number, boolean]> = { 'icon-192.png': [192, false], 'icon-512.png': [512, false], 'icon-maskable-512.png': [512, true], 'apple-touch-icon.png': [180, true] };
const cache = new Map<string, Uint8Array>();

async function renderIcon(name: string) {
  const spec = SIZES[name];
  if (!spec) return null;
  if (!cache.has(name)) cache.set(name, await png(spec[0], spec[1]));
  return cache.get(name)!;
}

export const Route = createFileRoute('/app-icon/$name')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const bytes = await renderIcon(params.name);
        if (!bytes) return new Response('Not found', { status: 404 });
        return new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=604800' } });
      },
    },
  },
});
