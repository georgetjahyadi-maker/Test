// Pixel-art helpers: offscreen canvases, dithering, colors and value noise.

export const BAYER4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
].map((row) => row.map((v) => (v + 0.5) / 16));

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.floor(w));
  c.height = Math.max(1, Math.floor(h));
  return c;
}

export function ctx2d(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const x = c.getContext('2d')!;
  x.imageSmoothingEnabled = false;
  return x;
}

export type RGB = [number, number, number];

export function hex(h: string): RGB {
  const v = h.replace('#', '');
  const n = parseInt(v.length === 3 ? v.split('').map((c) => c + c).join('') : v, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbStr(c: RGB, a = 1): string {
  return a >= 1 ? `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})` : `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
}

export function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function shade(c: RGB, k: number): RGB {
  return [Math.min(255, c[0] * k), Math.min(255, c[1] * k), Math.min(255, c[2] * k)];
}

/** Pick a color from a ramp (light → dark) using ordered dithering between levels. */
export function rampDither(ramp: RGB[], t: number, x: number, y: number): RGB {
  const n = ramp.length - 1;
  const pos = Math.max(0, Math.min(0.9999, t)) * n;
  const i = Math.floor(pos);
  const f = pos - i;
  const th = BAYER4[y & 3][x & 3];
  return f > th ? ramp[Math.min(n, i + 1)] : ramp[i];
}

// Value noise lives in the simulation core so terrain is shared by the sim and the renderer.
export { noise3, fbm3, hashStr } from '../sim/core/noise';

/** Small seeded PRNG for procedural art (mulberry32). */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function fillPx(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string) {
  g.fillStyle = color;
  g.fillRect(Math.round(x), Math.round(y), Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
}

/** Dithered horizontal gradient between two colors (pixel-art sky). */
export function ditherGradient(g: CanvasRenderingContext2D, x0: number, y0: number, w: number, h: number, top: RGB, bottom: RGB, steps = 5) {
  const img = g.createImageData(w, h);
  const ramp: RGB[] = [];
  for (let i = 0; i <= steps; i++) ramp.push(mix(top, bottom, i / steps));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = rampDither(ramp, y / Math.max(1, h - 1), x, y);
      const k = (y * w + x) * 4;
      img.data[k] = c[0];
      img.data[k + 1] = c[1];
      img.data[k + 2] = c[2];
      img.data[k + 3] = 255;
    }
  }
  g.putImageData(img, x0, y0);
}
