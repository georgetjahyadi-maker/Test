// Procedural portraits of named characters. A face is derived deterministically from the
// character id; name, culture, role and age steer it. The face is first drawn with Canvas 2D
// paths and gradients in a 192×240 design space, then reduced to the small grid of square
// pixels the game shows (see pixelPortrait at the end of the file).

import { hashStr, prng, mix, type RGB } from './pixel';
import { NAME_POOLS } from '../sim/content/misc';

export interface PortraitSpec {
  id: string;
  name?: string;
  /** Age in years. Portraits are cached per age bucket, so characters visibly age. */
  age?: number;
  /** A key of NAME_POOLS. Inferred from the name when omitted. */
  culture?: string;
  role?: string;
  alive?: boolean;
}

/** Height / width of every portrait. */
export const PORTRAIT_ASPECT = 1.25;

const W = 192;
const H = 240;
const CX = 96;
const SKY = 84; // vertical centre of the cranium
const TAU = Math.PI * 2;

type Pt = [number, number];
type Rng = () => number;

// ---------------------------------------------------------------- Names

/** Given names that read as feminine. Names in neither set fall back to a hash of the id. */
export const FEMININE_GIVEN = new Set<string>([
  'Maya', 'Elena', 'Ruth', 'Keisha', 'Grace', 'Priya', 'Carmen', 'Tamsin',
  'Lena', 'Chiara', 'Sofie', 'Amélie', 'Ingrid', 'Maren', 'Dimitra', 'Aoife',
  'Jiahui', 'Xiaoyan', 'Shuang', 'Ruoxi',
  'Ananya', 'Kavya', 'Ishita', 'Meera', 'Lakshmi', 'Nandini',
  'Yui', 'Aoi', 'Hina', 'Mio', 'Sakura', 'Emi',
  'Anya', 'Katya', 'Oksana', 'Svetlana', 'Irina', 'Vera',
  'Luana', 'Beatriz', 'Camila', 'Isabela', 'Larissa', 'Júlia',
  'Putri', 'Sari', 'Dewi', 'Intan', 'Wulan', 'Ayu',
  'Amara', 'Zanele', 'Fatou', 'Nia', 'Makena', 'Wanjiru', 'Thandiwe',
  'Seoyeon', 'Haeun', 'Yuna', 'Eunji',
  'Imogen', 'Harriet', 'Eleanor', 'Niamh', 'Freya',
  'Layla', 'Yasmin', 'Noor', 'Salma', 'Mariam', 'Rania',
  'Valentina', 'Lucía', 'Ximena', 'Paula', 'Renata',
  'Ayesha', 'Malia', 'Lani', 'Linh', 'Kiri', 'Farah', 'Mei',
  'Samira', 'Leyla', 'Oona', 'Talia', 'Astrid', 'Elif',
  'Selene', 'Vesper', 'Lyra', 'Nova', 'Io', 'Rhea', 'Mira',
  'Chloé', 'Émilie', 'Sophie', 'Aaliyah', 'Geneviève',
  'Charlotte', 'Matilda', 'Isla', 'Zoe', 'Mia', 'Kirra',
  'Zeynep', 'Ayşe', 'Defne', 'Selin', 'Ece',
  'Olena', 'Iryna', 'Kateryna', 'Sofiia', 'Halyna',
  'Aigerim', 'Dinara', 'Madina', 'Aliya', 'Saule', 'Zhanna',
  'Shirin', 'Parisa', 'Leila', 'Nasrin', 'Mina', 'Azadeh',
  'Fatima', 'Zainab', 'Sana', 'Mahnoor', 'Hira',
]);

/** Given names that read as masculine. */
export const MASCULINE_GIVEN = new Set<string>([
  'Marcus', 'Daniel', 'Luis', 'Nathan', 'Owen',
  'Matthias', 'Joaquín', 'Pieter', 'Tomasz', 'Luca', 'Henrik',
  'Hao', 'Mingyu', 'Jun', 'Tao',
  'Aarav', 'Rohan', 'Vikram', 'Arjun', 'Siddharth', 'Dev',
  'Haruto', 'Ren', 'Kaito', 'Riku', 'Takumi',
  'Dmitri', 'Mikhail', 'Pavel', 'Yuri', 'Alexei', 'Nikolai',
  'Thiago', 'Rafael', 'Gustavo', 'Mateus', 'Caio', 'Enzo',
  'Budi', 'Adi', 'Rizky', 'Arief', 'Bayu', 'Eko',
  'Kwame', 'Chidi', 'Kofi', 'Sekou', 'Yared',
  'Minjun', 'Jiho', 'Doyun', 'Siwoo', 'Hyunwoo',
  'Oliver', 'Rhys', 'Callum', 'Fergus', 'Isaac',
  'Omar', 'Karim', 'Tariq', 'Hassan', 'Faris', 'Idris',
  'Mateo', 'Santiago', 'Diego', 'Andrés', 'Emilio',
  'Tuan', 'Imran', 'Nattapong', 'Rahim', 'Arnav',
  'Jonas', 'Mikael', 'Emre', 'Bohdan',
  'Orion', 'Tycho', 'Ares',
  'Liam', 'Noah', 'Ethan', 'Mathieu', 'Tyler',
  'Jack', 'Lachlan', 'Cooper', 'Hamish',
  'Mehmet', 'Can', 'Burak', 'Kerem', 'Murat',
  'Oleksandr', 'Taras', 'Andriy', 'Mykola', 'Yaroslav',
  'Nurlan', 'Yerlan', 'Arman', 'Daniyar', 'Timur', 'Askar',
  'Darius', 'Reza', 'Kaveh', 'Arash', 'Babak', 'Farhad',
  'Bilal', 'Hamza', 'Usman', 'Faisal', 'Asad',
]);

function splitName(name: string): [string, string] {
  const parts = name.trim().split(/\s+/);
  return [parts[0] ?? '', parts.slice(1).join(' ')];
}

/** Whether a character is drawn with a feminine presentation. */
export function presentsFeminine(id: string, name?: string): boolean {
  const given = name ? splitName(name)[0] : '';
  if (FEMININE_GIVEN.has(given)) return true;
  if (MASCULINE_GIVEN.has(given)) return false;
  return prng(hashStr(id + '/presentation'))() < 0.5;
}

let nameIndex: { given: Map<string, string[]>; family: Map<string, string[]> } | null = null;

/** The name pool a generated name most plausibly came from, if any. */
export function cultureFromName(name: string): string | undefined {
  if (!nameIndex) {
    nameIndex = { given: new Map(), family: new Map() };
    for (const [culture, pool] of Object.entries(NAME_POOLS)) {
      for (const n of pool.given) nameIndex.given.set(n, [...(nameIndex.given.get(n) ?? []), culture]);
      for (const n of pool.family) nameIndex.family.set(n, [...(nameIndex.family.get(n) ?? []), culture]);
    }
  }
  const [given, family] = splitName(name);
  const a = nameIndex.given.get(given) ?? [];
  const b = nameIndex.family.get(family) ?? [];
  return a.find((c) => b.includes(c)) ?? a[0] ?? b[0];
}

/** Portraits only change when a character crosses into a new bucket. */
export function portraitAgeBucket(age: number): number {
  const a = Number.isFinite(age) ? age : 48;
  return Math.max(20, Math.min(108, Math.round(a / 4) * 4));
}

// ---------------------------------------------------------------- Small helpers

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const stream = (id: string, salt: string): Rng => prng(hashStr(id + '/' + salt));
const rr = (r: Rng, a: number, b: number) => a + (b - a) * r();
/** Roughly normal, unit variance, bounded to about ±3.4. */
const nrm = (r: Rng) => (r() + r() + r() + r() - 2) * 1.732;

function pickW<T>(r: Rng, items: readonly (readonly [T, number])[]): T {
  let total = 0;
  for (const it of items) total += it[1];
  let x = r() * total;
  for (const it of items) {
    x -= it[1];
    if (x <= 0) return it[0];
  }
  return items[items.length - 1][0];
}

function rgba(c: RGB, a = 1): string {
  return `rgba(${clamp(Math.round(c[0]), 0, 255)},${clamp(Math.round(c[1]), 0, 255)},${clamp(Math.round(c[2]), 0, 255)},${clamp(a, 0, 1)})`;
}

function toHsl(c: RGB): [number, number, number] {
  const r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  const d = mx - mn;
  if (d < 1e-6) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  return [h < 0 ? h + 360 : h, s, l];
}

