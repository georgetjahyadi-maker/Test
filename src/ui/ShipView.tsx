// Ship pictures for the interface: thumbnails for lists, and an interactive 2.5D viewport
// that can be turned, zoomed and clicked to pick out individual components.
import React, { useEffect, useRef, useState } from 'react';
import { DEFAULT_VIEW, paintGlows, partImage, shipImage, shipKey, shipMesh, type ShipLike } from '../render/ships';
import { renderMesh, type Frame, type ShipMesh } from '../render/ship3d';

const dpr = () => Math.min(2, Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1));

// Pictures are drawn a few per frame so a long list never freezes the page.
type Job = { run: () => void; dead: boolean };
const queue: Job[] = [];
let pumping = false;
function pump() {
  const t0 = performance.now();
  while (queue.length && performance.now() - t0 < 10) {
    const j = queue.shift()!;
    if (!j.dead) j.run();
  }
  if (queue.length) requestAnimationFrame(pump);
  else pumping = false;
}
function enqueue(run: () => void): Job {
  const j = { run, dead: false };
  queue.push(j);
  if (!pumping) {
    pumping = true;
    requestAnimationFrame(pump);
  }
  return j;
}

function useLazyPicture(make: (w: number, h: number) => HTMLCanvasElement, key: string, width: number, height: number) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const k = dpr();
    const w = Math.round(width * k), h = Math.round(height * k);
    const job = enqueue(() => {
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      const g = c.getContext('2d')!;
      g.clearRect(0, 0, w, h);
      g.drawImage(make(w, h), 0, 0);
    });
    return () => {
      job.dead = true;
    };
  }, [key, width, height]);
  return ref;
}

/** A small rendered picture of a design. */
export function ShipThumb({ design, width = 128, height = 60, engines = false, style, title }: { design: ShipLike; width?: number; height?: number; engines?: boolean; style?: React.CSSProperties; title?: string }) {
  const ref = useLazyPicture((w, h) => shipImage(design, w, h, engines), `${shipKey(design)}|${engines}`, width, height);
  return <canvas ref={ref} title={title} style={{ width, height, display: 'block', ...style }} />;
}

/** A rendered picture of one component on its own. */
export function PartThumb({ id, width = 76, height = 50, style }: { id: string; width?: number; height?: number; style?: React.CSSProperties }) {
  const ref = useLazyPicture((w, h) => partImage(id, w, h), id, width, height);
  return <canvas ref={ref} style={{ width, height, display: 'block', flex: 'none', ...style }} />;
}

const PRESETS: { id: string; label: string; yaw: number; pitch: number }[] = [
  { id: 'iso', label: '3/4', yaw: DEFAULT_VIEW.yaw, pitch: DEFAULT_VIEW.pitch },
  { id: 'side', label: 'Side', yaw: 0, pitch: 0.02 },
  { id: 'top', label: 'Top', yaw: 0, pitch: 1.45 },
  { id: 'front', label: 'Bow', yaw: -1.25, pitch: 0.18 },
  { id: 'rear', label: 'Stern', yaw: 1.25, pitch: 0.18 },
];

interface Base {
  frame: Frame;
  mesh: ShipMesh;
  image: ImageData;
  /** True when the frame is a quick preview stretched to the canvas. */
  rough: boolean;
}

let scratch: HTMLCanvasElement | null = null;

/** Tint the chosen component, outline it, and let the rest of the ship step back. */
function highlighted(base: Base, comp: string): ImageData {
  const { frame, mesh, image } = base;
  const W = frame.width, H = frame.height;
  const on = new Uint8Array(mesh.parts.length + 1);
  for (let i = 0; i < mesh.parts.length; i++) if (mesh.parts[i].comp === comp) on[i + 1] = 1;
  const src = image.data, out = new Uint8ClampedArray(src);
  const part = frame.part;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x, o = i * 4;
      const m = on[part[i] + 1];
      if (m) {
        const edge = (x > 0 && !on[part[i - 1] + 1]) || (x < W - 1 && !on[part[i + 1] + 1]) || (y > 0 && !on[part[i - W] + 1]) || (y < H - 1 && !on[part[i + W] + 1])
          || (x > 1 && !on[part[i - 2] + 1]) || (x < W - 2 && !on[part[i + 2] + 1]) || (y > 1 && !on[part[i - 2 * W] + 1]) || (y < H - 2 && !on[part[i + 2 * W] + 1]);
        if (edge) {
          out[o] = 120; out[o + 1] = 232; out[o + 2] = 255; out[o + 3] = 255;
        } else {
          out[o] = src[o] * 0.74 + 22; out[o + 1] = src[o + 1] * 0.74 + 58; out[o + 2] = src[o + 2] * 0.74 + 84;
        }
      } else if (part[i] >= 0) {
        out[o] = src[o] * 0.68; out[o + 1] = src[o + 1] * 0.68; out[o + 2] = src[o + 2] * 0.72;
      }
    }
  }
  return new ImageData(out, W, H);
}

