// The political map of Earth: member states, their governments and loyalties,
// and the wars, disputes and alliances between them.
import type { GameState, Nation } from '../sim/types';
import { worldGrid, WORLD_W, WORLD_H, NATION_ORDER, CAPITAL, MAP_LABEL, SPACEPORTS, nationCells } from '../sim/content/worldmap';
import { governmentOf, warRole, isSanctioned, sideA, sideB } from '../sim/systems/geopolitics';
import { fbm3 } from '../sim/core/noise';
import { hex, type RGB, makeCanvas, ctx2d } from './pixel';

export type WorldMode = 'political' | 'government' | 'support' | 'stability' | 'relations' | 'conflict';

export const WORLD_MODES: { id: WorldMode; label: string }[] = [
  { id: 'political', label: 'Political' },
  { id: 'conflict', label: 'Conflict' },
  { id: 'government', label: 'Government' },
  { id: 'support', label: 'UNE support' },
  { id: 'stability', label: 'Stability' },
  { id: 'relations', label: 'Relations' },
];

export const GOV_COLOR: Record<string, string> = {
  democracy: '#4da3ff',
  union: '#6ee7ff',
  technocracy: '#b98cff',
  transitional: '#c9d2dc',
  monarchy: '#e0b84d',
  oneParty: '#e3584f',
  autocracy: '#b0413a',
  populist: '#ff9f43',
  junta: '#6b7a3a',
};

const OCEAN: RGB = [12, 26, 46];
const OCEAN_DEEP: RGB = [8, 18, 34];
const UNCLAIMED: RGB = [200, 210, 220];

const mixRGB = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Red through amber to green for a 0..1 score. */
export function scoreColor(v: number): RGB {
  const t = Math.max(0, Math.min(1, v));
  return t < 0.5 ? mixRGB([214, 69, 65], [232, 190, 80], t * 2) : mixRGB([232, 190, 80], [80, 190, 120], (t - 0.5) * 2);
}

/** Red through grey to blue for relations from -1 to 1. */
export function relationColor(v: number): RGB {
  const t = Math.max(-1, Math.min(1, v));
  return t < 0 ? mixRGB([120, 128, 140], [220, 60, 55], -t) : mixRGB([120, 128, 140], [70, 150, 255], t);
}

let RELIEF: Float32Array | null = null;

/** Gentle mottling so large countries are not flat slabs of colour. */
function relief(): Float32Array {
  if (RELIEF) return RELIEF;
  const r = new Float32Array(WORLD_W * WORLD_H);
  for (let y = 0; y < WORLD_H; y++) {
    const lat = ((89.5 - y) * Math.PI) / 180;
    for (let x = 0; x < WORLD_W; x++) {
      const lon = ((-179.5 + x) * Math.PI) / 180;
      const px = Math.cos(lat) * Math.cos(lon), py = Math.sin(lat), pz = Math.cos(lat) * Math.sin(lon);
      r[y * WORLD_W + x] = fbm3(px * 5, py * 5, pz * 5, 4242, 4);
    }
  }
  RELIEF = r;
  return r;
}

/** The colour of each state under a map mode. */
export function nationColors(s: GameState, mode: WorldMode, selected: string | null): Record<string, RGB> {
  const out: Record<string, RGB> = {};
  for (const id of NATION_ORDER) {
    const n: Nation | undefined = s.nations[id];
    if (!n) {
      out[id] = [90, 96, 104];
      continue;
    }
    let c: RGB;
    switch (mode) {
      case 'government':
        c = hex(GOV_COLOR[governmentOf(n)] ?? '#888888');
        break;
      case 'support':
        c = n.member ? scoreColor(n.uneSupport) : [70, 74, 82];
        break;
      case 'stability':
        c = scoreColor((n.stability - 0.2) / 0.7);
        break;
      case 'relations':
        if (!selected || !s.nations[selected]) c = [110, 118, 130];
        else if (selected === id) c = [245, 245, 245];
        else c = relationColor(s.nations[selected].relations[id] ?? 0);
        break;
      case 'conflict': {
        let role: 'principal' | 'ally' | null = null;
        for (const w of s.security.wars) {
          const r = warRole(w, id);
          if (r) role = r.principal ? 'principal' : role ?? 'ally';
        }
        const disputing = (s.security.disputes ?? []).some((d) => d.a === id || d.b === id);
        if (role === 'principal') c = [225, 60, 50];
        else if (role === 'ally') c = [230, 130, 60];
        else if (disputing) c = [226, 190, 80];
        else if (isSanctioned(s, n)) c = [150, 100, 190];
        else c = [70, 92, 116];
        break;
      }
      default:
        c = hex(n.color);
        if (!n.member) c = mixRGB(c, [60, 64, 72], 0.7);
    }
    out[id] = c;
  }
  return out;
}