function fromHsl(h: number, s: number, l: number): RGB {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

/** Shift hue (degrees) and scale saturation and lightness. */
function tune(c: RGB, dh: number, ks: number, kl: number): RGB {
  const [h, s, l] = toHsl(c);
  return fromHsl(h + dh, clamp(s * ks, 0, 1), clamp(l * kl, 0, 1));
}

function luma(c: RGB): number {
  return (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;
}

/** Catmull-Rom spline through the points, emitted as cubic Béziers. */
function spline(g: CanvasRenderingContext2D, pts: Pt[], closed = false, move = true, k = 1 / 6): void {
  const n = pts.length;
  if (n < 2) return;
  const at = (i: number): Pt => (closed ? pts[((i % n) + n) % n] : pts[clamp(i, 0, n - 1)]);
  if (move) g.moveTo(pts[0][0], pts[0][1]);
  else g.lineTo(pts[0][0], pts[0][1]);
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    g.bezierCurveTo(p1[0] + (p2[0] - p0[0]) * k, p1[1] + (p2[1] - p0[1]) * k, p2[0] - (p3[0] - p1[0]) * k, p2[1] - (p3[1] - p1[1]) * k, p2[0], p2[1]);
  }
  if (closed) g.closePath();
}

/** A closed band between two open edges (for example the outside of the hair and the hairline). */
function band(g: CanvasRenderingContext2D, a: Pt[], b: Pt[]): void {
  g.beginPath();
  spline(g, a);
  spline(g, b, false, false);
  g.closePath();
}

function poly(g: CanvasRenderingContext2D, pts: Pt[]): void {
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  g.closePath();
}

const mirror = (pts: Pt[]): Pt[] => pts.map(([x, y]) => [2 * CX - x, y] as Pt);

/** Soft elliptical patch of colour: the workhorse for skin and cloth shading. */
function blob(g: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, c: RGB, a: number, rot = 0): void {
  if (a <= 0.003 || rx <= 0 || ry <= 0) return;
  g.save();
  g.translate(x, y);
  if (rot) g.rotate(rot);
  g.scale(rx, ry);
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  gr.addColorStop(0, rgba(c, a));
  gr.addColorStop(0.3, rgba(c, a * 0.8));
  gr.addColorStop(0.55, rgba(c, a * 0.44));
  gr.addColorStop(0.8, rgba(c, a * 0.12));
  gr.addColorStop(1, rgba(c, 0));
  g.fillStyle = gr;
  g.beginPath();
  g.arc(0, 0, 1, 0, TAU);
  g.fill();
  g.restore();
}

// ---------------------------------------------------------------- Appearance tables

type Tex = 'straight' | 'wavy' | 'curly' | 'coily';
type Weighted<T> = readonly (readonly [T, number])[];

const HAIR: Record<string, RGB> = {
  black: [20, 17, 16],
  softBlack: [33, 26, 22],
  darkBrown: [52, 36, 26],
  brown: [84, 58, 38],
  lightBrown: [122, 84, 54],
  darkBlond: [162, 120, 76],
  blond: [202, 164, 108],
  auburn: [112, 54, 30],
  red: [150, 74, 36],
};

const EYES: Record<string, RGB> = {
  darkBrown: [66, 42, 27],
  brown: [98, 64, 38],
  hazel: [124, 98, 54],
  amber: [146, 100, 46],
  green: [98, 122, 84],
  blue: [96, 134, 166],
  grey: [128, 142, 150],
};

interface Profile {
  tone: [mean: number, sd: number, min: number, max: number];
  under: [mean: number, sd: number];
  hair: Weighted<string>;
  tex: Weighted<Tex>;
  eyes: Weighted<string>;
  fold: number; // tendency towards a low or hidden upper-lid crease
  nose: number; // mean shift of nose breadth, in standard deviations
  lips: number; // mean shift of lip fullness
  beard: number; // facial hair density
  bald: number; // tendency to lose hair
}

// Broad regional appearance profiles. Each is a wide distribution, and individuals vary well inside it.
const PROFILE: Record<string, Profile> = {
  neu: { tone: [0.14, 0.07, 0.02, 0.34], under: [-0.3, 0.4], hair: [['black', 4], ['softBlack', 8], ['darkBrown', 26], ['brown', 26], ['lightBrown', 14], ['darkBlond', 10], ['blond', 7], ['auburn', 3], ['red', 2]], tex: [['straight', 50], ['wavy', 38], ['curly', 12]], eyes: [['blue', 30], ['grey', 10], ['green', 12], ['hazel', 16], ['brown', 26], ['darkBrown', 6]], fold: 0.06, nose: 0, lips: -0.25, beard: 1, bald: 1 },
  seu: { tone: [0.27, 0.08, 0.1, 0.48], under: [0.2, 0.4], hair: [['black', 20], ['softBlack', 25], ['darkBrown', 35], ['brown', 15], ['lightBrown', 4], ['auburn', 1]], tex: [['straight', 35], ['wavy', 45], ['curly', 20]], eyes: [['darkBrown', 30], ['brown', 42], ['hazel', 14], ['green', 8], ['blue', 6]], fold: 0.06, nose: 0.1, lips: 0, beard: 1.1, bald: 1 },
  mena: { tone: [0.36, 0.1, 0.16, 0.62], under: [0.3, 0.3], hair: [['black', 50], ['softBlack', 30], ['darkBrown', 18], ['brown', 2]], tex: [['straight', 25], ['wavy', 50], ['curly', 25]], eyes: [['darkBrown', 55], ['brown', 30], ['hazel', 8], ['amber', 2], ['green', 4], ['grey', 1]], fold: 0.06, nose: 0.2, lips: 0.1, beard: 1.3, bald: 1 },
  sas: { tone: [0.56, 0.12, 0.3, 0.86], under: [0.35, 0.3], hair: [['black', 70], ['softBlack', 25], ['darkBrown', 5]], tex: [['straight', 45], ['wavy', 45], ['curly', 10]], eyes: [['darkBrown', 80], ['brown', 18], ['hazel', 2]], fold: 0.08, nose: 0.15, lips: 0.2, beard: 1.15, bald: 0.9 },
  eas: { tone: [0.24, 0.07, 0.08, 0.44], under: [0.55, 0.25], hair: [['black', 75], ['softBlack', 22], ['darkBrown', 3]], tex: [['straight', 90], ['wavy', 10]], eyes: [['darkBrown', 85], ['brown', 15]], fold: 0.6, nose: 0, lips: 0, beard: 0.4, bald: 0.7 },
  sea: { tone: [0.46, 0.09, 0.26, 0.68], under: [0.45, 0.25], hair: [['black', 80], ['softBlack', 20]], tex: [['straight', 70], ['wavy', 26], ['curly', 4]], eyes: [['darkBrown', 90], ['brown', 10]], fold: 0.36, nose: 0.3, lips: 0.25, beard: 0.45, bald: 0.7 },
  cas: { tone: [0.3, 0.08, 0.12, 0.5], under: [0.4, 0.3], hair: [['black', 65], ['softBlack', 25], ['darkBrown', 10]], tex: [['straight', 80], ['wavy', 20]], eyes: [['darkBrown', 70], ['brown', 24], ['hazel', 4], ['grey', 2]], fold: 0.5, nose: 0.1, lips: 0, beard: 0.6, bald: 0.8 },
  afr: { tone: [0.84, 0.09, 0.6, 1], under: [0.1, 0.3], hair: [['black', 90], ['softBlack', 10]], tex: [['coily', 85], ['curly', 15]], eyes: [['darkBrown', 95], ['brown', 5]], fold: 0.1, nose: 0.55, lips: 0.6, beard: 0.85, bald: 0.9 },
  lat: { tone: [0.46, 0.1, 0.24, 0.7], under: [0.35, 0.3], hair: [['black', 60], ['softBlack', 28], ['darkBrown', 12]], tex: [['straight', 55], ['wavy', 35], ['curly', 10]], eyes: [['darkBrown', 70], ['brown', 27], ['hazel', 3]], fold: 0.2, nose: 0.25, lips: 0.15, beard: 0.7, bald: 0.8 },
  pac: { tone: [0.58, 0.08, 0.4, 0.76], under: [0.3, 0.3], hair: [['black', 85], ['softBlack', 15]], tex: [['wavy', 40], ['curly', 45], ['straight', 15]], eyes: [['darkBrown', 95], ['brown', 5]], fold: 0.15, nose: 0.45, lips: 0.4, beard: 0.7, bald: 0.8 },
};

const WORLD: Weighted<string> = [['neu', 14], ['seu', 9], ['mena', 12], ['sas', 18], ['eas', 16], ['sea', 9], ['cas', 3], ['afr', 14], ['lat', 8], ['pac', 2]];

// Which profiles a name culture draws on. Unknown cultures fall back to MIX.mixed.
const MIX: Record<string, Weighted<string>> = {
  american: [['neu', 48], ['seu', 8], ['afr', 14], ['lat', 16], ['eas', 8], ['sas', 4], ['mena', 2]],
  european: [['neu', 55], ['seu', 35], ['mena', 5], ['afr', 5]],
  chinese: [['eas', 1]],
  indian: [['sas', 1]],
  japanese: [['eas', 1]],
  korean: [['eas', 1]],
  russian: [['neu', 86], ['cas', 14]],
  brazilian: [['seu', 34], ['lat', 30], ['afr', 22], ['neu', 14]],
  indonesian: [['sea', 1]],
  african: [['afr', 94], ['mena', 6]],
  british: [['neu', 78], ['sas', 10], ['afr', 7], ['eas', 2], ['seu', 3]],
  arabic: [['mena', 1]],
  latin: [['lat', 58], ['seu', 26], ['afr', 9], ['neu', 7]],
  asianPacific: [['sas', 30], ['sea', 40], ['pac', 15], ['eas', 15]],
  mixed: [['neu', 32], ['seu', 16], ['mena', 22], ['sas', 8], ['eas', 8], ['afr', 8], ['lat', 6]],
  offworld: WORLD,
  canadian: [['neu', 66], ['seu', 6], ['eas', 10], ['sas', 8], ['afr', 5], ['lat', 5]],
  australian: [['neu', 70], ['seu', 9], ['eas', 10], ['sas', 5], ['pac', 6]],
  turkish: [['mena', 72], ['seu', 28]],
  ukrainian: [['neu', 1]],
  kazakh: [['cas', 76], ['neu', 24]],
  persian: [['mena', 1]],
  pakistani: [['sas', 80], ['mena', 20]],
};

// Share of women wearing a hijab, and of men wearing a turban or a brimless cap, by name culture.
const COVER: Record<string, { hijab?: number; turban?: number; cap?: number }> = {
  arabic: { hijab: 0.42, cap: 0.06 },
  indonesian: { hijab: 0.38, cap: 0.22 },
  pakistani: { hijab: 0.36, cap: 0.1, turban: 0.03 },
  persian: { hijab: 0.4 },
  turkish: { hijab: 0.2 },
  kazakh: { hijab: 0.07, cap: 0.04 },
  asianPacific: { hijab: 0.2, cap: 0.06 },
  indian: { hijab: 0.05, turban: 0.07 },
  african: { hijab: 0.12, cap: 0.1 },
  british: { hijab: 0.03, turban: 0.02 },
  canadian: { hijab: 0.03, turban: 0.02 },
  european: { hijab: 0.03 },
  mixed: { hijab: 0.08, cap: 0.02 },
  offworld: { hijab: 0.06, turban: 0.02, cap: 0.02 },
};

type RGB3 = [RGB, RGB, RGB];
/** Backdrop per role: top, bottom and the glow behind the sitter. */
const BACKDROP: Record<string, RGB3> = {
  sg: [[22, 38, 66], [11, 19, 34], [66, 112, 170]],
  council: [[26, 36, 54], [13, 19, 30], [72, 100, 138]],
  leader: [[32, 38, 50], [15, 19, 27], [88, 102, 124]],
  ceo: [[50, 38, 28], [23, 17, 13], [134, 98, 60]],
  governor: [[22, 44, 42], [11, 22, 23], [66, 122, 108]],
  scientist: [[38, 32, 58], [18, 15, 30], [108, 92, 154]],
  judge: [[46, 34, 30], [22, 16, 15], [118, 88, 72]],
  admiral: [[44, 28, 32], [20, 13, 16], [128, 72, 76]],
  other: [[34, 38, 44], [16, 18, 22], [92, 100, 110]],
};

const SKIN_RAMP: [number, RGB][] = [
  [0, [246, 224, 208]],
  [0.15, [240, 206, 182]],
  [0.3, [228, 186, 154]],
  [0.45, [212, 164, 126]],
  [0.58, [190, 138, 100]],
  [0.7, [160, 110, 76]],
  [0.82, [126, 82, 54]],
  [0.92, [98, 62, 42]],
  [1, [74, 46, 32]],
];

function skinAt(tone: number, under: number): RGB {
  const t = clamp(tone, 0, 1);
  let i = 0;
  while (i < SKIN_RAMP.length - 2 && SKIN_RAMP[i + 1][0] < t) i++;
  const [t0, c0] = SKIN_RAMP[i];
  const [t1, c1] = SKIN_RAMP[i + 1];
  const c = mix(c0, c1, (t - t0) / (t1 - t0));
  // Undertone: golden when positive, rosy when negative
  return [c[0] + (under < 0 ? -under * 2 : 0), c[1] + under * 4, c[2] - under * 7];
}

// ---------------------------------------------------------------- Traits

type HairStyle = 'crop' | 'part' | 'swept' | 'buzz' | 'curlyTop' | 'coilyCrop' | 'afro' | 'bald' | 'horseshoe' | 'medium' | 'pixie' | 'bob' | 'shoulder' | 'long' | 'updo' | 'ponytail' | 'curlyLong' | 'braids';
type Beard = 'none' | 'stubble' | 'moustache' | 'goatee' | 'short' | 'full';
type Glasses = 'none' | 'round' | 'rect' | 'thin';
type Cover = 'none' | 'hijab' | 'turban' | 'cap';
type Outfit = 'suit' | 'robe' | 'uniform' | 'flight' | 'lab' | 'casual';

interface Traits {
  id: string;
  fem: boolean;
  age: number;
  af: number; // 0..1, how much ageing shows
  role: string;
  tone: number;
  skin: RGB;
  hairBase: RGB;
  hair: RGB;
  grey: number;
  tex: Tex;
  brow: RGB;
  beardCol: RGB;
  eye: RGB;
  fold: number;
  noseBias: number;
  lipBias: number;
  build: number; // -1 lean .. +1 heavy
  style: HairStyle;
  recede: number;
  hairlineShape: number; // 0 rounded, 1 square, 2 widow's peak
  partSide: -1 | 1;
  fringe: boolean;
  beard: Beard;
  beardLen: number;
  glasses: Glasses;
  cover: Cover;
  outfit: Outfit;
  lipstick: number;
  earrings: boolean;
  smile: number; // 0 neutral .. 2 a warm closed-mouth smile
  pose: number; // tilt of the head, radians
}

interface Geo {
  crownY: number;
  tw: number; // half-width at the temples
  cw: number; // half-width at the cheekbones
  jw: number; // half-width at the angle of the jaw
  jy: number;
  chw: number;
  chinY: number;
  hy: number; // hairline at the centre of the forehead
  browY: number;
  eyeY: number;
  eyeDx: number;
  ew: number;
  uh: number;
  lh: number;
  tilt: number;
  noseY: number; // base of the nose
  nw: number; // half-width across the nostrils
  mouthY: number;
  mw: number;
  lipU: number;
  lipL: number;
  smile: number;
  earY: number;
  earH: number;
  neckW: number;
  nb: number; // where the collar meets the neck
  yN: number;
  yE: number; // shoulder height at the frame edge
  head: Pt[];
}

interface Palette {
  skin: RGB;
  light: RGB;
  shade: RGB;
  deep: RGB;
  blush: RGB;
  lip: RGB;
  hair: RGB;
  hairLight: RGB;
  hairDark: RGB;
}

interface Painter {
  g: CanvasRenderingContext2D;
  k: number; // device pixels per design unit (shadow blur ignores the canvas transform)
  t: Traits;
  geo: Geo;
  col: Palette;
}

function greyed(base: RGB, g: number): RGB {
  if (g <= 0) return base;
  const steel: RGB = [140, 142, 147];
  const white: RGB = [212, 212, 210];
  const mid = mix(base, steel, Math.min(1, g / 0.6) * 0.82);
  return g < 0.6 ? mid : mix(mid, white, (g - 0.6) / 0.4);
}

function outfitFor(role: string, r: Rng): Outfit {
  switch (role) {
    case 'sg':
    case 'council':
    case 'leader':
    case 'ceo':
      return 'suit';
    case 'judge':
      return 'robe';
    case 'admiral':
      return 'uniform';
    case 'governor':
      return 'flight';
    case 'scientist':
      return r() < 0.5 ? 'lab' : 'casual';
    default:
      return 'casual';
  }
}

function buildTraits(spec: ResolvedSpec): Traits {
  const { id, age, culture, role } = spec;
  const fem = presentsFeminine(id, spec.name);
  const family = spec.name ? splitName(spec.name)[1] : '';
  const prof = PROFILE[pickW(stream(id, 'profile'), MIX[culture] ?? MIX.mixed)];

  const rs = stream(id, 'skin');
  const tone = clamp(prof.tone[0] + nrm(rs) * prof.tone[1], prof.tone[2], prof.tone[3]);
  const under = clamp(prof.under[0] + nrm(rs) * prof.under[1], -1, 1);
  const rh = stream(id, 'hair');
  const hairBase = HAIR[pickW(rh, prof.hair)].map((v) => v * rr(rh, 0.92, 1.1)) as RGB;
  const tex = pickW(rh, prof.tex);
  const eye = EYES[pickW(rh, prof.eyes)].map((v) => v * rr(rh, 0.9, 1.1)) as RGB;
  const fold = clamp(prof.fold + nrm(rh) * 0.22, 0, 1);

  const ra = stream(id, 'ageing');
  const af = clamp(((age - 32) / 50) * rr(ra, 0.78, 1.22), 0, 1.1);
  const onset = rr(ra, 38, 62) + (prof === PROFILE.eas || prof === PROFILE.afr ? 4 : 0);
  const span = rr(ra, 18, 34);
  const dyes = ra() < (fem ? 0.5 : 0.07);
  const dyeStop = rr(ra, 60, 80);
  let grey = clamp((age - onset) / span, 0, 1);
  if (dyes && age < dyeStop) grey *= 0.1;
  const baldGene = fem ? 0 : Math.pow(ra(), 1.3) * prof.bald;
  const shaves = ra() < 0.4;
  const recede = fem ? clamp((age - 72) / 60, 0, 0.2) : clamp(baldGene * clamp((age - 22) / 38, 0, 1.25), 0, 1.2);
  const build = clamp(nrm(ra) * 0.5 + (fem ? -0.05 : 0.08), -1, 1);

  const rc = stream(id, 'cover');
  const odds = COVER[culture] ?? {};
  let cover: Cover = 'none';
  const cv = rc();
  if (fem) {
    if (cv < (odds.hijab ?? 0)) cover = 'hijab';
  } else {
    const turban = family === 'Singh' ? 0.6 : (odds.turban ?? 0);
    if (cv < turban) cover = 'turban';
    else if (cv < turban + (odds.cap ?? 0)) cover = 'cap';
  }

  const rst = stream(id, 'style');
  let style: HairStyle;
  if (fem) {
    const older = age > rr(rst, 56, 74);
    const table: Weighted<HairStyle> =
      tex === 'coily' ? [['afro', 18], ['coilyCrop', older ? 34 : 18], ['braids', older ? 14 : 28], ['updo', 22], ['curlyLong', older ? 4 : 12]]
      : tex === 'curly' ? [['curlyLong', older ? 14 : 40], ['shoulder', 16], ['updo', 16], ['bob', older ? 24 : 10], ['pixie', older ? 22 : 8], ['long', older ? 2 : 10]]
      : [['bob', older ? 30 : 20], ['shoulder', 22], ['long', older ? 5 : 24], ['updo', older ? 18 : 12], ['ponytail', older ? 3 : 9], ['pixie', older ? 22 : 8]];
    style = pickW(rst, table);
  } else {
    const table: Weighted<HairStyle> =
      tex === 'coily' ? [['coilyCrop', 50], ['buzz', 20], ['afro', 8], ['bald', 12], ['braids', 8]]
      : tex === 'curly' ? [['curlyTop', 45], ['crop', 20], ['buzz', 12], ['part', 10], ['bald', 6], ['medium', 7]]
      : [['crop', 26], ['part', 32], ['swept', 20], ['buzz', 8], ['medium', 3], ['bald', 4], ['curlyTop', tex === 'wavy' ? 6 : 0]];
    style = pickW(rst, table);
    if (recede >= 0.78 && style !== 'bald') style = shaves ? 'bald' : 'horseshoe';
    else if (recede >= 0.55 && (style === 'medium' || style === 'afro' || style === 'braids' || style === 'swept')) style = tex === 'coily' ? 'coilyCrop' : 'crop';
  }
  const hairlineShape = Math.floor(rst() * 3);
  const partSide: -1 | 1 = rst() < 0.5 ? -1 : 1;
  const fringe = fem && tex !== 'coily' && tex !== 'curly' && rst() < 0.3;

  const rb = stream(id, 'beard');
  let beard: Beard = 'none';
  const beardLen = rb();
  const bv = rb();
  if (!fem) {
    const d = prof.beard;
    if (cover === 'turban') beard = bv < 0.85 ? 'full' : 'short';
    else if (bv < 0.1 * d) beard = 'full';
    else if (bv < 0.26 * d) beard = 'short';
    else if (bv < 0.33 * d) beard = 'goatee';
    else if (bv < 0.42 * d) beard = 'moustache';
    else if (bv < 0.58 * d) beard = 'stubble';
  }

  const rg = stream(id, 'glasses');
  const wears = rg() < (role === 'scientist' ? 0.16 : 0.07) + clamp((age - 30) / 160, 0, 0.3);
  const glasses: Glasses = wears ? pickW(rg, [['round', 3], ['rect', 4], ['thin', 4]] as Weighted<Glasses>) : 'none';

  const hair = greyed(hairBase, grey);
  const browGrey = clamp((grey - 0.3) * 1.1, 0, 0.9);
  // Very light hair usually comes with brows a shade darker
  const browBase = luma(hairBase) > 0.45 ? mix(hairBase, [90, 66, 44], 0.45) : hairBase;
  const rm = stream(id, 'makeup');
  const rp = stream(id, 'expression');
  const mood = rp();
  const smile = mood < 0.5 ? rr(rp, 0, 0.5) : mood < 0.86 ? rr(rp, 0.5, 1.2) : rr(rp, 1.2, 2);
  const pose = (rp() - 0.5) * 0.075;
  return {
    id, fem, age, af, role, tone,
    skin: tune(skinAt(tone, under), 0, 1 - af * 0.1, 1),
    hairBase, hair, grey, tex,
    brow: greyed(browBase, browGrey),
    beardCol: greyed(luma(hairBase) > 0.36 ? mix(hairBase, [92, 54, 30], 0.4) : hairBase, clamp(grey * 1.25 + (grey > 0.05 ? 0.12 : 0), 0, 1)),
    eye, fold, noseBias: prof.nose, lipBias: prof.lips, build, style, recede, hairlineShape, partSide, fringe,
    beard, beardLen, glasses, cover,
    outfit: outfitFor(role, stream(id, 'outfit')),
    lipstick: fem && rm() < 0.55 ? rr(rm, 0.25, 0.7) : 0,
    earrings: fem && rm() < 0.5,
    smile, pose,
  };
}

function buildGeo(t: Traits): Geo {
  const r = stream(t.id, 'geometry');
  // Proportions stay within two standard deviations: outliers read as mistakes, not as character
  const nrm = (q: Rng) => clamp((q() + q() + q() + q() - 2) * 1.732, -2, 2);
  const m = t.fem ? 0 : 1;
  const sag = t.af * Math.max(0, t.build + 0.4);
  const gaunt = t.af * Math.max(0, 0.3 - t.build);
  // Two broad axes of face shape, so that proportions vary together instead of feature by feature
  const long = nrm(r) * 0.8;
  const round = nrm(r) * 0.8 + t.build * 0.5;
  const cw = 40 + nrm(r) * 1.3 + m * 1 + t.build * 1.2 - gaunt * 0.8 - long * 0.7;
  const tw = cw + rr(r, -0.6, 1.2);
  const jw = cw * (t.fem ? 0.76 : 0.82) + nrm(r) * 1.2 + t.build * 1.4 + round * 1.3;
  const jy = 137 + nrm(r) * 1.8;
  const chw = (t.fem ? 10.5 : 14.8) + nrm(r) * 1.4 + t.build * 1 + round * 1.5;
  const chinY = 161.5 + nrm(r) * 1.4 + m * 1.6 + sag * 1.2 + long * 2.4;
  const hy = 58 + nrm(r) * 2.2 - (t.fem ? 0 : 0.6) - long * 0.8;
  const browY = 90.5 + nrm(r) * 1.3 + (t.fem ? -0.6 : 0.5);
  const eyeY = 100.5 + nrm(r) * 0.9;
  const ew = 9.7 + nrm(r) * 0.6 + (t.fem ? 0.2 : 0);
  const eyeDx = clamp(18.6 + nrm(r) * 0.85, ew + 7.6, cw - ew - 5);
  const uh = (3.5 + nrm(r) * 0.42 + (t.fem ? 0.25 : 0) - t.fold * 0.35) * (1 - t.af * 0.16);
  const lh = (2.55 + nrm(r) * 0.25) * (1 - t.smile * 0.1);
  const tilt = 0.03 + nrm(r) * 0.04 + t.fold * 0.05;
  const noseY = 127.5 + nrm(r) * 2.2 + t.af * 1.2 + long * 1;
  const r2 = stream(t.id, 'features');
  const nw = clamp(10 + (nrm(r2) + t.noseBias) * 0.85 + m * 0.6 + t.af * 0.7, 7.6, 13.4);
  const mouthY = noseY + 12.6 + nrm(r2) * 1.1 + t.af * 0.6;
  const smile = t.smile;
  const mw = Math.min(14.8 + nrm(r2) * 1.6 + m * 0.6 + smile * 0.9, jw * 0.6);
  const thin = 1 - t.af * 0.28;
  const lipU = (2.9 + (nrm(r2) + t.lipBias) * 0.5 + (t.fem ? 0.4 : -0.2)) * thin;
  const lipL = (4.4 + (nrm(r2) + t.lipBias) * 0.6 + (t.fem ? 0.5 : -0.2)) * thin;
  const earH = 17 + nrm(r2) * 1 + t.af * 1.4;
  const neckW = jw * (t.fem ? 0.6 : 0.7) + t.build * 1.6;
  const cheek = 1.2 + t.build * 1.5 - gaunt * 1.6 + round * 1.1;
  const jowl = Math.max(0, t.build) * 1.2 + sag * 2.6;
  const crownY = 36 + nrm(r2) * 0.8;
  const right: Pt[] = [
    [0, crownY],
    [tw * 0.5, crownY + 6],
    [tw * 0.86, crownY + 23],
    [tw, 76],
    [cw, 104],
    [(cw + jw) / 2 + cheek, (104 + jy) / 2 + 2],
    [jw, jy],
    [jw * 0.64 + chw * 0.36 + jowl, (jy + chinY) / 2 + 2.6],
    [chw, chinY - 2.2],
    [0, chinY],
  ];
  const head: Pt[] = right.map(([x, y]) => [CX + x, y] as Pt);
  for (let i = right.length - 2; i >= 1; i--) head.push([CX - right[i][0], right[i][1]]);
  return {
    crownY, tw, cw, jw, jy, chw, chinY: Math.max(chinY, mouthY + 16.5), hy, browY, eyeY, eyeDx, ew, uh, lh, tilt, noseY, nw, mouthY, mw, lipU, lipL, smile,
    earY: (browY + noseY) / 2 + 0.5, earH, neckW, nb: neckW + 3, yN: 179, yE: t.fem ? 210 : 204, head,
  };
}

function buildPalette(t: Traits): Palette {
  const skin = t.skin;
  const dark = luma(t.hair) < 0.22;
  return {
    skin,
    light: mix(skin, [255, 242, 226], 0.36 - t.tone * 0.08),
    // Shadows multiply the skin towards a warm dark rather than just dimming it
    shade: [skin[0] * 0.74, skin[1] * 0.63, skin[2] * 0.59],
    deep: [skin[0] * 0.5, skin[1] * 0.38, skin[2] * 0.35],
    blush: mix(skin, t.tone < 0.6 ? [206, 96, 86] : [120, 50, 44], 0.5),
    lip: mix(skin, t.tone < 0.55 ? [178, 86, 84] : [122, 62, 62], 0.56),
    hair: t.hair,
    hairLight: dark ? mix(t.hair, [150, 158, 182], 0.44) : mix(t.hair, [255, 240, 214], 0.28),
    hairDark: luma(t.hair) > 0.36 ? mix(t.hair, t.grey > 0.5 ? [70, 72, 80] : [64, 38, 22], 0.45) : mix(t.hair, [8, 6, 8], 0.5),
  };
}

// ---------------------------------------------------------------- Soft painting

/** Paint only the blurred shadow of a path: a feathered fill that needs no canvas filter support. */
function soft(P: Painter, blur: number, color: string, path: () => void, stroke = 0, rule: CanvasFillRule = 'nonzero'): void {
  const g = P.g;
  // Shadow offsets are in device pixels, so move the path far off-canvas along the current x axis
  // and offset its shadow back by the same device-space vector.
  const m = g.getTransform();
  const d = 4096 / Math.hypot(m.a, m.b);
  g.save();
  g.shadowColor = color;
  g.shadowBlur = blur * P.k;
  g.shadowOffsetX = d * m.a;
  g.shadowOffsetY = d * m.b;
  g.translate(-d, 0);
  path();
  if (stroke > 0) {
    g.lineWidth = stroke;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.strokeStyle = '#000';
    g.stroke();
  } else {
    g.fillStyle = '#000';
    g.fill(rule);
  }
  g.restore();
}

function headPath(P: Painter): void {
  P.g.beginPath();
  spline(P.g, P.geo.head, true);
}

function skullPt(geo: Geo, a: number, v: number): Pt {
  return [CX + Math.cos(a) * (geo.tw + 0.5 + v), SKY - Math.sin(a) * (SKY - geo.crownY + v)];
}

// ---------------------------------------------------------------- Backdrop, neck and clothes

function paintBackdrop(P: Painter): void {
  const g = P.g;
  const [top, bottom, glow] = BACKDROP[P.t.role] ?? BACKDROP.other;
  const lg = g.createLinearGradient(0, 0, 0, H);
  lg.addColorStop(0, rgba(top));
  lg.addColorStop(1, rgba(bottom));
  g.fillStyle = lg;
  g.fillRect(0, 0, W, H);
  // The backdrop is brightest behind the shadow side of the head, so the dark cheek still reads
  blob(g, CX + 30, 104, 120, 130, glow, 0.5);
  const vg = g.createRadialGradient(CX, 112, 64, CX, 112, 186);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.6)');
  g.fillStyle = vg;
  g.fillRect(0, 0, W, H);
}

