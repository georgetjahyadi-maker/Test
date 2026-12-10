// Spacecraft pictures generated from engineering designs (§50–51). The same design
// always produces the same ship; change a component and the model changes with it.
import type { Livery, ShipLayout } from '../sim/types';
import { makeCanvas } from './pixel';
import { buildShipMesh, type ShipSpec } from './shipModel';
import { renderMesh, subMesh, type Frame, type ShipMesh, type ViewOpts } from './ship3d';
import { COMPONENT } from '../sim/content/components';

export interface ShipLike {
  components: Record<string, number>;
  structure: string;
  livery?: Livery;
  layout?: ShipLayout;
}

export const DEFAULT_VIEW = { yaw: -0.62, pitch: 0.34 };

export function shipKey(d: ShipLike): string {
  const comps = Object.keys(d.components).sort().filter((k) => d.components[k] > 0).map((k) => `${k}:${d.components[k]}`).join(',');
  const l = d.livery;
  return `${d.structure}|${comps}|${l ? `${l.primary}${l.accent}${l.pattern}` : ''}|${d.layout ?? ''}`;
}

const meshes = new Map<string, ShipMesh>();

export function shipMesh(d: ShipLike, lod: 'full' | 'low' = 'full'): ShipMesh {
  const key = `${lod}|${shipKey(d)}`;
  let m = meshes.get(key);
  if (!m) {
    if (meshes.size > 120) meshes.clear();
    m = buildShipMesh(d as ShipSpec, lod);
    meshes.set(key, m);
  }
  return m;
}

/** Paint engine exhausts over a frame already drawn to the canvas. */
export function paintGlows(g: CanvasRenderingContext2D, frame: Frame): void {
  g.save();
  g.globalCompositeOperation = 'lighter';
  for (const gl of frame.glows) {
    if (gl.hidden || gl.r < 0.4) continue;
    const squash = Math.hypot(gl.dx, gl.dy);
    const len = Math.max(gl.r * 1.3, gl.len * squash);
    const c = gl.color.map((v) => Math.round(v * 255));
    g.save();
    g.translate(gl.x, gl.y);
    g.rotate(Math.atan2(gl.dy, gl.dx));
    g.scale(len / (gl.r * 2), 1);
    const grad = g.createRadialGradient(gl.r * 0.2, 0, 0, gl.r * 0.9, 0, gl.r * 2);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.12, `rgba(${c[0]},${c[1]},${c[2]},0.8)`);
    grad.addColorStop(0.5, `rgba(${c[0]},${c[1]},${c[2]},0.22)`);
    grad.addColorStop(1, `rgba(${c[0]},${c[1]},${c[2]},0)`);
    g.fillStyle = grad;
    g.beginPath();
    g.arc(gl.r * 0.9, 0, gl.r * 2, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  g.restore();
}

/** Render a design into a canvas of the canvas's own pixel size. Returns the frame for picking. */
export function drawShip(canvas: HTMLCanvasElement, d: ShipLike, view: ViewOpts, lod: 'full' | 'low' = 'full'): Frame {
  const frame = renderMesh(shipMesh(d, lod), canvas.width, canvas.height, view);
  const g = canvas.getContext('2d')!;
  g.putImageData(new ImageData(frame.rgba as Uint8ClampedArray<ArrayBuffer>, frame.width, frame.height), 0, 0);
  if (view.enginesOn !== false) paintGlows(g, frame);
  return frame;
}

const images = new Map<string, HTMLCanvasElement>();

/** A cached picture of a design at a given pixel size, for lists and cards. */
export function shipImage(d: ShipLike, width: number, height: number, enginesOn = false): HTMLCanvasElement {
  const key = `${width}x${height}${enginesOn ? 'e' : ''}|${shipKey(d)}`;
  let c = images.get(key);
  if (!c) {
    if (images.size > 300) images.clear();
    c = makeCanvas(width, height);
    drawShip(c, d, { ...DEFAULT_VIEW, ss: width * height < 24000 ? 3 : 2, enginesOn }, width < 200 ? 'low' : 'full');
    images.set(key, c);
  }
  return c;
}

const partMeshes = new Map<string, ShipMesh>();

/** One component on its own, lifted out of a small ship that carries it. */
export function partMesh(id: string): ShipMesh {
  let m = partMeshes.get(id);
  if (!m) {
    const c = COMPONENT[id];
    const host: Record<string, number> = { nav_auto: 1, comm_radio: 1, dock_port: 1 };
    if (c?.category !== 'propulsion') host.eng_methalox = 1;
    if ((c?.isp ?? 0) < 1e6) host.tank_small = 1;
    host[id] = c?.radiator || c?.solar ? 2 : 1;
    m = subMesh(buildShipMesh({ structure: 'aluminium', components: host }, 'full'), (p) => p.comp === id);
    partMeshes.set(id, m);
  }
  return m;
}

const partImages = new Map<string, HTMLCanvasElement>();

/** A cached picture of a single component, for the parts palette. */
export function partImage(id: string, width: number, height: number): HTMLCanvasElement {
  const key = `${id}|${width}x${height}`;
  let c = partImages.get(key);
  if (!c) {
    c = makeCanvas(width, height);
    const frame = renderMesh(partMesh(id), width, height, { yaw: -0.7, pitch: 0.38, ss: 3, enginesOn: true, zoom: 0.92 });
    c.getContext('2d')!.putImageData(new ImageData(frame.rgba as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
    partImages.set(key, c);
  }
  return c;
}