/** The 360 × 180 map image for a mode: one pixel per degree. */
export function worldImage(s: GameState, mode: WorldMode, selected: string | null, hover: string | null): ImageData {
  const g = worldGrid();
  const rel = relief();
  const colors = nationColors(s, mode, selected);
  const img = new ImageData(WORLD_W, WORLD_H);
  const d = img.data;
  const hatch: Record<string, boolean> = {};
  for (const id of NATION_ORDER) {
    const n = s.nations[id];
    hatch[id] = !!n && ((mode === 'political' && !n.member) || (mode === 'conflict' && isSanctioned(s, n)));
  }
  for (let y = 0; y < WORLD_H; y++) {
    for (let x = 0; x < WORLD_W; x++) {
      const i = y * WORLD_W + x;
      const v = g[i];
      let c: RGB;
      if (v === 0) {
        c = mixRGB(OCEAN_DEEP, OCEAN, rel[i] * 0.9 + ((x + y) & 1) * 0.06);
        // Shallow water hugging the coasts
        const coast = (x > 0 && g[i - 1] > 0) || (x < WORLD_W - 1 && g[i + 1] > 0) || (y > 0 && g[i - WORLD_W] > 0) || (y < WORLD_H - 1 && g[i + WORLD_W] > 0);
        if (coast) c = mixRGB(c, [40, 80, 120], 0.45);
      } else if (v === 1) {
        c = mixRGB(UNCLAIMED, [150, 165, 180], rel[i]);
      } else {
        const id = NATION_ORDER[v - 2];
        c = colors[id];
        c = mixRGB(c, [0, 0, 0], 0.22 - rel[i] * 0.3 < 0 ? 0 : 0.22 - rel[i] * 0.3);
        c = mixRGB(c, [255, 255, 255], rel[i] > 0.6 ? (rel[i] - 0.6) * 0.3 : 0);
        if (hatch[id] && (x + y) % 3 === 0) c = mixRGB(c, [10, 12, 16], 0.55);
        // Borders between states and along coasts
        const right = x < WORLD_W - 1 ? g[i + 1] : g[i - x];
        const below = y < WORLD_H - 1 ? g[i + WORLD_W] : v;
        if (right !== v || below !== v) c = mixRGB(c, [6, 10, 16], right === 0 || below === 0 ? 0.3 : 0.62);
        if (id === selected) c = mixRGB(c, [255, 255, 255], 0.2);
        else if (id === hover) c = mixRGB(c, [255, 255, 255], 0.1);
      }
      d[i * 4] = c[0];
      d[i * 4 + 1] = c[1];
      d[i * 4 + 2] = c[2];
      d[i * 4 + 3] = 255;
    }
  }
  return img;
}

let FRONTS: Record<string, [number, number][]> | null = null;

/** Cells of one state that lie within two degrees of another: where their armies meet. */
function frontCells(a: string, b: string): [number, number][] {
  if (!FRONTS) FRONTS = {};
  const key = a < b ? `${a}|${b}` : `${b}|${a}`;
  if (FRONTS[key]) return FRONTS[key];
  const g = worldGrid();
  const va = 2 + NATION_ORDER.indexOf(a), vb = 2 + NATION_ORDER.indexOf(b);
  const out: [number, number][] = [];
  for (let y = 0; y < WORLD_H; y++) {
    for (let x = 0; x < WORLD_W; x++) {
      const v = g[y * WORLD_W + x];
      if (v !== va && v !== vb) continue;
      const other = v === va ? vb : va;
      let near = false;
      for (let dy = -2; dy <= 2 && !near; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= WORLD_H) continue;
        for (let dx = -2; dx <= 2; dx++) if (g[yy * WORLD_W + ((x + dx + WORLD_W) % WORLD_W)] === other) {
          near = true;
          break;
        }
      }
      if (near) out.push([x, y]);
    }
  }
  FRONTS[key] = out;
  return out;
}

export interface MapRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The largest 2:1 rectangle that fits the canvas. */
export function mapRect(width: number, height: number): MapRect {
  const w = Math.min(width, height * 2);
  const h = w / 2;
  return { x: (width - w) / 2, y: (height - h) / 2, w, h };
}

export function lonLatToXY(r: MapRect, lon: number, lat: number): [number, number] {
  return [r.x + ((lon + 180) / 360) * r.w, r.y + ((90 - lat) / 180) * r.h];
}

export function xyToLonLat(r: MapRect, x: number, y: number): [number, number] | null {
  const u = (x - r.x) / r.w, v = (y - r.y) / r.h;
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;
  return [u * 360 - 180, 90 - v * 180];
}