function paintNeck(P: Painter): void {
  const { g, geo, col, t } = P;
  const nw = geo.neckW;
  const yN = geo.yN;
  g.save();
  g.beginPath();
  g.moveTo(CX - nw, 136);
  g.bezierCurveTo(CX - nw, 160, CX - nw - 0.5, 172, CX - nw - 3, yN);
  g.bezierCurveTo(CX - nw - 12, yN + 10, CX - 56, yN + 14, CX - 80, 250);
  g.lineTo(CX + 80, 250);
  g.bezierCurveTo(CX + 56, yN + 14, CX + nw + 12, yN + 10, CX + nw + 3, yN);
  g.bezierCurveTo(CX + nw + 0.5, 172, CX + nw, 160, CX + nw, 136);
  g.closePath();
  g.fillStyle = rgba(mix(col.skin, col.shade, 0.22));
  g.fill();
  g.clip();
  const lg = g.createLinearGradient(CX - nw, 0, CX + nw + 4, 0);
  lg.addColorStop(0, rgba(col.light, 0.16));
  lg.addColorStop(0.35, rgba(col.shade, 0));
  lg.addColorStop(1, rgba(col.deep, 0.55));
  g.fillStyle = lg;
  g.fillRect(0, 130, W, 120);
  // Shadow cast by the jaw: deepest right under the chin, fading down the throat
  const jaw = g.createLinearGradient(0, geo.chinY - 4, 0, geo.chinY + 30);
  jaw.addColorStop(0, rgba(col.deep, 0.75));
  jaw.addColorStop(0.45, rgba(col.deep, 0.42));
  jaw.addColorStop(1, rgba(col.deep, 0));
  g.fillStyle = jaw;
  g.fillRect(0, 130, W, 120);
  soft(P, 6, rgba(col.deep, 0.6), () => {
    g.translate(3, 13);
    headPath(P);
  });
  blob(g, CX - nw * 0.5, yN + 2, nw * 0.45, 14, col.light, 0.14);
  // Hollow of the throat
  blob(g, CX + 1, yN + 12, 6, 5, col.deep, 0.22);
  if (t.af > 0.3) {
    g.strokeStyle = rgba(col.deep, 0.16 * t.af);
    g.lineWidth = 0.8;
    for (const dy of [0, 7]) {
      g.beginPath();
      g.moveTo(CX - nw * 0.7, 170 + dy);
      g.quadraticCurveTo(CX, 174 + dy, CX + nw * 0.75, 169 + dy);
      g.stroke();
    }
  }
  g.restore();
}

/** Clothed torso outline. The neckline hangs between the two points where the collar meets the neck. */
function torso(P: Painter, neckline: (g: CanvasRenderingContext2D) => void): void {
  const { g, geo } = P;
  const { nb, yN, yE } = geo;
  g.beginPath();
  g.moveTo(-8, 250);
  g.lineTo(-8, yE + 4);
  g.bezierCurveTo(26, yE - 4, CX - nb - 18, yN + 13, CX - nb, yN);
  neckline(g);
  g.bezierCurveTo(CX + nb + 18, yN + 13, W - 26, yE - 4, W + 8, yE + 4);
  g.lineTo(W + 8, 250);
  g.closePath();
}

/** Fill the current path with cloth lit from the upper left, with the head's shadow on the far shoulder. */
function cloth(P: Painter, base: RGB, sheen = 0.1): void {
  const { g, geo } = P;
  g.save();
  g.fillStyle = rgba(base);
  g.fill();
  g.clip();
  const lg = g.createLinearGradient(0, 0, W, 0);
  lg.addColorStop(0, `rgba(255,255,255,${sheen})`);
  lg.addColorStop(0.42, 'rgba(255,255,255,0)');
  lg.addColorStop(0.55, 'rgba(0,0,0,0)');
  lg.addColorStop(1, 'rgba(0,0,0,0.4)');
  g.fillStyle = lg;
  g.fillRect(0, 150, W, 100);
  const vg = g.createLinearGradient(0, geo.yN, 0, H);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.2)');
  g.fillStyle = vg;
  g.fillRect(0, 150, W, 100);
  blob(g, CX + 32, geo.yN + 14, 36, 18, [0, 0, 0], 0.3);
  blob(g, 30, geo.yE + 4, 40, 14, [255, 255, 255], sheen * 0.9);
  g.restore();
}

const crew = (P: Painter, depth: number) => (g: CanvasRenderingContext2D) => {
  const { nb, yN } = P.geo;
  g.bezierCurveTo(CX - nb * 0.8, yN + depth * 1.25, CX + nb * 0.8, yN + depth * 1.25, CX + nb, yN);
};

const vee = (P: Painter, depth: number) => (g: CanvasRenderingContext2D) => {
  const { nb, yN } = P.geo;
  g.quadraticCurveTo(CX - nb * 0.55, yN + depth * 0.55, CX, yN + depth);
  g.quadraticCurveTo(CX + nb * 0.55, yN + depth * 0.55, CX + nb, yN);
};

const line = (g: CanvasRenderingContext2D, pts: Pt[], c: string, w: number) => {
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  g.strokeStyle = c;
  g.lineWidth = w;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.stroke();
};

/** Shirt collar: two leaves wrapped around the neck, meeting at the throat. */
function shirtCollar(P: Painter, c: RGB, spread = 13, open = false): void {
  const { g, geo } = P;
  const { neckW: nw, yN } = geo;
  for (const s of [-1, 1] as const) {
    const pts: Pt[] = [
      [CX + s * (nw + 3.4), yN - 6],
      [CX + s * (nw + 5), yN + 4],
      [CX + s * spread, yN + 21],
      [CX + s * (open ? 5 : 1.2), yN + (open ? 17 : 13.5)],
      [CX + s * (nw - 2.5), yN + 1],
    ];
    poly(g, pts);
    g.fillStyle = rgba(s === 1 ? mix(c, [40, 46, 60], 0.2) : c);
    g.fill();
    line(g, [pts[2], pts[3], pts[4]], rgba(mix(c, [20, 24, 34], 0.5), 0.5), 0.7);
  }
}

function lapels(P: Painter, base: RGB, width: number, bottom: number, notchY: number): void {
  const { g, geo } = P;
  const { nb, yN } = geo;
  for (const s of [-1, 1] as const) {
    const pts: Pt[] = [
      [CX + s * (nb + 0.5), yN - 3],
      [CX + s * bottom, 246],
      [CX + s * (bottom + width * 1.5), 246],
      [CX + s * (nb + width + 3), notchY + 4],
      [CX + s * (nb + width - 5), notchY + 1],
      [CX + s * (nb + width - 1), notchY - 7],
      [CX + s * (nb + 4.5), yN - 1],
    ];
    soft(P, 3, 'rgba(0,0,0,0.45)', () => {
      g.translate(s * 1.2, 1.5);
      poly(g, pts);
    });
    poly(g, pts);
    g.fillStyle = rgba(s === 1 ? mix(base, [0, 0, 0], 0.22) : mix(base, [255, 255, 255], 0.07));
    g.fill();
    line(g, [pts[1], pts[2], pts[3], pts[4], pts[5], pts[6]], rgba(mix(base, [0, 0, 0], 0.55), 0.7), 0.7);
    line(g, [pts[0], pts[1]], rgba(mix(base, [255, 255, 255], 0.2), 0.35), 0.6);
  }
}

const JACKETS: RGB[] = [[30, 40, 66], [44, 46, 54], [26, 26, 31], [78, 82, 92], [66, 50, 40], [34, 50, 88]];
const JACKETS_F: RGB[] = [[96, 36, 48], [28, 84, 88], [214, 204, 188], [36, 70, 52], [76, 44, 84], [172, 134, 94], [142, 40, 42], [30, 40, 66], [26, 26, 31], [70, 76, 90]];
const SHIRTS: RGB[] = [[238, 240, 244], [238, 240, 244], [200, 216, 238], [240, 234, 222], [226, 208, 214]];
const TIES: RGB[] = [[34, 46, 92], [112, 30, 40], [30, 76, 60], [86, 90, 100], [150, 112, 50], [150, 40, 36], [60, 40, 90]];
const KNITS: RGB[] = [[66, 82, 116], [108, 58, 58], [56, 96, 86], [88, 88, 98], [150, 120, 72], [44, 50, 62], [120, 96, 78], [196, 188, 172]];

function paintSuit(P: Painter): void {
  const { g, geo, t } = P;
  const { nb, yN } = geo;
  const r = stream(t.id, 'suit');
  const jacket = t.fem && r() < 0.7 ? JACKETS_F[Math.floor(r() * JACKETS_F.length)] : JACKETS[Math.floor(r() * JACKETS.length)];
  const shirt = SHIRTS[Math.floor(r() * SHIRTS.length)];
  const variant = r();
  const tieCol = TIES[Math.floor(r() * TIES.length)];
  const striped = r() < 0.4;
  const necklace = r() < 0.45;
  if (t.fem && variant < 0.72) {
    // Blazer over a soft top
    const top = r() < 0.5 ? shirt : KNITS[Math.floor(r() * KNITS.length)];
    const deep = rr(r, 12, 24);
    torso(P, variant < 0.4 ? crew(P, deep) : vee(P, deep + 8));
    cloth(P, top, 0.06);
    if (necklace) {
      g.beginPath();
      g.moveTo(CX - geo.neckW + 2, yN + 2);
      g.quadraticCurveTo(CX, yN + deep * 1.05, CX + geo.neckW - 2, yN + 2);
      g.strokeStyle = variant < 0.2 ? 'rgba(236,230,214,0.9)' : 'rgba(214,180,104,0.85)';
      g.lineWidth = variant < 0.2 ? 1.5 : 0.7;
      g.setLineDash(variant < 0.2 ? [0.1, 2.2] : []);
      g.lineCap = 'round';
      g.stroke();
      g.setLineDash([]);
    }
  } else if (!t.fem && variant > 0.86) {
    // Band-collar jacket, buttoned to the throat
    torso(P, crew(P, 6));
    cloth(P, jacket);
    for (const s of [-1, 1] as const) {
      poly(g, [[CX + s * (geo.neckW + 3), yN - 7], [CX + s * (geo.neckW + 4), yN + 2], [CX + s * 1.2, yN + 10], [CX + s * 1.2, yN + 2.5], [CX + s * (geo.neckW - 1), yN - 4]]);
      g.fillStyle = rgba(mix(jacket, s === 1 ? [0, 0, 0] : [255, 255, 255], s === 1 ? 0.2 : 0.1));
      g.fill();
    }
    line(g, [[CX, yN + 10], [CX, 246]], rgba(mix(jacket, [0, 0, 0], 0.6), 0.8), 0.8);
    for (let y = yN + 18; y < H; y += 13) blob(g, CX, y, 1.6, 1.6, mix(jacket, [255, 255, 255], 0.3), 0.9);
    pin(P);
    return;
  } else {
    torso(P, crew(P, 7));
    cloth(P, shirt, 0.02);
    const open = t.fem || variant > 0.7;
    if (open) {
      // Open collar: a wedge of skin and shadow at the throat
      poly(g, [[CX - 5, yN + 4], [CX + 5, yN + 4], [CX, yN + 22]]);
      g.fillStyle = rgba(mix(P.col.skin, P.col.deep, 0.45));
      g.fill();
    } else {
      poly(g, [[CX - 4.6, yN + 12], [CX + 4.6, yN + 12], [CX + 3.4, yN + 20], [CX + 7.5, 246], [CX - 7.5, 246], [CX - 3.4, yN + 20]]);
      g.fillStyle = rgba(tieCol);
      g.fill();
      g.save();
      g.clip();
      if (striped) {
        g.strokeStyle = rgba(mix(tieCol, [255, 255, 255], 0.35), 0.7);
        g.lineWidth = 1.1;
        for (let y = yN + 8; y < 262; y += 6.5) {
          g.beginPath();
          g.moveTo(CX - 10, y + 8);
          g.lineTo(CX + 10, y - 4);
          g.stroke();
        }
      }
      blob(g, CX + 5, yN + 30, 6, 40, [0, 0, 0], 0.35);
      line(g, [[CX - 3.6, yN + 20], [CX + 3.6, yN + 20]], 'rgba(0,0,0,0.4)', 0.8);
      g.restore();
    }
    shirtCollar(P, shirt, 13, open);
  }
  // Jacket: two fronts that leave a V over the shirt
  const bottom = t.fem ? 12 : 9.5;
  for (const s of [-1, 1] as const) {
    g.save();
    g.beginPath();
    g.rect(s === -1 ? -10 : CX, 150, CX + 10, 110);
    g.clip();
    torso(P, (gg) => {
      gg.lineTo(CX - bottom, 250);
      gg.lineTo(CX + bottom, 250);
      gg.lineTo(CX + nb, yN);
    });
    cloth(P, jacket);
    g.restore();
  }
  lapels(P, jacket, t.fem ? 10 : 12, bottom, yN + (t.fem ? 26 : 22));
  pin(P);
}

/** Lapel pin of the Secretary-General: a pale blue disc with a white ring. */
function pin(P: Painter): void {
  if (P.t.role !== 'sg') return;
  const g = P.g;
  const x = CX + P.geo.nb + 11, y = P.geo.yN + 33;
  blob(g, x + 0.5, y + 0.8, 4.4, 4.4, [0, 0, 0], 0.5);
  g.beginPath();
  g.arc(x, y, 2.9, 0, TAU);
  g.fillStyle = '#4da3ff';
  g.fill();
  g.lineWidth = 0.8;
  g.strokeStyle = '#e8f1fb';
  g.stroke();
  g.beginPath();
  g.arc(x, y, 1.1, 0, TAU);
  g.fillStyle = '#e8f1fb';
  g.fill();
}

function paintRobe(P: Painter): void {
  const { g, geo, t } = P;
  const { yN, neckW: nw } = geo;
  const r = stream(t.id, 'robe');
  const robe: RGB = [27, 25, 31];
  const trim = pickW(r, [[[124, 30, 40] as RGB, 3], [[82, 50, 120] as RGB, 2], [[30, 30, 36] as RGB, 3]]);
  torso(P, crew(P, 8));
  cloth(P, robe, 0.07);
  // Broad facing down the front, and gathered folds over the shoulders
  for (const s of [-1, 1] as const) {
    poly(g, [[CX + s * (nw + 3), yN - 2], [CX + s * (nw + 15), yN + 3], [CX + s * 27, 246], [CX + s * 9, 246], [CX + s * 3, yN + 14]]);
    g.fillStyle = rgba(mix(trim, [0, 0, 0], s === 1 ? 0.3 : 0.05));
    g.fill();
    for (const dx of [34, 48, 63]) {
      line(g, [[CX + s * (dx - 6), yN + 14 + dx * 0.12], [CX + s * (dx + 3), 246]], `rgba(0,0,0,${s === 1 ? 0.32 : 0.24})`, 1.6);
      line(g, [[CX + s * (dx - 3.4), yN + 15 + dx * 0.12], [CX + s * (dx + 5.6), 246]], 'rgba(255,255,255,0.05)', 1);
    }
  }
  const white: RGB = [236, 236, 232];
  shirtCollar(P, white, 10);
  // Two white bands hanging from the collar
  for (const s of [-1, 1] as const) {
    poly(g, [[CX + s * 0.5, yN + 13], [CX + s * 5.2, yN + 13.5], [CX + s * 6.6, yN + 37], [CX + s * 0.9, yN + 37]]);
    g.fillStyle = rgba(s === 1 ? mix(white, [60, 60, 80], 0.2) : white);
    g.fill();
  }
}

function star(g: CanvasRenderingContext2D, x: number, y: number, rad: number, c: string): void {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const q = i % 2 === 0 ? rad : rad * 0.42;
    g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
  }
  g.closePath();
  g.fillStyle = c;
  g.fill();
}

