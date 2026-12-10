// The surface view of a world: a 2.5D globe you can turn, with every site and settlement
// on it, and the survey office that founds colonies at any point you pick.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useGame, run, toast } from '../client/client';
import { useNav } from './components';
import { BODY } from '../sim/content/bodies';
import { SITES, SITE } from '../sim/content/sites';
import { TECH } from '../sim/content/techs';
import { FACILITY } from '../sim/content/facilities';
import { terrainAt, biomeOf, biomesOf, featureNear, coordLabel, landable, suggestName, MIN_SITE_SEPARATION } from '../sim/content/terrain';
import { nationAt, CAPITAL, SPACEPORTS } from '../sim/content/worldmap';
import { foundingPlan, foundingPlanAt, roboticsAvailable, ROBOTIC_TECH, type FoundingPlan } from '../sim/systems/colonies';
import { popOf, STATUS_LABEL } from '../sim/systems/helpers';
import { warRole } from '../sim/systems/geopolitics';
import { fmtNum, fmtMoney, fmtPct } from '../sim/core/format';
import { STATUS_COLOR } from '../render/palette';
import { hex, makeCanvas, ctx2d, type RGB } from '../render/pixel';
import { globeTexture, refineTexture, renderGlobe, projectMarkers, pickGlobe, ringPath, featureLabels, drawRings, toView, type GlobeView, type GlobeMarker } from '../render/globe';
import type { GameState, SiteDef } from '../sim/types';

const PX = 2; // each globe pixel covers this many CSS pixels

/** Head counts read better without decimals. */
const people = (n: number) => (n < 100 ? String(Math.round(n)) : fmtNum(n));

interface Pick {
  lat: number;
  lon: number;
}

export function GlobeScreen({ body, focusSite, onBack }: { body: string; focusSite?: string | null; onBack: () => void }) {
  const s = useGame()!;
  const nav = useNav();
  const b = BODY[body];
  const [pick, setPick] = useState<Pick | null>(null);
  const [sel, setSel] = useState<string | null>(focusSite ?? null);
  const [fullLight, setFullLight] = useState(false);
  const [spin, setSpin] = useState(true);
  const [political, setPolitical] = useState(body === 'earth');
  const [hover, setHover] = useState<string>('');
  const [nation, setNation] = useState<string | null>(null);
  const centre = useRef<((lat: number, lon: number) => void) | null>(null);
  const canPlace = landable(body);

  const markers = useMemo(() => buildMarkers(s, body, sel, pick), [s, body, sel, pick]);

  useEffect(() => {
    setPick(null);
    setSel(focusSite ?? null);
    setNation(null);
    setPolitical(body === 'earth');
    const site = focusSite ? SITE[focusSite] : null;
    if (site && site.lat !== undefined && site.lon !== undefined) centre.current?.(site.lat, site.lon);
  }, [body, focusSite]);

  return (
    <div className="globe-screen">
      <div className="mapcanvas">
        <GlobeCanvas
          body={body}
          markers={markers}
          fullLight={fullLight}
          spin={spin && !pick}
          political={political ? s : null}
          registerCentre={(fn) => (centre.current = fn)}
          onHover={setHover}
          onPick={(p, markerId) => {
            if (markerId) {
              setSel(markerId);
              setPick(null);
              return;
            }
            if (body === 'earth') {
              setNation(p ? nationAt(p.lat, p.lon) : null);
              return;
            }
            setSel(null);
            setPick(canPlace ? p : null);
          }}
        />
        <div className="map-modes">
          <button className="on" onClick={onBack}>← Solar System</button>
          <button className={spin ? 'on' : ''} onClick={() => setSpin(!spin)}>Rotate</button>
          <button className={fullLight ? 'on' : ''} onClick={() => setFullLight(!fullLight)}>Full daylight</button>
          {body === 'earth' && <button className={political ? 'on' : ''} onClick={() => setPolitical(!political)}>Borders</button>}
        </div>
        <div className="map-zoom">
          <span className="tiny muted" style={{ alignSelf: 'center' }}>
            Drag to turn the globe · wheel to zoom{canPlace ? ' · click the surface to survey a colony site' : ''}
          </span>
        </div>
        {hover && <div className="globe-readout">{hover}</div>}
        <div className="map-legend">
          {biomesOf(body).slice(0, 9).map((bm) => (
            <div className="chip" key={bm.id}><i style={{ background: bm.ramp[1] }} />{bm.name}</div>
          ))}
        </div>
      </div>
      <aside className="side">
        <h3>{b.name}</h3>
        <div className="muted small" style={{ marginBottom: 8 }}>{b.description}</div>
        <div className="kv small">
          <span className="k">Surface gravity</span><span className="v">{b.surfaceG.toFixed(3)} g</span>
          <span className="k">Radius</span><span className="v">{fmtNum(b.radiusKm)} km</span>
          <span className="k">Atmosphere</span><span className="v">{b.atmosphere}</span>
        </div>
        <div className="hr" />
        {body === 'earth' ? (
          <EarthCard s={s} nation={nation} onOpen={(id) => nav.go('nations', id)} />
        ) : pick ? (
          <SurveyCard body={body} pick={pick} onDone={(id) => { setPick(null); if (id) nav.go('colonies', id); }} onCancel={() => setPick(null)} />
        ) : sel && SITE[sel] ? (
          <SiteCard siteId={sel} />
        ) : (
          <div className="small muted" style={{ marginBottom: 8 }}>
            {canPlace
              ? `Click anywhere on ${b.name} to survey that point. What the ground is made of decides what a colony there can mine. Sites must stand at least ${MIN_SITE_SEPARATION}° apart.`
              : `${b.name} has no solid ground to build on freely. Use the charted sites below.`}
          </div>
        )}
        <div className="hr" />
        <div className="muted tiny" style={{ marginBottom: 4 }}>SITES AND SETTLEMENTS</div>
        <SiteList s={s} body={body} selected={sel} onSelect={(site) => {
          setSel(site.id);
          setPick(null);
          if (site.lat !== undefined && site.lon !== undefined) centre.current?.(site.lat, site.lon);
        }} />
      </aside>
    </div>
  );
}

