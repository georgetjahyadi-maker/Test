// 2.5D globes: a world drawn as a lit sphere with terrain relief, a drifting cloud
// deck, an atmosphere and raised markers. The surface comes from the same terrain
// model the simulation uses, so a point picked here is the site a colony gets.
import { BODY } from '../sim/content/bodies';
import { terrainAt, biomesOf, FEATURES } from '../sim/content/terrain';
import { fbm3, hashStr } from '../sim/core/noise';
import { hex, type RGB, BAYER4 } from './pixel';
import { earthLights, LIGHT_W, LIGHT_H } from './cityLights';

const TEX_W = 512;
const TEX_H = 256;
const COARSE = 4;
const D2R = Math.PI / 180;

export interface GlobeTexture {
  body: string;
  rgb: Uint8ClampedArray;
  /** Terrain height 0..1 used for relief shading. */
  height: Float32Array;
  /** 0 solid ground, 1 liquid (flat and glossy), 2 cloud tops or gas (flat and matt). */
  surface: Uint8Array;
  /** Next full-resolution row still to be computed. */
  row: number;
  done: boolean;
}

const FLAT_BIOMES = new Set(['bands', 'storm', 'photosphere', 'equatorial', 'midlat', 'vortex']);
const LIQUID_BIOMES = new Set(['ocean', 'sea']);
const textures = new Map<string, GlobeTexture>();
const ramps = new Map<string, Record<string, [RGB, RGB, RGB]>>();

function rampsOf(body: string): Record<string, [RGB, RGB, RGB]> {
  let r = ramps.get(body);
  if (!r) {
    r = {};
    for (const b of biomesOf(body)) r[b.id] = [hex(b.ramp[0]), hex(b.ramp[1]), hex(b.ramp[2])];
    ramps.set(body, r);
  }
  return r;
}

function sampleInto(t: GlobeTexture, x: number, y: number, seed: number, rm: Record<string, [RGB, RGB, RGB]>): void {
  const lat = 90 - ((y + 0.5) * 180) / TEX_H;
  const lon = -180 + ((x + 0.5) * 360) / TEX_W;
  const s = terrainAt(t.body, lat, lon);
  const ramp = rm[s.biome] ?? Object.values(rm)[0];
  const k = s.shade < 0.5 ? s.shade * 2 : (s.shade - 0.5) * 2;
  const a = s.shade < 0.5 ? ramp[0] : ramp[1], b = s.shade < 0.5 ? ramp[1] : ramp[2];
  const i = y * TEX_W + x;
  t.rgb[i * 3] = a[0] + (b[0] - a[0]) * k;
  t.rgb[i * 3 + 1] = a[1] + (b[1] - a[1]) * k;
  t.rgb[i * 3 + 2] = a[2] + (b[2] - a[2]) * k;
  if (LIQUID_BIOMES.has(s.biome)) {
    t.surface[i] = 1;
    t.height[i] = 0.3;
  } else if (FLAT_BIOMES.has(s.biome)) {
    t.surface[i] = 2;
    t.height[i] = 0.5;
  } else {
    t.surface[i] = 0;
    const la = lat * D2R, lo = lon * D2R;
    const px = Math.cos(la) * Math.cos(lo), py = Math.sin(la), pz = Math.cos(la) * Math.sin(lo);
    t.height[i] = (1 - s.shade) * 0.55 + fbm3(px * 6, py * 6, pz * 6, seed + 31, 3) * 0.45;
  }
}