function paintUniform(P: Painter): void {
  const { g, geo, t } = P;
  const { nb, yN, yE, neckW: nw } = geo;
  const r = stream(t.id, 'uniform');
  const base = pickW(r, [[[24, 32, 58] as RGB, 5], [[40, 50, 70] as RGB, 3], [[36, 54, 46] as RGB, 2], [[28, 28, 34] as RGB, 2]]);
  const gold: RGB = [214, 178, 98];
  const stars = 2 + Math.floor(r() * 3);
  const high = r() < 0.4;
  if (high) {
    torso(P, crew(P, 4));
    cloth(P, base);
    // Stand collar with gold edging
    for (const s of [-1, 1] as const) {
      const pts: Pt[] = [[CX + s * (nw + 3), yN - 9], [CX + s * (nw + 4.5), yN + 2], [CX + s * 1, yN + 10], [CX + s * 1, yN + 1], [CX + s * (nw - 1), yN - 6]];
      poly(g, pts);
      g.fillStyle = rgba(mix(base, s === 1 ? [0, 0, 0] : [255, 255, 255], s === 1 ? 0.25 : 0.08));
      g.fill();
      line(g, [pts[0], pts[4], pts[3]], rgba(gold, 0.9), 0.9);
      star(g, CX + s * (nw * 0.55), yN + 2.5, 2.3, rgba(gold));
    }
    line(g, [[CX, yN + 10], [CX, 246]], rgba(mix(base, [0, 0, 0], 0.6), 0.9), 0.9);
    for (let y = yN + 19; y < H; y += 14) {
      blob(g, CX + 0.4, y + 0.6, 3, 3, [0, 0, 0], 0.5);
      g.beginPath();
      g.arc(CX, y, 1.9, 0, TAU);
      g.fillStyle = rgba(gold);
      g.fill();
    }
  } else {
    const shirt: RGB = [234, 236, 240];
    torso(P, crew(P, 7));
    cloth(P, shirt, 0.02);
    poly(g, [[CX - 4.4, yN + 12], [CX + 4.4, yN + 12], [CX + 3.2, yN + 20], [CX + 7, 246], [CX - 7, 246], [CX - 3.2, yN + 20]]);
    g.fillStyle = 'rgb(20,22,30)';
    g.fill();
    shirtCollar(P, shirt, 12);
    for (const s of [-1, 1] as const) {
      g.save();
      g.beginPath();
      g.rect(s === -1 ? -10 : CX, 150, CX + 10, 110);
      g.clip();
      torso(P, (gg) => {
        gg.lineTo(CX - 9, 250);
        gg.lineTo(CX + 9, 250);
        gg.lineTo(CX + nb, yN);
      });
      cloth(P, base);
      g.restore();
    }
    lapels(P, base, 12, 9, yN + 22);
    for (const s of [-1, 1] as const) star(g, CX + s * (nb + 8), yN + 12, 2.4, rgba(gold));
  }
  // Shoulder boards
  for (const s of [-1, 1] as const) {
    const x0 = CX + s * (nb + 17), x1 = CX + s * 92;
    const y0 = yN + 13.5, y1 = yE - 1.5;
    const pts: Pt[] = [[x0, y0 - 3.2], [x1, y1 - 4.5], [x1, y1 + 5.5], [x0 - s * 1.5, y0 + 6]];
    soft(P, 2.5, 'rgba(0,0,0,0.5)', () => {
      g.translate(0, 1.6);
      poly(g, pts);
    });
    poly(g, pts);
    g.fillStyle = rgba(mix(base, [0, 0, 0], s === 1 ? 0.5 : 0.3));
    g.fill();
    g.strokeStyle = rgba(gold, s === 1 ? 0.75 : 0.95);
    g.lineWidth = 1;
    g.stroke();
    for (let i = 0; i < stars; i++) {
      const u = (i + 0.9) / (stars + 0.9);
      star(g, lerp(x0, x1, u), lerp(y0, y1, u) + 1, 2.5, rgba(gold, s === 1 ? 0.8 : 1));
    }
  }
  // Ribbon rack on the wearer's left breast
  const ribbons: RGB[] = [[178, 44, 48], [46, 92, 170], [226, 196, 86], [52, 132, 88], [226, 226, 226], [120, 62, 150]];
  const rows = 2 + Math.floor(r() * 2);
  for (let row = 0; row < rows; row++) {
    for (let i = 0; i < 3; i++) {
      const x = CX + 33 + i * 7.4, y = H - 6 - (row + 1) * 5.4;
      const c = ribbons[Math.floor(r() * ribbons.length)];
      g.fillStyle = rgba(mix(c, [0, 0, 0], 0.3));
      g.fillRect(x, y, 7, 4.6);
      g.fillStyle = rgba(mix(ribbons[Math.floor(r() * ribbons.length)], [0, 0, 0], 0.25));
      g.fillRect(x + 2.6, y, 1.8, 4.6);
    }
  }
}

function paintFlight(P: Painter): void {
  const { g, geo, t } = P;
  const { nb, yN, yE, neckW: nw } = geo;
  const r = stream(t.id, 'flight');
  const jacketStyle = r() < 0.38;
  const base = jacketStyle
    ? pickW(r, [[[88, 78, 60] as RGB, 3], [[52, 60, 72] as RGB, 3], [[70, 84, 66] as RGB, 2], [[110, 64, 44] as RGB, 2]])
    : pickW(r, [[[36, 74, 136] as RGB, 4], [[200, 104, 44] as RGB, 3], [[84, 94, 64] as RGB, 2], [[94, 102, 114] as RGB, 2], [[206, 210, 214] as RGB, 1], [[30, 86, 92] as RGB, 2]]);
  const under = pickW(r, [[[30, 32, 38] as RGB, 3], [[70, 76, 86] as RGB, 2], [[214, 216, 220] as RGB, 2], [[34, 52, 84] as RGB, 1]]);
  const dark = mix(base, [0, 0, 0], 0.55);
  // Undershirt
  torso(P, crew(P, 9));
  cloth(P, under, 0.05);
  // Suit body, open at the throat
  for (const s of [-1, 1] as const) {
    g.save();
    g.beginPath();
    g.rect(s === -1 ? -10 : CX, 150, CX + 10, 110);
    g.clip();
    torso(P, (gg) => {
      gg.lineTo(CX - 1, yN + 30);
      gg.lineTo(CX + 1, yN + 30);
      gg.lineTo(CX + nb, yN);
    });
    cloth(P, base, 0.12);
    g.restore();
  }
  // Zip and its flap
  line(g, [[CX, yN + 30], [CX, 246]], rgba(dark, 0.9), 1.6);
  line(g, [[CX, yN + 30], [CX, 246]], 'rgba(200,204,210,0.55)', 0.5);
  g.fillStyle = 'rgba(196,200,206,0.9)';
  g.fillRect(CX - 1.4, yN + 29, 2.8, 4.6);
  // Collar: rolled flaps on a jacket, a low stand collar on a flight suit
  for (const s of [-1, 1] as const) {
    const pts: Pt[] = jacketStyle
      ? [[CX + s * (nw + 3), yN - 6], [CX + s * (nw + 13), yN + 5], [CX + s * 15, yN + 26], [CX + s * 1, yN + 30], [CX + s * (nw - 1), yN + 1]]
      : [[CX + s * (nw + 3), yN - 5], [CX + s * (nw + 8), yN + 4], [CX + s * 8, yN + 25], [CX + s * 1, yN + 30], [CX + s * (nw - 1), yN + 1]];
    soft(P, 2.5, 'rgba(0,0,0,0.4)', () => {
      g.translate(s, 1.5);
      poly(g, pts);
    });
    poly(g, pts);
    g.fillStyle = rgba(mix(base, s === 1 ? [0, 0, 0] : [255, 255, 255], s === 1 ? 0.22 : 0.1));
    g.fill();
    line(g, [pts[1], pts[2], pts[3]], rgba(dark, 0.6), 0.7);
    // Shoulder seam
    line(g, [[CX + s * (nb + 20), yN + 13], [CX + s * (nb + 30), 246]], rgba(dark, 0.4), 0.8);
  }
  // Mission patch on the wearer's left breast
  const px = CX + 42, py = yE + 16;
  const patch = pickW(r, [[[28, 44, 84] as RGB, 3], [[24, 70, 66] as RGB, 2], [[92, 34, 40] as RGB, 2], [[40, 40, 48] as RGB, 2]]);
  const ring = pickW(r, [[[226, 196, 104] as RGB, 3], [[230, 232, 236] as RGB, 3], [[240, 150, 70] as RGB, 1]]);
  const world = pickW(r, [[[196, 92, 60] as RGB, 3], [[90, 150, 210] as RGB, 3], [[198, 196, 188] as RGB, 2], [[214, 170, 96] as RGB, 1]]);
  blob(g, px + 0.6, py + 1, 10.5, 10.5, [0, 0, 0], 0.5);
  g.beginPath();
  g.arc(px, py, 8, 0, TAU);
  g.fillStyle = rgba(patch);
  g.fill();
  g.lineWidth = 1.1;
  g.strokeStyle = rgba(ring);
  g.stroke();
  g.save();
  g.clip();
  g.beginPath();
  g.arc(px - 1, py + 4.5, 5.2, 0, TAU);
  g.fillStyle = rgba(world);
  g.fill();
  blob(g, px + 2.5, py + 6, 5, 5, [0, 0, 0], 0.45);
  g.beginPath();
  g.ellipse(px, py + 1, 7.4, 2.6, -0.5, 0, TAU);
  g.strokeStyle = rgba(ring, 0.9);
  g.lineWidth = 0.6;
  g.stroke();
  g.restore();
  star(g, px + 3.4, py - 4, 1.5, rgba(ring));
  // Name tape on the other side
  g.fillStyle = rgba(mix(base, [0, 0, 0], 0.4));
  g.fillRect(CX - 56, yE + 13, 22, 6);
  g.fillStyle = 'rgba(226,228,232,0.6)';
  g.fillRect(CX - 53.5, yE + 15.4, 13, 1.2);
}

function paintLab(P: Painter): void {
  const { g, geo, t } = P;
  const { nb, yN } = geo;
  const r = stream(t.id, 'lab');
  const coat: RGB = [228, 231, 236];
  const inner = r() < 0.5 ? SHIRTS[2 + Math.floor(r() * 3)] : KNITS[Math.floor(r() * KNITS.length)];
  const collared = r() < 0.6;
  torso(P, crew(P, collared ? 7 : 11));
  cloth(P, inner, 0.05);
  if (collared) {
    poly(g, [[CX - 5, yN + 4], [CX + 5, yN + 4], [CX, yN + 22]]);
    g.fillStyle = rgba(mix(P.col.skin, P.col.deep, 0.45));
    g.fill();
    shirtCollar(P, mix(inner, [255, 255, 255], 0.15), 13, true);
  }
  for (const s of [-1, 1] as const) {
    g.save();
    g.beginPath();
    g.rect(s === -1 ? -10 : CX, 150, CX + 10, 110);
    g.clip();
    torso(P, (gg) => {
      gg.lineTo(CX - 13, 250);
      gg.lineTo(CX + 13, 250);
      gg.lineTo(CX + nb, yN);
    });
    cloth(P, coat, 0.04);
    g.restore();
  }
  lapels(P, coat, 11, 13, yN + 25);
}

function paintCasual(P: Painter): void {
  const { g, geo, t } = P;
  const { yN, neckW: nw, nb } = geo;
  const r = stream(t.id, 'casual');
  const knit = KNITS[Math.floor(r() * KNITS.length)];
  const kind = r();
  if (kind < 0.3) {
    // Roll-neck sweater
    torso(P, crew(P, 2));
    cloth(P, knit, 0.07);
    g.beginPath();
    g.moveTo(CX - nw - 2.6, yN - 16);
    g.quadraticCurveTo(CX, yN - 10, CX + nw + 2.6, yN - 16);
    g.lineTo(CX + nw + 5, yN + 3);
    g.quadraticCurveTo(CX, yN + 12, CX - nw - 5, yN + 3);
    g.closePath();
    cloth(P, mix(knit, [255, 255, 255], 0.05), 0.08);
    for (let i = -3; i <= 3; i++) line(g, [[CX + i * nw * 0.3, yN - 12.5 + Math.abs(i) * 0.4], [CX + i * nw * 0.33, yN + 7 - Math.abs(i) * 0.6]], 'rgba(0,0,0,0.13)', 0.7);
  } else if (kind < 0.62) {
    // Crew-neck sweater over a shirt collar
    const shirt = SHIRTS[Math.floor(r() * SHIRTS.length)];
    torso(P, crew(P, 7));
    cloth(P, shirt, 0.02);
    poly(g, [[CX - 5, yN + 4], [CX + 5, yN + 4], [CX, yN + 20]]);
    g.fillStyle = rgba(mix(P.col.skin, P.col.deep, 0.45));
    g.fill();
    torso(P, (gg) => {
      gg.lineTo(CX - nb - 1, yN + 4);
      gg.bezierCurveTo(CX - nb * 0.7, yN + 24, CX + nb * 0.7, yN + 24, CX + nb + 1, yN + 4);
      gg.lineTo(CX + nb, yN);
    });
    cloth(P, knit, 0.07);
    shirtCollar(P, shirt, 12.5, true);
  } else {
    // Soft jacket or cardigan over a plain top
    const top = r() < 0.5 ? KNITS[Math.floor(r() * KNITS.length)] : SHIRTS[Math.floor(r() * SHIRTS.length)];
    const deep = t.fem ? rr(r, 12, 22) : 10;
    torso(P, crew(P, deep));
    cloth(P, top, 0.05);
    for (const s of [-1, 1] as const) {
      g.save();
      g.beginPath();
      g.rect(s === -1 ? -10 : CX, 150, CX + 10, 110);
      g.clip();
      torso(P, (gg) => {
        gg.lineTo(CX - 15, 250);
        gg.lineTo(CX + 15, 250);
        gg.lineTo(CX + nb, yN);
      });
      cloth(P, knit, 0.08);
      g.restore();
      line(g, [[CX + s * (nb + 0.5), yN - 1], [CX + s * 15, 246]], 'rgba(0,0,0,0.4)', 2.4);
      line(g, [[CX + s * (nb + 3.5), yN + 1], [CX + s * 18.5, 246]], 'rgba(255,255,255,0.08)', 1);
    }
  }
}

function paintOutfit(P: Painter): void {
  switch (P.t.outfit) {
    case 'suit': return paintSuit(P);
    case 'robe': return paintRobe(P);
    case 'uniform': return paintUniform(P);
    case 'flight': return paintFlight(P);
    case 'lab': return paintLab(P);
    default: return paintCasual(P);
  }
}

// ---------------------------------------------------------------- Head

function paintEars(P: Painter): void {
  const { g, geo, col, t } = P;
  const eh = geo.earH / 2;
  for (const s of [-1, 1] as const) {
    const x0 = CX + s * (geo.cw - 1.5), y = geo.earY;
    const pts: Pt[] = [
      [x0, y - eh * 0.8],
      [x0 + s * 4.5, y - eh],
      [x0 + s * 8.6, y - eh * 0.55],
      [x0 + s * 8.2, y + eh * 0.1],
      [x0 + s * 5.6, y + eh * 0.72],
      [x0 + s * 3, y + eh],
      [x0, y + eh * 0.7],
    ];
    g.save();
    g.beginPath();
    spline(g, pts, true);
    g.fillStyle = rgba(mix(mix(col.skin, col.blush, 0.25), col.shade, s === 1 ? 0.6 : 0.12));
    g.fill();
    g.clip();
    blob(g, x0 + s * 3.5, y - 1, 3.4, eh * 0.62, col.deep, s === 1 ? 0.5 : 0.42);
    if (s === -1) blob(g, x0 + s * 6.5, y - eh * 0.5, 3, 5, col.light, 0.4);
    g.restore();
    if (t.earrings) {
      const ex = x0 + s * 3.6, ey = y + eh + 1.4;
      blob(g, ex + 0.4, ey + 0.6, 2.6, 2.6, [0, 0, 0], 0.4);
      blob(g, ex, ey, 1.9, 1.9, [226, 200, 130], 1);
      blob(g, ex - 0.5, ey - 0.5, 0.8, 0.8, [255, 250, 235], 0.9);
    }
  }
}

function paintHead(P: Painter, hairShadow: (() => void) | null): void {
  const { g, geo, col, t } = P;
  const { cw, eyeY, browY, noseY, chinY, eyeDx, ew } = geo;
  g.save();
  headPath(P);
  g.fillStyle = rgba(col.skin);
  g.fill();
  g.clip();

  // Broad light from the upper left; the far side of the face turns away into shadow
  blob(g, CX - cw * 0.36, 86, cw * 1.15, 62, col.light, 0.4);
  const side = g.createLinearGradient(CX + cw * 0.3, 0, CX + cw * 1.02, 0);
  side.addColorStop(0, rgba(col.shade, 0));
  side.addColorStop(0.5, rgba(col.shade, 0.5));
  side.addColorStop(0.86, rgba(col.deep, 0.5));
  side.addColorStop(1, rgba(col.shade, 0.5));
  g.fillStyle = side;
  g.fillRect(CX, 20, 80, 160);
  const left = g.createLinearGradient(CX - cw - 1, 0, CX - cw * 0.55, 0);
  left.addColorStop(0, rgba(col.shade, 0.46));
  left.addColorStop(0.5, rgba(col.shade, 0.14));
  left.addColorStop(1, rgba(col.shade, 0));
  g.fillStyle = left;
  g.fillRect(0, 20, CX, 160);
  const top = g.createLinearGradient(0, geo.crownY, 0, geo.crownY + 24);
  top.addColorStop(0, rgba(col.shade, 0.4));
  top.addColorStop(1, rgba(col.shade, 0));
  g.fillStyle = top;
  g.fillRect(0, 20, W, 60);
  const under = g.createLinearGradient(0, noseY + 6, 0, chinY + 2);
  under.addColorStop(0, rgba(col.shade, 0));
  under.addColorStop(1, rgba(col.shade, 0.4));
  g.fillStyle = under;
  g.fillRect(0, noseY, W, 60);

  // Warmth through the middle of the face
  const flush = (t.tone < 0.6 ? 0.16 : 0.1) * (t.fem ? 1.15 : 0.85);
  for (const s of [-1, 1] as const) blob(g, CX + s * cw * 0.52, eyeY + 20, 12, 9, col.blush, flush);
  blob(g, CX, noseY - 5, 7, 6, col.blush, flush * 0.8);

  // Planes: brow ridge, cheekbone and chin catch the light; sockets, temples and hollows fall away
  blob(g, CX - eyeDx - 1, browY - 6, 12, 5, col.light, 0.3);
  blob(g, CX - 5, (geo.hy + browY) / 2 - 2, 19, 11, col.light, 0.24);
  blob(g, CX - cw * 0.55, eyeY + 13, 10, 7, col.light, 0.32);
  blob(g, CX - 3, chinY - 9, 7, 5, col.light, 0.22);
  blob(g, CX + cw * 0.5, eyeY + 13, 7, 5, col.light, 0.1);
  const socket = 1 - t.fold * 0.45;
  for (const s of [-1, 1] as const) {
    const ex = CX + s * eyeDx;
    blob(g, ex, eyeY - 2.8, ew * 1.45, 8, col.shade, (s === 1 ? 0.42 : 0.3) * socket);
    blob(g, ex - s * ew * 0.95, eyeY - 3, 5, 6.5, col.deep, (s === 1 ? 0.3 : 0.24) * socket);
    blob(g, ex, eyeY + geo.lh + 4, ew * 0.95, 2.8, mix(col.shade, [96, 70, 104], 0.25), 0.12 + t.af * 0.2);
    const gaunt = Math.max(0, -t.build) * 0.16 + t.af * 0.12 + (t.fem ? 0.02 : 0.06);
    blob(g, CX + s * cw * 0.66, noseY + 4, 8, 14, col.shade, (s === 1 ? 1.3 : 1) * (0.08 + gaunt), s * 0.35);
    blob(g, CX + s * (geo.tw - 4), browY - 8, 6, 13, col.shade, 0.12 + t.af * 0.1);
  }
  // Soft shadow under the lower lip and the turn of the chin
  blob(g, CX + 1, (geo.mouthY + geo.lipL + chinY) / 2 - 1, geo.chw * 1.1, 3.4, col.shade, 0.3);
  if (hairShadow) hairShadow();
  g.restore();
}

