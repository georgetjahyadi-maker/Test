// A small software renderer for spacecraft: meshes built from lathes, tubes, boxes and
// panels, drawn with a depth buffer, procedural surface detail and contact shading. The
// game draws its ships faceted and on a coarse pixel grid, to sit beside its globes.
// It has no dependency on the DOM, so thumbnails and the interactive designer view share it.

export type V3 = [number, number, number];

export const PAT = { NONE: 0, PANEL: 1, RINGS: 2, WINDOWS: 3, SOLAR: 4, RADIATOR: 5, FOIL: 6, TILES: 7, RIBS: 8, GLASS: 9, CHECK: 10, GLOW: 11, GARDEN: 12 } as const;
export const PAINT = { none: 0, stripe: 1, bands: 2, chevron: 3, checker: 4, half: 5 } as const;

export interface Material {
  r: number; g: number; b: number;
  /** Secondary colour: seams, cell lines, lit windows, heat glow. */
  r2: number; g2: number; b2: number;
  spec: number;
  shine: number;
  /** Self-illumination of the base colour, 0..1. */
  emis: number;
  pat: number;
  p0: number; p1: number; p2: number;
  /** Livery paint over the base colour. */
  paint: number;
  ar: number; ag: number; ab: number;
  pu0: number; puLen: number;
}