/** The surface texture of a world. It appears at once in coarse form; call `refineTexture` to sharpen it. */
export function globeTexture(body: string): GlobeTexture {
  let t = textures.get(body);
  if (t) return t;
  t = { body, rgb: new Uint8ClampedArray(TEX_W * TEX_H * 3), height: new Float32Array(TEX_W * TEX_H), surface: new Uint8Array(TEX_W * TEX_H), row: 0, done: false };
  const seed = hashStr(body);
  const rm = rampsOf(body);
  for (let y = 0; y < TEX_H; y += COARSE) {
    for (let x = 0; x < TEX_W; x += COARSE) {
      const cx = Math.min(TEX_W - 1, x + COARSE / 2), cy = Math.min(TEX_H - 1, y + COARSE / 2);
      sampleInto(t, cx, cy, seed, rm);
      const src = cy * TEX_W + cx;
      for (let dy = 0; dy < COARSE; dy++) {
        for (let dx = 0; dx < COARSE; dx++) {
          const i = (y + dy) * TEX_W + x + dx;
          if (i === src) continue;
          t.rgb[i * 3] = t.rgb[src * 3];
          t.rgb[i * 3 + 1] = t.rgb[src * 3 + 1];
          t.rgb[i * 3 + 2] = t.rgb[src * 3 + 2];
          t.height[i] = t.height[src];
          t.surface[i] = t.surface[src];
        }
      }
    }
  }
  textures.set(body, t);
  return t;
}

/** Sharpen a texture for up to `budgetMs`. Returns true if anything changed. */
export function refineTexture(t: GlobeTexture, budgetMs = 6): boolean {
  if (t.done) return false;
  const seed = hashStr(t.body);
  const rm = rampsOf(t.body);
  const end = performance.now() + budgetMs;
  do {
    const y = t.row;
    for (let x = 0; x < TEX_W; x++) sampleInto(t, x, y, seed, rm);
    t.row++;
    if (t.row >= TEX_H) {
      t.done = true;
      break;
    }
  } while (performance.now() < end);
  return true;
}

// ---------------------------------------------------------------------------
// Atmospheres and clouds
// ---------------------------------------------------------------------------
interface Sky {
  /** Colour of the haze at the limb. */
  haze: RGB;
  /** How thick the limb haze is, 0..1. */
  depth: number;
  /** Cloud cover 0..1 (0 = none) and its colour. */
  clouds: number;
  cloudColor: RGB;
}

const SKY: Record<string, Sky> = {
  earth: { haze: [110, 170, 255], depth: 0.55, clouds: 0.5, cloudColor: [250, 252, 255] },
  mars: { haze: [226, 160, 120], depth: 0.22, clouds: 0.08, cloudColor: [240, 222, 205] },
  venus: { haze: [255, 232, 170], depth: 0.6, clouds: 0, cloudColor: [255, 240, 200] },
  titan: { haze: [240, 170, 80], depth: 0.75, clouds: 0.3, cloudColor: [246, 190, 110] },
  jupiter: { haze: [230, 200, 160], depth: 0.25, clouds: 0, cloudColor: [255, 255, 255] },
  saturn: { haze: [240, 220, 170], depth: 0.25, clouds: 0, cloudColor: [255, 255, 255] },
  uranus: { haze: [170, 235, 245], depth: 0.35, clouds: 0, cloudColor: [255, 255, 255] },
  neptune: { haze: [110, 150, 255], depth: 0.35, clouds: 0, cloudColor: [255, 255, 255] },
  triton: { haze: [230, 210, 220], depth: 0.08, clouds: 0, cloudColor: [255, 255, 255] },
  pluto: { haze: [150, 180, 255], depth: 0.12, clouds: 0, cloudColor: [255, 255, 255] },
};

const CLOUD_W = 256, CLOUD_H = 128;
const cloudMaps = new Map<string, Float32Array>();

function cloudMap(body: string): Float32Array {
  let c = cloudMaps.get(body);
  if (c) return c;
  c = new Float32Array(CLOUD_W * CLOUD_H);
  const seed = hashStr(body) + 404;
  const cover = SKY[body]?.clouds ?? 0;
  for (let y = 0; y < CLOUD_H; y++) {
    const lat = (0.5 - (y + 0.5) / CLOUD_H) * Math.PI;
    for (let x = 0; x < CLOUD_W; x++) {
      const lon = ((x + 0.5) / CLOUD_W) * Math.PI * 2;
      const px = Math.cos(lat) * Math.cos(lon), py = Math.sin(lat), pz = Math.cos(lat) * Math.sin(lon);
      // Stretched along latitude so the weather forms bands and swirls
      const n = fbm3(px * 2.6, py * 4.4, pz * 2.6, seed, 5);
      const swirl = fbm3(px * 6 + n * 2, py * 6, pz * 6 - n * 2, seed + 9, 3);
      const v = n * 0.7 + swirl * 0.3;
      const thresh = 0.62 - cover * 0.22;
      c[y * CLOUD_W + x] = Math.max(0, Math.min(1, (v - thresh) * 5));
    }
  }
  cloudMaps.set(body, c);
  return c;
}