function paintNose(P: Painter): void {
  const { g, geo, col, t } = P;
  const { noseY, nw, eyeY, browY } = geo;
  const r = stream(t.id, 'nose');
  const bridge = 3.4 + r() * 1.6;
  const tipY = noseY - 5.5;
  const off = (r() - 0.5) * 0.9;
  g.save();
  headPath(P);
  g.clip();
  // Side planes of the nose: a clear shadow down the far side, a trace of one on the near side
  for (const s of [-1, 1] as const) {
    soft(P, 2.2, rgba(col.shade, s === 1 ? 0.85 : 0.3), () => {
      g.beginPath();
      g.moveTo(CX + s * bridge * 0.75, browY + 3);
      g.quadraticCurveTo(CX + s * bridge * 0.7, eyeY + 6, CX + s * (bridge + 0.4), tipY - 7);
      g.quadraticCurveTo(CX + s * nw * 0.86, tipY - 2, CX + s * (nw + 0.2), noseY - 3);
      g.lineTo(CX + s * (nw + 2.6), noseY - 3.4);
      g.quadraticCurveTo(CX + s * (bridge + 3.2), eyeY + 9, CX + s * (bridge + 2.4), browY + 4);
      g.closePath();
    });
    // Edge where the bridge turns into the side plane
    soft(P, 1.2, rgba(col.deep, s === 1 ? 0.34 : 0.1), () => {
      g.beginPath();
      g.moveTo(CX + s * bridge * 0.8, eyeY - 1);
      g.quadraticCurveTo(CX + s * bridge * 0.75, eyeY + 8, CX + s * (bridge + 0.9), tipY - 5.5);
    }, 1);
  }
  // Light along the bridge and on the ball of the tip
  blob(g, CX - 1 + off, (eyeY + tipY) / 2 + 1, bridge * 0.5, (tipY - eyeY) * 0.6, col.light, 0.42);
  blob(g, CX - 1.2 + off, tipY - 0.6, 4, 3.6, col.light, 0.46);
  blob(g, CX - 1.6 + off, tipY - 1.4, 1.5, 1.3, [255, 250, 240], 0.3);
  blob(g, CX + nw * 0.34 + off, tipY + 0.6, 3, 3.2, col.shade, 0.3);
  // Cast shadow under the nose, falling away from the light
  blob(g, CX + 2.8, noseY + 2.6, nw * 0.95, 3.6, col.deep, 0.34);
  for (const s of [-1, 1] as const) {
    // Wing of the nostril: a rounded form with its own light and shade
    blob(g, CX + s * nw * 0.8, noseY - 4, 3, 3.4, s === 1 ? col.shade : col.light, s === 1 ? 0.36 : 0.24);
    soft(P, 0.8, rgba(col.deep, s === 1 ? 0.75 : 0.5), () => {
      g.beginPath();
      g.moveTo(CX + s * nw * 0.8, noseY - 8);
      g.bezierCurveTo(CX + s * (nw + 1.2), noseY - 7.2, CX + s * (nw + 1.3), noseY - 1.8, CX + s * nw * 0.72, noseY - 0.5);
    }, 1.1);
    // Nostril: a slanted teardrop, darkest towards the middle
    const nx = CX + s * nw * 0.46 + off, ny = noseY - 1.9;
    g.beginPath();
    g.moveTo(nx - s * nw * 0.24, ny + 0.5);
    g.bezierCurveTo(nx - s * nw * 0.2, ny - 1.5, nx + s * nw * 0.28, ny - 1.9, nx + s * nw * 0.34, ny - 0.2);
    g.bezierCurveTo(nx + s * nw * 0.22, ny + 1.1, nx - s * nw * 0.1, ny + 1.3, nx - s * nw * 0.24, ny + 0.5);
    g.closePath();
    g.fillStyle = rgba(mix(col.deep, [28, 10, 10], 0.65), 0.86);
    g.fill();
  }
  // Underside of the tip, between the nostrils
  soft(P, 1, rgba(col.deep, 0.5), () => {
    g.beginPath();
    g.moveTo(CX - nw * 0.3 + off, noseY - 1.2);
    g.quadraticCurveTo(CX + off, noseY + 1.1, CX + nw * 0.3 + off, noseY - 1.2);
  }, 1);
  // Groove of the upper lip
  blob(g, CX + 0.6, (noseY + geo.mouthY - geo.lipU) / 2 + 0.5, 2, 3.4, col.shade, 0.2);
  g.restore();
}

function paintMouth(P: Painter): void {
  const { g, geo, col, t } = P;
  const { mouthY: my, mw, lipU, lipL, smile } = geo;
  const r = stream(t.id, 'mouth');
  const cornerY = my - smile * 1.1;
  const skew = (r() - 0.5) * 0.7;
  const tint = t.lipstick > 0 ? pickW(r, [[[168, 40, 52] as RGB, 3], [[150, 64, 76] as RGB, 3], [[120, 36, 58] as RGB, 2], [[186, 96, 90] as RGB, 3]]) : col.lip;
  const lip = mix(col.lip, tint, t.lipstick);
  const L: Pt = [CX - mw, cornerY + skew], R: Pt = [CX + mw, cornerY - skew];
  g.save();
  headPath(P);
  g.clip();
  blob(g, CX + 1, my + lipL + 3.4, mw * 0.62, 2.8, col.deep, 0.26);
  const part = () => {
    g.moveTo(L[0], L[1]);
    g.bezierCurveTo(CX - mw * 0.55, my + 0.5, CX - mw * 0.2, my - 0.4, CX, my + 0.5);
    g.bezierCurveTo(CX + mw * 0.2, my - 0.4, CX + mw * 0.55, my + 0.5, R[0], R[1]);
  };
  // Upper lip
  g.beginPath();
  part();
  g.bezierCurveTo(CX + mw * 0.62, my - lipU * 0.7, CX + mw * 0.34, my - lipU * 1.12, CX + mw * 0.17, my - lipU);
  g.quadraticCurveTo(CX, my - lipU * 0.62, CX - mw * 0.17, my - lipU);
  g.bezierCurveTo(CX - mw * 0.34, my - lipU * 1.12, CX - mw * 0.62, my - lipU * 0.7, L[0], L[1]);
  g.closePath();
  g.fillStyle = rgba(mix(lip, col.deep, 0.34));
  g.fill();
  // Lower lip
  g.beginPath();
  part();
  g.bezierCurveTo(CX + mw * 0.66, my + lipL * 0.75, CX + mw * 0.34, my + lipL * 1.12, CX, my + lipL);
  g.bezierCurveTo(CX - mw * 0.34, my + lipL * 1.12, CX - mw * 0.66, my + lipL * 0.75, L[0], L[1]);
  g.closePath();
  g.fillStyle = rgba(lip);
  g.fill();
  g.save();
  g.clip();
  blob(g, CX - mw * 0.2, my + lipL * 0.5, mw * 0.4, lipL * 0.45, mix(lip, [255, 236, 226], 0.55), 0.5 + t.lipstick * 0.2);
  blob(g, CX + mw * 0.6, my + lipL * 0.5, mw * 0.5, lipL, col.deep, 0.35);
  g.restore();
  // The line between the lips, heavier at the corners
  g.beginPath();
  part();
  g.strokeStyle = rgba(mix(col.deep, [40, 14, 16], 0.6), 0.9);
  g.lineWidth = 1;
  g.lineCap = 'round';
  g.stroke();
  for (const c of [L, R]) blob(g, c[0], c[1], 2.2, 1.8, col.deep, 0.5);
  blob(g, CX - mw * 0.1, my - lipU - 1.2, mw * 0.3, 1.2, col.light, 0.22);
  g.restore();
}

function paintEyes(P: Painter): void {
  const { g, geo, col, t } = P;
  const { ew, uh, lh, tilt, eyeDx } = geo;
  const r = stream(t.id, 'eyes');
  const gaze = (r() - 0.5) * 0.7;
  const drift = (r() - 0.5) * 0.7;
  const lash: RGB = mix(t.brow, [18, 12, 12], 0.75);
  const white: RGB = mix([238, 232, 226], [214, 198, 176], t.af * 0.45);
  for (const s of [-1, 1] as const) {
    const ex = CX + s * eyeDx;
    const ey = geo.eyeY + (s === 1 ? drift : 0);
    const dy = tilt * ew;
    const inner: Pt = [ex - s * ew, ey + dy * 0.5 + 0.7 + t.fold * 0.5];
    const outer: Pt = [ex + s * ew, ey - dy];
    const u1: Pt = [ex - s * ew * 0.5, ey - uh * (1.46 - t.fold * 0.42)];
    const u2: Pt = [ex + s * ew * 0.42, ey - uh * 1.34 - dy * 0.6];
    const l1: Pt = [ex + s * ew * 0.45, ey + lh * 1.4 - dy * 0.3];
    const l2: Pt = [ex - s * ew * 0.42, ey + lh * 1.25];
    const upper = () => {
      g.moveTo(inner[0], inner[1]);
      g.bezierCurveTo(u1[0], u1[1], u2[0], u2[1], outer[0], outer[1]);
    };
    g.save();
    g.beginPath();
    upper();
    g.bezierCurveTo(l1[0], l1[1], l2[0], l2[1], inner[0], inner[1]);
    g.closePath();
    g.fillStyle = rgba(white);
    g.fill();
    g.clip();
    blob(g, inner[0], inner[1], 3.6, 3, [150, 96, 92], 0.38);
    blob(g, outer[0], outer[1], 4, 3.4, [90, 64, 60], 0.4);
    // Iris: dark limbal ring, lighter towards the pupil
    const ix = ex + gaze, iy = ey - 0.55, ir = 3.95;
    const ig = g.createRadialGradient(ix, iy, 0.4, ix, iy, ir);
    ig.addColorStop(0, rgba(mix(t.eye, [255, 236, 200], 0.2)));
    ig.addColorStop(0.55, rgba(t.eye));
    ig.addColorStop(0.86, rgba(mix(t.eye, [10, 8, 10], 0.5)));
    ig.addColorStop(1, rgba(mix(t.eye, [10, 8, 10], 0.72)));
    g.beginPath();
    g.arc(ix, iy, ir, 0, TAU);
    g.fillStyle = ig;
    g.fill();
    blob(g, ix - 0.8, iy + 1.5, 2.7, 1.9, mix(t.eye, [255, 236, 200], 0.5), 0.42);
    g.beginPath();
    g.arc(ix, iy, 1.65, 0, TAU);
    g.fillStyle = '#0b0809';
    g.fill();
    // The upper lid shades the top of the eyeball
    const sh = g.createLinearGradient(0, ey - uh * 1.1, 0, ey + 0.6);
    sh.addColorStop(0, 'rgba(30,18,18,0.62)');
    sh.addColorStop(1, 'rgba(30,18,18,0)');
    g.fillStyle = sh;
    g.fillRect(ex - ew - 1, ey - uh * 1.6, ew * 2 + 2, uh * 2.2);
    if (s === 1) blob(g, ex, ey, ew, uh * 1.4, [30, 18, 18], 0.14);
    // Catchlight from the same window in both eyes
    blob(g, ix - 1.35, iy - 1.2, 1.25, 1.1, [255, 255, 255], 0.95);
    blob(g, ix + 1.5, iy + 1.5, 0.9, 0.7, [255, 255, 255], 0.2);
    g.restore();

    // Crease of the upper lid; faint and close to the lashes when the fold is low
    const cd = 0.7 + (1 - t.fold) * (2.2 + t.af * 0.6);
    g.beginPath();
    g.moveTo(inner[0] + s * 1.6, inner[1] - cd * 0.75);
    g.bezierCurveTo(u1[0], u1[1] - cd, u2[0], u2[1] - cd * 1.05, outer[0] + s * 1.2, outer[1] - cd * 0.5 + t.af * 1.1);
    g.strokeStyle = rgba(col.deep, (0.5 - t.fold * 0.3) * (s === 1 ? 1 : 0.85));
    g.lineWidth = 0.85;
    g.lineCap = 'round';
    g.stroke();
    // Upper lash line
    g.beginPath();
    upper();
    if (t.fem) g.lineTo(outer[0] + s * 1.5, outer[1] - 0.9);
    g.strokeStyle = rgba(t.fem ? lash : mix(col.deep, lash, 0.7), t.fem ? 0.95 : 0.85);
    g.lineWidth = t.fem ? 1.6 : 1.05;
    g.lineJoin = 'round';
    g.stroke();
    // Lower lid: only a hint, strongest at the outer corner
    g.beginPath();
    g.moveTo(outer[0], outer[1]);
    g.bezierCurveTo(l1[0], l1[1], l2[0], l2[1], inner[0], inner[1]);
    g.strokeStyle = rgba(mix(col.deep, lash, 0.3), t.fem ? 0.5 : 0.4);
    g.lineWidth = 0.65;
    g.stroke();
    blob(g, ex - s * 0.5, ey + lh + 1.7, ew * 0.7, 1, col.light, 0.16);
  }
}

function paintBrows(P: Painter): void {
  const { g, geo, t } = P;
  const { ew, eyeDx, browY } = geo;
  const r = stream(t.id, 'brows');
  const thick = (t.fem ? 2.5 : 3.5) + nrm(r) * 0.45 + (t.fem ? -t.af * 0.6 : t.af * 0.5);
  const arch = (t.fem ? 2.6 : 1.5) + nrm(r) * 0.6;
  const slope = nrm(r) * 0.7 + (t.fem ? 0.3 : 0.9);
  const strength = clamp(0.62 + (0.5 - luma(t.brow)) * 0.5, 0.45, 0.92);
  for (const s of [-1, 1] as const) {
    const ex = CX + s * eyeDx;
    const rb = stream(t.id, 'brow' + s);
    const dy = (rb() - 0.5) * 0.9;
    const a: Pt = [ex - s * ew * 1.12, browY + slope + dy];
    const b: Pt = [ex + s * ew * 0.35, browY - arch + dy];
    const c: Pt = [ex + s * ew * 1.42, browY + 1.6 - slope * 0.4 + dy];
    const at = (u: number): Pt => {
      const v = 1 - u;
      // Quadratic through a, a lifted control and c, so that the arch peaks past the middle
      const mx = 2 * b[0] - (a[0] + c[0]) / 2, my = 2 * b[1] - (a[1] + c[1]) / 2;
      return [v * v * a[0] + 2 * v * u * mx + u * u * c[0], v * v * a[1] + 2 * v * u * my + u * u * c[1]];
    };
    const width = (u: number) => thick * (u < 0.14 ? 0.62 + u * 2.7 : 1 - Math.pow((u - 0.14) / 0.86, 1.25) * 0.82);
    const topEdge: Pt[] = [], lowEdge: Pt[] = [];
    for (let i = 0; i <= 8; i++) {
      const u = i / 8;
      const p = at(u), w = width(u) / 2;
      topEdge.push([p[0], p[1] - w]);
      lowEdge.push([p[0], p[1] + w]);
    }
    soft(P, 0.9, rgba(t.brow, strength), () => band(g, topEdge, lowEdge.reverse()));
    // Individual hairs: upright near the nose, lying along the brow towards the temple
    g.lineCap = 'round';
    for (let i = 0; i < 46; i++) {
      const u = rb();
      const p = at(u), w = width(u);
      const y = p[1] + (rb() - 0.35) * w * 0.9;
      const lean = lerp(1.15, 0.12, Math.min(1, u * 1.5));
      const len = lerp(2.6, 3.6, rb()) * (0.7 + w / 6);
      g.beginPath();
      g.moveTo(p[0], y);
      g.lineTo(p[0] + s * Math.cos(lean) * len, y - Math.sin(lean) * len * 0.8);
      g.strokeStyle = rgba(mix(t.brow, [10, 8, 8], rb() * 0.5), 0.3 + rb() * 0.3);
      g.lineWidth = 0.55;
      g.stroke();
    }
  }
}