export function rgb01(hexColor: string): V3 {
  const v = hexColor.replace('#', '');
  const n = parseInt(v.length === 3 ? v.split('').map((c) => c + c).join('') : v, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function material(color: string, o: Partial<Material> & { line?: string; accent?: string } = {}): Material {
  const [r, g, b] = rgb01(color);
  const l = o.line ? rgb01(o.line) : [r * 0.6, g * 0.6, b * 0.6];
  const a = o.accent ? rgb01(o.accent) : [1, 1, 1];
  return {
    r, g, b, r2: l[0], g2: l[1], b2: l[2], spec: 0.25, shine: 24, emis: 0, pat: PAT.NONE, p0: 1, p1: 8, p2: 0,
    paint: 0, ar: a[0], ag: a[1], ab: a[2], pu0: 0, puLen: 1, ...o,
  };
}

/** An engine exhaust: a soft glow drawn over the finished frame, pointing down the −X axis. */
export interface Glow { x: number; y: number; z: number; r: number; len: number; color: V3 }

export interface PartInfo { comp: string; label: string }

export interface ShipMesh {
  pos: Float32Array; nrm: Float32Array; uv: Float32Array;
  tri: Uint32Array; triMat: Uint16Array; triPart: Uint16Array; triFlag: Uint8Array;
  mats: Material[]; parts: PartInfo[]; glows: Glow[];
  min: V3; max: V3;
}

export const DOUBLE = 1;

export class MeshBuilder {
  pos: number[] = []; nrm: number[] = []; uv: number[] = [];
  tri: number[] = []; triMat: number[] = []; triPart: number[] = []; triFlag: number[] = [];
  mats: Material[] = []; parts: PartInfo[] = [{ comp: '', label: 'Structure' }]; glows: Glow[] = [];
  /** Index into `parts` given to the faces added next. */
  part = 0;
  /** Fewer rings on rounded shapes, for models that are meant to look faceted. */
  coarse = false;

  addMat(m: Material): number {
    this.mats.push(m);
    return this.mats.length - 1;
  }

  beginPart(comp: string, label: string): void {
    const i = this.parts.findIndex((p) => p.comp === comp);
    if (i >= 0) this.part = i;
    else {
      this.parts.push({ comp, label });
      this.part = this.parts.length - 1;
    }
  }

  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): number {
    this.pos.push(x, y, z);
    this.nrm.push(nx, ny, nz);
    this.uv.push(u, v);
    return this.pos.length / 3 - 1;
  }

  face(a: number, b: number, c: number, m: number, flag = 0): void {
    this.tri.push(a, b, c);
    this.triMat.push(m);
    this.triPart.push(this.part);
    this.triFlag.push(flag);
  }

  /**
   * Surface of revolution about an axis parallel to X through (cy, cz). `prof` lists [x, radius]
   * from aft to fore; normals then point outward. Angles run from +Y toward +Z.
   */
  lathe(prof: number[][], m: number, o: { cy?: number; cz?: number; segs?: number; smooth?: boolean; flag?: number; a0?: number; a1?: number } = {}): void {
    const cy = o.cy ?? 0, cz = o.cz ?? 0, segs = o.segs ?? 20, a0 = o.a0 ?? 0, a1 = o.a1 ?? Math.PI * 2, flag = o.flag ?? 0;
    const n = prof.length;
    const sn: number[][] = [];
    for (let i = 0; i + 1 < n; i++) {
      const dx = prof[i + 1][0] - prof[i][0], dr = prof[i + 1][1] - prof[i][1];
      const l = Math.hypot(dx, dr) || 1;
      sn.push([-dr / l, dx / l]);
    }
    const blend = (a: number[], b: number[]): number[] => {
      if (a[0] * b[0] + a[1] * b[1] < 0.6) return a;
      const x = a[0] + b[0], r = a[1] + b[1], l = Math.hypot(x, r) || 1;
      return [x / l, r / l];
    };
    let u = 0;
    for (let i = 0; i + 1 < n; i++) {
      const xa = prof[i][0], ra = prof[i][1], xb = prof[i + 1][0], rb = prof[i + 1][1];
      const len = Math.hypot(xb - xa, rb - ra);
      if (len < 1e-9) continue;
      let na = sn[i], nb = sn[i];
      if (o.smooth) {
        if (i > 0) na = blend(sn[i], sn[i - 1]);
        if (i + 2 < n) nb = blend(sn[i], sn[i + 1]);
      }
      const base = this.pos.length / 3;
      for (let k = 0; k <= segs; k++) {
        const a = a0 + ((a1 - a0) * k) / segs, c = Math.cos(a), s = Math.sin(a), vv = a / (Math.PI * 2);
        this.vert(xa, cy + ra * c, cz + ra * s, na[0], na[1] * c, na[1] * s, u, vv);
        this.vert(xb, cy + rb * c, cz + rb * s, nb[0], nb[1] * c, nb[1] * s, u + len, vv);
      }
      for (let k = 0; k < segs; k++) {
        const p = base + k * 2;
        this.face(p, p + 1, p + 3, m, flag);
        this.face(p, p + 3, p + 2, m, flag);
      }
      u += len;
    }
  }

  /** A cylinder between two radii along X, optionally closed at either end. */
  cyl(x0: number, x1: number, r0: number, r1: number, m: number, o: { cy?: number; cz?: number; segs?: number; capA?: boolean; capB?: boolean; flag?: number } = {}): void {
    const prof: number[][] = [];
    if (o.capA !== false) prof.push([x0, 0]);
    prof.push([x0, r0], [x1, r1]);
    if (o.capB !== false) prof.push([x1, 0]);
    this.lathe(prof, m, o);
  }

  /** A tank or module: a cylinder with rounded ends. */
  capsule(x0: number, len: number, r: number, dome: number, m: number, o: { cy?: number; cz?: number; segs?: number } = {}): void {
    const p: number[][] = [];
    const n = this.coarse ? 2 : 5;
    for (let i = 0; i <= n; i++) {
      const t = ((i / n) * Math.PI) / 2;
      p.push([x0 + dome * (1 - Math.cos(t)), r * Math.sin(t)]);
    }
    for (let i = n; i >= 0; i--) {
      const t = ((i / n) * Math.PI) / 2;
      p.push([x0 + len - dome * (1 - Math.cos(t)), r * Math.sin(t)]);
    }
    this.lathe(p, m, { ...o, smooth: true });
  }

  sphere(cx: number, cy: number, cz: number, r: number, m: number, segs = 16): void {
    const p: number[][] = [];
    const n = this.coarse ? 6 : 10;
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * Math.PI;
      p.push([cx - r * Math.cos(t), r * Math.sin(t)]);
    }
    this.lathe(p, m, { cy, cz, segs, smooth: true });
  }

  /** A ring around the X axis: major radius R, tube radius r. */
  torus(x0: number, R: number, r: number, m: number, o: { cy?: number; cz?: number; segs?: number; ring?: number } = {}): void {
    const p: number[][] = [];
    const n = this.coarse ? Math.min(5, o.ring ?? 5) : o.ring ?? 8;
    for (let i = 0; i <= n; i++) {
      const t = Math.PI - (i / n) * Math.PI * 2;
      p.push([x0 + r * Math.cos(t), R + r * Math.sin(t)]);
    }
    this.lathe(p, m, { cy: o.cy, cz: o.cz, segs: o.segs ?? 28, smooth: true });
  }

  /** A rod or cone between two points in any direction. */
  tube(p0: V3, p1: V3, r0: number, r1: number, m: number, segs = 6, caps = false): void {
    let dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-9) return;
    dx /= len; dy /= len; dz /= len;
    // Any vector not parallel to the axis gives a frame around it
    const ax = Math.abs(dy) < 0.9 ? 0 : 1, ay = Math.abs(dy) < 0.9 ? 1 : 0;
    let e1x = dy * 0 - dz * ay, e1y = dz * ax - dx * 0, e1z = dx * ay - dy * ax;
    const l1 = Math.hypot(e1x, e1y, e1z) || 1;
    e1x /= l1; e1y /= l1; e1z /= l1;
    const e2x = dy * e1z - dz * e1y, e2y = dz * e1x - dx * e1z, e2z = dx * e1y - dy * e1x;
    const base = this.pos.length / 3;
    for (let k = 0; k <= segs; k++) {
      const a = (k / segs) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      const nx = e1x * c + e2x * s, ny = e1y * c + e2y * s, nz = e1z * c + e2z * s;
      this.vert(p0[0] + nx * r0, p0[1] + ny * r0, p0[2] + nz * r0, nx, ny, nz, 0, k / segs);
      this.vert(p1[0] + nx * r1, p1[1] + ny * r1, p1[2] + nz * r1, nx, ny, nz, len, k / segs);
    }
    for (let k = 0; k < segs; k++) {
      const p = base + k * 2;
      this.face(p, p + 1, p + 3, m);
      this.face(p, p + 3, p + 2, m);
    }
    if (caps) {
      for (const [pt, r, sgn] of [[p0, r0, -1], [p1, r1, 1]] as [V3, number, number][]) {
        const c0 = this.vert(pt[0], pt[1], pt[2], dx * sgn, dy * sgn, dz * sgn, 0, 0);
        const ring: number[] = [];
        for (let k = 0; k <= segs; k++) {
          const a = (k / segs) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
          ring.push(this.vert(pt[0] + (e1x * c + e2x * s) * r, pt[1] + (e1y * c + e2y * s) * r, pt[2] + (e1z * c + e2z * s) * r, dx * sgn, dy * sgn, dz * sgn, r, k / segs));
        }
        for (let k = 0; k < segs; k++) this.face(c0, ring[k], ring[k + 1], m);
      }
    }
  }

  /** A box whose offset from the X axis and orientation are turned by `rot` about that axis. */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, m: number, rot = 0): void {
    const c = Math.cos(rot), s = Math.sin(rot);
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const tr = (x: number, y: number, z: number): V3 => [cx + x, (cy + y) * c - (cz + z) * s, (cy + y) * s + (cz + z) * c];
    const tn = (x: number, y: number, z: number): V3 => [x, y * c - z * s, y * s + z * c];
    const faces: [V3, V3, V3][] = [
      [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
      [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
      [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
    ];
    const h: V3 = [hx, hy, hz];
    for (const [n, a, b] of faces) {
      const ext = (v: V3) => Math.abs(v[0]) * h[0] + Math.abs(v[1]) * h[1] + Math.abs(v[2]) * h[2];
      const en = ext(n), ea = ext(a), eb = ext(b);
      const nn = tn(n[0], n[1], n[2]);
      const idx: number[] = [];
      for (const [sa, sb] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const p = tr(n[0] * en + a[0] * ea * sa + b[0] * eb * sb, n[1] * en + a[1] * ea * sa + b[1] * eb * sb, n[2] * en + a[2] * ea * sa + b[2] * eb * sb);
        idx.push(this.vert(p[0], p[1], p[2], nn[0], nn[1], nn[2], (sa + 1) * ea, (sb + 1) * eb));
      }
      this.face(idx[0], idx[1], idx[2], m);
      this.face(idx[0], idx[2], idx[3], m);
    }
  }

  /** A thin sheet seen from both sides (solar blankets, radiator fins, sails). */
  panel(a: V3, b: V3, c: V3, d: V3, m: number): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const lu = Math.hypot(ux, uy, uz), lv = Math.hypot(vx, vy, vz);
    const i0 = this.vert(a[0], a[1], a[2], nx, ny, nz, 0, 0);
    const i1 = this.vert(b[0], b[1], b[2], nx, ny, nz, lu, 0);
    const i2 = this.vert(c[0], c[1], c[2], nx, ny, nz, lu, lv);
    const i3 = this.vert(d[0], d[1], d[2], nx, ny, nz, 0, lv);
    this.face(i0, i1, i2, m, DOUBLE);
    this.face(i0, i2, i3, m, DOUBLE);
  }

  /** A flat disc facing along X (shields, sails, thrust plates), seen from both sides. */
  disc(x: number, r0: number, r1: number, m: number, o: { cy?: number; cz?: number; segs?: number } = {}): void {
    this.lathe([[x, r0], [x, r1]], m, { ...o, flag: DOUBLE });
  }

  build(): ShipMesh {
    const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < this.pos.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        if (this.pos[i + k] < min[k]) min[k] = this.pos[i + k];
        if (this.pos[i + k] > max[k]) max[k] = this.pos[i + k];
      }
    }
    return {
      pos: new Float32Array(this.pos), nrm: new Float32Array(this.nrm), uv: new Float32Array(this.uv),
      tri: new Uint32Array(this.tri), triMat: new Uint16Array(this.triMat), triPart: new Uint16Array(this.triPart), triFlag: new Uint8Array(this.triFlag),
      mats: this.mats, parts: this.parts, glows: this.glows, min, max,
    };
  }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