function buildMarkers(s: GameState, body: string, sel: string | null, pick: Pick | null): GlobeMarker[] {
  const out: GlobeMarker[] = [];
  const bySite: Record<string, (typeof s.settlements)[string]> = {};
  for (const st of Object.values(s.settlements)) bySite[st.siteId] = st;
  for (const site of SITES) {
    if (site.body !== body || site.lat === undefined || site.lon === undefined) continue;
    const st = bySite[site.id];
    if (st) out.push({ id: site.id, lat: site.lat, lon: site.lon, kind: st.automated ? 'robotic' : 'settlement', color: st.automated ? '#6ee7ff' : STATUS_COLOR[st.status] ?? '#ffffff', label: st.name, selected: sel === site.id });
    else if (!site.custom) out.push({ id: site.id, lat: site.lat, lon: site.lon, kind: 'site', color: '#ffb454', label: site.name.replace(/ \(.*\)$/, ''), selected: sel === site.id });
  }
  if (body === 'earth') {
    for (const id of Object.keys(CAPITAL)) {
      if (!s.nations[id]) continue;
      out.push({ id: `cap:${id}`, lat: CAPITAL[id].at[1], lon: CAPITAL[id].at[0], kind: 'capital', color: '#ffd84d', label: CAPITAL[id].name });
    }
    for (const sp of SPACEPORTS) {
      const closed = s.security.wars.some((w) => warRole(w, sp.nation)?.principal);
      out.push({ id: `port:${sp.name}`, lat: sp.at[1], lon: sp.at[0], kind: 'spaceport', color: closed ? '#ff5c5c' : '#e8f1ff' });
    }
  }
  if (pick) out.push({ id: 'pick', lat: pick.lat, lon: pick.lon, kind: 'pick', color: '#ffffff', ring: MIN_SITE_SEPARATION });
  return out;
}