function paintLines(P: Painter): void {
  const { g, geo, col, t } = P;
  const a = t.af;
  const { noseY, nw, mouthY, mw, eyeY, ew, eyeDx, browY, hy } = geo;
  const r = stream(t.id, 'lines');
  g.save();
  headPath(P);
  g.clip();
  g.lineCap = 'round';
  // Folds from the wings of the nose to the corners of the mouth are there at any age, just fainter
  for (const s of [-1, 1] as const) {
    const path = () => {
      g.beginPath();
      g.moveTo(CX + s * (nw + 1.6), noseY - 5);
      g.bezierCurveTo(CX + s * (nw + 5), noseY + 1, CX + s * (mw + 4.5), mouthY - 6, CX + s * (mw + 4.6 + a), mouthY + 1.5 + a * 2);
    };
    soft(P, 1.8, rgba(col.deep, (0.06 + a * 0.44 + t.smile * 0.05) * (s === 1 ? 1 : 0.8)), path, 1.3);
    if (a > 0.45) {
      soft(P, 1.6, rgba(col.deep, (a - 0.45) * 0.42), () => {
        g.beginPath();
        g.moveTo(CX + s * (mw + 1.5), mouthY + 2);
        g.quadraticCurveTo(CX + s * (mw + 4.2), mouthY + 5.5, CX + s * (mw + 3.4), mouthY + 9.5);
      }, 1.1);
    }
  }
  if (a > 0.12) {
    const n = 2 + Math.floor(r() * 2);
    for (let i = 0; i < n; i++) {
      const y = lerp(hy + 8, browY - 9, (i + 0.5) / n) + (r() - 0.5) * 2;
      const half = rr(r, 15, 24);
      const j1 = r(), j2 = r();
      soft(P, 0.9, rgba(col.deep, Math.min(0.5, (a - 0.12) * 0.62)), () => {
        g.beginPath();
        g.moveTo(CX - half, y + 0.8);
        g.bezierCurveTo(CX - half * 0.4, y - 1 + j1, CX + half * 0.4, y + 1 - j2, CX + half, y + 0.4);
      }, 0.8);
    }
    for (const s of [-1, 1] as const) {
      const ox = CX + s * (eyeDx + ew + 1.4), oy = eyeY - 0.5;
      for (let i = 0; i < 3; i++) {
        const ang = -0.5 + i * 0.5;
        g.beginPath();
        g.moveTo(ox, oy + i * 0.9 - 0.9);
        g.lineTo(ox + s * Math.cos(ang) * (3.2 + a * 3), oy + Math.sin(ang) * (3.2 + a * 3) + i * 0.9 - 0.9);
        g.strokeStyle = rgba(col.deep, Math.min(0.4, (a - 0.12) * 0.55));
        g.lineWidth = 0.6;
        g.stroke();
      }
      // Bag under the eye
      g.beginPath();
      g.moveTo(CX + s * (eyeDx - ew * 0.8), eyeY + 5.2);
      g.quadraticCurveTo(CX + s * eyeDx, eyeY + 8 + a, CX + s * (eyeDx + ew * 0.9), eyeY + 4.6);
      g.strokeStyle = rgba(col.deep, Math.min(0.36, a * 0.42));
      g.lineWidth = 0.75;
      g.stroke();
    }
  }
  if (a > 0.3) {
    for (const s of [-1, 1] as const) {
      g.beginPath();
      g.moveTo(CX + s * 2.6, browY - 4);
      g.lineTo(CX + s * 3.2, browY + 3);
      g.strokeStyle = rgba(col.deep, (a - 0.3) * 0.42);
      g.lineWidth = 0.7;
      g.stroke();
    }
  }
  if (a > 0.62) {
    for (let i = 0; i < 7; i++) {
      const x = CX + (r() - 0.5) * geo.cw * 1.6, y = lerp(hy + 6, geo.jy, r());
      blob(g, x, y, rr(r, 1, 2.2), rr(r, 0.9, 1.8), mix(col.deep, [96, 64, 40], 0.5), (a - 0.62) * 0.55);
    }
  }
  g.restore();
}

// ---------------------------------------------------------------- Hair

interface HairPlan {
  outer: Pt[]; // outside edge of the hair in front of the head, left to right over the top
  inner: Pt[]; // edge against the face, right to left
  back: Pt[] | null; // silhouette of hair hanging behind the neck and shoulders
  flow: (x: number, y: number) => number;
  mark: 'strand' | 'wave' | 'curl' | 'coil';
  bump: number; // radius of the curls that break up the outline
  opacity: number;
  fadeSides: boolean;
  coversEars: boolean;
  box: [number, number, number, number];
  bun: Pt | null;
  tail: -1 | 0 | 1;
  braids: boolean;
  rootless: boolean; // thin hair that blends into the scalp instead of standing off it
  tips: [x0: number, x1: number, y: number][]; // blunt ends to feather
}

/** Short hairline from the right sideburn across the forehead to the left sideburn. */
function hairline(P: Painter, sideburn: number, full = false): Pt[] {
  const { geo, t } = P;
  const tw = geo.tw, hw = tw * 0.8;
  const rec = full ? 0 : clamp((t.recede - 0.2) / 0.58, 0, 1);
  const hy = geo.hy;
  const shape = t.hairlineShape;
  const right: Pt[] = [
    [0, hy - rec * 6 + (shape === 2 ? 2.4 : 0)],
    [hw * 0.34, hy + (shape === 2 ? 0.4 : 1.5) - rec * 8],
    [hw * 0.64, hy + (shape === 1 ? 3 : 5.5) - rec * 13],
    [hw * 0.86, hy + (shape === 1 ? 8.5 : 12) - rec * 12],
    [hw * 0.98, hy + 21 - rec * 7],
    [tw - 5.2, hy + 30 - rec * 2],
    [tw - 5, 93],
    [tw - 4.4, sideburn],
  ];
  const pts: Pt[] = [];
  for (let i = right.length - 1; i >= 0; i--) pts.push([CX + right[i][0], right[i][1]]);
  for (let i = 1; i < right.length; i++) pts.push([CX - right[i][0], right[i][1]]);
  return pts;
}

/** Edge of long hair against the face: down the far cheek, over the forehead by the parting, down the near cheek. */
function faceOpening(P: Painter, endY: number, endHalf: number): Pt[] {
  const { geo, t } = P;
  const { tw, cw, hy, browY } = geo;
  const hw = tw * 0.82;
  const s = t.partSide;
  let brow: Pt[];
  if (t.fringe) {
    brow = [[hw * 0.98, browY - 2], [hw * 0.55, browY - 5.5], [0, browY - 6.5], [-hw * 0.55, browY - 5.5], [-hw * 0.98, browY - 2]];
  } else if (t.hairlineShape === 0) {
    // Centre parting
    brow = [[hw * 0.95, hy + 15], [hw * 0.6, hy + 5], [hw * 0.2, hy], [0, hy - 2], [-hw * 0.2, hy], [-hw * 0.6, hy + 5], [-hw * 0.95, hy + 15]];
  } else {
    // Side parting: the longer sweep crosses the forehead away from the parting
    brow = [[s * hw * 0.93, hy + 11], [s * hw * 0.62, hy + 2], [s * hw * 0.42, hy - 1.5], [s * hw * 0.05, hy + 3.5], [-s * hw * 0.5, hy + 10], [-s * hw * 0.92, hy + 19]];
    if (s < 0) brow.reverse();
  }
  const pts: Pt[] = [[CX + endHalf, endY], [CX + cw - 4.2, Math.min(endY - 8, 124)], [CX + tw - 6, 100]];
  for (const [x, y] of brow) pts.push([CX + x, y]);
  pts.push([CX - tw + 6, 100], [CX - cw + 4.2, Math.min(endY - 8, 124)], [CX - endHalf, endY]);
  return pts;
}

function planHair(P: Painter): HairPlan | null {
  const { geo, t } = P;
  const { tw, cw, crownY } = geo;
  const style = t.style;
  if (style === 'bald') return null;
  const r = stream(t.id, 'hairshape');
  const s = t.partSide;
  const partX = CX + s * tw * 0.36;
  const around = (cx: number, cy: number) => (x: number, y: number) => {
    // Hair combed away from a parting, wrapping around the head and falling down the sides
    const rx = x - cx, ry = y - cy;
    const dir = x >= partX ? 1 : -1;
    const a = Math.atan2(dir * rx, -dir * ry);
    return y > 118 ? lerp(a, Math.PI / 2, clamp((y - 118) / 30, 0, 1)) : a;
  };
  const radial = (cx: number, cy: number) => (x: number, y: number) => Math.atan2(y - cy, x - cx);
  const mark: HairPlan['mark'] = t.tex === 'coily' ? 'coil' : t.tex === 'curly' ? 'curl' : t.tex === 'wavy' ? 'wave' : 'strand';
  const plan: HairPlan = {
    outer: [], inner: [], back: null, flow: around(CX, 102), mark, bump: 0, opacity: 1, fadeSides: false, coversEars: false,
    box: [CX - tw - 22, crownY - 26, CX + tw + 22, 110], bun: null, tail: 0, braids: false, rootless: false, tips: [],
  };
  const arc = (vol: (a: number) => number, from = Math.PI, to = 0, n = 14): Pt[] => {
    const pts: Pt[] = [];
    for (let i = 0; i <= n; i++) {
      const a = lerp(from, to, i / n);
      pts.push(skullPt(geo, a, vol(a) * (1 + (r() - 0.5) * 0.12)));
    }
    return pts;
  };
  const short = (vol: (a: number) => number, sideV: number, sideburn: number, full = false) => {
    plan.outer = [[CX - tw - 0.2, sideburn], [CX - tw - sideV, 96], ...arc(vol), [CX + tw + sideV, 96], [CX + tw + 0.2, sideburn]];
    plan.inner = hairline(P, sideburn, full);
  };
  const sb = rr(r, 98, 107);
  const thin = 1 - clamp((t.recede - 0.4) / 0.5, 0, 0.6);
  switch (style) {
    case 'crop':
      short((a) => (2.6 + 2.4 * Math.sin(a)) * thin + 0.8, 1.6, sb);
      plan.flow = radial(CX + s * 9, crownY + 30);
      plan.fadeSides = true;
      break;
    case 'part':
      short((a) => (3 + 5.5 * Math.pow(Math.sin(a), 1.4) - s * Math.cos(a) * 2) * thin + 0.8, 2, sb);
      plan.fadeSides = r() < 0.6;
      break;
    case 'swept':
      short((a) => (2.6 + 8.5 * Math.pow(Math.sin(a), 2)) * thin + 0.8, 2, sb);
      plan.flow = radial(CX - s * 6, 116);
      plan.fadeSides = r() < 0.5;
      break;
    case 'buzz':
      short(() => 1.3, 0.8, sb - 2);
      plan.opacity = 0.62;
      plan.mark = 'coil';
      break;
    case 'curlyTop':
      short((a) => (4 + 7 * Math.sin(a)) * thin + 1, 2.5, sb);
      plan.bump = 3.2;
      plan.fadeSides = true;
      plan.mark = 'curl';
      break;
    case 'coilyCrop':
      short((a) => (t.fem ? 5 : 3.2) + 2.2 * Math.sin(a), t.fem ? 3.5 : 1.8, sb - 2, t.fem);
      plan.bump = 1.6;
      plan.fadeSides = !t.fem;
      plan.mark = 'coil';
      break;
    case 'afro': {
      const big = rr(r, 13, 21);
      plan.outer = [[CX - tw - big * 0.5, 112], [CX - tw - big * 0.95, 98], ...arc((a) => big * (0.92 + 0.16 * Math.sin(a))), [CX + tw + big * 0.95, 98], [CX + tw + big * 0.5, 112]];
      plan.inner = hairline(P, 104, true);
      plan.inner[0] = [CX + tw - 1, 112];
      plan.inner[plan.inner.length - 1] = [CX - tw + 1, 112];
      plan.bump = 2.4;
      plan.mark = 'coil';
      plan.coversEars = true;
      plan.box = [CX - tw - 26, crownY - 30, CX + tw + 26, 116];
      break;
    }
    case 'horseshoe': {
      // Hair only around the sides; the hairline has retreated over the crown
      const up = clamp(60 + (t.recede - 0.78) * 30, 58, 74);
      plan.outer = [[CX - tw - 0.2, sb], [CX - tw - 1.6, 94], [CX - tw - 1.8, 82], [CX - tw - 0.6, up + 6], [CX - tw * 0.9, up - 4]];
      plan.inner = [[CX - tw * 0.74, up], [CX - tw + 6.5, up + 14], [CX - tw + 5.6, 90], [CX - tw + 4.4, sb]];
      plan.fadeSides = false;
      plan.rootless = true;
      plan.flow = () => Math.PI / 2;
      break;
    }
    case 'medium': {
      const v = rr(r, 4.5, 6.5);
      plan.outer = [[CX - cw + 1, 124], [CX - cw - v * 0.8, 112], [CX - tw - v, 96], ...arc((a) => v + 3.2 * Math.pow(Math.sin(a), 1.4) - s * Math.cos(a) * 1.5), [CX + tw + v, 96], [CX + cw + v * 0.8, 112], [CX + cw - 1, 124]];
      plan.inner = hairline(P, 114);
      plan.inner[0] = [CX + cw - 5.5, 121];
      plan.inner[plan.inner.length - 1] = [CX - cw + 5.5, 121];
      plan.coversEars = true;
      plan.box[3] = 128;
      break;
    }
    case 'pixie': {
      short((a) => 4 + 4.5 * Math.pow(Math.sin(a), 1.3) - s * Math.cos(a) * 1.5, 3, 108, true);
      // A long fringe swept across the forehead
      const hw = tw * 0.8, hy = geo.hy;
      const sweep: Pt[] = [[s * hw * 0.93, hy + 12], [s * hw * 0.6, hy + 3], [s * hw * 0.36, hy], [-s * hw * 0.1, hy + 6], [-s * hw * 0.6, hy + 13], [-s * hw * 0.96, hy + 22]];
      if (s < 0) sweep.reverse();
      plan.inner = [[CX + tw - 4.4, 108], [CX + tw - 5.4, 94], ...sweep.map(([x, y]) => [CX + x, y] as Pt), [CX - tw + 5.4, 94], [CX - tw + 4.4, 108]];
      break;
    }
    case 'updo':
    case 'ponytail': {
      short((a) => 3 + 3.2 * Math.sin(a), 2, 101, true);
      plan.flow = radial(CX, 118);
      if (style === 'updo' && r() < 0.6) plan.bun = [CX + s * rr(r, 0, 8), crownY - rr(r, 3, 8)];
      if (style === 'ponytail') plan.tail = s;
      break;
    }
    case 'braids': {
      short((a) => 3.4 + 2.4 * Math.sin(a), 2.4, 102, true);
      plan.braids = true;
      plan.mark = 'strand';
      plan.flow = radial(CX, 112);
      break;
    }
    default: {
      // bob, shoulder, long, curlyLong
      const curly = style === 'curlyLong';
      const topV = curly ? rr(r, 6, 9) : rr(r, 5.5, 8.5);
      const sideV = curly ? rr(r, 11, 17) : style === 'bob' ? rr(r, 6, 9) : rr(r, 5, 8);
      const endY = style === 'bob' ? rr(r, 146, 160) : style === 'shoulder' ? rr(r, 176, 192) : curly ? rr(r, 176, 214) : 256;
      const endOut = style === 'bob' ? cw + sideV * 0.5 : cw + sideV + (curly ? 4 : 1);
      const frontEnd = style === 'bob' ? endY : Math.min(endY, style === 'long' && r() < 0.5 ? 256 : 172);
      const dip = t.hairlineShape === 0 && !t.fringe ? 1.6 : 0;
      // Ends turn in under the jaw rather than stopping at a straight cut
      const tuck = frontEnd > 200 ? 0 : style === 'bob' ? 5 : 3.5;
      plan.outer = [
        [CX - endOut + tuck, frontEnd],
        [CX - endOut - tuck * 0.2, frontEnd - tuck * 2.2],
        [CX - cw - sideV - 0.5, (frontEnd + 112) / 2],
        [CX - tw - sideV, 100],
        ...arc((a) => sideV + (topV - sideV) * Math.sin(a) - dip * Math.pow(Math.max(0, Math.sin(a)), 24) * 2),
        [CX + tw + sideV, 100],
        [CX + cw + sideV + 0.5, (frontEnd + 112) / 2],
        [CX + endOut + tuck * 0.2, frontEnd - tuck * 2.2],
        [CX + endOut - tuck, frontEnd],
      ];
      const innerEnd = style === 'bob' ? geo.jw : frontEnd > 200 ? geo.neckW + 15 : cw - 1;
      plan.inner = faceOpening(P, frontEnd - (style === 'bob' ? 2.5 : 4), innerEnd);
      if (frontEnd < 200 && !curly) plan.tips = [[CX - endOut + tuck, CX - innerEnd, frontEnd - 1], [CX + innerEnd, CX + endOut - tuck, frontEnd - 1]];
      const backY = Math.min(endY + 4, 258);
      plan.back = [[CX - endOut - 1, backY], [CX - cw - sideV - 1, (backY + 112) / 2], [CX - tw - sideV, 100], ...arc((a) => sideV + (topV - sideV) * Math.sin(a) - 1), [CX + tw + sideV, 100], [CX + cw + sideV + 1, (backY + 112) / 2], [CX + endOut + 1, backY]];
      plan.bump = curly ? 2.8 : 0;
      plan.mark = curly ? 'curl' : mark === 'coil' ? 'curl' : mark;
      plan.coversEars = true;
      plan.box = [CX - cw - 30, crownY - 22, CX + cw + 30, 258];
      break;
    }
  }
  return plan;
}

/** Texture: many fine strokes following the fall of the hair. */
function strands(P: Painter, plan: HairPlan, salt: string, count: number, light: RGB, dark: RGB, strength = 1): void {
  const { g, t } = P;
  const r = stream(t.id, salt);
  const [x0, y0, x1, y1] = plan.box;
  g.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    const x = rr(r, x0, x1), y = rr(r, y0, y1);
    const lit = r() < 0.5 - (x - CX) / 220;
    const c = lit ? light : dark;
    const alpha = (lit ? 0.12 + r() * 0.3 : 0.16 + r() * 0.34) * strength;
    g.strokeStyle = rgba(c, alpha);
    if (plan.mark === 'coil') {
      const rad = 0.7 + r() * 1.1;
      g.lineWidth = 0.6;
      g.beginPath();
      g.arc(x, y, rad, r() * TAU, r() * TAU + 3.6);
      g.stroke();
      continue;
    }
    if (plan.mark === 'curl') {
      const rad = 1.6 + r() * 3;
      const a0 = r() * TAU;
      g.lineWidth = 0.5 + r() * 0.6;
      g.beginPath();
      g.ellipse(x, y, rad, rad * (0.6 + r() * 0.5), r() * Math.PI, a0, a0 + 1.4 + r() * 2);
      g.stroke();
      continue;
    }
    const ang = plan.flow(x, y) + nrm(r) * 0.1;
    const len = plan.mark === 'wave' ? rr(r, 10, 22) : rr(r, 10, 28);
    const dx = (Math.cos(ang) * len) / 2, dy = (Math.sin(ang) * len) / 2;
    const bend = (r() - 0.5) * len * (plan.mark === 'wave' ? 0.42 : 0.14);
    const nx = -Math.sin(ang) * bend, ny = Math.cos(ang) * bend;
    g.lineWidth = 0.35 + r() * 0.6;
    g.beginPath();
    g.moveTo(x - dx, y - dy);
    if (plan.mark === 'wave') g.bezierCurveTo(x - dx / 3 + nx, y - dy / 3 + ny, x + dx / 3 - nx, y + dy / 3 - ny, x + dx, y + dy);
    else g.quadraticCurveTo(x + nx, y + ny, x + dx, y + dy);
    g.stroke();
  }
}

/** Break up a smooth outline with curls sitting along it. */
function curlEdge(P: Painter, pts: Pt[], rad: number, salt: string): void {
  const { g, t } = P;
  const r = stream(t.id, salt);
  g.beginPath();
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    const steps = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / (rad * 1.1)));
    for (let j = 0; j < steps; j++) {
      const u = j / steps;
      const q = rad * (0.75 + r() * 0.6);
      const x = lerp(ax, bx, u) + (r() - 0.5) * rad * 0.5, y = lerp(ay, by, u) + (r() - 0.5) * rad * 0.5;
      g.moveTo(x + q, y);
      g.arc(x, y, q, 0, TAU);
    }
  }
}