export interface PickedPart { comp: string; label: string }

/**
 * The ship in 2.5D. Drag to turn it, scroll to zoom, hover to name a part, click to choose it.
 */
export function ShipViewport({ design, height = 380, selected, onSelect, countOf, children }: {
  design: ShipLike;
  height?: number;
  selected?: string | null;
  onSelect?: (comp: string | null) => void;
  countOf?: (comp: string) => number;
  children?: React.ReactNode;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const base = useRef<Base | null>(null);
  const drag = useRef<{ x: number; y: number; moved: number } | null>(null);
  const [width, setWidth] = useState(640);
  const [view, setView] = useState({ yaw: DEFAULT_VIEW.yaw, pitch: DEFAULT_VIEW.pitch, zoom: 1 });
  const [engines, setEngines] = useState(true);
  const [moving, setMoving] = useState(false);
  const [hover, setHover] = useState<(PickedPart & { x: number; y: number }) | null>(null);
  const key = shipKey(design);
  const hi = hover?.comp || selected || '';
  const hiRef = useRef(hi);
  hiRef.current = hi;

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(120, Math.floor(el.clientWidth))));
    ro.observe(el);
    setWidth(Math.max(120, Math.floor(el.clientWidth)));
    return () => ro.disconnect();
  }, []);

  const present = () => {
    const c = canvas.current, b = base.current;
    if (!c || !b) return;
    const g = c.getContext('2d')!;
    const comp = hiRef.current;
    if (b.rough) {
      // A quick frame at reduced size, stretched over the canvas while the ship is moving
      scratch ??= document.createElement('canvas');
      if (scratch.width !== b.frame.width || scratch.height !== b.frame.height) {
        scratch.width = b.frame.width;
        scratch.height = b.frame.height;
      }
      const sg = scratch.getContext('2d')!;
      sg.putImageData(b.image, 0, 0);
      if (engines) paintGlows(sg, b.frame);
      g.clearRect(0, 0, c.width, c.height);
      g.imageSmoothingEnabled = true;
      g.drawImage(scratch, 0, 0, c.width, c.height);
      return;
    }
    g.putImageData(comp ? highlighted(b, comp) : b.image, 0, 0);
    if (engines) paintGlows(g, b.frame);
  };

  // Redraw: a quick rough frame at once, the full-quality one as soon as things hold still
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const k = dpr();
    const W = Math.max(60, Math.round(width * k)), H = Math.max(60, Math.round(height * k));
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
    const opts = { yaw: view.yaw, pitch: view.pitch, zoom: view.zoom, enginesOn: engines };
    const rough = () => {
      const q = Math.min(1, 420 / width);
      const fw = Math.max(40, Math.round(width * q)), fh = Math.max(40, Math.round(height * q));
      const mesh = shipMesh(design, 'low');
      const frame = renderMesh(mesh, fw, fh, { ...opts, ss: 1 });
      base.current = { frame, mesh, image: new ImageData(frame.rgba as Uint8ClampedArray<ArrayBuffer>, fw, fh), rough: true };
      present();
    };
    const fine = () => {
      const mesh = shipMesh(design, 'full');
      const frame = renderMesh(mesh, W, H, { ...opts, ss: W * H > 700000 ? 1 : 2 });
      base.current = { frame, mesh, image: new ImageData(frame.rgba as Uint8ClampedArray<ArrayBuffer>, W, H), rough: false };
      present();
    };
    if (moving || !base.current || base.current.rough) rough();
    if (moving) return;
    const t = setTimeout(fine, base.current && !base.current.rough ? 0 : 90);
    return () => clearTimeout(t);
  }, [key, view, engines, width, height, moving]);

  useEffect(present, [hi]);

  const pick = (e: { clientX: number; clientY: number }): (PickedPart & { x: number; y: number }) | null => {
    const c = canvas.current, b = base.current;
    if (!c || !b) return null;
    const r = c.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const fx = Math.floor((x / r.width) * b.frame.width), fy = Math.floor((y / r.height) * b.frame.height);
    if (fx < 0 || fy < 0 || fx >= b.frame.width || fy >= b.frame.height) return null;
    const p = b.frame.part[fy * b.frame.width + fx];
    const info = p >= 0 ? b.mesh.parts[p] : undefined;
    return info ? { comp: info.comp, label: info.label, x, y } : null;
  };

  // Zoom with the wheel without scrolling the page
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setMoving(true);
      setView((v) => ({ ...v, zoom: Math.max(0.5, Math.min(4, v.zoom * Math.exp(-e.deltaY * 0.0012))) }));
      clearTimeout(settle);
      settle = setTimeout(() => setMoving(false), 160);
    };
    c.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      c.removeEventListener('wheel', onWheel);
      clearTimeout(settle);
    };
  }, []);

  return (
    <div ref={wrap} className="shipview" style={{ height }}>
      <canvas
        ref={canvas}
        className={moving ? 'dragging' : ''}
        style={{ width: '100%', height }}
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, y: e.clientY, moved: 0 };
          (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d) {
            const dx = e.clientX - d.x, dy = e.clientY - d.y;
            d.moved += Math.abs(dx) + Math.abs(dy);
            d.x = e.clientX;
            d.y = e.clientY;
            if (d.moved > 4) {
              if (!moving) setMoving(true);
              if (hover) setHover(null);
              setView((v) => ({ ...v, yaw: v.yaw + dx * 0.009, pitch: Math.max(-1.45, Math.min(1.45, v.pitch + dy * 0.009)) }));
            }
          } else {
            const p = pick(e);
            if ((p?.comp ?? '') !== (hover?.comp ?? '') || (p && hover && (Math.abs(p.x - hover.x) > 6 || Math.abs(p.y - hover.y) > 6))) setHover(p && p.comp ? p : null);
          }
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          if (d && d.moved <= 4) {
            const p = pick(e);
            onSelect?.(p && p.comp ? p.comp : null);
          }
          setMoving(false);
        }}
        onPointerLeave={() => { if (!drag.current) setHover(null); }}
        onDoubleClick={() => setView({ yaw: DEFAULT_VIEW.yaw, pitch: DEFAULT_VIEW.pitch, zoom: 1 })}
      />
      <div className="sv-tools">
        {PRESETS.map((p) => (
          <button key={p.id} className={Math.abs(view.yaw - p.yaw) < 0.01 && Math.abs(view.pitch - p.pitch) < 0.01 ? 'on' : ''} onClick={() => setView((v) => ({ ...v, yaw: p.yaw, pitch: p.pitch }))}>{p.label}</button>
        ))}
        <span className="sv-gap" />
        <button onClick={() => setView((v) => ({ ...v, zoom: Math.min(4, v.zoom * 1.25) }))} title="Zoom in">+</button>
        <button onClick={() => setView((v) => ({ ...v, zoom: Math.max(0.5, v.zoom / 1.25) }))} title="Zoom out">−</button>
        <span className="sv-gap" />
        <button className={engines ? 'on' : ''} onClick={() => setEngines(!engines)} title="Show the engines firing">Engines {engines ? 'on' : 'off'}</button>
      </div>
      <div className="sv-hint">Drag to turn · scroll to zoom · click a part to select it</div>
      {hover && !moving && (
        <div className="sv-tip" style={{ left: Math.min(hover.x + 14, width - 190), top: Math.max(4, hover.y - 34) }}>
          <span className="hl">{hover.label}</span>
          {countOf && countOf(hover.comp) > 1 && <span className="muted"> ×{countOf(hover.comp)}</span>}
        </div>
      )}
      {children}
    </div>
  );
}
