// Turns a vehicle design into a 3D model. Every component the engineer installs shows
// up as geometry, sized from what it holds, so two designs never look alike unless
// they are alike. The ship is laid out along X: engines aft, nose forward.
import { COMPONENT } from '../sim/content/components';
import type { Livery, ShipLayout } from '../sim/types';
import { MeshBuilder, material, PAT, PAINT, type Material, type ShipMesh, type V3, rgb01 } from './ship3d';

export interface ShipSpec {
  components: Record<string, number>;
  structure: string;
  livery?: Livery;
  layout?: ShipLayout;
}

const HULL: Record<string, { paint: string; frame: string; spec: number }> = {
  aluminium: { paint: '#e6eaef', frame: '#8f99a6', spec: 0.3 },
  steel: { paint: '#c3ccd6', frame: '#7d8794', spec: 0.6 },
  titanium: { paint: '#aab3bf', frame: '#6d7683', spec: 0.45 },
  composite: { paint: '#5b636e', frame: '#3a4049', spec: 0.3 },
  nanotube: { paint: '#373c45', frame: '#23272e', spec: 0.55 },
};

export function defaultLivery(structure: string): Livery {
  return { primary: (HULL[structure] ?? HULL.aluminium).paint, accent: '#ff9f43', pattern: 'bands' };
}

export const LIVERY_PRIMARIES = ['#e6eaef', '#c3ccd6', '#8f99a6', '#3d4450', '#1f2329', '#d8c9a3', '#b9482f', '#2f5f9e', '#2f7d5b', '#6b4fa3'];
export const LIVERY_ACCENTS = ['#ff9f43', '#ff5c5c', '#ffd84d', '#5fd38a', '#4da3ff', '#b98cff', '#6ee7ff', '#ff7ac8', '#e6edf3', '#1b1f26'];

const ENGINES: Record<string, { kind: 'bell' | 'spike' | 'electric' | 'plasma' | 'bank' | 'ntr' | 'gascore' | 'solar' | 'torch' | 'msail' | 'lsail'; r: number; len: number; glow: string }> = {
  eng_methalox: { kind: 'bell', r: 1.05, len: 2.5, glow: '#a9b4ff' },
  eng_hydrolox: { kind: 'bell', r: 1.4, len: 3.4, glow: '#d2e6ff' },
  eng_kick: { kind: 'bell', r: 0.6, len: 1.25, glow: '#ffc27a' },
  eng_aerospike: { kind: 'spike', r: 1.7, len: 2.2, glow: '#b4bcff' },
  eng_hall: { kind: 'electric', r: 0.55, len: 0.7, glow: '#7fd0ff' },
  eng_ion: { kind: 'electric', r: 0.42, len: 0.6, glow: '#6ff0e0' },
  eng_vasimr: { kind: 'plasma', r: 0.8, len: 3.2, glow: '#c58bff' },
  eng_nep: { kind: 'bank', r: 1.5, len: 2.2, glow: '#8fe0ff' },
  eng_ntr: { kind: 'ntr', r: 1.4, len: 4.6, glow: '#ffe2b0' },
  eng_bimodal: { kind: 'ntr', r: 1.45, len: 5.0, glow: '#ffe8c0' },
  eng_gascore: { kind: 'gascore', r: 2.5, len: 6.0, glow: '#fff3c8' },
  eng_solar_thermal: { kind: 'solar', r: 0.6, len: 1.5, glow: '#ffd9a0' },
  eng_fusion: { kind: 'torch', r: 4.0, len: 9, glow: '#ff8ad8' },
  eng_fusion_adv: { kind: 'torch', r: 6.0, len: 13, glow: '#9fd0ff' },
  eng_msail: { kind: 'msail', r: 0, len: 0, glow: '#000000' },
  eng_lasersail: { kind: 'lsail', r: 0, len: 0, glow: '#000000' },
};

const TANKS: Record<string, { r: number; len: number; look: 'white' | 'steel' | 'foil' | 'wrap'; sphere?: boolean }> = {
  tank_small: { r: 1.7, len: 5.2, look: 'white' },
  tank_sphere: { r: 2.9, len: 5.8, look: 'white', sphere: true },
  tank_large: { r: 3.0, len: 10, look: 'white' },
  tank_tanker: { r: 4.4, len: 15, look: 'steel' },
  tank_hydrogen: { r: 3.1, len: 9.5, look: 'foil' },
  tank_hydrogen_large: { r: 5.2, len: 17, look: 'foil' },
  tank_hydrogen_mega: { r: 7.8, len: 27, look: 'foil' },
  tank_argon: { r: 1.3, len: 3.6, look: 'wrap' },
  tank_argon_large: { r: 2.6, len: 7.5, look: 'wrap' },
};

const RADIATORS: Record<string, { w: number; l: number; kind: 'flat' | 'taper' | 'droplet' }> = {
  rad_panel: { w: 1.6, l: 3.4, kind: 'flat' },
  rad_wing: { w: 2.6, l: 8.5, kind: 'flat' },
  rad_heatpipe: { w: 3.4, l: 11, kind: 'taper' },
  rad_droplet: { w: 9, l: 26, kind: 'droplet' },
};

const SOLAR: Record<string, { w: number; l: number; film?: boolean }> = {
  pwr_solar: { w: 2.6, l: 8 },
  pwr_solar_large: { w: 5.5, l: 19 },
  pwr_solar_conc: { w: 13, l: 40, film: true },
};

const REACTORS: Record<string, { r: number; len: number }> = {
  pwr_fission: { r: 0.65, len: 1.9 },
  pwr_fission_large: { r: 1.5, len: 4.2 },
  pwr_fusion: { r: 3.4, len: 7.5 },
};

const CONTAINER_COLORS = ['#c96a2e', '#2f6fb3', '#b9c2cc', '#3f9a62', '#d1b13c', '#a3423c', '#5b6c7d'];