function paintHairMass(P: Painter, plan: HairPlan, path: () => void, salt: string, behind: boolean, roots: Pt[] | null = null): void {
  const { g, col, t, geo } = P;
  const [x0, y0, x1, y1] = plan.box;
  const base = behind ? mix(col.hair, col.hairDark, 0.55) : col.hair;
  const pale = luma(col.hair) > 0.55;
  g.save();
  g.globalAlpha = plan.opacity;
  // A slightly feathered edge keeps the hair from looking cut out
  g.shadowColor = rgba(base, 0.9);
  g.shadowBlur = 1.4 * P.k;
  path();
  g.fillStyle = rgba(base);
  g.fill();
  g.shadowColor = 'transparent';
  g.clip();
  if (!behind) {
    blob(g, lerp(x0, x1, 0.3), lerp(y0, Math.min(y1, 130), 0.26), (x1 - x0) * 0.34, 26, col.hairLight, pale ? 0.3 : 0.5);
    const lg = g.createLinearGradient(CX, 0, x1 - 6, 0);
    lg.addColorStop(0, rgba(col.hairDark, 0));
    lg.addColorStop(1, rgba(col.hairDark, 0.7));
    g.fillStyle = lg;
    g.fillRect(CX, y0, x1 - CX, y1 - y0);
    const vg = g.createLinearGradient(0, 112, 0, 200);
    vg.addColorStop(0, rgba(col.hairDark, 0));
    vg.addColorStop(1, rgba(col.hairDark, 0.5));
    g.fillStyle = vg;
    g.fillRect(x0, 112, x1 - x0, 140);
    if (roots && !plan.rootless) {
      // Depth where the hair meets the face
      soft(P, 3, rgba(col.hairDark, pale ? 0.26 : 0.7), () => {
        g.beginPath();
        spline(g, roots);
      }, 4.5);
    }
    if (plan.mark === 'strand' || plan.mark === 'wave') {
      // A band of sheen where the crown turns towards the light
      const lift = (a: number) => skullPt(geo, a, plan.bump > 0 ? 3 : 1.5);
      const sheen: Pt[] = [];
      for (let i = 0; i <= 6; i++) {
        const a = lerp(2.75, 1.2, i / 6);
        const p = lift(a);
        sheen.push([lerp(CX, p[0], 0.8), lerp(geo.hy + 4, p[1], 0.72)]);
      }
      soft(P, 3.4, rgba(col.hairLight, pale ? 0.3 : 0.55), () => {
        g.beginPath();
        spline(g, sheen);
      }, 3.2);
    }
  }
  const area = ((x1 - x0) * (y1 - y0)) / 1000;
  const dense = plan.mark === 'coil' ? 60 : plan.mark === 'curl' ? 22 : 34;
  strands(P, plan, salt, Math.round(area * dense * (behind ? 0.5 : 1)), pale ? mix(col.hairLight, [255, 255, 255], 0.4) : col.hairLight, pale ? mix(col.hair, [70, 70, 80], 0.45) : col.hairDark, (behind ? 0.6 : 1) * (pale && plan.mark !== 'strand' && plan.mark !== 'wave' ? 0.55 : 1));
  if (t.grey > 0.08 && t.grey < 0.92 && !behind) {
    // Salt and pepper: lighter hairs scattered through the darker ones
    strands(P, plan, salt + 'g', Math.round(area * dense * 0.5 * Math.min(1, t.grey * 1.4)), [226, 226, 224], [200, 200, 200], 0.9);
  }
  g.restore();
}

function paintHairBack(P: Painter, plan: HairPlan | null): void {
  if (!plan) return;
  const { g, col, t, geo } = P;
  if (plan.back) {
    const back = plan.back;
    if (plan.bump > 0) {
      g.save();
      curlEdge(P, back, plan.bump, 'backcurl');
      g.fillStyle = rgba(mix(col.hair, col.hairDark, 0.55));
      g.fill();
      g.restore();
    }
    paintHairMass(P, plan, () => {
      g.beginPath();
      spline(g, back);
      g.closePath();
    }, 'back', true);
  }
  if (plan.bun) {
    const [bx, by] = plan.bun;
    const rad = 11.5;
    const bunPlan: HairPlan = { ...plan, box: [bx - rad, by - rad, bx + rad, by + rad], flow: (x, y) => Math.atan2(y - by, x - bx) + Math.PI / 2 };
    paintHairMass(P, bunPlan, () => {
      g.beginPath();
      g.ellipse(bx, by, rad * 1.08, rad * 0.9, 0, 0, TAU);
    }, 'bun', false);
  }
  if (plan.tail !== 0) {
    const s = plan.tail;
    const x = CX + s * (geo.neckW + 9);
    const pts: Pt[] = [[x - s * 8, 150], [x + s * 4, 166], [x + s * 7, 190], [x + s * 3, 216], [x - s * 7, 214], [x - s * 9, 188], [x - s * 10, 166]];
    const tailPlan: HairPlan = { ...plan, box: [x - 14, 148, x + 14, 220], flow: () => Math.PI / 2 };
    paintHairMass(P, tailPlan, () => {
      g.beginPath();
      spline(g, pts, true);
    }, 'tail', true);
  }
  if (plan.braids && t.fem) braids(P, true);
}

/** Long braids or locs hanging from the scalp. */
function braids(P: Painter, behind: boolean): void {
  const { g, col, t, geo } = P;
  const r = stream(t.id, behind ? 'braidsBack' : 'braidsFront');
  const n = behind ? 9 : 4;
  for (let i = 0; i < n; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const k = Math.floor(i / 2);
    const x0 = CX + side * (behind ? geo.neckW + 2 + k * 5.2 : geo.cw - 1 + k * 3.4);
    const y0 = behind ? 128 : 92;
    const len = t.fem ? rr(r, 76, 112) : rr(r, 30, 52);
    const sway = (r() - 0.5) * 8 + side * 4;
    const path = () => {
      g.beginPath();
      g.moveTo(x0, y0);
      g.bezierCurveTo(x0 + side * 3, y0 + len * 0.3, x0 + sway, y0 + len * 0.7, x0 + sway * 1.2, y0 + len);
    };
    g.lineCap = 'round';
    path();
    g.strokeStyle = rgba(behind ? mix(col.hair, col.hairDark, 0.5) : col.hair);
    g.lineWidth = 3.4;
    g.stroke();
    path();
    g.setLineDash([1.4, 2.2]);
    g.strokeStyle = rgba(col.hairLight, behind ? 0.3 : 0.55);
    g.lineWidth = 1.5;
    g.stroke();
    g.setLineDash([]);
  }
}

function paintHairFront(P: Painter, plan: HairPlan | null): void {
  if (!plan || plan.outer.length === 0) return;
  const { g, col, t, geo } = P;
  const sides: [Pt[], Pt[]][] = t.style === 'horseshoe' ? [[plan.outer, plan.inner], [mirror(plan.outer), mirror(plan.inner)]] : [[plan.outer, plan.inner]];
  for (const [outer, inner] of sides) {
    if (plan.bump > 0) {
      g.save();
      g.globalAlpha = plan.opacity;
      curlEdge(P, plan.back ? outer : outer.slice(2, -2), plan.bump, 'frontcurl');
      g.fillStyle = rgba(col.hair);
      g.fill();
      g.restore();
    }
    paintHairMass(P, plan, () => band(g, outer, inner), 'front', false, inner);
  }
  g.save();
  g.beginPath();
  for (const [outer, inner] of sides) {
    spline(g, outer);
    spline(g, inner, false, false);
    g.closePath();
  }
  g.clip();
  if (plan.fadeSides) {
    // Short back and sides: scalp shows through towards the ears
    for (const s of [-1, 1] as const) {
      const lg = g.createLinearGradient(0, 74, 0, 106);
      lg.addColorStop(0, rgba(col.skin, 0));
      lg.addColorStop(1, rgba(mix(col.skin, col.shade, s === 1 ? 0.6 : 0.2), 0.5));
      g.fillStyle = lg;
      g.fillRect(s === 1 ? CX + geo.tw - 12 : CX - geo.tw - 6, 74, 18, 36);
    }
  }
  if (t.style === 'horseshoe') {
    for (const [, inner] of sides) {
      soft(P, 2.6, rgba(col.skin, 0.7), () => {
        g.beginPath();
        spline(g, inner.slice(0, 2));
      }, 5);
    }
  }
  const thinning = clamp((t.recede - 0.42) / 0.36, 0, 1);
  if (thinning > 0 && t.style !== 'horseshoe') blob(g, CX - 3, geo.crownY + 12, geo.tw * 0.7, 17, mix(col.skin, col.light, 0.3), thinning * 0.55);
  g.restore();
  if (plan.braids) {
    // Rows of braids running back from the hairline
    g.save();
    band(g, plan.outer, plan.inner);
    g.clip();
    g.lineCap = 'round';
    for (let i = -6; i <= 6; i++) {
      const x = CX + i * (geo.tw / 6.4);
      g.beginPath();
      g.moveTo(x, geo.hy + 16);
      g.quadraticCurveTo(x * 0.96 + CX * 0.04, geo.crownY + 8, CX + i * 3.4, geo.crownY - 8);
      g.strokeStyle = rgba(mix(col.skin, col.shade, 0.5), 0.3);
      g.lineWidth = 0.9;
      g.stroke();
    }
    g.restore();
    braids(P, false);
  }
  // A few stray hairs soften the silhouette
  if (plan.mark === 'strand' || plan.mark === 'wave') {
    const r = stream(t.id, 'wisps');
    g.lineCap = 'round';
    for (const [x0, x1, y] of plan.tips) {
      for (let i = 0; i < 26; i++) {
        const x = lerp(x0, x1, r());
        const lean = (CX - x) * 0.012 + (r() - 0.5) * 0.3;
        const len = 1.5 + r() * 3.5;
        g.beginPath();
        g.moveTo(x, y - 3);
        g.quadraticCurveTo(x, y, x + lean * len, y + len);
        g.strokeStyle = rgba(r() < 0.5 ? col.hair : col.hairDark, 0.75);
        g.lineWidth = 0.5 + r() * 0.5;
        g.stroke();
      }
    }
    for (let i = 0; i < 9; i++) {
      const p = plan.outer[1 + Math.floor(r() * (plan.outer.length - 2))];
      const ang = Math.atan2(p[1] - 96, p[0] - CX) + (r() < 0.5 ? 1 : -1) * (0.9 + r() * 0.5);
      const len = 2 + r() * 3;
      g.beginPath();
      g.moveTo(p[0] - Math.cos(ang) * 2, p[1] - Math.sin(ang) * 2);
      g.quadraticCurveTo(p[0] + Math.cos(ang + 0.5) * len * 0.5, p[1] + Math.sin(ang + 0.5) * len * 0.5, p[0] + Math.cos(ang) * len, p[1] + Math.sin(ang) * len);
      g.strokeStyle = rgba(col.hair, 0.4 * plan.opacity);
      g.lineWidth = 0.45;
      g.stroke();
    }
  }
}

// ---------------------------------------------------------------- Facial hair, glasses, head coverings

function paintBeard(P: Painter): void {
  const { g, geo, col, t } = P;
  if (t.beard === 'none') {
    // Clean-shaven men with dark hair still carry a faint shadow along the jaw
    if (!t.fem && luma(t.beardCol) < 0.3 && t.tone < 0.7) {
      g.save();
      headPath(P);
      g.clip();
      blob(g, CX, geo.mouthY + 6, geo.jw * 0.95, 22, mix(t.beardCol, col.skin, 0.35), 0.13);
      g.restore();
    }
    return;
  }
  const { cw, jw, jy, chinY, mouthY: my, mw, noseY, nw, tw, lipU, lipL } = geo;
  const c = t.beardCol;
  const r = stream(t.id, 'beardhair');
  const len = t.beard === 'full' ? 2 + t.beardLen * 9 : t.beard === 'short' ? 1 : 0;
  const mouthHole = () => {
    g.moveTo(CX - mw - 1, my - 0.4);
    g.quadraticCurveTo(CX, my - lipU * 1.9, CX + mw + 1, my - 0.4);
    g.quadraticCurveTo(CX, my + lipL * 2 + 4.5, CX - mw - 1, my - 0.4);
    g.closePath();
  };
  const tache = () => {
    const lowY = my - lipU * 0.9;
    const half: Pt[] = [[0, noseY + 3.8], [nw * 0.55, noseY + 3.3], [mw * 0.66, noseY + 6.4], [mw + 3.2, my - 0.6], [mw + 2.6, my + 1.2], [mw * 0.6, lowY + 2.3], [mw * 0.25, lowY + 1], [0, lowY + 1.4]];
    const pts: Pt[] = half.map(([x, y]) => [CX + x, y] as Pt);
    for (let i = half.length - 2; i >= 1; i--) pts.push([CX - half[i][0], half[i][1]]);
    spline(g, pts, true);
  };
  const jawBeard = () => {
    // From one sideburn, under the chin, to the other, then back across the cheeks and over the lip
    const pts: Pt[] = [
      [CX + tw - 1, 98], [CX + cw + 1.5, 112], [CX + jw + 2 + len * 0.2, jy + 2], [CX + jw * 0.6 + geo.chw * 0.4 + 2 + len * 0.3, (jy + chinY) / 2 + 4 + len * 0.6],
      [CX + geo.chw, chinY + 0.5 + len], [CX, chinY + 1.8 + len * 1.15],
    ];
    const left = mirror(pts.slice(0, -1)).reverse();
    const cheek: Pt[] = [[CX - tw + 5.5, 100], [CX - cw + 8, 119], [CX - mw - 7.5, my - 5], [CX - nw - 2, noseY + 3], [CX, noseY + 2.2]];
    spline(g, [...pts, ...left]);
    spline(g, [...cheek, ...mirror(cheek.slice(0, -1)).reverse()], false, false);
    g.closePath();
  };
  const goatee = () => {
    const pts: Pt[] = [[CX, noseY + 3.7], [CX + nw * 0.58, noseY + 3.4], [CX + mw * 0.76, noseY + 7], [CX + mw + 3, my + 0.5], [CX + mw + 2.2, my + 8.5], [CX + geo.chw * 0.95, chinY - 1.2], [CX, chinY + 1.2]];
    spline(g, [...pts, ...mirror(pts.slice(1, -1)).reverse()], true);
  };
  const shape = t.beard === 'stubble' || t.beard === 'short' || t.beard === 'full' ? jawBeard : t.beard === 'goatee' ? goatee : tache;
  const full = () => {
    g.beginPath();
    shape();
    if (t.beard !== 'moustache') mouthHole();
  };
  g.save();
  if (t.beard === 'stubble') {
    headPath(P);
    g.clip();
    g.save();
    const tint = luma(c) > 0.5 ? mix(col.shade, [120, 120, 124], 0.5) : mix(c, col.skin, 0.25);
    soft(P, 3.2, rgba(tint, luma(c) > 0.5 ? 0.2 : 0.34), full, 0, 'evenodd');
    g.restore();
    full();
    g.clip('evenodd');
    g.lineCap = 'round';
    for (let i = 0; i < 520; i++) {
      const x = CX + (r() - 0.5) * cw * 2.1, y = rr(r, 100, chinY + 3);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + (r() - 0.5) * 0.9, y + 0.9 + r() * 0.6);
      g.strokeStyle = rgba(luma(c) > 0.5 ? mix(c, [150, 150, 150], 0.5) : c, 0.2 + r() * 0.22);
      g.lineWidth = 0.5;
      g.stroke();
    }
    g.restore();
    return;
  }
  // Feathered edge, then the body of the beard, then individual hairs
  soft(P, t.beard === 'moustache' ? 1.6 : 2, rgba(c, 0.6), full, 0, 'evenodd');
  g.beginPath();
  shape();
  if (t.beard !== 'moustache') mouthHole();
  g.fillStyle = rgba(c, t.beard === 'short' ? 0.8 : t.beard === 'moustache' ? 0.7 : 0.92);
  g.fill('evenodd');
  g.clip('evenodd');
  blob(g, CX - cw * 0.4, my + 4, cw * 0.7, 24, mix(c, [255, 240, 220], 0.25), 0.4);
  blob(g, CX + cw * 0.6, my + 8, cw * 0.6, 30, [8, 6, 8], 0.4);
  if (t.beard !== 'moustache') blob(g, CX, chinY + len, cw * 0.8, 7 + len * 0.5, [8, 6, 8], 0.4);
  g.lineCap = 'round';
  const light = mix(c, [255, 240, 220], 0.3), dark = mix(c, luma(c) > 0.3 && t.grey < 0.5 ? [52, 30, 18] : [8, 6, 8], 0.5);
  const hairs = t.beard === 'moustache' ? 420 : t.beard === 'goatee' ? 300 : 620;
  for (let i = 0; i < hairs; i++) {
    const x = CX + (r() - 0.5) * cw * 2.2, y = rr(r, noseY, chinY + len + 3);
    const ang = Math.atan2(y - (my - 14), (x - CX) * 0.9) + (r() - 0.5) * 0.5;
    const l = 2 + r() * (2.5 + len * 0.45);
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(ang) * l, y + Math.sin(ang) * l);
    g.strokeStyle = rgba(r() < 0.45 ? light : dark, 0.16 + r() * 0.3);
    g.lineWidth = 0.55;
    g.stroke();
  }
  if (t.grey > 0.1 && t.grey < 0.95) {
    for (let i = 0; i < hairs * 0.4 * t.grey; i++) {
      const x = CX + (r() - 0.5) * cw * 1.4, y = rr(r, my, chinY + len + 2);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + (r() - 0.5) * 1.5, y + 2 + r() * 2);
      g.strokeStyle = 'rgba(228,228,226,0.4)';
      g.lineWidth = 0.55;
      g.stroke();
    }
  }
  g.restore();
}