export interface ViewOpts {
  /** Turn about the vertical axis; negative brings the nose toward the viewer. */
  yaw: number;
  /** Tilt; positive looks down on the ship. */
  pitch: number;
  zoom?: number;
  /** Supersampling factor for smooth edges. */
  ss?: number;
  /** Light each face as one flat plane instead of smoothing across it. */
  flat?: boolean;
  /** How dark the outermost pixel of the silhouette is drawn, 0..1. Defaults to 0.55; 1 leaves it alone. */
  edge?: number;
  /** Overall brightness, for pictures too small to carry deep shadow. Defaults to 1. */
  gain?: number;
  /** Part index to pick out, or -1. */
  highlight?: number;
  /** Pick out every part that belongs to this component instead. */
  highlightComp?: string;
  enginesOn?: boolean;
}

export interface Frame {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  /** Part index under each pixel, or -1 for empty space. */
  part: Int16Array;
  /** Where each exhaust glow lands on the frame, for the caller to paint. */
  glows: { x: number; y: number; r: number; dx: number; dy: number; len: number; color: V3; hidden: boolean }[];
  scale: number;
}

function hash2(x: number, y: number): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const LIGHT: V3 = (() => {
  const v: V3 = [-0.5, 0.62, 0.6];
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
})();
const HALF: V3 = (() => {
  const v: V3 = [LIGHT[0], LIGHT[1], LIGHT[2] + 1];
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
})();
const FILL: V3 = [0.74, -0.36, 0.57];