// ---------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------
export interface GlobeView {
  /** Latitude and longitude at the centre of the disc, in degrees. */
  lat: number;
  lon: number;
  /** Radius of the disc in output pixels. */
  radius: number;
  /** Direction to the Sun in view space as an angle around the disc (radians, 0 = right, counter-clockwise). */
  sunAngle: number;
  /** How far the Sun stands in front of the disc plane: 0 is a half-lit globe, 1 fully lit. */
  sunFront: number;
  /** Cloud drift in turns. */
  cloudShift: number;
}

export interface GlobeMarker {
  id: string;
  lat: number;
  lon: number;
  color: string;
  label?: string;
  kind: 'settlement' | 'robotic' | 'site' | 'pick' | 'capital' | 'spaceport' | 'war';
  selected?: boolean;
  /** Radius in degrees of a ring drawn on the ground around the marker. */
  ring?: number;
}

export interface ScreenMarker extends GlobeMarker {
  x: number;
  y: number;
  /** Where the marker's pole meets the ground. */
  gx: number;
  gy: number;
}

/** Geographic coordinates of a view-space unit vector (x right, y up, z toward the viewer). */
function toGeo(view: GlobeView, x: number, y: number, z: number): [number, number] {
  const cl = Math.cos(view.lat * D2R), sl = Math.sin(view.lat * D2R);
  const y2 = y * cl + z * sl;
  const z2 = -y * sl + z * cl;
  const lat = Math.asin(Math.max(-1, Math.min(1, y2))) / D2R;
  let lon = view.lon + Math.atan2(x, z2) / D2R;
  lon = ((((lon + 180) % 360) + 360) % 360) - 180;
  return [lat, lon];
}

/** View-space unit vector of a point on the globe. z > 0 faces the viewer. */
export function toView(view: GlobeView, lat: number, lon: number): [number, number, number] {
  const dl = (lon - view.lon) * D2R, la = lat * D2R;
  const x2 = Math.cos(la) * Math.sin(dl), y2 = Math.sin(la), z2 = Math.cos(la) * Math.cos(dl);
  const cl = Math.cos(view.lat * D2R), sl = Math.sin(view.lat * D2R);
  return [x2, y2 * cl - z2 * sl, y2 * sl + z2 * cl];
}

/** The point on the globe under a canvas position, or null off the disc. */
export function pickGlobe(view: GlobeView, cx: number, cy: number, px: number, py: number): { lat: number; lon: number } | null {
  const x = (px - cx) / view.radius, y = -(py - cy) / view.radius;
  const rr = x * x + y * y;
  if (rr > 1) return null;
  const [lat, lon] = toGeo(view, x, y, Math.sqrt(1 - rr));
  return { lat, lon };
}