function paintGlasses(P: Painter): void {
  const { g, geo, t } = P;
  if (t.glasses === 'none') return;
  const r = stream(t.id, 'frames');
  const frame = pickW(r, [[[22, 20, 22] as RGB, 4], [[70, 44, 30] as RGB, 2], [[96, 100, 108] as RGB, 2], [[150, 124, 78] as RGB, 1], [[40, 48, 76] as RGB, 1]]);
  const thin = t.glasses === 'thin';
  const lw = Math.min(geo.ew * 1.56, geo.eyeDx - 2.4);
  const lhh = t.glasses === 'round' ? lw * 0.86 : lw * 0.68;
  const y = geo.eyeY + 1.2;
  const lens = (s: number) => {
    const x = CX + s * geo.eyeDx;
    g.beginPath();
    if (t.glasses === 'round') g.ellipse(x, y, lw, lhh, 0, 0, TAU);
    else g.roundRect(x - lw, y - lhh, lw * 2, lhh * 2, t.glasses === 'thin' ? lhh * 0.7 : 3.2);
  };
  for (const s of [-1, 1] as const) {
    // The frame throws a soft shadow on the cheek below it
    g.save();
    headPath(P);
    g.clip();
    soft(P, 1.6, 'rgba(40,20,20,0.3)', () => {
      g.translate(0.8, 2);
      lens(s);
    }, 1.4);
    g.restore();
    lens(s);
    g.save();
    g.clip();
    g.fillStyle = 'rgba(210,225,240,0.05)';
    g.fill();
    const gl = g.createLinearGradient(CX + s * geo.eyeDx - lw, y - lhh, CX + s * geo.eyeDx + lw * 0.4, y + lhh);
    gl.addColorStop(0, 'rgba(255,255,255,0.2)');
    gl.addColorStop(0.3, 'rgba(255,255,255,0.03)');
    gl.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gl;
    g.fillRect(0, y - lhh - 2, W, lhh * 2 + 4);
    g.restore();
    lens(s);
    g.strokeStyle = rgba(frame, thin ? 0.9 : 1);
    g.lineWidth = thin ? 0.8 : 1.7;
    g.stroke();
    // Temple arm back to the ear
    g.beginPath();
    g.moveTo(CX + s * (geo.eyeDx + lw), y - lhh * 0.45);
    g.lineTo(CX + s * (geo.cw + 0.5), y - lhh * 0.45 - 2);
    g.strokeStyle = rgba(frame, 0.9);
    g.lineWidth = thin ? 0.8 : 1.5;
    g.stroke();
  }
  g.beginPath();
  g.moveTo(CX - geo.eyeDx + lw, y - lhh * 0.3);
  g.quadraticCurveTo(CX, y - lhh * 0.3 - 2.6, CX + geo.eyeDx - lw, y - lhh * 0.3);
  g.strokeStyle = rgba(frame);
  g.lineWidth = thin ? 0.8 : 1.5;
  g.stroke();
}

const SCARVES: RGB[] = [[30, 32, 40], [36, 50, 84], [116, 120, 128], [196, 180, 156], [150, 96, 102], [34, 92, 96], [104, 40, 54], [224, 218, 206], [86, 74, 120], [60, 96, 70]];

function paintHijab(P: Painter): void {
  const { g, geo, t } = P;
  const { tw, cw, jw, chinY, crownY, hy } = geo;
  const r = stream(t.id, 'scarf');
  // A scarf close to the skin tone makes the face melt into it, so step on to one that contrasts
  let ci = Math.floor(r() * SCARVES.length);
  for (let n = 0; n < SCARVES.length && Math.abs(luma(SCARVES[ci]) - luma(t.skin)) < 0.2; n++) ci = (ci + 1) % SCARVES.length;
  const c = SCARVES[ci];
  const band0 = r() < 0.55;
  const v = rr(r, 5.5, 8);
  const outer: Pt[] = [[CX - 84, 250], [CX - 66, 204], [CX - cw - 9, 160], [CX - tw - v - 2, 112]];
  for (let i = 0; i <= 12; i++) outer.push(skullPt(geo, Math.PI - (Math.PI * i) / 12, v + 1.5 * Math.sin((Math.PI * i) / 12)));
  outer.push([CX + tw + v + 2, 112], [CX + cw + 9, 160], [CX + 66, 204], [CX + 84, 250]);
  const top = hy + rr(r, 4, 8);
  const half: Pt[] = [[0, top], [tw * 0.5, top + 2.5], [tw * 0.84, top + 12], [cw - 4.5, 100], [cw - 6, 122], [jw - 5, 142], [geo.chw + 1.5, chinY - 1], [0, chinY + 0.8]];
  const opening: Pt[] = half.map(([x, y]) => [CX + x, y] as Pt);
  for (let i = half.length - 2; i >= 1; i--) opening.push([CX - half[i][0], half[i][1]]);
  // Shadow of the cloth on the face
  g.save();
  headPath(P);
  g.clip();
  g.beginPath();
  g.rect(0, 0, W, H);
  spline(g, opening, true);
  g.clip('evenodd');
  soft(P, 5, rgba(P.col.deep, 0.7), () => {
    g.beginPath();
    g.rect(-20, -20, W + 40, H + 40);
    g.translate(1.5, 1.5);
    spline(g, opening, true);
  });
  g.restore();
  const shape = () => {
    g.beginPath();
    spline(g, outer);
    g.closePath();
    spline(g, opening, true);
  };
  g.save();
  shape();
  g.fillStyle = rgba(c);
  g.fill('evenodd');
  g.clip('evenodd');
  blob(g, CX - 26, crownY + 14, 40, 30, mix(c, [255, 255, 255], 0.5), 0.34);
  const lg = g.createLinearGradient(CX, 0, W, 0);
  lg.addColorStop(0, 'rgba(0,0,0,0)');
  lg.addColorStop(1, 'rgba(0,0,0,0.5)');
  g.fillStyle = lg;
  g.fillRect(CX, 0, CX, H);
  blob(g, CX + 4, chinY + 16, 34, 16, [0, 0, 0], 0.4);
  // Folds: around the face, and falling from under the chin across the chest
  const fold = (pts: Pt[], a: number, w = 1.6) => {
    soft(P, 1.6, `rgba(0,0,0,${a})`, () => {
      g.beginPath();
      spline(g, pts);
    }, w);
    g.beginPath();
    spline(g, pts.map(([x, y]) => [x - 1.6, y - 1.2] as Pt));
    g.strokeStyle = 'rgba(255,255,255,0.07)';
    g.lineWidth = 1;
    g.stroke();
  };
  for (const s of [-1, 1] as const) {
    fold([[CX + s * (tw * 0.7), top - 6], [CX + s * (cw + 1), 104], [CX + s * (cw - 1), 138], [CX + s * (jw - 1), 156]], 0.26);
    fold([[CX + s * (jw + 1), 152], [CX + s * 30, 186], [CX + s * 44, 246]], 0.3);
  }
  fold([[CX - jw + 4, 152], [CX - 6, chinY + 12], [CX + 24, chinY + 26], [CX + 58, 246]], 0.4, 2);
  fold([[CX - 30, 178], [CX - 4, chinY + 26], [CX + 14, 246]], 0.28);
  g.restore();
  if (band0) {
    // Edge of an under-scarf across the forehead
    const under = mix(c, luma(c) > 0.5 ? [60, 60, 70] : [230, 226, 216], 0.3);
    g.save();
    headPath(P);
    g.clip();
    g.beginPath();
    spline(g, opening.slice(0, 3).reverse().concat(opening.slice(-2).reverse()).map(([x, y]) => [x, y + 1.6] as Pt));
    g.strokeStyle = rgba(under);
    g.lineWidth = 2;
    g.lineCap = 'round';
    g.stroke();
    g.restore();
  }
}

const TURBANS: RGB[] = [[30, 44, 92], [26, 26, 32], [196, 120, 40], [112, 36, 46], [226, 224, 216], [40, 84, 140], [70, 96, 70], [120, 70, 120]];

function paintTurban(P: Painter): void {
  const { g, geo, t } = P;
  const { tw, crownY, hy } = geo;
  const r = stream(t.id, 'turban');
  const c = TURBANS[Math.floor(r() * TURBANS.length)];
  const peak = hy + rr(r, 2, 5);
  const outer: Pt[] = [[CX - tw - 3, 92]];
  for (let i = 0; i <= 14; i++) {
    const a = Math.PI - (Math.PI * i) / 14;
    outer.push(skullPt(geo, a, 9 + 9 * Math.sin(a)));
  }
  outer.push([CX + tw + 3, 92]);
  const brim: Pt[] = [[CX + tw + 1, 90], [CX + tw - 6, 78], [CX + 24, peak + 11], [CX + 10, peak + 3.5], [CX, peak], [CX - 10, peak + 3.5], [CX - 24, peak + 11], [CX - tw + 6, 78], [CX - tw - 1, 90]];
  // Shadow on the brow
  g.save();
  headPath(P);
  g.clip();
  soft(P, 3.5, rgba(P.col.deep, 0.6), () => {
    g.translate(1, 3);
    band(g, outer, brim);
  });
  g.restore();
  g.save();
  g.shadowColor = rgba(c, 0.8);
  g.shadowBlur = 1.2 * P.k;
  band(g, outer, brim);
  g.fillStyle = rgba(c);
  g.fill();
  g.shadowColor = 'transparent';
  g.clip();
  blob(g, CX - 20, crownY + 2, 36, 26, mix(c, [255, 255, 255], 0.55), 0.36);
  const lg = g.createLinearGradient(CX + 4, 0, CX + tw + 16, 0);
  lg.addColorStop(0, 'rgba(0,0,0,0)');
  lg.addColorStop(1, 'rgba(0,0,0,0.55)');
  g.fillStyle = lg;
  g.fillRect(CX, 0, CX, 120);
  // Layers of cloth climbing from each temple and crossing above the brow
  for (let i = 1; i <= 5; i++) {
    for (const s of [-1, 1] as const) {
      const lift = i * 6.6;
      const pts: Pt[] = [[CX + s * (tw + 12), 90 - lift * 0.55], [CX + s * (tw - 8), 78 - lift * 0.9], [CX + s * 20, peak + 10 - lift * 1.15], [CX - s * 6, peak - 1 - lift * 1.2]];
      soft(P, 1.4, `rgba(0,0,0,${s === 1 ? 0.42 : 0.34})`, () => {
        g.beginPath();
        spline(g, pts);
      }, 1.5);
      g.beginPath();
      spline(g, pts.map(([x, y]) => [x, y - 1.7] as Pt));
      g.strokeStyle = 'rgba(255,255,255,0.1)';
      g.lineWidth = 0.9;
      g.stroke();
    }
  }
  g.restore();
  // The under-turban shows as a small triangle at the peak
  poly(g, [[CX - 6.5, peak + 2.2], [CX, peak - 4.5], [CX + 6.5, peak + 2.2], [CX, peak + 0.2]]);
  g.fillStyle = rgba(mix(c, luma(c) > 0.5 ? [40, 50, 90] : [236, 226, 200], 0.6));
  g.fill();
}

function paintCap(P: Painter): void {
  const { g, geo, t } = P;
  const { tw, crownY, hy } = geo;
  const r = stream(t.id, 'cap');
  const tall = r() < 0.55;
  const c: RGB = tall ? [24, 22, 26] : pickW(r, [[[232, 228, 218] as RGB, 3], [[40, 44, 60] as RGB, 1], [[96, 60, 44] as RGB, 1]]);
  const rim = hy + 3;
  const topY = crownY - (tall ? 15 : 6);
  const inset = tall ? 5 : 9;
  const pts: Pt[] = [[CX - tw + 0.5, rim + 9], [CX - tw + inset * 0.7, (rim + topY) / 2], [CX - tw + inset + 2, topY + 3], [CX, topY - (tall ? 1.5 : 5)], [CX + tw - inset - 2, topY + 3], [CX + tw - inset * 0.7, (rim + topY) / 2], [CX + tw - 0.5, rim + 9]];
  const brim: Pt[] = [[CX + tw - 0.5, rim + 9], [CX + tw * 0.5, rim + 1.5], [CX, rim], [CX - tw * 0.5, rim + 1.5], [CX - tw + 0.5, rim + 9]];
  g.save();
  headPath(P);
  g.clip();
  soft(P, 3, rgba(P.col.deep, 0.55), () => {
    g.translate(1, 2.6);
    band(g, pts, brim);
  });
  g.restore();
  g.save();
  band(g, pts, brim);
  g.fillStyle = rgba(c);
  g.fill();
  g.clip();
  blob(g, CX - 16, topY + 12, 26, 18, mix(c, [255, 255, 255], 0.5), tall ? 0.22 : 0.4);
  const lg = g.createLinearGradient(CX, 0, CX + tw, 0);
  lg.addColorStop(0, 'rgba(0,0,0,0)');
  lg.addColorStop(1, 'rgba(0,0,0,0.5)');
  g.fillStyle = lg;
  g.fillRect(CX, 0, CX, 120);
  if (!tall) {
    // Embroidered band
    g.beginPath();
    spline(g, brim.map(([x, y]) => [x, y - 5] as Pt));
    g.strokeStyle = rgba(mix(c, [120, 96, 60], 0.5), 0.7);
    g.lineWidth = 1;
    g.setLineDash([1.6, 1.6]);
    g.stroke();
    g.setLineDash([]);
  }
  g.restore();
}

// ---------------------------------------------------------------- Assembly

function paint(g: CanvasRenderingContext2D, k: number, spec: ResolvedSpec): void {
  const t = buildTraits(spec);
  const geo = buildGeo(t);
  const P: Painter = { g, k, t, geo, col: buildPalette(t) };
  const covered = t.cover === 'hijab' || t.cover === 'turban';
  const plan = covered ? null : planHair(P);
  g.lineJoin = 'round';
  // The head sits at a slight tilt on a level pair of shoulders
  const tilted = (fn: () => void) => {
    g.save();
    g.translate(CX, 176);
    g.rotate(t.pose);
    g.translate(-CX, -176);
    fn();
    g.restore();
  };
  paintBackdrop(P);
  tilted(() => paintHairBack(P, plan));
  paintNeck(P);
  paintOutfit(P);
  tilted(() => {
    if (!plan?.coversEars && t.cover !== 'hijab') paintEars(P);
    paintHead(P, plan && plan.outer.length > 0 ? () => {
      // Hair throws a soft shadow onto the forehead and temples
      soft(P, 3.2, rgba(P.col.deep, 0.5 * plan.opacity), () => {
        g.translate(1.2, 2.6);
        band(g, plan.outer, plan.inner);
      });
    } : null);
    if (t.style === 'bald' || t.style === 'horseshoe' || t.style === 'buzz') {
      // Sheen on a bare or close-cropped scalp
      g.save();
      headPath(P);
      g.clip();
      blob(g, CX - 13, geo.crownY + 15, 17, 10, P.col.light, t.style === 'buzz' ? 0.2 : 0.42);
      g.restore();
    }
    paintLines(P);
    paintNose(P);
    paintMouth(P);
    paintEyes(P);
    paintBrows(P);
    paintBeard(P);
    paintHairFront(P, plan);
    paintGlasses(P);
    if (t.cover === 'hijab') paintHijab(P);
    else if (t.cover === 'turban') paintTurban(P);
    else if (t.cover === 'cap') paintCap(P);
  });
  // One last pass of light ties the figure to its backdrop
  blob(g, 30, 30, 150, 150, [255, 244, 226], 0.07);
  const vg = g.createLinearGradient(0, 150, 0, H);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.28)');
  g.fillStyle = vg;
  g.fillRect(0, 150, W, 90);
  if (!spec.alive) {
    g.globalCompositeOperation = 'saturation';
    g.fillStyle = 'rgba(128,128,128,0.86)';
    g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = 'rgba(8,12,20,0.28)';
    g.fillRect(0, 0, W, H);
  }
}

interface ResolvedSpec {
  id: string;
  name?: string;
  age: number;
  culture: string;
  role: string;
  alive: boolean;
}

function resolve(spec: PortraitSpec): ResolvedSpec {
  return {
    id: spec.id,
    name: spec.name,
    age: portraitAgeBucket(spec.age ?? 48),
    culture: spec.culture ?? (spec.name ? cultureFromName(spec.name) : undefined) ?? 'mixed',
    role: spec.role ?? 'other',
    alive: spec.alive !== false,
  };
}

/** The appearance a spec resolves to, without painting anything. Pure, so it also runs outside a browser. */
export function portraitTraits(spec: PortraitSpec): Readonly<Traits> {
  return buildTraits(resolve(spec));
}

const cache = new Map<string, HTMLCanvasElement>();
const CACHE_MAX = 240;

/**
 * A finished portrait, `px` device pixels wide and `px * PORTRAIT_ASPECT` tall.
 * The canvas is cached and shared: draw it with drawImage, do not mutate it or attach it to the page.
 */
export function portraitCanvas(spec: PortraitSpec, px = W): HTMLCanvasElement {
  const w = Math.max(8, Math.round(px));
  const rs = resolve(spec);
  const key = [rs.id, rs.name ?? '', rs.age, rs.culture, rs.role, rs.alive ? 1 : 0, w].join('|');
  const hit = cache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = Math.round(w * PORTRAIT_ASPECT);
  const g = c.getContext('2d')!;
  g.scale(c.width / W, c.height / H);
  paint(g, c.width / W, rs);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, c);
  return c;
}

// The painting is only a source: the game shows it as a small grid of square pixels.
const SRC_W = 160;
/** The part of the painting kept, as fractions of its width and height: the head and the top of the shoulders. */
const CROP = { x: 0.1, y: 0.07, w: 0.8, h: 0.8 };
const pixelCache = new Map<string, HTMLCanvasElement>();

/**
 * A character's face as pixel art, `cols` pixels wide and `cols * PORTRAIT_ASPECT` tall.
 * Show it enlarged without smoothing. The canvas is cached and shared: do not mutate it.
 */
export function pixelPortrait(spec: PortraitSpec, cols = 32): HTMLCanvasElement {
  const w = Math.max(8, Math.round(cols)), h = Math.round(w * PORTRAIT_ASPECT);
  const rs = resolve(spec);
  const key = [rs.id, rs.name ?? '', rs.age, rs.culture, rs.role, rs.alive ? 1 : 0, w].join('|');
  const hit = pixelCache.get(key);
  if (hit) return hit;
  const src = portraitCanvas(spec, SRC_W);
  const sx = Math.round(src.width * CROP.x), sy = Math.round(src.height * CROP.y);
  const sw = Math.round(src.width * CROP.w), sh = Math.round(src.height * CROP.h);
  const from = src.getContext('2d')!.getImageData(sx, sy, sw, sh).data;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const img = g.createImageData(w, h);
  // Each pixel is the average of the patch of painting beneath it
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * sh) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * sh) / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * sw) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * sw) / w));
      let r = 0, gg = 0, b = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * sw + xx) * 4;
          r += from[i]; gg += from[i + 1]; b += from[i + 2];
        }
      }
      const n = (y1 - y0) * (x1 - x0), o = (y * w + x) * 4;
      img.data[o] = r / n;
      img.data[o + 1] = gg / n;
      img.data[o + 2] = b / n;
      img.data[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  if (pixelCache.size >= CACHE_MAX) pixelCache.delete(pixelCache.keys().next().value as string);
  pixelCache.set(key, c);
  return c;
}