let zbuf = new Float32Array(0);
let cbuf = new Float32Array(0);
let pbuf = new Int16Array(0);

export function renderMesh(mesh: ShipMesh, W: number, H: number, view: ViewOpts): Frame {
  const ss = Math.max(1, Math.round(view.ss ?? 1));
  const w = W * ss, h = H * ss, np = w * h;
  if (zbuf.length < np) {
    zbuf = new Float32Array(np);
    cbuf = new Float32Array(np * 3);
    pbuf = new Int16Array(np);
  }
  zbuf.fill(-1e9, 0, np);
  pbuf.fill(-1, 0, np);
  const cyw = Math.cos(view.yaw), syw = Math.sin(view.yaw), cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
  const cx = (mesh.min[0] + mesh.max[0]) / 2, cy = (mesh.min[1] + mesh.max[1]) / 2, cz = (mesh.min[2] + mesh.max[2]) / 2;
  const nv = mesh.pos.length / 3;
  const vx = new Float32Array(nv), vy = new Float32Array(nv), vz = new Float32Array(nv);
  const nx = new Float32Array(nv), ny = new Float32Array(nv), nz = new Float32Array(nv);
  let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
  for (let i = 0; i < nv; i++) {
    const x = mesh.pos[i * 3] - cx, y = mesh.pos[i * 3 + 1] - cy, z = mesh.pos[i * 3 + 2] - cz;
    const x1 = x * cyw + z * syw, z1 = -x * syw + z * cyw;
    const y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp;
    vx[i] = x1; vy[i] = y2; vz[i] = z2;
    if (x1 < bx0) bx0 = x1;
    if (x1 > bx1) bx1 = x1;
    if (y2 < by0) by0 = y2;
    if (y2 > by1) by1 = y2;
    const a = mesh.nrm[i * 3], b = mesh.nrm[i * 3 + 1], c = mesh.nrm[i * 3 + 2];
    const a1 = a * cyw + c * syw, c1 = -a * syw + c * cyw;
    nx[i] = a1; ny[i] = b * cp - c1 * sp; nz[i] = b * sp + c1 * cp;
  }
  // Fit the view, but never blow a nose-on ship up far beyond its side-on size
  const L = Math.max(1e-3, mesh.max[0] - mesh.min[0]);
  const rad = Math.max(1e-3, Math.hypot(mesh.max[1] - mesh.min[1], mesh.max[2] - mesh.min[2]) / 2);
  const side = Math.min((w * 0.92) / L, (h * 0.92) / (rad * 2));
  let scale = Math.min((w * 0.9) / Math.max(1e-3, bx1 - bx0), (h * 0.9) / Math.max(1e-3, by1 - by0), side * 2.4);
  scale *= view.zoom ?? 1;
  const ox = w / 2 - ((bx0 + bx1) / 2) * scale, oy = h / 2 + ((by0 + by1) / 2) * scale;
  for (let i = 0; i < nv; i++) {
    vx[i] = ox + vx[i] * scale;
    vy[i] = oy - vy[i] * scale;
  }
  const mats = mesh.mats;
  const nt = mesh.tri.length / 3;
  const glowOn = view.enginesOn !== false;
  const flat = view.flat === true;
  const edgeK = view.edge ?? 0.55;
  const gain = view.gain ?? 1;
  const invScale = 1 / scale;
  for (let t = 0; t < nt; t++) {
    let i0 = mesh.tri[t * 3], i1 = mesh.tri[t * 3 + 1], i2 = mesh.tri[t * 3 + 2];
    const dbl = (mesh.triFlag[t] & DOUBLE) !== 0;
    if (!dbl && nz[i0] + nz[i1] + nz[i2] < -0.45) continue;
    let x0 = vx[i0], y0 = vy[i0], x1 = vx[i1], y1 = vy[i1], x2 = vx[i2], y2 = vy[i2];
    let area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (area === 0) continue;
    if (area < 0) {
      const ti = i1; i1 = i2; i2 = ti;
      x1 = vx[i1]; y1 = vy[i1]; x2 = vx[i2]; y2 = vy[i2];
      area = -area;
    }
    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2))), maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2))), maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1, y2)));
    if (minX > maxX || minY > maxY) continue;
    const inv = 1 / area;
    const z0 = vz[i0], z1 = vz[i1], z2 = vz[i2];
    const m = mats[mesh.triMat[t]];
    const part = mesh.triPart[t];
    const u0 = mesh.uv[i0 * 2], v0 = mesh.uv[i0 * 2 + 1], u1 = mesh.uv[i1 * 2], v1 = mesh.uv[i1 * 2 + 1], u2 = mesh.uv[i2 * 2], v2 = mesh.uv[i2 * 2 + 1];
    let a0x = nx[i0], a0y = ny[i0], a0z = nz[i0], a1x = nx[i1], a1y = ny[i1], a1z = nz[i1], a2x = nx[i2], a2y = ny[i2], a2z = nz[i2];
    if (flat) {
      // The plane of the triangle itself, turned to the side its vertex normals point
      const ex1 = (x1 - x0) * invScale, ey1 = (y0 - y1) * invScale, ez1 = z1 - z0;
      const ex2 = (x2 - x0) * invScale, ey2 = (y0 - y2) * invScale, ez2 = z2 - z0;
      let gx = ey1 * ez2 - ez1 * ey2, gy = ez1 * ex2 - ex1 * ez2, gz = ex1 * ey2 - ey1 * ex2;
      const gl = Math.sqrt(gx * gx + gy * gy + gz * gz);
      if (gl > 1e-12) {
        const sgn = gx * (a0x + a1x + a2x) + gy * (a0y + a1y + a2y) + gz * (a0z + a1z + a2z) < 0 ? -1 / gl : 1 / gl;
        gx *= sgn; gy *= sgn; gz *= sgn;
        a0x = a1x = a2x = gx; a0y = a1y = a2y = gy; a0z = a1z = a2z = gz;
      }
    }
    // Edge functions step by constant amounts across a row
    const e0dx = y1 - y2, e1dx = y2 - y0, e2dx = y0 - y1;
    for (let py = minY; py <= maxY; py++) {
      const fy = py + 0.5, fx = minX + 0.5;
      let w0 = ((x1 - fx) * (y2 - fy) - (x2 - fx) * (y1 - fy)) * inv;
      let w1 = ((x2 - fx) * (y0 - fy) - (x0 - fx) * (y2 - fy)) * inv;
      let w2 = ((x0 - fx) * (y1 - fy) - (x1 - fx) * (y0 - fy)) * inv;
      const s0 = e0dx * inv, s1 = e1dx * inv, s2 = e2dx * inv;
      let idx = py * w + minX;
      for (let px = minX; px <= maxX; px++, idx++, w0 += s0, w1 += s1, w2 += s2) {
        if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
        const z = w0 * z0 + w1 * z1 + w2 * z2;
        if (z <= zbuf[idx]) continue;
        let fnx = w0 * a0x + w1 * a1x + w2 * a2x, fny = w0 * a0y + w1 * a1y + w2 * a2y, fnz = w0 * a0z + w1 * a1z + w2 * a2z;
        const nl = 1 / (Math.sqrt(fnx * fnx + fny * fny + fnz * fnz) || 1);
        fnx *= nl; fny *= nl; fnz *= nl;
        if (dbl && fnz < 0) { fnx = -fnx; fny = -fny; fnz = -fnz; }
        const u = w0 * u0 + w1 * u1 + w2 * u2, v = w0 * v0 + w1 * v1 + w2 * v2;
        // ---- surface
        let r = m.r, g = m.g, b = m.b, er = 0, eg = 0, eb = 0, spec = m.spec;
        if (m.paint) {
          const tt = (u - m.pu0) / m.puLen;
          let vv = v - Math.floor(v);
          if (vv > 0.5) vv -= 1;
          let on = false;
          if (m.paint === 1) on = Math.abs(vv) < 0.055 || Math.abs(Math.abs(vv) - 0.5) < 0.055;
          else if (m.paint === 2) on = (tt > 0.1 && tt < 0.2) || (tt > 0.8 && tt < 0.9);
          else if (m.paint === 3) { const q = tt - 0.35 - Math.abs(vv) * 0.9; on = (q > 0 && q < 0.1) || (q > 0.17 && q < 0.27); }
          else if (m.paint === 4) on = tt > 0.36 && tt < 0.64 && ((Math.floor((tt - 0.36) / 0.07) + Math.floor((vv + 0.5) * 12)) & 1) === 0;
          else if (m.paint === 5) on = Math.abs(vv) < 0.25;
          if (on) { r = m.ar; g = m.ag; b = m.ab; }
        }
        switch (m.pat) {
          case 1: { // plating with seams and slightly uneven panels
            const cu = u / m.p0, cv = v * m.p1;
            const fu = cu - Math.floor(cu), fv = cv - Math.floor(cv);
            const tone = 0.94 + 0.1 * hash2(Math.floor(cu), Math.floor(cv));
            r *= tone; g *= tone; b *= tone;
            if (fu < 0.05 || fv < 0.04) { r = r * 0.55 + m.r2 * 0.25; g = g * 0.55 + m.g2 * 0.25; b = b * 0.55 + m.b2 * 0.25; }
            break;
          }
          case 2: { // hoops around a tank
            const cu = u / m.p0;
            if (cu - Math.floor(cu) < 0.12) { r = m.r2; g = m.g2; b = m.b2; }
            break;
          }
          case 3: { // plating with rows of lit windows
            const cu = u / m.p0, cv = v * m.p1;
            const fu = cu - Math.floor(cu), fv = cv - Math.floor(cv);
            if (fu < 0.05) { r *= 0.7; g *= 0.7; b *= 0.7; }
            if (fu > 0.3 && fu < 0.72 && fv > 0.38 && fv < 0.62) {
              const lit = hash2(Math.floor(cu) + 17, Math.floor(cv) + 3) < m.p2;
              r = 0.05; g = 0.07; b = 0.1; spec = 0.8;
              if (lit) { er = m.r2; eg = m.g2; eb = m.b2; }
            }
            break;
          }
          case 4: { // photovoltaic cells
            const cu = u / m.p0, cv = v / m.p1;
            const fu = cu - Math.floor(cu), fv = cv - Math.floor(cv);
            const tone = 0.85 + 0.3 * hash2(Math.floor(cu), Math.floor(cv));
            r *= tone; g *= tone; b *= tone;
            if (fu < 0.07 || fv < 0.07) { r = m.r2; g = m.g2; b = m.b2; }
            break;
          }
          case 5: { // radiator fins: fine ribs, glowing with the heat they carry
            const cu = u / m.p0;
            if (cu - Math.floor(cu) < 0.18) { r *= 0.72; g *= 0.72; b *= 0.72; }
            er = m.r2 * m.p2; eg = m.g2 * m.p2; eb = m.b2 * m.p2;
            break;
          }
          case 6: { // crinkled insulation foil
            const tone = 0.84 + 0.3 * hash2(Math.floor(u / m.p0), Math.floor(v * m.p1));
            r *= tone; g *= tone; b *= tone;
            break;
          }
          case 7: { // heat-shield tiles
            const cu = u / m.p0, cv = v * m.p1 + (Math.floor(u / m.p0) & 1) * 0.5;
            const fu = cu - Math.floor(cu), fv = cv - Math.floor(cv);
            const tone = 0.85 + 0.3 * hash2(Math.floor(cu), Math.floor(cv));
            r *= tone; g *= tone; b *= tone;
            if (fu < 0.08 || fv < 0.06) { r *= 0.5; g *= 0.5; b *= 0.5; }
            break;
          }
          case 8: { // corrugated container walls
            const cu = u / m.p0;
            if (cu - Math.floor(cu) < 0.5) { r *= 0.86; g *= 0.86; b *= 0.86; }
            break;
          }
          case 9: { // glazing with frames
            const cu = u / m.p0, cv = v * m.p1;
            const fu = cu - Math.floor(cu), fv = cv - Math.floor(cv);
            if (fu < 0.1 || fv < 0.1) { r = m.r2; g = m.g2; b = m.b2; spec = 0.2; } else { er = m.r * m.p2; eg = m.g * m.p2; eb = m.b * m.p2; }
            break;
          }
          case 10: { // high-visibility markings
            if ((Math.floor(v * m.p1) & 1) === 0) { r = m.r2; g = m.g2; b = m.b2; }
            break;
          }
          case 11: { // a light source; dark when the engines are off
            if (glowOn || m.p2 > 0) { er = m.r; eg = m.g; eb = m.b; }
            r *= 0.15; g *= 0.15; b *= 0.15;
            break;
          }
          case 12: { // greenhouse panes lit from inside
            const cu = u / m.p0, cv = v * m.p1;
            const fu = cu - Math.floor(cu), fv = cv - Math.floor(cv);
            if (fu < 0.09 || fv < 0.09) { r = m.r2; g = m.g2; b = m.b2; } else {
              const k = 0.35 + 0.4 * hash2(Math.floor(cu), Math.floor(cv));
              er = m.r * k; eg = m.g * k; eb = m.b * k;
            }
            break;
          }
        }
        // ---- light
        const d = fnx * LIGHT[0] + fny * LIGHT[1] + fnz * LIGHT[2];
        const diff = d > 0 ? d : 0;
        const f = fnx * FILL[0] + fny * FILL[1] + fnz * FILL[2];
        const fill = f > 0 ? f * 0.22 : 0;
        const amb = 0.2 + 0.07 * fny;
        const hd = fnx * HALF[0] + fny * HALF[1] + fnz * HALF[2];
        const sp2 = hd > 0 ? Math.pow(hd, m.shine) * spec : 0;
        const rim = (1 - fnz) * (1 - fnz) * 0.1;
        const e = m.emis;
        zbuf[idx] = z;
        pbuf[idx] = part;
        cbuf[idx * 3] = r * (amb + diff * 0.95 + fill * 0.8 + e) + sp2 + rim * 0.7 + er;
        cbuf[idx * 3 + 1] = g * (amb + diff * 0.93 + fill * 0.9 + e) + sp2 + rim * 0.85 + eg;
        cbuf[idx * 3 + 2] = b * (amb + diff * 0.88 + fill * 1.15 + e) + sp2 * 0.95 + rim + eb;
      }
    }
  }
  // ---- contact shading, silhouettes and the highlighted part
  const out = new Uint8ClampedArray(W * H * 4);
  const partOut = new Int16Array(W * H);
  const aoR = Math.max(2, Math.round(scale * 0.35));
  const aoRange = 1.6;
  // One flag per part; slot 0 stands for empty space (part −1)
  const hiMask = new Uint8Array(mesh.parts.length + 2);
  let anyHi = false;
  if (view.highlightComp) {
    for (let i = 0; i < mesh.parts.length; i++) if (mesh.parts[i].comp === view.highlightComp) { hiMask[i + 1] = 1; anyHi = true; }
  } else if (view.highlight !== undefined && view.highlight >= 0 && view.highlight < mesh.parts.length) {
    hiMask[view.highlight + 1] = 1;
    anyHi = true;
  }
  const inv2 = 1 / (ss * ss);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let r = 0, g = 0, b = 0, cov = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const px = x * ss + sx, py = y * ss + sy, idx = py * w + px;
          const z = zbuf[idx];
          if (z < -1e8) continue;
          let occ = 0, edge = 0, pedge = 0;
          const p = pbuf[idx];
          for (let k = 0; k < 4; k++) {
            const ddx = k === 0 ? aoR : k === 1 ? -aoR : 0, ddy = k === 2 ? aoR : k === 3 ? -aoR : 0;
            const qx = px + ddx, qy = py + ddy;
            if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
            const j = qy * w + qx;
            const dz = zbuf[j] - z;
            if (dz > 0.05) occ += dz > aoRange ? 0.35 : dz / aoRange;
            const e1x = px + (ddx > 0 ? ss : ddx < 0 ? -ss : 0), e1y = py + (ddy > 0 ? ss : ddy < 0 ? -ss : 0);
            if (e1x >= 0 && e1y >= 0 && e1x < w && e1y < h) {
              const j2 = e1y * w + e1x;
              if (zbuf[j2] < -1e8) edge = 1;
              else if (anyHi && hiMask[pbuf[j2] + 1] !== hiMask[p + 1]) pedge = 1;
            }
          }
          let k = 1 - Math.min(0.6, occ * 0.3);
          if (edge) k *= edgeK;
          k *= gain;
          let cr = cbuf[idx * 3] * k, cg = cbuf[idx * 3 + 1] * k, cb = cbuf[idx * 3 + 2] * k;
          if (anyHi) {
            if (hiMask[p + 1]) {
              cr = cr * 0.72 + 0.1; cg = cg * 0.72 + 0.24; cb = cb * 0.72 + 0.34;
              if (edge || pedge) { cr = 0.45; cg = 0.9; cb = 1; }
            } else {
              // Everything else steps back so the chosen part stands out
              cr *= 0.55; cg *= 0.55; cb *= 0.58;
            }
          }
          r += cr; g += cg; b += cb; cov++;
        }
      }
      const o = (y * W + x) * 4;
      partOut[y * W + x] = pbuf[y * ss * w + x * ss];
      if (cov === 0) continue;
      // A gentle shoulder keeps highlights from clipping to flat white
      const tone = (c: number) => (c < 0.8 ? c : 0.8 + (1 - Math.exp(-(c - 0.8) * 2.5)) * 0.2);
      out[o] = tone(r / cov) * 255;
      out[o + 1] = tone(g / cov) * 255;
      out[o + 2] = tone(b / cov) * 255;
      out[o + 3] = cov * inv2 * 255;
    }
  }
  const glows: Frame['glows'] = [];
  for (const gl of mesh.glows) {
    const x = gl.x - cx, y = gl.y - cy, z = gl.z - cz;
    const x1 = x * cyw + z * syw, z1 = -x * syw + z * cyw;
    const y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp;
    const sx = (ox + x1 * scale) / ss, sy = (oy - y2 * scale) / ss;
    // The exhaust points along −X; see where that lands on screen
    const dx = -cyw, dy = syw * sp;
    const ix = Math.round(sx * ss), iy = Math.round(sy * ss);
    const hidden = ix >= 0 && iy >= 0 && ix < w && iy < h && zbuf[iy * w + ix] > z2 + gl.r * 1.5;
    glows.push({ x: sx, y: sy, r: (gl.r * scale) / ss, dx, dy, len: (gl.len * scale) / ss, color: gl.color, hidden });
  }
  return { width: W, height: H, rgba: out, part: partOut, glows, scale: scale / ss };
}