function sunVector(view: GlobeView): [number, number, number] {
  const f = Math.max(-0.9, Math.min(0.98, view.sunFront));
  const side = Math.sqrt(1 - f * f);
  return [Math.cos(view.sunAngle) * side, Math.sin(view.sunAngle) * side, f];
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
export interface GlobeOptions {
  /** Draw political colours over Earth's land instead of terrain. Maps a nation id to a colour. */
  nationColor?: (id: string) => RGB | null;
  nationAt?: (lat: number, lon: number) => string | null;
  /** Quantise the lighting into dithered steps, in keeping with the rest of the game's art. */
  dither?: boolean;
  clouds?: boolean;
}

/**
 * Paint the globe into an image buffer of size `size` × `size` whose disc has radius `view.radius`
 * centred in it. Pixels outside the disc and its atmosphere are left transparent.
 */
export function renderGlobe(img: ImageData, body: string, view: GlobeView, opts: GlobeOptions = {}): void {
  const size = img.width;
  const data = img.data;
  data.fill(0);
  const tex = globeTexture(body);
  const R = view.radius;
  const c = size / 2;
  const sky = SKY[body];
  const star = body === 'sun';
  const L = sunVector(view);
  const cl = Math.cos(view.lat * D2R), sl = Math.sin(view.lat * D2R);
  // The Sun in the frame before the tilt is applied, where east and north are easy to write down
  const L2: [number, number, number] = [L[0], L[1] * cl + L[2] * sl, -L[1] * sl + L[2] * cl];
  const useClouds = opts.clouds !== false && !!sky && sky.clouds > 0;
  const cmap = useClouds ? cloudMap(body) : null;
  const cshift = view.cloudShift * CLOUD_W;
  const hazeR = sky ? R * (1 + 0.035 + sky.depth * 0.05) : R;
  const outer = Math.ceil(hazeR) + 1;
  const y0 = Math.max(0, Math.floor(c - outer)), y1 = Math.min(size - 1, Math.ceil(c + outer));
  const x0 = y0, x1 = y1;
  const relief = body === 'earth' ? 2.2 : 3.2;
  const lights = body === 'earth' ? earthLights() : null;
  const steps = 14;
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const nx = (px + 0.5 - c) / R, ny = -(py + 0.5 - c) / R;
      const rr = nx * nx + ny * ny;
      const o = (py * size + px) * 4;
      if (rr > 1) {
        // Atmosphere seen edge-on beyond the limb
        if (!sky) continue;
        const d = Math.sqrt(rr);
        const edge = (hazeR / R - d) / (hazeR / R - 1);
        if (edge <= 0) continue;
        const lit = Math.max(0, (nx / d) * L[0] + (ny / d) * L[1] + 0.35 + L[2] * 0.4);
        const a = edge * edge * sky.depth * Math.min(1, lit * 1.3);
        if (a <= 0.01) continue;
        data[o] = sky.haze[0];
        data[o + 1] = sky.haze[1];
        data[o + 2] = sky.haze[2];
        data[o + 3] = Math.min(255, a * 300);
        continue;
      }
      const nz = Math.sqrt(1 - rr);
      // Undo the tilt, then read off latitude and longitude
      const y2 = ny * cl + nz * sl;
      const z2 = -ny * sl + nz * cl;
      const lat = Math.asin(y2 > 1 ? 1 : y2 < -1 ? -1 : y2);
      let lon = view.lon * D2R + Math.atan2(nx, z2);
      lon = ((lon + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
      const tx = Math.min(TEX_W - 1, Math.floor((lon / (Math.PI * 2)) * TEX_W));
      const ty = Math.min(TEX_H - 1, Math.max(0, Math.floor((0.5 - lat / Math.PI) * TEX_H)));
      const ti = ty * TEX_W + tx;
      let r = tex.rgb[ti * 3], g = tex.rgb[ti * 3 + 1], b = tex.rgb[ti * 3 + 2];
      if (opts.nationColor && opts.nationAt && tex.surface[ti] === 0) {
        const nid = opts.nationAt(lat / D2R, lon / D2R - 180);
        const nc = nid ? opts.nationColor(nid) : null;
        if (nc) {
          r = r * 0.25 + nc[0] * 0.75;
          g = g * 0.25 + nc[1] * 0.75;
          b = b * 0.25 + nc[2] * 0.75;
        }
      }
      if (star) {
        const limb = 0.55 + 0.45 * nz;
        data[o] = Math.min(255, r * limb + 20);
        data[o + 1] = Math.min(255, g * limb);
        data[o + 2] = Math.min(255, b * limb * 0.9);
        data[o + 3] = 255;
        continue;
      }
      let lambert = nx * L[0] + ny * L[1] + nz * L[2];
      const kind = tex.surface[ti];
      if (kind === 0) {
        // Relief: slopes facing the Sun brighten, slopes facing away fall into shadow
        const txe = tx + 1 >= TEX_W ? 0 : tx + 1, txw = tx - 1 < 0 ? TEX_W - 1 : tx - 1;
        const tyn = ty > 0 ? ty - 1 : ty, tys = ty < TEX_H - 1 ? ty + 1 : ty;
        const ge = tex.height[ty * TEX_W + txe] - tex.height[ty * TEX_W + txw];
        const gn = tex.height[tyn * TEX_W + tx] - tex.height[tys * TEX_W + tx];
        const cosLat = Math.sqrt(Math.max(1e-6, 1 - y2 * y2));
        const ex = z2 / cosLat, ez = -nx / cosLat;
        const nxx = (-y2 * nx) / cosLat, nyy = cosLat, nzz = (-y2 * z2) / cosLat;
        const le = L2[0] * ex + L2[2] * ez;
        const ln = L2[0] * nxx + L2[1] * nyy + L2[2] * nzz;
        lambert -= (ge * le + gn * ln) * relief;
      }
      let lit = lambert <= 0 ? 0 : lambert;
      // Clouds float above the ground and throw their shadow down-Sun
      let cloud = 0;
      if (cmap) {
        const cu = ((lon / (Math.PI * 2)) * CLOUD_W + cshift) % CLOUD_W;
        const cv = Math.min(CLOUD_H - 1, Math.max(0, (0.5 - lat / Math.PI) * CLOUD_H));
        cloud = cmap[Math.floor(cv) * CLOUD_W + (Math.floor(cu) + CLOUD_W) % CLOUD_W];
        const su = (cu + L2[0] * 5 + CLOUD_W) % CLOUD_W, sv = Math.min(CLOUD_H - 1, Math.max(0, cv - L2[1] * 4));
        const shadow = cmap[Math.floor(sv) * CLOUD_W + Math.floor(su) % CLOUD_W];
        lit *= 1 - shadow * 0.35 * (1 - cloud);
      }
      // Sunglint on seas
      let glint = 0;
      if (kind === 1 && lambert > 0) {
        const hx = L[0], hy = L[1], hz = L[2] + 1;
        const hl = Math.hypot(hx, hy, hz) || 1;
        const sp = (nx * hx + ny * hy + nz * hz) / hl;
        glint = sp > 0.982 ? Math.pow((sp - 0.982) / 0.018, 2) * 0.55 : 0;
      }
      if (opts.dither !== false) {
        const bayer = BAYER4[py & 3][px & 3];
        lit = Math.floor(lit * steps + bayer) / steps;
      }
      const ambient = 0.06;
      let k = ambient + lit * 1.02;
      if (sky) {
        // Air scatters light around the terminator and veils the limb
        const veil = Math.pow(1 - nz, 2.2) * sky.depth;
        const dayside = Math.max(0, Math.min(1, lambert * 3 + 0.4));
        r = r * (1 - veil) + sky.haze[0] * veil;
        g = g * (1 - veil) + sky.haze[1] * veil;
        b = b * (1 - veil) + sky.haze[2] * veil;
        k = Math.max(k, ambient + 0.12 * sky.depth * dayside);
      }
      r = r * k + 255 * glint;
      g = g * k + 245 * glint;
      b = b * k + 220 * glint;
      if (cloud > 0 && sky) {
        const ck = (ambient + Math.max(0, lambert) * 1.05) * cloud * 0.92;
        const a = cloud * 0.92;
        r = r * (1 - a) + sky.cloudColor[0] * ck;
        g = g * (1 - a) + sky.cloudColor[1] * ck;
        b = b * (1 - a) + sky.cloudColor[2] * ck;
      }
      // City lights on Earth's night side: clustered where people live, dimmed under cloud
      if (lights && kind === 0 && lambert < 0.1) {
        const lx = Math.min(LIGHT_W - 1, Math.floor((lon / (Math.PI * 2)) * LIGHT_W));
        const ly = Math.min(LIGHT_H - 1, Math.max(0, Math.floor((0.5 - lat / Math.PI) * LIGHT_H)));
        let v = lights[ly * LIGHT_W + lx];
        if (v > 0) {
          const night = lambert < -0.06 ? 1 : (0.1 - lambert) / 0.16;
          v *= night * (1 - cloud * 0.8);
          // Dim sprawl is sodium amber; bright centres burn nearly white
          const hot = v > 0.55 ? (v - 0.55) / 0.45 : 0;
          r += v * 255;
          g += v * (176 + 60 * hot);
          b += v * (84 + 120 * hot);
        }
      }
      data[o] = r > 255 ? 255 : r;
      data[o + 1] = g > 255 ? 255 : g;
      data[o + 2] = b > 255 ? 255 : b;
      data[o + 3] = 255;
    }
  }
}

/** Screen positions of the markers on the near side of the globe, farthest first. */
export function projectMarkers(view: GlobeView, cx: number, cy: number, markers: GlobeMarker[], lift = 0.06): ScreenMarker[] {
  const out: (ScreenMarker & { z: number })[] = [];
  for (const m of markers) {
    const [x, y, z] = toView(view, m.lat, m.lon);
    if (z <= 0.02) continue;
    // Markers stand on a short pole so they read as raised above the surface
    const h = 1 + lift;
    out.push({ ...m, gx: cx + x * view.radius, gy: cy - y * view.radius, x: cx + x * view.radius * h, y: cy - y * view.radius * h - lift * view.radius * 0.5, z });
  }
  out.sort((a, b) => a.z - b.z);
  return out;
}

/** Outline of a small circle on the globe (for example the exclusion ring around a site). */
export function ringPath(view: GlobeView, cx: number, cy: number, lat: number, lon: number, radiusDeg: number, steps = 40): { x: number; y: number; visible: boolean }[] {
  const pts: { x: number; y: number; visible: boolean }[] = [];
  const la = lat * D2R, lo = lon * D2R, rd = radiusDeg * D2R;
  for (let i = 0; i <= steps; i++) {
    const brg = (i / steps) * Math.PI * 2;
    const la2 = Math.asin(Math.sin(la) * Math.cos(rd) + Math.cos(la) * Math.sin(rd) * Math.cos(brg));
    const lo2 = lo + Math.atan2(Math.sin(brg) * Math.sin(rd) * Math.cos(la), Math.cos(rd) - Math.sin(la) * Math.sin(la2));
    const [x, y, z] = toView(view, la2 / D2R, lo2 / D2R);
    pts.push({ x: cx + x * view.radius, y: cy - y * view.radius, visible: z > 0 });
  }
  return pts;
}

/** Labels of the named features on the near side of the globe. */
export function featureLabels(body: string, view: GlobeView, cx: number, cy: number): { name: string; x: number; y: number; fade: number }[] {
  const out: { name: string; x: number; y: number; fade: number }[] = [];
  for (const f of FEATURES[body] ?? []) {
    if (!f.label) continue;
    const [x, y, z] = toView(view, f.lat, f.lon);
    if (z < 0.25) continue;
    out.push({ name: f.name, x: cx + x * view.radius, y: cy - y * view.radius, fade: Math.min(1, (z - 0.25) * 2.5) });
  }
  return out;
}

/** Saturn's rings as two arcs, one behind the globe and one in front. */
export function drawRings(g: CanvasRenderingContext2D, body: string, view: GlobeView, cx: number, cy: number, front: boolean): void {
  if (body !== 'saturn') return;
  const tilt = Math.max(0.12, Math.abs(Math.sin((view.lat + 18) * D2R)));
  const bands: [number, number, string][] = [[1.25, 1.5, 'rgba(214,196,150,0.55)'], [1.53, 1.95, 'rgba(236,220,176,0.75)'], [2.02, 2.25, 'rgba(200,184,140,0.45)']];
  g.save();
  g.beginPath();
  // Clip to the half of the canvas the arc belongs to
  if (front) g.rect(cx - view.radius * 3, cy, view.radius * 6, view.radius * 3);
  else g.rect(cx - view.radius * 3, cy - view.radius * 3, view.radius * 6, view.radius * 3);
  g.clip();
  for (const [a, b, col] of bands) {
    g.strokeStyle = col;
    g.lineWidth = (b - a) * view.radius * tilt;
    g.beginPath();
    g.ellipse(cx, cy, ((a + b) / 2) * view.radius, ((a + b) / 2) * view.radius * tilt, 0, 0, Math.PI * 2);
    g.stroke();
  }
  g.restore();
}

export function hasGlobe(body: string): boolean {
  return !!BODY[body];
}