// ---------------------------------------------------------------------------
// Canvas
// ---------------------------------------------------------------------------
function GlobeCanvas(props: {
  body: string;
  markers: GlobeMarker[];
  fullLight: boolean;
  spin: boolean;
  political: GameState | null;
  registerCentre: (fn: (lat: number, lon: number) => void) => void;
  onPick: (p: Pick | null, markerId?: string) => void;
  onHover: (text: string) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const live = useRef(props);
  live.current = props;
  const dirty = useRef(true);
  dirty.current = true;

  useEffect(() => {
    const canvas = canvasRef.current!;
    const g = canvas.getContext('2d')!;
    const el = wrap.current!;
    let w = 0, h = 0, dpr = 1;
    const view = { lat: 12, lon: props.body === 'earth' ? 10 : 0, zoom: 1, cloud: 0 };
    let target: { lat: number; lon: number } | null = null;
    let buf: HTMLCanvasElement | null = null;
    let img: ImageData | null = null;
    let lastSphere = 0, lastFrame = performance.now(), lastTouch = 0;
    let shown: ReturnType<typeof projectMarkers> = [];
    const stars: [number, number, number][] = [];
    for (let i = 0; i < 260; i++) stars.push([Math.random(), Math.random(), Math.random()]);
    const first = SITES.find((x) => x.body === props.body && x.lat !== undefined && !x.custom);
    if (first && props.body !== 'earth') {
      view.lat = Math.max(-50, Math.min(50, first.lat!));
      view.lon = first.lon!;
    }
    props.registerCentre((lat, lon) => {
      target = { lat: Math.max(-80, Math.min(80, lat)), lon };
      lastTouch = performance.now();
    });
    const resize = () => {
      dpr = window.devicePixelRatio || 1;
      w = el.clientWidth;
      h = el.clientHeight;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      dirty.current = true;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    const radius = () => Math.max(40, Math.min(w, h) * 0.4 * view.zoom);
    const centreXY = (): [number, number] => [w / 2, h / 2 + 6];
    const viewFor = (r: number): GlobeView => ({
      lat: view.lat, lon: view.lon, radius: r,
      sunAngle: 2.45, sunFront: live.current.fullLight ? 0.97 : 0.42, cloudShift: view.cloud,
    });
    let raf = 0;
    const tex = globeTexture(props.body);
    const nationRGB: Record<string, RGB> = {};
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (w < 10 || h < 10) return;
      const dt = Math.min(0.1, (now - lastFrame) / 1000);
      lastFrame = now;
      const p = live.current;
      let moved = false;
      if (target) {
        let dl = target.lon - view.lon;
        dl = ((((dl + 180) % 360) + 360) % 360) - 180;
        const dla = target.lat - view.lat;
        if (Math.abs(dl) < 0.2 && Math.abs(dla) < 0.2) target = null;
        else {
          view.lon += dl * Math.min(1, dt * 5);
          view.lat += dla * Math.min(1, dt * 5);
          moved = true;
        }
      } else if (p.spin && !drag && now - lastTouch > 2500) {
        view.lon += dt * 2.2;
        moved = true;
      }
      view.cloud += dt * 0.0035;
      const refined = refineTexture(tex, 5);
      const due = now - lastSphere > (moved || refined ? 45 : 140);
      if (!(dirty.current || (due && (moved || refined || true)))) return;
      if (!dirty.current && !due) return;
      dirty.current = false;
      lastSphere = now;
      const R = radius();
      const [cx, cy] = centreXY();
      const rInt = R / PX;
      const size = Math.ceil(rInt * 2 * 1.16) + 4;
      if (!buf || buf.width !== size) {
        buf = makeCanvas(size, size);
        img = ctx2d(buf).createImageData(size, size);
      }
      const pol = p.political;
      renderGlobe(img!, p.body, viewFor(rInt), pol ? {
        nationAt,
        nationColor: (id) => {
          const n = pol.nations[id];
          if (!n) return null;
          return (nationRGB[id + n.color] ??= hex(n.color));
        },
      } : {});
      ctx2d(buf).putImageData(img!, 0, 0);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = '#05080d';
      g.fillRect(0, 0, w, h);
      for (const [sx, sy, sv] of stars) {
        g.fillStyle = `rgba(200,215,240,${0.15 + sv * 0.5})`;
        const sz = sv > 0.92 ? 2 : 1;
        g.fillRect(Math.floor(sx * w), Math.floor(sy * h), sz, sz);
      }
      const v = viewFor(R);
      drawRings(g, p.body, v, cx, cy, false);
      g.imageSmoothingEnabled = false;
      g.drawImage(buf, Math.round(cx - (size * PX) / 2), Math.round(cy - (size * PX) / 2), size * PX, size * PX);
      drawRings(g, p.body, v, cx, cy, true);
      // Names of the great features
      g.font = '10px ui-monospace, "SF Mono", Menlo, Consolas, monospace';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      for (const f of featureLabels(p.body, v, cx, cy)) {
        g.fillStyle = `rgba(5,8,13,${0.55 * f.fade})`;
        g.fillText(f.name.toUpperCase(), f.x + 1, f.y + 1);
        g.fillStyle = `rgba(235,240,250,${0.62 * f.fade})`;
        g.fillText(f.name.toUpperCase(), f.x, f.y);
      }
      // Rings on the ground
      for (const m of p.markers) {
        if (!m.ring) continue;
        const pts = ringPath(v, cx, cy, m.lat, m.lon, m.ring);
        g.strokeStyle = 'rgba(255,255,255,0.75)';
        g.setLineDash([4, 3]);
        g.lineWidth = 1;
        g.beginPath();
        let pen = false;
        for (const q of pts) {
          if (!q.visible) {
            pen = false;
            continue;
          }
          if (pen) g.lineTo(q.x, q.y);
          else g.moveTo(q.x, q.y);
          pen = true;
        }
        g.stroke();
        g.setLineDash([]);
      }
      shown = projectMarkers(v, cx, cy, p.markers, 0.07);
      g.textAlign = 'left';
      g.font = '11px ui-monospace, "SF Mono", Menlo, Consolas, monospace';
      for (const m of shown) drawMarker(g, m);
    };
    raf = requestAnimationFrame(loop);

    // Interaction
    let drag: { x: number; y: number; moved: boolean } | null = null;
    const local = (e: { clientX: number; clientY: number }): [number, number] => {
      const rect = canvas.getBoundingClientRect();
      return [e.clientX - rect.left, e.clientY - rect.top];
    };
    const down = (e: PointerEvent) => {
      drag = { x: e.clientX, y: e.clientY, moved: false };
      canvas.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      const [mx, my] = local(e);
      if (drag) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
        if (drag.moved) {
          const k = 57.3 / radius();
          view.lon -= dx * k;
          view.lat = Math.max(-85, Math.min(85, view.lat + dy * k));
          drag.x = e.clientX;
          drag.y = e.clientY;
          target = null;
          lastTouch = performance.now();
          dirty.current = true;
          canvas.classList.add('dragging');
        }
        return;
      }
      const [cx, cy] = centreXY();
      const hit = pickGlobe(viewFor(radius()), cx, cy, mx, my);
      if (!hit) return live.current.onHover('');
      const b = live.current.body;
      const t = terrainAt(b, hit.lat, hit.lon);
      const place = b === 'earth' ? nationAt(hit.lat, hit.lon)?.toUpperCase() : featureNear(b, hit.lat, hit.lon);
      live.current.onHover(`${coordLabel(hit.lat, hit.lon)} · ${place ? place + ' · ' : ''}${biomeOf(b, t.biome).name}`);
    };
    const up = (e: PointerEvent) => {
      canvas.classList.remove('dragging');
      const wasDrag = drag?.moved;
      drag = null;
      lastTouch = performance.now();
      if (wasDrag) return;
      const [mx, my] = local(e);
      let best: string | undefined, bd = 14;
      for (const m of shown) {
        if (m.kind === 'pick' || m.kind === 'capital' || m.kind === 'spaceport') continue;
        const d = Math.min(Math.hypot(m.x - mx, m.y - my), Math.hypot(m.gx - mx, m.gy - my));
        if (d < bd) {
          bd = d;
          best = m.id;
        }
      }
      if (best) return live.current.onPick(null, best);
      const [cx, cy] = centreXY();
      const hit = pickGlobe(viewFor(radius()), cx, cy, mx, my);
      live.current.onPick(hit ? { lat: Math.round(hit.lat * 10) / 10, lon: Math.round(hit.lon * 10) / 10 } : null);
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      view.zoom = Math.max(0.55, Math.min(2.6, view.zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
      lastTouch = performance.now();
      dirty.current = true;
    };
    const leave = () => live.current.onHover('');
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointerleave', leave);
    canvas.addEventListener('wheel', wheel, { passive: false });
    // Lets tests and tools inspect the view
    (canvas as any).__globe = { view, toView: (lat: number, lon: number) => {
      const [cx, cy] = centreXY();
      const [x, y, z] = toView(viewFor(radius()), lat, lon);
      return { x: cx + x * radius(), y: cy - y * radius(), visible: z > 0 };
    }, centre: (lat: number, lon: number) => { view.lat = lat; view.lon = lon; target = null; lastTouch = performance.now() + 1e9; dirty.current = true; } };
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('wheel', wheel);
    };
  }, [props.body]);

  return (
    <div ref={wrap} style={{ position: 'absolute', inset: 0 }}>
      <canvas ref={canvasRef} className="globe-canvas" />
    </div>
  );
}

function drawMarker(g: CanvasRenderingContext2D, m: ReturnType<typeof projectMarkers>[number]): void {
  const { x, y, gx, gy } = m;
  if (m.kind === 'capital') {
    g.fillStyle = '#05080d';
    g.fillRect(gx - 3, gy - 3, 6, 6);
    g.fillStyle = m.color;
    g.fillRect(gx - 2, gy - 2, 4, 4);
    return;
  }
  if (m.kind === 'spaceport') {
    g.beginPath();
    g.moveTo(gx, gy - 5);
    g.lineTo(gx + 4, gy + 3);
    g.lineTo(gx - 4, gy + 3);
    g.closePath();
    g.fillStyle = m.color;
    g.fill();
    g.strokeStyle = '#05080d';
    g.lineWidth = 1;
    g.stroke();
    return;
  }
  // The pole that lifts the marker off the ground
  g.strokeStyle = 'rgba(5,8,13,0.9)';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(gx, gy);
  g.lineTo(x, y);
  g.stroke();
  g.strokeStyle = m.color;
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(gx, gy);
  g.lineTo(x, y);
  g.stroke();
  g.fillStyle = 'rgba(5,8,13,0.8)';
  g.beginPath();
  g.ellipse(gx, gy, 3.5, 1.8, 0, 0, Math.PI * 2);
  g.fill();
  const r = m.selected ? 6 : 5;
  if (m.kind === 'pick') {
    g.strokeStyle = '#ffffff';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(x - 8, y);
    g.lineTo(x + 8, y);
    g.moveTo(x, y - 8);
    g.lineTo(x, y + 8);
    g.stroke();
    g.beginPath();
    g.arc(x, y, 4.5, 0, Math.PI * 2);
    g.stroke();
    return;
  }
  g.fillStyle = '#05080d';
  g.strokeStyle = m.color;
  g.lineWidth = 2;
  g.beginPath();
  if (m.kind === 'site') g.arc(x, y, r - 1, 0, Math.PI * 2);
  else if (m.kind === 'robotic') {
    g.moveTo(x, y - r - 1);
    g.lineTo(x + r + 1, y);
    g.lineTo(x, y + r + 1);
    g.lineTo(x - r - 1, y);
    g.closePath();
  } else g.rect(x - r, y - r, r * 2, r * 2);
  g.fill();
  g.stroke();
  if (m.kind !== 'site') {
    g.fillStyle = m.color;
    g.fillRect(x - 2, y - 2, 4, 4);
  }
  if (m.selected) {
    g.strokeStyle = '#ffffff';
    g.lineWidth = 1;
    g.strokeRect(x - r - 4, y - r - 4, (r + 4) * 2, (r + 4) * 2);
  }
  if (m.label) {
    const tw = g.measureText(m.label).width;
    g.fillStyle = 'rgba(5,8,13,0.78)';
    g.fillRect(x + r + 4, y - 7, tw + 6, 14);
    g.fillStyle = m.kind === 'site' ? '#ffd9a1' : '#ffffff';
    g.textBaseline = 'middle';
    g.fillText(m.label, x + r + 7, y + 0.5);
  }
}

// ---------------------------------------------------------------------------
// Side panel cards
// ---------------------------------------------------------------------------
function PlanLines({ plan }: { plan: FoundingPlan }) {
  return (
    <div className="tiny" style={{ lineHeight: 1.5 }}>
      <div><span className="muted">Cost</span> {fmtMoney(plan.cost + plan.transport)} <span className="muted">· {fmtNum(plan.mass)} t delivered by {plan.reachableBy}</span></div>
      <div><span className="muted">{plan.automated ? 'No crew.' : `Crew ${plan.crew}.`} Lands with</span> {plan.facilities.map((f) => `${f.count > 1 ? f.count + ' × ' : ''}${FACILITY[f.type]?.name ?? f.type}`).join(', ')}</div>
    </div>
  );
}

function SiteFacts({ site }: { site: Pick & Partial<SiteDef> }) {
  return (
    <>
      <div className="tiny muted">
        g {(site.gravity ?? 0).toFixed(3)} · radiation {fmtNum(site.radiation ?? 0)} mSv/yr · light {fmtPct(site.illumination ?? 0, 0)}
      </div>
      {(site.deposits?.length ?? 0) > 0 && (
        <div className="tiny" style={{ marginTop: 3 }}>{site.deposits!.map((d) => <span key={d.name} className="tag c-industry">{d.name}</span>)}</div>
      )}
      {(site.features?.length ?? 0) > 0 && (
        <div className="tiny" style={{ marginTop: 3 }}>{site.features!.map((f) => <span key={f} className="tag">{featureName(f)}</span>)}</div>
      )}
    </>
  );
}

const FEATURE_NAMES: Record<string, string> = {
  radioQuiet: 'radio-quiet', lavaTubes: 'lava tubes', equatorial: 'equatorial', machinesOnly: 'machines only', iceShell: 'ice shell', biosignatureCandidate: 'possible life',
  permanentShadow: 'permanent shadow', peakOfLight: 'near-constant sunlight', thickAir: 'thick air', ocean: 'buried ocean', geysers: 'geysers', volcanic: 'volcanic', dustStorms: 'dust storms',
};
const featureName = (f: string) => FEATURE_NAMES[f] ?? f.replace(/([A-Z])/g, ' $1').toLowerCase();

function FoundButtons({ crewed, robotic, name, setName, placeholder, onFound }: { crewed: FoundingPlan; robotic: FoundingPlan; name: string; setName: (v: string) => void; placeholder: string; onFound: (automated: boolean) => void }) {
  const s = useGame()!;
  const robots = roboticsAvailable(s, 'une');
  return (
    <div style={{ marginTop: 8 }}>
      <input type="text" placeholder={placeholder} value={name} onChange={(e) => setName(e.target.value)} style={{ width: '100%', marginBottom: 8 }} maxLength={40} />
      <div className="plan-box">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="hl small">Crewed settlement</span>
          <button className="btn small primary" disabled={!crewed.ok} onClick={() => onFound(false)}>Found</button>
        </div>
        {crewed.ok ? <PlanLines plan={crewed} /> : <div className="tiny warn">{crewed.error}</div>}
      </div>
      <div className="plan-box">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="hl small" style={{ color: '#6ee7ff' }}>Robotic outpost</span>
          <button className="btn small primary" disabled={!robotic.ok} onClick={() => onFound(true)}>Found</button>
        </div>
        {robotic.ok ? (
          <>
            <PlanLines plan={robotic} />
            <div className="tiny muted" style={{ marginTop: 3 }}>Machines do all the work. Nobody lives there, so it needs no air, food or housing, only spare parts.</div>
          </>
        ) : (
          <div className="tiny warn">{robots ? robotic.error : `Needs ${TECH[ROBOTIC_TECH]?.name ?? 'Industrial AI'} (research).`}</div>
        )}
      </div>
    </div>
  );
}

function SurveyCard({ body, pick, onDone, onCancel }: { body: string; pick: Pick; onDone: (id?: string) => void; onCancel: () => void }) {
  const s = useGame()!;
  const [name, setName] = useState('');
  const key = `${body}:${pick.lat}:${pick.lon}:${Math.floor(s.day / 30)}:${Object.keys(s.settlements).length}:${Object.keys(s.designs).length}`;
  const plans = useMemo(() => ({
    crewed: foundingPlanAt(s, body, pick.lat, pick.lon, 'une', false),
    robotic: foundingPlanAt(s, body, pick.lat, pick.lon, 'une', true),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [key]);
  const site = plans.crewed.site ?? plans.robotic.site;
  useEffect(() => setName(''), [pick.lat, pick.lon]);
  if (!site) return <div className="small warn">This point cannot be surveyed.</div>;
  const found = async (automated: boolean) => {
    const r = await run({ type: 'foundSettlementAt', body, lat: pick.lat, lon: pick.lon, name: name.trim() || undefined, automated });
    if (r.ok) {
      toast(automated ? `Robotic outpost activated at ${site.name}` : `Settlement founded at ${site.name}`, 'ok');
      onDone(r.id);
    }
  };
  return (
    <div className="survey">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="muted tiny">SURVEY</span>
        <button className="btn small ghost" onClick={onCancel}>Clear</button>
      </div>
      <div className="hl">{site.name}</div>
      <div className="muted small" style={{ margin: '4px 0' }}>{site.description}</div>
      <SiteFacts site={{ ...site, lat: pick.lat, lon: pick.lon }} />
      <FoundButtons crewed={plans.crewed} robotic={plans.robotic} name={name} setName={setName} placeholder={suggestName(body, pick.lat, pick.lon)} onFound={found} />
    </div>
  );
}

function SiteCard({ siteId }: { siteId: string }) {
  const s = useGame()!;
  const nav = useNav();
  const site = SITE[siteId];
  const st = Object.values(s.settlements).find((x) => x.siteId === siteId);
  const [name, setName] = useState('');
  const key = `${siteId}:${Math.floor(s.day / 30)}:${Object.keys(s.settlements).length}:${Object.keys(s.designs).length}`;
  const plans = useMemo(() => (st ? null : { crewed: foundingPlan(s, siteId, 'une', false), robotic: foundingPlan(s, siteId, 'une', true) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, !!st]);
  const found = async (automated: boolean) => {
    const r = await run({ type: 'foundSettlement', siteId, name: name.trim() || undefined, automated });
    if (r.ok) {
      toast(automated ? `Robotic outpost activated at ${site.name}` : `Settlement founded at ${site.name}`, 'ok');
      if (r.id) nav.go('colonies', r.id);
    }
  };
  return (
    <div className="survey">
      <div className="muted tiny">{site.custom ? 'SURVEYED SITE' : 'CHARTED SITE'}{site.lat !== undefined && site.lon !== undefined ? ` · ${coordLabel(site.lat, site.lon)}` : ''}</div>
      <div className="hl">{st ? st.name : site.name}</div>
      {st && <div className="small muted">{site.name}</div>}
      <div className="muted small" style={{ margin: '4px 0' }}>{site.description}</div>
      <SiteFacts site={{ ...site, lat: site.lat ?? 0, lon: site.lon ?? 0 }} />
      {st ? (
        <div style={{ marginTop: 8 }}>
          <div className="row" style={{ gap: 6, marginBottom: 6 }}>
            {st.automated ? <span className="tag" style={{ borderColor: '#6ee7ff', color: '#6ee7ff' }}>Robotic outpost</span> : <span className="tag" style={{ borderColor: STATUS_COLOR[st.status], color: STATUS_COLOR[st.status] }}>{STATUS_LABEL[st.status]}</span>}
            <span className="small">{st.automated ? 'No crew' : `${people(popOf(st))} people`}</span>
          </div>
          <button className="btn primary" onClick={() => nav.go('colonies', st.id)}>Open colony</button>
        </div>
      ) : plans && (
        <FoundButtons crewed={plans.crewed} robotic={plans.robotic} name={name} setName={setName} placeholder="Name (optional)" onFound={found} />
      )}
    </div>
  );
}

function SiteList({ s, body, selected, onSelect }: { s: GameState; body: string; selected: string | null; onSelect: (site: SiteDef) => void }) {
  const sites = SITES.filter((x) => x.body === body);
  const bySite: Record<string, (typeof s.settlements)[string]> = {};
  for (const st of Object.values(s.settlements)) bySite[st.siteId] = st;
  if (!sites.length) return <div className="small muted">No sites are charted here.</div>;
  return (
    <table className="t">
      <tbody>
        {sites.map((site) => {
          const st = bySite[site.id];
          return (
            <tr key={site.id} className={`click ${selected === site.id ? 'sel' : ''}`} onClick={() => onSelect(site)}>
              <td>
                {st ? (
                  <span className="tag" style={st.automated ? { borderColor: '#6ee7ff', color: '#6ee7ff' } : { borderColor: STATUS_COLOR[st.status], color: STATUS_COLOR[st.status] }}>{st.automated ? 'robo' : st.status.slice(0, 4)}</span>
                ) : (
                  <span className="tag" style={{ borderColor: '#ffb454', color: '#ffb454' }}>{site.kind === 'orbital' ? 'orbit' : 'open'}</span>
                )}
                {st ? st.name : site.name}
              </td>
              <td className="n">{st ? (st.automated ? '—' : people(popOf(st))) : ''}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function EarthCard({ s, nation, onOpen }: { s: GameState; nation: string | null; onOpen: (id: string) => void }) {
  const n = nation ? s.nations[nation] : null;
  if (!n) return <div className="small muted" style={{ marginBottom: 8 }}>Click a country to see its government. The world map on the Member States screen shows wars, disputes and alliances.</div>;
  const wars = s.security.wars.filter((w) => warRole(w, n.id));
  return (
    <div className="survey">
      <div className="row"><i style={{ display: 'inline-block', width: 10, height: 10, background: n.color, marginRight: 6 }} /><span className="hl">{n.name}</span></div>
      <div className="kv small" style={{ marginTop: 6 }}>
        <span className="k">Population</span><span className="v">{fmtNum(n.population)}</span>
        <span className="k">GDP</span><span className="v">{fmtMoney(n.gdp)}</span>
        <span className="k">UNE support</span><span className="v">{fmtPct(n.uneSupport, 0)}</span>
        <span className="k">Stability</span><span className="v">{fmtPct(n.stability, 0)}</span>
      </div>
      {wars.length > 0 && <div className="small warn" style={{ marginTop: 6 }}>At war: {wars.map((w) => w.name).join(', ')}</div>}
      <button className="btn primary" style={{ marginTop: 8 }} onClick={() => onOpen(n.id)}>Open in Member States</button>
    </div>
  );
}