function hashInt(a: number, b: number): number {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Positions for `count` things packed in a circle: one in the middle from seven up. */
function clusterPositions(count: number, r: number): { pos: [number, number][]; R: number } {
  if (count <= 1) return { pos: [[0, 0]], R: r };
  const inner = count >= 7 ? 1 : 0;
  const ring = count - inner;
  const rr = Math.max((r * 1.1) / Math.sin(Math.PI / ring), inner ? r * 2.2 : 0);
  const pos: [number, number][] = inner ? [[0, 0]] : [];
  for (let k = 0; k < ring; k++) {
    const a = (k / ring) * Math.PI * 2 + Math.PI / 4;
    pos.push([rr * Math.cos(a), rr * Math.sin(a)]);
  }
  return { pos, R: rr + r };
}

/**
 * `low` is the model the game shows: few enough faces that each one reads as a facet.
 * `full` is the same ship with rounder sections.
 */
export function buildShipMesh(d: ShipSpec, lod: 'full' | 'low' = 'low'): ShipMesh {
  const b = new MeshBuilder();
  b.coarse = lod === 'low';
  const n = (id: string) => Math.max(0, Math.floor(d.components[id] ?? 0));
  const ids = Object.keys(d.components).filter((id) => COMPONENT[id] && n(id) > 0).sort();
  const byCat = (cat: string) => ids.filter((id) => COMPONENT[id].category === cat);
  const hull = HULL[d.structure] ?? HULL.aluminium;
  const livery = d.livery ?? defaultLivery(d.structure);
  const radial = d.layout === 'radial';
  const full = lod === 'full';
  const seg = full ? 22 : 12;

  // ---- materials
  const cache = new Map<string, number>();
  const mm = (key: string, make: () => Material): number => {
    let i = cache.get(key);
    if (i === undefined) {
      i = b.addMat(make());
      cache.set(key, i);
    }
    return i;
  };
  const frame = mm('frame', () => material(hull.frame, { spec: 0.5, shine: 30 }));
  const dark = mm('dark', () => material('#3a4049', { spec: 0.5, shine: 30 }));
  const black = mm('black', () => material('#15181d', { spec: 0.3 }));
  const nozzle = mm('nozzle', () => material('#565d68', { spec: 0.7, shine: 40, pat: PAT.RINGS, p0: 0.5, line: '#3b414a' }));
  const copper = mm('copper', () => material('#c9803f', { spec: 0.7, shine: 30 }));
  const white = mm('white', () => material('#eef1f4', { spec: 0.3 }));
  const gold = mm('gold', () => material('#d2a244', { spec: 0.75, shine: 16, pat: PAT.FOIL, p0: 0.34, p1: 30 }));
  const tungsten = mm('tungsten', () => material('#4b5059', { spec: 0.35, pat: PAT.PANEL, p0: 2, p1: 6 }));
  const accentM = mm('accent', () => material(livery.accent, { spec: 0.35 }));
  const glass = mm('glass', () => material('#9fd4ff', { spec: 0.9, shine: 60, pat: PAT.GLASS, p0: 0.7, p1: 8, p2: 0.25, line: '#59626e' }));
  const lens = (color: string) => mm('lens' + color, () => material(color, { pat: PAT.GLOW, p2: 1 }));
  const glowM = (color: string) => mm('glow' + color, () => material(color, { pat: PAT.GLOW }));
  const paintId = PAINT[livery.pattern === 'plain' ? 'none' : livery.pattern];
  /** Painted hull plating for one section; `u0` and `len` place the livery pattern along it. */
  const painted = (u0: number, len: number, o: Partial<Material> & { line?: string } = {}): number => b.addMat(material(livery.primary, {
    spec: hull.spec, shine: 26, pat: PAT.PANEL, p0: Math.max(1.1, len / 4), p1: 8, paint: paintId, accent: livery.accent, pu0: u0, puLen: Math.max(0.1, len), ...o,
  }));
  const strut = (p0: V3, p1: V3, r: number, m = frame) => b.tube(p0, p1, r, r, m, full ? 6 : 4);

  // ---- inventory
  const engineIds = byCat('propulsion');
  const reactorIds = byCat('power').filter((id) => REACTORS[id]);
  const solarIds = byCat('power').filter((id) => SOLAR[id]);
  const radIds = byCat('thermal');
  const tankIds = byCat('tank');
  let heat = 0, reject = 0;
  for (const id of ids) {
    heat += (COMPONENT[id].heat ?? 0) * n(id);
    reject += (COMPONENT[id].radiator ?? 0) * n(id);
  }
  const heatLoad = reject > 0 ? Math.min(1, heat / reject) : 0;
  const nuclearDrive = engineIds.some((id) => ['ntr', 'gascore', 'torch'].includes(ENGINES[id]?.kind));
  const serviceAft = reactorIds.length > 0 || nuclearDrive;

  let x = 0;
  let prevR = 0;
  let bodyR = 1.6;
  /** Join the previous section to one of radius `r` with a short interstage. */
  const adapt = (r: number) => {
    if (prevR > 0 && Math.abs(prevR - r) > 0.05) {
      const len = Math.abs(prevR - r) * 0.55 + 0.25;
      const owner = b.part;
      b.part = 0;
      b.cyl(x, x + len, prevR, r, dark, { segs: seg, capA: false, capB: false });
      b.part = owner;
      x += len;
    }
    prevR = r;
  };
  const truss = (x0: number, x1: number, r: number) => {
    if (x1 - x0 < 0.05) return;
    if (!full) {
      b.cyl(x0, x1, r * 0.55, r * 0.55, frame, { segs: 6 });
      return;
    }
    const bays = Math.max(1, Math.round((x1 - x0) / (r * 1.8)));
    const rod = Math.max(0.05, r * 0.07);
    const corner = (k: number, xx: number): V3 => [xx, r * Math.cos((k * Math.PI * 2) / 3 + 0.5), r * Math.sin((k * Math.PI * 2) / 3 + 0.5)];
    for (let k = 0; k < 3; k++) strut(corner(k, x0), corner(k, x1), rod);
    for (let i = 0; i <= bays; i++) {
      const xa = x0 + ((x1 - x0) * i) / bays;
      for (let k = 0; k < 3; k++) {
        strut(corner(k, xa), corner((k + 1) % 3, xa), rod * 0.8);
        if (i < bays) strut(corner(k, xa), corner((k + 1) % 3, x0 + ((x1 - x0) * (i + 1)) / bays), rod * 0.7);
      }
    }
    b.cyl(x0, x1, r * 0.22, r * 0.22, dark, { segs: 6, capA: false, capB: false });
  };

  // =========================================================== engines
  interface Eng { id: string; def: (typeof ENGINES)[string]; k: number }
  const engs: Eng[] = [];
  const sails: { id: string; kind: 'msail' | 'lsail' }[] = [];
  const rocketTotal = engineIds.filter((id) => ENGINES[id] && !ENGINES[id].kind.endsWith('sail')).reduce((a, id) => a + n(id), 0);
  for (const id of engineIds) {
    const def = ENGINES[id];
    if (!def) continue;
    if (def.kind === 'msail' || def.kind === 'lsail') {
      sails.push({ id, kind: def.kind });
      continue;
    }
    const cap = 9;
    const share = Math.max(1, Math.round((Math.min(rocketTotal, cap) * n(id)) / rocketTotal));
    const k = Math.cbrt(Math.max(1, n(id) / share));
    for (let i = 0; i < share && engs.length < cap; i++) engs.push({ id, def, k });
  }
  let engineLen = 0;
  let clusterR = 0;
  if (engs.length) {
    const er = Math.max(...engs.map((e) => e.def.r * e.k));
    const cl = clusterPositions(engs.length, er);
    clusterR = cl.R;
    engs.forEach((e, i) => {
      const [cy, cz] = cl.pos[i];
      const r = e.def.r * e.k, len = e.def.len * e.k;
      engineLen = Math.max(engineLen, len);
      const o = { cy, cz, segs: full ? 14 : 8 };
      const gcol = rgb01(e.def.glow);
      b.beginPart(e.id, COMPONENT[e.id].name);
      const bell = (xe: number, xt: number, re: number) => {
        const prof: number[][] = [];
        for (let j = 0; j <= 6; j++) {
          const t = j / 6;
          prof.push([xe + (xt - xe) * t, re * (0.24 + 0.76 * Math.sqrt(1 - t))]);
        }
        b.lathe(prof, nozzle, { ...o, smooth: true, flag: 1 });
        b.disc(xe + (xt - xe) * 0.5, 0, re * 0.66, glowM(e.def.glow), o);
      };
      switch (e.def.kind) {
        case 'bell':
          b.cyl(-len * 0.3, 0, r * 0.3, r * 0.4, dark, o);
          bell(-len, -len * 0.28, r);
          b.glows.push({ x: -len - r * 0.5, y: cy, z: cz, r, len: r * 5, color: gcol });
          break;
        case 'spike':
          b.cyl(-len * 0.4, 0, r, r * 0.92, dark, o);
          b.lathe([[-len, r * 0.1], [-len * 0.4, r * 0.72]], nozzle, { ...o, smooth: true });
          b.disc(-len * 0.41, r * 0.72, r * 0.97, glowM(e.def.glow), o);
          for (let j = 0; j < (full ? 12 : 0); j++) {
            const a = (j / 12) * Math.PI * 2;
            b.cyl(-len * 0.55, -len * 0.4, r * 0.1, r * 0.08, nozzle, { cy: cy + Math.cos(a) * r * 0.85, cz: cz + Math.sin(a) * r * 0.85, segs: 6 });
          }
          b.glows.push({ x: -len * 0.7, y: cy, z: cz, r: r * 0.9, len: r * 5, color: gcol });
          break;
        case 'electric':
          strut([0, cy, cz], [-len * 0.4, cy, cz], r * 0.18, dark);
          b.cyl(-len, -len * 0.3, r, r, dark, o);
          b.disc(-len - 0.02, r * 0.35, r * 0.82, glowM(e.def.glow), o);
          b.glows.push({ x: -len, y: cy, z: cz, r: r * 0.8, len: r * 7, color: gcol });
          break;
        case 'bank':
          b.cyl(-len, 0, r, r, tungsten, o);
          for (let j = 0; j < 7; j++) {
            const a = (j / 6) * Math.PI * 2, rr = j === 6 ? 0 : r * 0.6;
            b.disc(-len - 0.03, 0, r * 0.22, glowM(e.def.glow), { cy: cy + Math.cos(a) * rr, cz: cz + Math.sin(a) * rr, segs: 8 });
          }
          b.glows.push({ x: -len, y: cy, z: cz, r: r * 0.9, len: r * 6, color: gcol });
          break;
        case 'plasma':
          b.cyl(-len * 0.8, 0, r * 0.62, r * 0.62, white, o);
          for (let j = 0; j < 3; j++) b.torus(-len * (0.2 + j * 0.25), r * 0.72, r * 0.13, copper, { cy, cz, segs: 14, ring: 6 });
          bell(-len, -len * 0.78, r);
          b.glows.push({ x: -len, y: cy, z: cz, r: r * 0.9, len: r * 7, color: gcol });
          break;
        case 'ntr':
          b.cyl(-len * 0.52, 0, r * 0.5, r * 0.5, mm('core', () => material('#7a828e', { spec: 0.5, pat: PAT.RINGS, p0: 0.45, line: '#4a515b' })), o);
          b.torus(-len * 0.3, r * 0.52, r * 0.07, accentM, { cy, cz, segs: 12, ring: 6 });
          bell(-len, -len * 0.5, r);
          b.glows.push({ x: -len, y: cy, z: cz, r, len: r * 5, color: gcol });
          break;
        case 'gascore':
          b.sphere(-len * 0.3, cy, cz, r * 0.62, tungsten, 14);
          for (let j = 0; j < 2; j++) b.torus(-len * (0.22 + j * 0.16), r * 0.66, r * 0.07, copper, { cy, cz, segs: 14, ring: 6 });
          bell(-len, -len * 0.42, r);
          b.glows.push({ x: -len, y: cy, z: cz, r, len: r * 6, color: gcol });
          break;
        case 'solar': {
          b.sphere(-len * 0.25, cy, cz, r * 0.7, tungsten, 10);
          bell(-len, -len * 0.4, r);
          const mirror = mm('mirror', () => material('#dfe8f2', { spec: 1, shine: 50 }));
          for (const sgn of [-1, 1]) {
            strut([-len * 0.25, cy, cz], [-len * 0.25, cy, cz + sgn * r * 5], r * 0.1);
            b.lathe([[-len * 0.6, 0], [-len * 0.45, r * 1.6], [-len * 0.1, r * 2.6]], mirror, { cy, cz: cz + sgn * r * 5.5, segs: 16, smooth: true, flag: 1 });
          }
          b.glows.push({ x: -len, y: cy, z: cz, r, len: r * 5, color: gcol });
          break;
        }
        case 'torch': {
          const coil = mm('coil', () => material('#8fa3bd', { spec: 0.8, shine: 40 }));
          b.sphere(-len * 0.16, cy, cz, r * 0.34, tungsten, 14);
          b.disc(-len * 0.18, 0, r * 0.2, glowM(e.def.glow), o);
          const rings: [number, number][] = [[0.3, 0.42], [0.5, 0.6], [0.72, 0.8], [0.95, 1]];
          for (const [fx, fr] of rings) b.torus(-len * fx, r * fr, r * 0.05, coil, { cy, cz, segs: full ? 24 : 12, ring: 6 });
          for (let j = 0; j < 6; j++) {
            const a = (j / 6) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
            strut([0, cy + ca * r * 0.3, cz + sa * r * 0.3], [-len * 0.3, cy + ca * r * 0.42, cz + sa * r * 0.42], r * 0.025);
            strut([-len * 0.3, cy + ca * r * 0.42, cz + sa * r * 0.42], [-len * 0.95, cy + ca * r, cz + sa * r], r * 0.025);
          }
          b.glows.push({ x: -len * 0.5, y: cy, z: cz, r: r * 0.8, len: r * 7, color: gcol });
          break;
        }
      }
    });
    b.part = 0;
    b.cyl(0, 0.35, clusterR * 1.02, clusterR * 1.02, dark, { segs: seg });
    x = 0.35;
    prevR = clusterR * 1.02;
  }

  // =========================================================== reactors
  const boomRows: { x0: number; x1: number; r: number }[] = [];
  if (reactorIds.length) {
    const list: { id: string; r: number; len: number }[] = [];
    for (const id of reactorIds) {
      const shown = Math.min(3, n(id)), k = Math.cbrt(n(id) / shown);
      for (let i = 0; i < shown && list.length < 4; i++) list.push({ id, r: REACTORS[id].r * k, len: REACTORS[id].len * k });
    }
    const rr = Math.max(...list.map((l) => l.r)), ll = Math.max(...list.map((l) => l.len));
    const cl = clusterPositions(list.length, rr);
    adapt(Math.max(0.8, cl.R * 0.7));
    const core = mm('reactor', () => material('#69717d', { spec: 0.5, pat: PAT.RINGS, p0: 0.6, line: '#d1a531' }));
    list.forEach((l, i) => {
      b.beginPart(l.id, COMPONENT[l.id].name);
      const [cy, cz] = cl.pos[i];
      b.cyl(x, x + l.len, l.r, l.r, core, { cy, cz, segs: full ? 16 : 8 });
      b.cyl(x + l.len * 0.1, x + l.len * 0.25, l.r * 1.12, l.r * 1.12, dark, { cy, cz, segs: full ? 16 : 8 });
      if (l.id === 'pwr_fusion') for (let j = 0; j < 3; j++) b.torus(x + l.len * (0.4 + j * 0.2), l.r * 1.1, l.r * 0.1, copper, { cy, cz, segs: 18, ring: 6 });
    });
    x += ll + 0.2;
    // Shadow shield: everything forward of it sits in the reactor's radiation shadow
    b.cyl(x, x + 0.45, cl.R + 0.35, cl.R + 0.25, tungsten, { segs: seg });
    x += 0.45;
    prevR = Math.max(0.8, cl.R * 0.6);
  }

  // =========================================================== wings: radiators and solar arrays
  interface Row { id: string; w: number; l: number; kind: string }
  const radRows: Row[] = [];
  for (const id of radIds) {
    const def = RADIATORS[id];
    if (!def) continue;
    const planes = solarIds.length ? 2 : 4;
    const rows = Math.min(def.kind === 'droplet' ? 2 : 6, Math.ceil(n(id) / planes));
    const k = Math.sqrt(n(id) / (rows * planes));
    for (let i = 0; i < rows; i++) radRows.push({ id, w: def.w * Math.max(0.75, k), l: def.l * Math.max(0.75, k), kind: def.kind });
  }
  const solRows: Row[] = [];
  for (const id of solarIds) {
    const def = SOLAR[id];
    const rows = Math.min(5, Math.ceil(n(id) / 2));
    const k = Math.sqrt(n(id) / (rows * 2));
    for (let i = 0; i < rows; i++) solRows.push({ id, w: def.w * Math.max(0.7, k), l: def.l * Math.max(0.7, k), kind: def.film ? 'film' : 'cell' });
  }
  const gap = 0.5;
  const radLen = radRows.reduce((a, r) => a + r.w + gap, 0);
  const solLen = solRows.reduce((a, r) => a + r.w + gap, 0);
  const radM = mm('rad', () => material('#dfe4ea', { spec: 0.3, pat: PAT.RADIATOR, p0: 0.5, p2: Math.max(0, heatLoad - 0.45) * 0.45, line: '#ff6a2a' }));
  const dropM = mm('drop', () => material('#c9824e', { spec: 0.1, pat: PAT.RADIATOR, p0: 1.2, p2: 0.25 + heatLoad * 0.45, line: '#ff8a3a' }));
  const cellM = mm('cell', () => material('#27457f', { spec: 0.7, shine: 30, pat: PAT.SOLAR, p0: 0.9, p1: 0.9, line: '#aeb9c7' }));
  const filmM = mm('film', () => material('#4a3a7a', { spec: 0.9, shine: 20, pat: PAT.SOLAR, p0: 3, p1: 3, line: '#c9a54a' }));
  /** Mount the wing rows along a stretch of spine of radius `r0`, centred in [x0, x1]. */
  const wings = (x0: number, x1: number, r0: number) => {
    const fin = (xa: number, w: number, l: number, ang: number, kind: string) => {
      const e: V3 = [0, Math.cos(ang), Math.sin(ang)];
      const at = (xx: number, rr: number): V3 => [xx, e[1] * rr, e[2] * rr];
      if (kind === 'droplet') {
        strut(at(xa, r0), at(xa, r0 + l), 0.16);
        strut(at(xa + w, r0), at(xa + w * 0.55, r0 + l), 0.12);
        b.panel(at(xa + 0.2, r0 + 0.6), at(xa + w, r0 + 0.6), at(xa + w * 0.55, r0 + l), at(xa + 0.2, r0 + l), dropM);
        b.box(xa + w / 2, e[1] * (r0 + 0.3), e[2] * (r0 + 0.3), w, 0.6, 0.6, dark);
      } else {
        const inset = kind === 'taper' ? w * 0.3 : 0;
        strut(at(xa + w / 2, r0 - 0.1), at(xa + w / 2, r0 + 0.5), 0.1);
        b.panel(at(xa, r0 + 0.4), at(xa + w, r0 + 0.4), at(xa + w - inset, r0 + 0.4 + l), at(xa + inset, r0 + 0.4 + l), radM);
      }
    };
    let xr = (x0 + x1) / 2 - radLen / 2;
    for (const row of radRows) {
      b.beginPart(row.id, COMPONENT[row.id].name);
      const planes = solarIds.length ? [0, Math.PI] : [0, Math.PI / 2, Math.PI, Math.PI * 1.5];
      for (const a of planes) fin(xr, row.w, row.l, a, row.kind);
      xr += row.w + gap;
    }
    let xs = (x0 + x1) / 2 - solLen / 2;
    for (const row of solRows) {
      b.beginPart(row.id, COMPONENT[row.id].name);
      for (const sgn of [-1, 1]) {
        const xm = xs + row.w / 2;
        strut([xm, 0, sgn * (r0 - 0.1)], [xm, 0, sgn * (r0 + row.l + 0.6)], 0.09);
        // Blankets are canted to face the Sun rather than lying edge-on to it
        const cx = Math.cos(0.75) * row.w * 0.5, cyy = -Math.sin(0.75) * row.w * 0.5;
        const z0 = sgn * (r0 + 0.7), z1 = sgn * (r0 + 0.6 + row.l);
        const m = row.kind === 'film' ? filmM : cellM;
        b.panel([xm - cx, -cyy, z0], [xm - 0.12, 0.03, z0], [xm - 0.12, 0.03, z1], [xm - cx, -cyy, z1], m);
        b.panel([xm + 0.12, -0.03, z0], [xm + cx, cyy, z0], [xm + cx, cyy, z1], [xm + 0.12, -0.03, z1], m);
      }
      xs += row.w + gap;
    }
  };
  if (serviceAft && (radRows.length || solRows.length)) {
    const len = Math.max(radLen, solLen) + 0.6;
    const r = Math.max(0.7, prevR * 0.8);
    adapt(r);
    b.part = 0;
    truss(x, x + len, r);
    wings(x, x + len, r * 0.5);
    boomRows.push({ x0: x, x1: x + len, r });
    x += len;
  }

  // =========================================================== tanks
  const midSections: { x0: number; x1: number; r: number }[] = [];
  const tankMat = (look: string, len: number): number => {
    if (look === 'foil') return gold;
    if (look === 'steel') return mm('tsteel', () => material('#b4bec9', { spec: 0.7, shine: 30, pat: PAT.RINGS, p0: 2.2, line: '#8a95a2' }));
    if (look === 'wrap') return mm('twrap', () => material('#343a43', { spec: 0.45, pat: PAT.RINGS, p0: 0.9, line: '#9aa5b3' }));
    return mm('twhite' + Math.round(len), () => material('#eceff3', { spec: 0.35, pat: PAT.RINGS, p0: Math.max(1.4, len / 4), line: '#b9c1cc' }));
  };
  for (const id of tankIds) {
    const def = TANKS[id];
    if (!def) continue;
    const count = n(id);
    const shown = Math.min(count, 12);
    const k = Math.cbrt(count / shown);
    const r = def.r * k, len = def.len * k;
    const m = tankMat(def.look, len);
    b.beginPart(id, COMPONENT[id].name);
    const one = (x0: number, cy: number, cz: number) => {
      const o = { cy, cz, segs: full ? 20 : 10 };
      if (def.sphere) {
        b.sphere(x0 + r, cy, cz, r, m, full ? 20 : 10);
        b.torus(x0 + r, r * 1.0, r * 0.06, accentM, { cy, cz, segs: full ? 20 : 10, ring: 5 });
      } else {
        b.capsule(x0, len, r, r * 0.55, m, o);
        b.cyl(x0 + len * 0.3, x0 + len * 0.3 + Math.max(0.25, len * 0.045), r * 1.012, r * 1.012, accentM, { ...o, capA: false, capB: false });
      }
    };
    const unitLen = def.sphere ? r * 2 : len;
    if (shown === 1 || (!radial && shown <= 3)) {
      adapt(r * 0.8);
      for (let i = 0; i < shown; i++) {
        one(x, 0, 0);
        if (i < shown - 1) b.cyl(x + unitLen - r * 0.2, x + unitLen + r * 0.2, r * 0.8, r * 0.8, dark, { segs: seg, capA: false, capB: false });
        x += unitLen;
      }
      midSections.push({ x0: x - unitLen * shown, x1: x, r });
      bodyR = Math.max(bodyR, r);
      prevR = r * 0.8;
    } else {
      // Clustered around a load-bearing core
      const per = shown <= 4 ? shown : shown <= 8 ? Math.ceil(shown / 2) : Math.ceil(shown / 3);
      const ringsN = Math.ceil(shown / per);
      const coreR = Math.max(0.6, r * 0.4);
      const ringR = Math.max(coreR + r * 1.04, (r * 1.04) / Math.sin(Math.PI / Math.max(2, per)));
      adapt(coreR);
      const start = x;
      let left = shown;
      for (let ri = 0; ri < ringsN; ri++) {
        const k2 = Math.min(per, left);
        for (let j = 0; j < k2; j++) {
          const a = (j / k2) * Math.PI * 2 + (ri % 2) * (Math.PI / k2) + Math.PI / 4;
          const cy = Math.cos(a) * ringR, cz = Math.sin(a) * ringR;
          one(x + 0.2, cy, cz);
          b.part = 0;
          for (const fx of [0.25, 0.75]) strut([x + 0.2 + unitLen * fx, Math.cos(a) * coreR * 0.8, Math.sin(a) * coreR * 0.8], [x + 0.2 + unitLen * fx, Math.cos(a) * (ringR - r * 0.9), Math.sin(a) * (ringR - r * 0.9)], Math.max(0.08, r * 0.06));
          b.beginPart(id, COMPONENT[id].name);
        }
        left -= k2;
        x += unitLen + 0.4;
      }
      b.part = 0;
      b.cyl(start, x, coreR, coreR, dark, { segs: 10, capA: false, capB: false });
      midSections.push({ x0: start, x1: x, r: ringR + r });
      bodyR = Math.max(bodyR, Math.min(ringR + r, r * 2));
      prevR = coreR;
    }
  }

  // =========================================================== cargo
  const cargoIds = byCat('cargo');
  for (const id of cargoIds) {
    const count = n(id);
    b.beginPart(id, COMPONENT[id].name);
    const boxes = (x0: number, len: number, rIn: number, size: number, along: number, around: number, seed: number) => {
      for (let i = 0; i < along; i++) {
        for (let j = 0; j < around; j++) {
          const col = CONTAINER_COLORS[hashInt(seed + i * 7, j * 13 + count) % CONTAINER_COLORS.length];
          const m = mm('box' + col, () => material(col, { spec: 0.25, pat: PAT.RIBS, p0: 0.5 }));
          const bl = len / along - 0.15;
          b.box(x0 + (i + 0.5) * (len / along), rIn + size / 2, 0, bl, size, size, m, (j / around) * Math.PI * 2 + Math.PI / 4);
        }
      }
    };
    if (id === 'cargo_bay' || id === 'cargo_large') {
      const shown = Math.min(count, 4), k = Math.cbrt(count / shown);
      const r = (id === 'cargo_bay' ? 2.05 : 3.5) * k, len = (id === 'cargo_bay' ? 4.6 : 9) * k;
      adapt(r);
      const start = x;
      for (let i = 0; i < shown; i++) {
        b.cyl(x, x + len, r, r, painted(r, len, { p1: 4 }), { segs: seg });
        if (full) for (const a of [0.55, -0.55]) b.box(x + len / 2, r, 0, len * 0.86, 0.08, 0.08, dark, a);
        x += len + 0.12;
      }
      midSections.push({ x0: start, x1: x, r });
      bodyR = Math.max(bodyR, r);
    } else if (id === 'cargo_container') {
      const shown = Math.min(count, 5), k = Math.cbrt(count / shown);
      const core = 0.55 * k, size = 1.25 * k, len = 5.2 * k;
      adapt(core);
      const start = x;
      b.cyl(x, x + len * shown, core, core, dark, { segs: 8 });
      for (let i = 0; i < shown; i++) {
        boxes(x, len, core, size, 2, 4, i * 31);
        b.beginPart(id, COMPONENT[id].name);
        x += len;
      }
      midSections.push({ x0: start, x1: x, r: core + size });
      bodyR = Math.max(bodyR, core + size);
    } else if (id === 'cargo_drone') {
      const shown = Math.min(count, 3), k = Math.cbrt(count / shown);
      const s = 3.4 * k;
      adapt(s * 0.5);
      for (let i = 0; i < shown; i++) {
        b.box(x + s * 0.6, 0, 0, s * 1.2, s, s, painted(0, s * 1.2, { paint: 0 }));
        b.box(x + s * 0.6, s * 0.5, 0, s * 0.8, 0.06, s * 0.6, lens('#ffd27a'));
        if (full) for (let j = 0; j < 2; j++) {
          b.box(x + s * (0.3 + j * 0.6), s * (0.95 + j * 0.25), s * (0.5 - j * 0.9), 0.7 * k, 0.3 * k, 0.7 * k, white);
          b.box(x + s * (0.3 + j * 0.6), s * (0.95 + j * 0.25) - 0.2 * k, s * (0.5 - j * 0.9), 0.2 * k, 0.12 * k, 0.2 * k, lens('#7cf0c8'));
        }
        x += s * 1.2 + 0.2;
      }
      bodyR = Math.max(bodyR, s * 0.6);
    } else {
      // Open frames: ore hoppers, bulk frames and the megafreight spine
      const big = id === 'cargo_mega', ore = id === 'cargo_ore';
      const shown = Math.min(count, big ? 2 : 3), k = Math.cbrt(count / shown);
      const side = (big ? 6.5 : ore ? 4.2 : 5.6) * k, bays = big ? 5 : ore ? 2 : 3, core = (big ? 1.4 : 0.8) * k;
      const len = bays * (side + 0.4);
      adapt(core);
      const start = x;
      for (let i = 0; i < shown; i++) {
        b.part = 0;
        truss(x, x + len, core * 1.3);
        b.beginPart(id, COMPONENT[id].name);
        if (big) boxes(x, len, core * 1.3, side, bays, 4, i * 17 + 5);
        else {
          const oreM = mm(ore ? 'ore' : 'bulk', () => material(ore ? '#6f5a48' : '#7b6a5d', { spec: 0.1, pat: PAT.FOIL, p0: 0.6, p1: 2 }));
          const bin = mm('bin', () => material('#7f8996', { spec: 0.4, pat: PAT.RIBS, p0: 0.6 }));
          for (let j = 0; j < bays; j++) {
            for (const sgn of [0, Math.PI]) {
              const xc = x + (j + 0.5) * (side + 0.4);
              b.box(xc, core * 1.3 + side * 0.5, 0, side, side, side * 1.5, bin, sgn);
              b.box(xc, core * 1.3 + side * 1.0, 0, side * 0.86, 0.3, side * 1.3, oreM, sgn);
            }
          }
        }
        x += len + 0.3;
      }
      midSections.push({ x0: start, x1: x, r: core * 1.3 + side });
      bodyR = Math.max(bodyR, Math.min(core * 1.3 + side, 6 * k));
    }
  }

  // =========================================================== habitation
  const windowsM = (u0: number, len: number, r: number, lit = 0.6) => painted(u0, len, { pat: PAT.WINDOWS, p0: 1.15, p1: Math.max(6, Math.round((Math.PI * 2 * r) / 1.5)), p2: lit, line: '#ffdb8c' });
  const habDefs: Record<string, { r: number; len: number }> = { hab_colony: { r: 5, len: 20 }, hab_passenger: { r: 3.1, len: 11 }, hab_module: { r: 2.1, len: 7 }, hab_inflatable: { r: 3.6, len: 7.5 }, hab_garden: { r: 2.2, len: 5.5 } };
  let firstHab: { x0: number; x1: number; r: number } | null = null;
  for (const id of ['hab_colony', 'hab_passenger', 'hab_inflatable', 'hab_module', 'hab_garden']) {
    const count = n(id);
    if (!count) continue;
    const def = habDefs[id];
    const shown = Math.min(count, 3), k = Math.cbrt(count / shown);
    const r = def.r * k, len = def.len * k;
    b.beginPart(id, COMPONENT[id].name);
    for (let i = 0; i < shown; i++) {
      if (id === 'hab_inflatable') {
        adapt(r * 0.45);
        b.capsule(x, len, r, r * 0.8, mm('fabric', () => material('#e3dccb', { spec: 0.12, pat: PAT.RINGS, p0: 1.1, line: '#b9ad92' })), { segs: seg });
        b.beginPart(id, COMPONENT[id].name);
        prevR = r * 0.45;
      } else if (id === 'hab_garden') {
        adapt(r);
        b.cyl(x, x + len * 0.12, r, r, frame, { segs: seg });
        b.cyl(x + len * 0.12, x + len * 0.88, r * 0.98, r * 0.98, mm('garden', () => material('#6fe08a', { spec: 0.6, pat: PAT.GARDEN, p0: 0.9, p1: 10, line: '#59626e' })), { segs: seg, capA: false, capB: false });
        b.cyl(x + len * 0.88, x + len, r, r, frame, { segs: seg });
        b.beginPart(id, COMPONENT[id].name);
      } else {
        adapt(r);
        b.cyl(x, x + len, r, r, windowsM(r, len, r), { segs: seg });
        b.beginPart(id, COMPONENT[id].name);
      }
      if (!firstHab && id !== 'hab_garden') firstHab = { x0: x, x1: x + len, r };
      midSections.push({ x0: x, x1: x + len, r });
      x += len + 0.15;
      bodyR = Math.max(bodyR, r);
    }
  }
  if (n('hab_spin')) {
    const count = n('hab_spin'), shown = Math.min(count, 2), k = Math.cbrt(count / shown);
    const R = 9.5 * k, tr = 1.5 * k, hub = 1.5 * k;
    b.beginPart('hab_spin', COMPONENT.hab_spin.name);
    adapt(hub);
    for (let i = 0; i < shown; i++) {
      const xc = x + tr + 0.3;
      b.beginPart('hab_spin', COMPONENT.hab_spin.name);
      b.cyl(x, x + tr * 2 + 0.6, hub, hub, painted(hub, tr * 2 + 0.6, { paint: 0 }), { segs: 14 });
      b.torus(xc, R, tr, mm('spin', () => material(livery.primary, { spec: hull.spec, pat: PAT.WINDOWS, p0: 1.55, p1: 36, p2: 0.6, line: '#ffdb8c' })), { segs: full ? 44 : 20, ring: full ? 10 : 6 });
      for (let j = 0; j < 4; j++) {
        const a = (j / 4) * Math.PI * 2 + i * 0.4;
        strut([xc, Math.cos(a) * hub * 0.9, Math.sin(a) * hub * 0.9], [xc, Math.cos(a) * (R - tr * 0.8), Math.sin(a) * (R - tr * 0.8)], 0.32 * k, white);
      }
      x += tr * 2 + 0.6;
    }
    bodyR = Math.max(bodyR, hub * 1.3);
  }
  if (n('shield_water')) {
    b.beginPart('shield_water', COMPONENT.shield_water.name);
    const water = mm('water', () => material('#3f7fd9', { spec: 0.6, shine: 30, pat: PAT.RINGS, p0: 0.8, line: '#2c5ea8' }));
    if (firstHab) {
      const l = firstHab.x1 - firstHab.x0;
      b.cyl(firstHab.x0 + l * 0.18, firstHab.x0 + l * 0.82, firstHab.r + 0.32, firstHab.r + 0.32, water, { segs: seg });
    } else {
      adapt(1.9);
      b.cyl(x, x + 2, 1.9, 1.9, water, { segs: seg });
      x += 2.1;
    }
  }
  let mid = midSections.length ? midSections.reduce((a, c) => (c.x1 - c.x0 > a.x1 - a.x0 ? c : a)) : null;
  if (n('shield_magnetic')) {
    b.beginPart('shield_magnetic', COMPONENT.shield_magnetic.name);
    const coil = mm('mcoil', () => material('#d9913f', { spec: 0.8, emis: 0.15 }));
    let host = firstHab ?? mid;
    if (!host) {
      // Nothing to wrap: the coils get a short housing of their own
      adapt(1.5);
      b.cyl(x, x + 3, 1.5, 1.5, dark, { segs: seg });
      host = { x0: x, x1: x + 3, r: 1.5 };
      midSections.push(host);
      x += 3.1;
    }
    for (const fx of [0.08, 0.92]) {
      const xc = host.x0 + (host.x1 - host.x0) * fx;
      b.torus(xc, host.r + 1.5, 0.22, coil, { segs: full ? 30 : 14, ring: 6 });
      for (let j = 0; j < 4; j++) {
        const a = (j / 4) * Math.PI * 2;
        strut([xc, Math.cos(a) * host.r, Math.sin(a) * host.r], [xc, Math.cos(a) * (host.r + 1.4), Math.sin(a) * (host.r + 1.4)], 0.07);
      }
    }
  }
  if (n('wpn_armor')) {
    b.beginPart('wpn_armor', COMPONENT.wpn_armor.name);
    const armor = mm('armor', () => material('#4d5560', { spec: 0.35, pat: PAT.PANEL, p0: 1.6, p1: 10, line: '#20242a' }));
    if (!mid) {
      adapt(1.6);
      b.cyl(x, x + 3, 1.6, 1.6, dark, { segs: seg });
      mid = { x0: x, x1: x + 3, r: 1.6 };
      midSections.push(mid);
      x += 3.1;
    }
    const l = mid.x1 - mid.x0;
    for (let j = 0; j < 4; j++) {
      const a0 = (j / 4) * Math.PI * 2 + 0.12;
      b.lathe([[mid.x0 + l * 0.1, mid.r + 0.1], [mid.x0 + l * 0.1, mid.r + 0.38], [mid.x0 + l * 0.9, mid.r + 0.38], [mid.x0 + l * 0.9, mid.r + 0.1]], armor, { segs: 6, a0, a1: a0 + Math.PI / 2 - 0.24 });
    }
  }

  // =========================================================== service module
  const ds = Math.max(1, Math.min(3, bodyR / 2.2));
  const svcR = Math.max(1.2, Math.min(bodyR * 0.75, 2.6 * ds));
  const wingsHere = !serviceAft && (radRows.length > 0 || solRows.length > 0);
  const wingNeed = Math.max(radLen, solLen) + 0.4;
  const onBoom = wingsHere && wingNeed > 5 * ds;
  if (onBoom) {
    // Too many wings for the service module: carry them on a boom behind it
    const r = Math.max(0.6, svcR * 0.5);
    adapt(r);
    b.part = 0;
    truss(x, x + wingNeed, r);
    wings(x, x + wingNeed, r * 0.5);
    x += wingNeed;
  }
  const svcLen = Math.max(2.4 * ds, wingsHere && !onBoom ? wingNeed : 0);
  adapt(svcR);
  const svc = { x0: x, x1: x + svcLen, r: svcR };
  b.part = 0;
  b.cyl(x, x + svcLen, svcR, svcR, painted(svcR, svcLen), { segs: seg });
  x += svcLen;
  if (wingsHere && !onBoom) wings(svc.x0, svc.x1, svcR);
  const hullAt = (xx: number, ang: number, r: number): V3 => [xx, Math.cos(ang) * r, Math.sin(ang) * r];
  // Small power units ride on the service module
  if (n('pwr_battery')) {
    b.beginPart('pwr_battery', COMPONENT.pwr_battery.name);
    for (let i = 0; i < Math.min(4, n('pwr_battery')); i++) b.box(svc.x0 + 0.5 * ds + i * 0.55 * ds, svcR + 0.12 * ds, 0, 0.45 * ds, 0.3 * ds, 0.7 * ds, mm('batt', () => material('#2f3a4a', { spec: 0.4, pat: PAT.RIBS, p0: 0.12 })), 2.4);
  }
  if (n('pwr_fuelcell')) {
    b.beginPart('pwr_fuelcell', COMPONENT.pwr_fuelcell.name);
    for (let i = 0; i < Math.min(3, n('pwr_fuelcell')); i++) {
      const p = hullAt(svc.x0 + 0.6 * ds + i * 0.7 * ds, -2.4, svcR + 0.25 * ds);
      b.cyl(p[0] - 0.28 * ds, p[0] + 0.28 * ds, 0.26 * ds, 0.26 * ds, white, { cy: p[1], cz: p[2], segs: 8 });
    }
  }
  if (n('pwr_rtg')) {
    b.beginPart('pwr_rtg', COMPONENT.pwr_rtg.name);
    for (let i = 0; i < Math.min(3, n('pwr_rtg')); i++) {
      const a = Math.PI + (i - 1) * 0.7;
      const p0 = hullAt(svc.x0 + svcLen * 0.3, a, svcR), p1 = hullAt(svc.x0 + svcLen * 0.3 - 1.2 * ds, a, svcR + 1.6 * ds);
      strut(p0, p1, 0.06 * ds);
      b.cyl(p1[0] - 0.5 * ds, p1[0] + 0.5 * ds, 0.2 * ds, 0.2 * ds, mm('rtg', () => material('#30343b', { spec: 0.3, emis: 0.08 })), { cy: p1[1], cz: p1[2], segs: 8 });
      b.box(p1[0], p1[1], p1[2], 0.9 * ds, 0.03, 0.75 * ds, dark);
      b.box(p1[0], p1[1], p1[2], 0.9 * ds, 0.75 * ds, 0.03, dark);
    }
  }

  // =========================================================== nose
  const capsules = n('hab_capsule');
  const aeroN = n('aeroshell'), hiadN = n('aero_hiad');
  let noseTip = x;
  if (capsules) {
    b.beginPart('hab_capsule', COMPONENT.hab_capsule.name);
    const shown = Math.min(capsules, 2), k = Math.cbrt(capsules / shown);
    const r = Math.max(1.9 * k, svcR * 0.9), len = 2.7 * k * (r / (1.9 * k));
    adapt(r);
    for (let i = 0; i < shown; i++) {
      b.cyl(x, x + 0.25, r, r, mm('tiles', () => material('#2a2623', { spec: 0.15, pat: PAT.TILES, p0: 0.5, p1: 22 })), { segs: seg });
      b.lathe([[x + 0.25, r], [x + len * 0.85, r * 0.42], [x + len, r * 0.36], [x + len, 0]], windowsM(0, len, r * 0.7, 0.8), { segs: seg });
      x += len + 0.05;
    }
    prevR = r * 0.36;
    noseTip = x;
  } else if (!aeroN && !hiadN) {
    b.part = 0;
    const len = svcR * 1.1;
    b.lathe([[x, svcR], [x + len * 0.6, svcR * 0.72], [x + len, svcR * 0.42], [x + len, 0]], painted(0, len, { paint: 0 }), { segs: seg, smooth: true });
    x += len;
    prevR = svcR * 0.42;
    noseTip = x;
  }
  if (n('hab_cupola')) {
    b.beginPart('hab_cupola', COMPONENT.hab_cupola.name);
    const r = 0.95 * ds;
    const p = hullAt(svc.x1 - r * 1.2, 0, svcR * 0.82);
    b.sphere(p[0], p[1], p[2], r, glass, 14);
    b.cyl(p[0] - r * 1.05, p[0] + r * 1.05, r * 0.5, r * 0.5, frame, { cy: p[1] - r * 0.5, cz: p[2], segs: 8 });
  }
  // Heat shields ride at the very front, convex side forward
  if (aeroN || hiadN) {
    const base = Math.max(bodyR, svcR);
    if (aeroN) {
      b.beginPart('aeroshell', COMPONENT.aeroshell.name);
      const R = base * Math.min(1.9, 1.12 + 0.1 * Math.sqrt(aeroN));
      const tiles = mm('shield', () => material('#3a2c22', { spec: 0.2, pat: PAT.TILES, p0: 0.6, p1: 28 }));
      b.cyl(x, x + 0.3, Math.min(prevR || svcR, R), R, dark, { segs: seg });
      b.lathe([[x + 0.3, R], [x + 0.3 + R * 0.16, R * 0.9], [x + 0.3 + R * 0.3, R * 0.62], [x + 0.3 + R * 0.38, R * 0.3], [x + 0.3 + R * 0.41, 0]], tiles, { segs: seg + 6, smooth: true });
      x += 0.3 + R * 0.41;
    }
    if (hiadN) {
      b.beginPart('aero_hiad', COMPONENT.aero_hiad.name);
      const R = base * Math.min(3.2, 2.1 + 0.2 * Math.sqrt(hiadN));
      const cone = mm('hiad', () => material('#c98a4a', { spec: 0.2, pat: PAT.RINGS, p0: R / 7, line: '#8f5a2a' }));
      const x0 = x - R * 0.35;
      b.lathe([[x0, R], [x0 + R * 0.06, R], [x + 0.2, base * 0.5], [x + 0.35, 0]], cone, { segs: seg + 8, flag: 1 });
      x += 0.35;
    }
    noseTip = x;
  }

  // =========================================================== docking
  const noseFree = !aeroN && !hiadN;
  if (n('dock_port')) {
    b.beginPart('dock_port', COMPONENT.dock_port.name);
    const r = 0.62 * ds;
    const ring = mm('dockring', () => material('#d9dee5', { spec: 0.5, pat: PAT.CHECK, p1: 12, line: '#e0a52a' }));
    if (noseFree) {
      b.cyl(noseTip, noseTip + 0.45 * ds, r, r, ring, { segs: 16 });
      b.disc(noseTip + 0.46 * ds, 0, r * 0.7, black, { segs: 12 });
      noseTip += 0.46 * ds;
    } else {
      // The nose is taken by the heat shield, so the port faces sideways
      const p = hullAt(svc.x0 + svcLen * 0.5, 0, svcR);
      b.tube(p, [p[0], p[1] + 0.5 * ds, p[2]], r, r, ring, 12, true);
    }
  }
  if (n('dock_transfer')) {
    b.beginPart('dock_transfer', COMPONENT.dock_transfer.name);
    for (const sgn of [-1, 1]) {
      const p0 = hullAt(svc.x1 - 0.4 * ds, sgn * 1.1, svcR), p1: V3 = [p0[0] + 1.2 * ds, p0[1] * 1.5, p0[2] * 1.7], p2: V3 = [p1[0] + 1.3 * ds, p1[1] * 0.7, p1[2] * 0.8];
      strut(p0, p1, 0.1 * ds, white);
      strut(p1, p2, 0.085 * ds, white);
      b.sphere(p1[0], p1[1], p1[2], 0.16 * ds, dark, 8);
      b.box(p2[0], p2[1], p2[2], 0.3 * ds, 0.25 * ds, 0.25 * ds, accentM);
    }
  }
  if (n('dock_arm')) {
    b.beginPart('dock_arm', COMPONENT.dock_arm.name);
    const p0 = hullAt(svc.x0 + svcLen * 0.35, 0.5, svcR), p1: V3 = [p0[0] - 0.8 * ds, p0[1] + 1.7 * ds, p0[2] + 0.6 * ds], p2: V3 = [p1[0] + 2.2 * ds, p1[1] + 0.5 * ds, p1[2] + 0.3 * ds];
    strut(p0, p1, 0.11 * ds, white);
    strut(p1, p2, 0.09 * ds, white);
    b.sphere(p1[0], p1[1], p1[2], 0.17 * ds, gold, 8);
    b.sphere(p0[0], p0[1], p0[2], 0.2 * ds, dark, 8);
    b.box(p2[0], p2[1], p2[2], 0.35 * ds, 0.18 * ds, 0.3 * ds, dark);
  }
  if (n('dock_legs')) {
    b.beginPart('dock_legs', COMPONENT.dock_legs.name);
    const legs = n('dock_legs') >= 3 ? 8 : n('dock_legs') === 2 ? 6 : 4;
    const baseR = Math.max(clusterR, 1.2), foot = Math.max(baseR * 1.9, bodyR * 1.5), reach = -(engineLen + 0.7);
    for (let j = 0; j < legs; j++) {
      const a = (j / legs) * Math.PI * 2 + Math.PI / legs;
      const top = hullAt(1.6 + bodyR * 0.3, a, Math.max(baseR * 0.9, 1)), knee = hullAt(0.3, a, baseR), pad = hullAt(reach, a, foot);
      strut(top, pad, 0.12 * ds, white);
      strut(knee, [pad[0] + 0.5, pad[1] * 0.92, pad[2] * 0.92], 0.08 * ds);
      b.disc(pad[0], 0, 0.5 * ds, dark, { cy: pad[1], cz: pad[2], segs: 10 });
    }
  }

  // =========================================================== guidance, comms and sensors
  if (n('nav_basic')) {
    b.beginPart('nav_basic', COMPONENT.nav_basic.name);
    for (const a of [0.9, -0.9]) {
      const p = hullAt(svc.x0 + svcLen * 0.75, a, svcR);
      b.box(p[0], p[1] * 1.1, p[2] * 1.1, 0.5 * ds, 0.05, 0.45 * ds, white, 0);
    }
  }
  if (n('nav_auto')) {
    b.beginPart('nav_auto', COMPONENT.nav_auto.name);
    for (const a of [0.45, -0.45, Math.PI]) {
      const p = hullAt(svc.x1 - 0.35 * ds, a, svcR + 0.1 * ds);
      b.box(p[0], p[1], p[2], 0.4 * ds, 0.26 * ds, 0.26 * ds, dark);
      b.box(p[0] + 0.21 * ds, p[1], p[2], 0.03, 0.15 * ds, 0.15 * ds, lens('#7cf0c8'));
    }
  }
  if (n('nav_ai')) {
    b.beginPart('nav_ai', COMPONENT.nav_ai.name);
    b.cyl(svc.x0 + svcLen * 0.55, svc.x0 + svcLen * 0.55 + 0.22 * ds, svcR * 1.015, svcR * 1.015, lens('#6ee7ff'), { segs: seg, capA: false, capB: false });
  }
  if (n('nav_rcs')) {
    b.beginPart('nav_rcs', COMPONENT.nav_rcs.name);
    const aftX = (midSections[0]?.x0 ?? svc.x0) + 0.5, aftR = midSections[0]?.r ?? svcR;
    for (const [xx, rr] of [[svc.x1 - 0.5 * ds, svcR], [aftX, aftR]] as [number, number][]) {
      for (let j = 0; j < 4; j++) {
        const a = (j / 4) * Math.PI * 2 + Math.PI / 4;
        const p = hullAt(xx, a, rr + 0.12 * ds);
        b.box(p[0], p[1], p[2], 0.4 * ds, 0.28 * ds, 0.28 * ds, white);
        for (const dx of [-1, 1]) b.cyl(p[0] + dx * 0.2 * ds - 0.1 * ds, p[0] + dx * 0.2 * ds + 0.1 * ds, 0.06 * ds, 0.09 * ds, nozzle, { cy: p[1] * 1.04, cz: p[2] * 1.04, segs: 6 });
      }
    }
  }
  const mastTop = (i: number): { base: V3; top: V3 } => {
    const a = [0.25, -0.5, 0.9, -1.1, 1.5, -1.7][i % 6], xx = svc.x0 + svcLen * (0.25 + 0.14 * (i % 4));
    return { base: hullAt(xx, a, svcR), top: hullAt(xx + 0.3 * ds, a, svcR + (1.4 + 0.35 * (i % 3)) * ds) };
  };
  let mast = 0;
  if (n('comm_radio')) {
    b.beginPart('comm_radio', COMPONENT.comm_radio.name);
    for (const a of [2.2, -2.2]) {
      const p0 = hullAt(svc.x0 + svcLen * 0.2, a, svcR), p1 = hullAt(svc.x0 + svcLen * 0.2 - 1.4 * ds, a, svcR + 1.5 * ds);
      b.tube(p0, p1, 0.035 * ds, 0.015 * ds, white, 4);
    }
  }
  if (n('comm_dish')) {
    b.beginPart('comm_dish', COMPONENT.comm_dish.name);
    const { base, top } = mastTop(mast++);
    strut(base, top, 0.07 * ds);
    const R = 1.15 * ds * Math.min(1.5, Math.cbrt(n('comm_dish')));
    b.lathe([[top[0] - R * 0.05, 0], [top[0] + R * 0.1, R * 0.6], [top[0] + R * 0.34, R]], white, { cy: top[1] + R * 0.2, cz: top[2], segs: 18, smooth: true, flag: 1 });
    strut([top[0], top[1] + R * 0.2, top[2]], [top[0] + R * 0.55, top[1] + R * 0.2, top[2]], 0.03 * ds, dark);
    b.sphere(top[0] + R * 0.55, top[1] + R * 0.2, top[2], 0.09 * ds, dark, 6);
  }
  if (n('comm_laser')) {
    b.beginPart('comm_laser', COMPONENT.comm_laser.name);
    const { base, top } = mastTop(mast++);
    strut(base, top, 0.06 * ds);
    b.cyl(top[0] - 0.3 * ds, top[0] + 0.45 * ds, 0.2 * ds, 0.2 * ds, gold, { cy: top[1], cz: top[2], segs: 10 });
    b.disc(top[0] + 0.46 * ds, 0, 0.15 * ds, lens('#ff6a6a'), { cy: top[1], cz: top[2], segs: 8 });
  }
  if (n('comm_relay')) {
    b.beginPart('comm_relay', COMPONENT.comm_relay.name);
    const { base, top } = mastTop(mast++);
    strut(base, top, 0.07 * ds);
    b.box(top[0], top[1], top[2], 1.7 * ds, 0.1 * ds, 1.7 * ds, mm('array', () => material('#2b3442', { spec: 0.6, pat: PAT.SOLAR, p0: 0.3 * ds, p1: 0.3 * ds, line: '#7f8fa6' })), 0);
  }
  if (n('sensor_ir')) {
    b.beginPart('sensor_ir', COMPONENT.sensor_ir.name);
    const p = hullAt(svc.x1 - 0.7 * ds, Math.PI, svcR + 0.28 * ds);
    b.box(p[0], p[1], p[2], 0.9 * ds, 0.5 * ds, 0.6 * ds, gold);
    b.box(p[0] + 0.46 * ds, p[1], p[2], 0.03, 0.32 * ds, 0.38 * ds, lens('#ff5c5c'));
  }
  if (n('sensor_adv')) {
    b.beginPart('sensor_adv', COMPONENT.sensor_adv.name);
    const { base, top } = mastTop(mast++);
    strut(base, top, 0.08 * ds);
    b.sphere(top[0], top[1], top[2], 0.45 * ds, white, 10);
    b.box(top[0] + 0.6 * ds, top[1] - 0.2 * ds, top[2], 0.6 * ds, 0.35 * ds, 0.35 * ds, gold);
    b.box(top[0] + 0.91 * ds, top[1] - 0.2 * ds, top[2], 0.03, 0.22 * ds, 0.22 * ds, lens('#b98cff'));
  }
  if (n('sensor_radar')) {
    b.beginPart('sensor_radar', COMPONENT.sensor_radar.name);
    const { base, top } = mastTop(mast++);
    strut(base, top, 0.09 * ds);
    b.box(top[0], top[1] + 0.5 * ds, top[2], 0.14 * ds, 1.3 * ds, 2.6 * ds, mm('radar', () => material('#c9d1da', { spec: 0.4, pat: PAT.SOLAR, p0: 0.25 * ds, p1: 0.25 * ds, line: '#6d7785' })));
  }
  if (n('sensor_telescope')) {
    b.beginPart('sensor_telescope', COMPONENT.sensor_telescope.name);
    const p = hullAt(svc.x0 + svcLen * 0.5, -0.6, svcR + 0.55 * ds);
    b.cyl(p[0] - 1.3 * ds, p[0] + 1.5 * ds, 0.5 * ds, 0.5 * ds, white, { cy: p[1], cz: p[2], segs: 12, capB: false });
    b.disc(p[0] + 1.35 * ds, 0, 0.44 * ds, lens('#4da3ff'), { cy: p[1], cz: p[2], segs: 10 });
    b.torus(p[0] + 1.5 * ds, 0.5 * ds, 0.05 * ds, gold, { cy: p[1], cz: p[2], segs: 12, ring: 5 });
  }
  if (n('shield_whipple')) {
    b.beginPart('shield_whipple', COMPONENT.shield_whipple.name);
    const R = Math.min(Math.max(bodyR, svcR) * 1.25, svcR * 1.55);
    const plate = mm('whipple', () => material('#9aa5b3', { spec: 0.6, pat: PAT.PANEL, p0: 1, p1: 12 }));
    b.lathe([[svc.x1 + 0.1, svcR * 1.02], [svc.x1 - 0.35, R]], plate, { segs: seg, flag: 1 });
    for (let j = 0; j < 6; j++) {
      const a = (j / 6) * Math.PI * 2;
      strut(hullAt(svc.x1 - 1.2, a, svcR), hullAt(svc.x1 - 0.33, a, R * 0.95), 0.05 * ds);
    }
  }

  // =========================================================== weapons
  const hard = mid ?? svc;
  let slot = 0;
  const hardpoint = (): { p: V3; a: number } => {
    const a = [0, Math.PI, 0.7, -0.7, Math.PI - 0.7, Math.PI + 0.7][slot % 6];
    const fx = 0.2 + 0.2 * (Math.floor(slot / 2) % 4);
    slot++;
    return { p: hullAt(hard.x0 + (hard.x1 - hard.x0) * fx, a, hard.r), a };
  };
  const turret = (id: string, draw: (p: V3, up: V3, s: number) => void) => {
    const count = n(id);
    if (!count) return;
    b.beginPart(id, COMPONENT[id].name);
    const shown = Math.min(count, 4), s = ds * Math.cbrt(count / shown);
    for (let i = 0; i < shown; i++) {
      const { p, a } = hardpoint();
      draw(p, [0, Math.cos(a), Math.sin(a)], s);
    }
  };
  turret('wpn_missile', (p, up, s) => {
    b.box(p[0], p[1] + up[1] * 0.45 * s, p[2] + up[2] * 0.45 * s, 2.2 * s, 0.9 * s, 1.1 * s, mm('launcher', () => material('#56606c', { spec: 0.4, pat: PAT.RIBS, p0: 0.37 * s })));
    b.box(p[0] + 1.11 * s, p[1] + up[1] * 0.45 * s, p[2] + up[2] * 0.45 * s, 0.03, 0.6 * s, 0.8 * s, black);
  });
  turret('wpn_railgun', (p, up, s) => {
    const c: V3 = [p[0], p[1] + up[1] * 0.4 * s, p[2] + up[2] * 0.4 * s];
    b.sphere(c[0], c[1], c[2], 0.55 * s, dark, 10);
    for (const o of [-0.13, 0.13]) b.box(c[0] + 2.6 * s, c[1] + up[1] * o * s, c[2] + up[2] * o * s, 5 * s, 0.12 * s, 0.3 * s, tungsten);
    b.box(c[0] + 0.9 * s, c[1], c[2], 1.2 * s, 0.5 * s, 0.5 * s, copper);
  });
  turret('wpn_laser', (p, up, s) => {
    const c: V3 = [p[0], p[1] + up[1] * 0.6 * s, p[2] + up[2] * 0.6 * s];
    b.sphere(c[0], c[1], c[2], 0.8 * s, white, 12);
    b.cyl(c[0] + 0.3 * s, c[0] + 1.5 * s, 0.42 * s, 0.5 * s, dark, { cy: c[1], cz: c[2], segs: 12, capB: false });
    b.disc(c[0] + 1.4 * s, 0, 0.44 * s, lens('#ff4d4d'), { cy: c[1], cz: c[2], segs: 10 });
  });
  turret('wpn_pd', (p, up, s) => {
    const c: V3 = [p[0], p[1] + up[1] * 0.25 * s, p[2] + up[2] * 0.25 * s];
    b.sphere(c[0], c[1], c[2], 0.38 * s, white, 8);
    for (const o of [-0.1, 0.1]) b.tube([c[0], c[1] + up[1] * 0.2 * s, c[2] + up[2] * 0.2 * s + o * s], [c[0] + 0.9 * s, c[1] + up[1] * 0.5 * s, c[2] + up[2] * 0.5 * s + o * s], 0.04 * s, 0.04 * s, dark, 4);
  });
  turret('wpn_drone', (p, up, s) => {
    b.box(p[0], p[1] + up[1] * 0.3 * s, p[2] + up[2] * 0.3 * s, 2.4 * s, 0.25 * s, 1.4 * s, dark);
    for (let j = 0; j < 3; j++) {
      const c: V3 = [p[0] - 0.8 * s + j * 0.8 * s, p[1] + up[1] * 0.75 * s, p[2] + up[2] * 0.75 * s];
      b.lathe([[c[0] - 0.3 * s, 0], [c[0] - 0.3 * s, 0.22 * s], [c[0] + 0.25 * s, 0.2 * s], [c[0] + 0.6 * s, 0]], mm('drone', () => material('#8b95a3', { spec: 0.6 })), { cy: c[1], cz: c[2], segs: 6 });
      b.disc(c[0] - 0.31 * s, 0, 0.14 * s, lens('#ff9f43'), { cy: c[1], cz: c[2], segs: 6 });
    }
  });

  // =========================================================== sails
  const totalLen = Math.max(8, noseTip + engineLen);
  for (const s of sails) {
    b.beginPart(s.id, COMPONENT[s.id].name);
    const k = Math.cbrt(n(s.id));
    const xc = noseTip * 0.45;
    const R = Math.max(totalLen * 0.55, bodyR * 5) * Math.min(1.6, k);
    if (s.kind === 'msail') {
      b.torus(xc, R, Math.max(0.12, R * 0.012), mm('loop', () => material('#9fd0ff', { spec: 0.9, emis: 0.35 })), { segs: full ? 56 : 24, ring: 6 });
      for (let j = 0; j < 6; j++) {
        const a = (j / 6) * Math.PI * 2;
        b.tube([xc + R * 0.25, 0, 0], [xc, Math.cos(a) * R, Math.sin(a) * R], 0.04, 0.04, frame, 4);
      }
    } else {
      const sail = mm('sail', () => material('#e3e8f0', { spec: 1, shine: 14, emis: 0.5, pat: PAT.SOLAR, p0: R / 6, p1: 0.2, line: '#aeb8c6' }));
      b.lathe([[xc - R * 0.08, bodyR * 1.3], [xc, R]], sail, { segs: full ? 48 : 24, flag: 1 });
      b.torus(xc, R, Math.max(0.1, R * 0.008), frame, { segs: full ? 48 : 24, ring: 5 });
      for (let j = 0; j < 8; j++) {
        const a = (j / 8) * Math.PI * 2;
        b.tube([xc + R * 0.35, 0, 0], [xc, Math.cos(a) * R, Math.sin(a) * R], 0.035, 0.035, frame, 4);
      }
    }
  }
  return b.build();
}