/** The triangles of the chosen parts as a mesh of their own, for showing one component alone. */
export function subMesh(mesh: ShipMesh, keep: (part: PartInfo, index: number) => boolean): ShipMesh {
  const nt = mesh.tri.length / 3;
  const map = new Int32Array(mesh.pos.length / 3).fill(-1);
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], tri: number[] = [], triMat: number[] = [], triPart: number[] = [], triFlag: number[] = [];
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let t = 0; t < nt; t++) {
    const part = mesh.triPart[t];
    if (!mesh.parts[part] || !keep(mesh.parts[part], part)) continue;
    for (let k = 0; k < 3; k++) {
      const i = mesh.tri[t * 3 + k];
      if (map[i] < 0) {
        map[i] = pos.length / 3;
        for (let a = 0; a < 3; a++) {
          const v = mesh.pos[i * 3 + a];
          pos.push(v);
          nrm.push(mesh.nrm[i * 3 + a]);
          if (v < min[a]) min[a] = v;
          if (v > max[a]) max[a] = v;
        }
        uv.push(mesh.uv[i * 2], mesh.uv[i * 2 + 1]);
      }
      tri.push(map[i]);
    }
    triMat.push(mesh.triMat[t]);
    triPart.push(part);
    triFlag.push(mesh.triFlag[t]);
  }
  if (!tri.length) { min.fill(0); max.fill(1); }
  return {
    pos: new Float32Array(pos), nrm: new Float32Array(nrm), uv: new Float32Array(uv),
    tri: new Uint32Array(tri), triMat: new Uint16Array(triMat), triPart: new Uint16Array(triPart), triFlag: new Uint8Array(triFlag),
    mats: mesh.mats, parts: mesh.parts, glows: [], min, max,
  };
}