export interface WorldOverlay {
  pacts: boolean;
  spaceports: boolean;
  capitals: boolean;
  labels: boolean;
}

let LABEL_ORDER: string[] | null = null;

/** States from the largest territory to the smallest. */
function labelOrder(): string[] {
  if (!LABEL_ORDER) {
    const cells = nationCells();
    LABEL_ORDER = [...NATION_ORDER].sort((a, b) => (cells[b] ?? 0) - (cells[a] ?? 0) || (a < b ? -1 : 1));
  }
  return LABEL_ORDER;
}

let buffer: HTMLCanvasElement | null = null;
let bufferKey = '';

/** Draw the whole map: the raster, then capitals, spaceports, fronts and diplomatic links. */
export function drawWorld(
  g: CanvasRenderingContext2D,
  width: number,
  height: number,
  s: GameState,
  mode: WorldMode,
  selected: string | null,
  hover: string | null,
  overlay: WorldOverlay,
  timeMs: number,
): MapRect {
  g.clearRect(0, 0, width, height);
  g.fillStyle = '#060a12';
  g.fillRect(0, 0, width, height);
  const r = mapRect(width, height);
  if (!buffer) buffer = makeCanvas(WORLD_W, WORLD_H);
  // The raster only changes when a colour does, so it is rebuilt on demand rather than every frame
  const colors = nationColors(s, mode, selected);
  let key = `${mode}|${selected}|${hover}`;
  for (const id of NATION_ORDER) {
    const n = s.nations[id];
    const c = colors[id];
    key += `|${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])}${n && !n.member ? 'x' : ''}${n && isSanctioned(s, n) ? 's' : ''}`;
  }
  if (key !== bufferKey) {
    ctx2d(buffer).putImageData(worldImage(s, mode, selected, hover), 0, 0);
    bufferKey = key;
  }
  g.imageSmoothingEnabled = false;
  g.drawImage(buffer, r.x, r.y, r.w, r.h);
  const px = r.w / 360;
  // Graticule
  g.strokeStyle = 'rgba(140,170,210,0.10)';
  g.lineWidth = 1;
  g.beginPath();
  for (let lon = -150; lon <= 150; lon += 30) {
    const [x] = lonLatToXY(r, lon, 0);
    g.moveTo(Math.round(x) + 0.5, r.y);
    g.lineTo(Math.round(x) + 0.5, r.y + r.h);
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const [, y] = lonLatToXY(r, 0, lat);
    g.moveTo(r.x, Math.round(y) + 0.5);
    g.lineTo(r.x + r.w, Math.round(y) + 0.5);
  }
  g.stroke();
  const cap = (id: string): [number, number] => lonLatToXY(r, CAPITAL[id].at[0], CAPITAL[id].at[1]);
  // A link takes the short way round, which may cross the edge of the map
  const link = (a: string, b: string, draw: (x1: number, y1: number, x2: number, y2: number) => void) => {
    const [x1, y1] = cap(a), [x2, y2] = cap(b);
    if (Math.abs(x2 - x1) <= r.w / 2) return draw(x1, y1, x2, y2);
    const dir = x2 > x1 ? -1 : 1;
    draw(x1, y1, x2 + dir * r.w, y2);
    draw(x1 - dir * r.w, y1, x2, y2);
  };
  g.save();
  g.beginPath();
  g.rect(r.x, r.y, r.w, r.h);
  g.clip();
  if (overlay.pacts) {
    g.strokeStyle = 'rgba(110,231,255,0.55)';
    g.lineWidth = Math.max(1, px * 0.5);
    g.setLineDash([]);
    for (const p of s.security.pacts ?? []) {
      if (!CAPITAL[p.a] || !CAPITAL[p.b]) continue;
      link(p.a, p.b, (x1, y1, x2, y2) => {
        g.beginPath();
        g.moveTo(x1, y1);
        g.quadraticCurveTo((x1 + x2) / 2, Math.min(y1, y2) - Math.abs(x2 - x1) * 0.12, x2, y2);
        g.stroke();
      });
    }
  }
  // Disputes: a dashed amber line that tightens as the crisis heats up
  for (const d of s.security.disputes ?? []) {
    if (!CAPITAL[d.a] || !CAPITAL[d.b]) continue;
    const hot = d.heat >= 0.72;
    g.strokeStyle = hot ? `rgba(255,120,60,${0.6 + 0.4 * Math.sin(timeMs / 180)})` : 'rgba(240,200,80,0.85)';
    g.lineWidth = Math.max(1.5, px * (0.5 + d.heat * 0.6));
    g.setLineDash([px * 2.5, px * 2]);
    g.lineDashOffset = -timeMs / 120;
    link(d.a, d.b, (x1, y1, x2, y2) => {
      g.beginPath();
      g.moveTo(x1, y1);
      g.lineTo(x2, y2);
      g.stroke();
    });
  }
  g.setLineDash([]);
  // Wars: fighting flickers along the front and a red line joins the capitals
  for (const w of s.security.wars) {
    if (!CAPITAL[w.a] || !CAPITAL[w.b]) continue;
    const pulse = 0.55 + 0.45 * Math.sin(timeMs / 220);
    g.strokeStyle = `rgba(255,70,50,${0.5 + pulse * 0.4})`;
    g.lineWidth = Math.max(2, px * (0.6 + w.intensity));
    link(w.a, w.b, (x1, y1, x2, y2) => {
      g.beginPath();
      g.moveTo(x1, y1);
      g.lineTo(x2, y2);
      g.stroke();
    });
    for (const a of sideA(w)) {
      for (const b of sideB(w)) {
        const cells = frontCells(a, b);
        const n = Math.min(cells.length, Math.ceil(3 + w.intensity * 10));
        const tick = Math.floor(timeMs / 260);
        for (let k = 0; k < n; k++) {
          const [cx, cy] = cells[(tick * 7919 + k * 104729 + a.charCodeAt(0) * 31) % cells.length];
          const sx = r.x + (cx + 0.5) * px, sy = r.y + (cy + 0.5) * px;
          const size = px * (0.8 + ((tick + k) % 3) * 0.5);
          g.fillStyle = k % 2 ? 'rgba(255,220,120,0.95)' : 'rgba(255,90,50,0.95)';
          g.fillRect(sx - size / 2, sy - size / 2, size, size);
        }
      }
    }
  }
  g.restore();
  // Spaceports: triangles, struck through when war or sanctions close them
  if (overlay.spaceports) {
    for (const sp of SPACEPORTS) {
      const n = s.nations[sp.nation];
      if (!n) continue;
      const [x, y] = lonLatToXY(r, sp.at[0], sp.at[1]);
      const closed = isSanctioned(s, n) || s.security.wars.some((w) => warRole(w, sp.nation)?.principal);
      const sz = Math.max(4, px * 1.5);
      g.beginPath();
      g.moveTo(x, y - sz);
      g.lineTo(x + sz * 0.85, y + sz * 0.6);
      g.lineTo(x - sz * 0.85, y + sz * 0.6);
      g.closePath();
      g.fillStyle = closed ? '#ff5c5c' : '#e8f1ff';
      g.fill();
      g.strokeStyle = '#05080d';
      g.lineWidth = 1;
      g.stroke();
    }
  }
  if (overlay.capitals) {
    for (const id of NATION_ORDER) {
      if (!s.nations[id]) continue;
      const [x, y] = cap(id);
      const sz = Math.max(3, px * 1.1);
      g.fillStyle = '#05080d';
      g.fillRect(x - sz / 2 - 1, y - sz / 2 - 1, sz + 2, sz + 2);
      g.fillStyle = id === selected ? '#ffffff' : '#ffd84d';
      g.fillRect(x - sz / 2, y - sz / 2, sz, sz);
    }
  }
  if (overlay.labels) {
    const fs = Math.max(9, Math.min(15, px * 3.2));
    g.font = `700 ${fs}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    // The selected state is always named, then the largest; a name that would run into one
    // already written is left out, so a small map names fewer states and stays legible
    const placed: [number, number, number, number][] = [];
    const first = [selected, hover].filter((id): id is string => !!id);
    for (const id of [...first, ...labelOrder().filter((k) => !first.includes(k))]) {
      const n = s.nations[id];
      if (!n || !MAP_LABEL[id]) continue;
      const [x, y] = lonLatToXY(r, MAP_LABEL[id][0], MAP_LABEL[id][1]);
      const hw = g.measureText(n.short).width / 2 + 2, hh = fs / 2 + 1;
      if (placed.some((b) => x - hw < b[2] && x + hw > b[0] && y - hh < b[3] && y + hh > b[1])) continue;
      placed.push([x - hw, y - hh, x + hw, y + hh]);
      g.lineWidth = 3;
      g.strokeStyle = 'rgba(5,8,13,0.85)';
      g.strokeText(n.short, x, y);
      g.fillStyle = id === selected ? '#ffffff' : 'rgba(232,241,255,0.92)';
      g.fillText(n.short, x, y);
    }
  }
  g.strokeStyle = 'rgba(120,150,190,0.35)';
  g.lineWidth = 1;
  g.strokeRect(Math.round(r.x) + 0.5, Math.round(r.y) + 0.5, Math.round(r.w) - 1, Math.round(r.h) - 1);
  return r;
}
