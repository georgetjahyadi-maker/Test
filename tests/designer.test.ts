import { describe, it, expect } from 'vitest';
import { COMPONENTS, COMPONENT, STRUCTURES } from '../src/sim/content/components';
import { DESIGN_TEMPLATES, DESIGNER_EXAMPLES } from '../src/sim/content/templates';
import { TECH } from '../src/sim/content/techs';
import { computeDesignStats, planRoute } from '../src/sim/physics/engineering';
import { applyFix, autoFix, diagnoseDesign, diagnoseMission, systemStatus, type DesignDraft } from '../src/sim/physics/designAdvisor';
import { buildShipMesh } from '../src/render/shipModel';
import { MeshBuilder, material, renderMesh } from '../src/render/ship3d';
import { SHIP_STYLE } from '../src/render/ships';
import { createGame } from '../src/sim/systems/init';
import { applyCommand } from '../src/sim/commands';

const allKnown = () => true;
const fresh = createGame('advisor');
const START_TECH = new Set(Object.keys(fresh.tech).filter((id) => fresh.tech[id].known));
const ctx = { aerocaptureTech: true, refuelAt: (n: string) => n === 'leo', beamNetworkW: 0, reliabilityBonus: 0 };

describe('components', () => {
  it('every component has a real technology, a positive mass and a cost', () => {
    const ids = new Set<string>();
    for (const c of COMPONENTS) {
      expect(ids.has(c.id), c.id).toBe(false);
      ids.add(c.id);
      if (c.tech) expect(TECH[c.tech], `${c.id} → ${c.tech}`).toBeTruthy();
      expect(c.mass, c.id).toBeGreaterThan(0);
      expect(c.cost, c.id).toBeGreaterThan(0);
      expect(c.reliability, c.id).toBeGreaterThan(0.9);
      expect(c.reliability, c.id).toBeLessThanOrEqual(1);
    }
    expect(COMPONENTS.length).toBeGreaterThanOrEqual(70);
  });

  it('landing gear, gardens and redundancy change the numbers they claim to', () => {
    const base: DesignDraft = { structure: 'aluminium', components: { eng_methalox: 2, tank_large: 1, hab_module: 1, cargo_bay: 1, nav_auto: 1, comm_dish: 1, dock_port: 1, pwr_solar: 2, rad_panel: 1 } };
    const st = computeDesignStats(base, allKnown);
    expect(st.errors).toEqual([]);
    const withLegs = computeDesignStats({ ...base, components: { ...base.components, dock_legs: 1 } }, allKnown);
    expect(withLegs.landingGear).toBe(true);
    expect(st.landingGear).toBe(false);
    const garden = computeDesignStats({ ...base, components: { ...base.components, hab_garden: 1, pwr_solar: 4 } }, allKnown);
    expect(garden.endurance).toBeGreaterThan(st.endurance);
    const rcs = computeDesignStats({ ...base, components: { ...base.components, nav_rcs: 1 } }, allKnown);
    // The part itself can fail, but the failure rate it removes is larger
    expect(1 - rcs.reliability).toBeLessThan((1 - st.reliability) * 0.95);
  });
});

describe('ship models', () => {
  it('every component appears as a pickable part on the model', () => {
    for (const c of COMPONENTS) {
      const base: Record<string, number> = { nav_auto: 1, comm_radio: 1, dock_port: 1 };
      const isSail = (c.isp ?? 0) >= 1e6;
      if (c.category !== 'propulsion') base.eng_methalox = 1;
      if (!isSail) base.tank_small = 1;
      const mesh = buildShipMesh({ structure: 'aluminium', components: { ...base, [c.id]: (base[c.id] ?? 0) + 2 } });
      const part = mesh.parts.findIndex((p) => p.comp === c.id);
      expect(part, c.id).toBeGreaterThan(0);
      let owned = 0;
      for (let t = 0; t < mesh.triPart.length; t++) if (mesh.triPart[t] === part) owned++;
      expect(owned, `${c.id} has no geometry of its own`).toBeGreaterThan(3);
      for (let i = 0; i < mesh.pos.length; i++) if (!Number.isFinite(mesh.pos[i])) throw new Error(`${c.id}: non-finite vertex`);
    }
  });

  it('builds and renders every template in both layouts and levels of detail', () => {
    for (const t of DESIGN_TEMPLATES) {
      for (const layout of ['inline', 'radial'] as const) {
        for (const lod of ['full', 'low'] as const) {
          const mesh = buildShipMesh({ structure: t.structure, components: t.components, layout }, lod);
          expect(mesh.tri.length, t.id).toBeGreaterThan(20);
        }
      }
      const frame = renderMesh(buildShipMesh({ structure: t.structure, components: t.components }), 96, 48, { ...SHIP_STYLE, yaw: -0.6, pitch: 0.3 });
      let covered = 0;
      for (let i = 0; i < frame.part.length; i++) if (frame.part[i] >= 0) covered++;
      expect(covered, t.id).toBeGreaterThan(40);
    }
  });

  it('the same design always produces the same picture', () => {
    const d = { structure: 'steel', components: { eng_methalox: 3, tank_large: 2, cargo_container: 4, hab_module: 1, nav_auto: 1, comm_dish: 1, dock_port: 1, pwr_solar: 2, rad_panel: 1 } };
    const a = renderMesh(buildShipMesh(d), 120, 64, { ...SHIP_STYLE, yaw: -0.6, pitch: 0.3 });
    const b = renderMesh(buildShipMesh(d), 120, 64, { ...SHIP_STYLE, yaw: -0.6, pitch: 0.3 });
    expect(Array.from(a.rgba)).toEqual(Array.from(b.rgba));
  });

  it('draws ships as flat facets with hard pixel edges', () => {
    const b = new MeshBuilder();
    b.cyl(0, 4, 1, 1, b.addMat(material('#c0c8d0', { spec: 0 })), { segs: 8 });
    const mesh = b.build();
    const tones = (flat: boolean): number => {
      const f = renderMesh(mesh, 96, 64, { ...SHIP_STYLE, flat, yaw: 0.3, pitch: 0.4 });
      const seen = new Set<number>();
      for (let i = 0; i < f.part.length; i++) {
        // No half-covered pixels: a pixel is the ship or it is empty
        expect(f.rgba[i * 4 + 3]).toBe(f.part[i] < 0 ? 0 : 255);
        if (f.part[i] >= 0) seen.add((f.rgba[i * 4] << 16) | (f.rgba[i * 4 + 1] << 8) | f.rgba[i * 4 + 2]);
      }
      return seen.size;
    };
    const faceted = tones(true), rounded = tones(false);
    expect(faceted).toBeGreaterThan(2);
    expect(faceted).toBeLessThan(rounded / 3);
  });

  it('keeps the model low-poly', () => {
    for (const t of DESIGN_TEMPLATES) {
      const low = buildShipMesh({ structure: t.structure, components: t.components });
      const full = buildShipMesh({ structure: t.structure, components: t.components }, 'full');
      expect(low.tri.length, t.id).toBeLessThan(full.tri.length * 0.75);
    }
  });
});

describe('design advisor', () => {
  const known = (t: string) => START_TECH.has(t);

  it('has nothing serious to say about the published designs', () => {
    for (const t of DESIGN_TEMPLATES) {
      const issues = diagnoseDesign({ structure: t.structure, components: t.components }, allKnown);
      expect(issues.filter((i) => i.severity === 'error').map((i) => i.title), t.name).toEqual([]);
    }
  });

  it('every fix it offers removes the problem it was offered for', () => {
    const broken: DesignDraft[] = [
      { structure: 'aluminium', components: {} },
      { structure: 'aluminium', components: { cargo_bay: 2 } },
      { structure: 'aluminium', components: { eng_methalox: 1 } },
      { structure: 'aluminium', components: { eng_hall: 4, tank_argon: 1, cargo_bay: 1 } },
      { structure: 'steel', components: { eng_methalox: 1, eng_hall: 2, tank_small: 1, tank_argon: 1, nav_auto: 1, comm_radio: 1, dock_port: 1 } },
      { structure: 'aluminium', components: { eng_ntr: 2, tank_hydrogen: 2, pwr_fission: 2, cargo_large: 1, nav_basic: 1 } },
      { structure: 'aluminium', components: { eng_msail: 1, eng_methalox: 1, tank_small: 1, nav_auto: 1, comm_radio: 1, dock_port: 1 } },
      { structure: 'aluminium', components: { eng_methalox: 1, tank_small: 1, tank_hydrogen: 2, cargo_bay: 1, nav_auto: 1, comm_radio: 1, dock_port: 1, pwr_solar: 1, aeroshell: 1, cargo_large: 3 } },
    ];
    let checked = 0;
    for (const d of broken) {
      for (const issue of diagnoseDesign(d, allKnown)) {
        if (issue.severity === 'tip') continue;
        expect(issue.why.length, issue.id).toBeGreaterThan(20);
        for (const f of issue.fixes) {
          expect(f.label.length).toBeGreaterThan(3);
          const after = diagnoseDesign(applyFix(d, f), allKnown);
          expect(after.some((x) => x.id === issue.id), `${issue.id} survives "${f.label}"`).toBe(false);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(25);
  });

  it('a fix never leaves the ship short of power or cooling that it had before', () => {
    const d: DesignDraft = { structure: 'aluminium', components: { eng_methalox: 1, tank_small: 1, cargo_bay: 1, comm_radio: 1, dock_port: 1 } };
    const nav = diagnoseDesign(d, allKnown).find((i) => i.id === 'no-nav' || i.id === 'no-auto')!;
    expect(nav).toBeTruthy();
    for (const f of nav.fixes) {
      const st = computeDesignStats(applyFix(d, f), allKnown);
      expect(st.errors, f.label).toEqual([]);
    }
  });

  it('fix-all turns anything into a flightworthy ship, with starting technology only', () => {
    const starts: DesignDraft[] = [
      { structure: 'aluminium', components: {} },
      { structure: 'aluminium', components: { cargo_large: 2 } },
      { structure: 'steel', components: { hab_module: 2 } },
      { structure: 'aluminium', components: { eng_hall: 6 } },
      { structure: 'aluminium', components: { eng_methalox: 1, eng_hall: 1, eng_msail: 1 } },
      { structure: 'aluminium', components: { wpn_laser: 2, sensor_radar: 1 } },
    ];
    for (const d of starts) {
      const { draft, applied } = autoFix(d, known);
      const st = computeDesignStats(draft, known);
      expect(st.errors, JSON.stringify(d.components)).toEqual([]);
      expect(applied.length).toBeGreaterThan(0);
      // Nothing the player cannot build was added
      for (const id in draft.components) if (!(id in d.components)) expect(!COMPONENT[id].tech || known(COMPONENT[id].tech!), id).toBe(true);
    }
  });

  it('the example builds are flightworthy at the start of the game and can fly a useful trip', () => {
    const legs: [string, string][] = [['leo', 'llo'], ['llo', 'luna_shackleton'], ['leo', 'geo'], ['leo', 'lmo']];
    for (const t of DESIGNER_EXAMPLES) {
      const st = computeDesignStats({ structure: t.structure, components: t.components }, known);
      expect(st.errors, `${t.name}: ${st.errors.join('; ')}`).toEqual([]);
      expect(st.techMissing, t.name).toEqual([]);
      expect(diagnoseDesign({ structure: t.structure, components: t.components }, known).filter((i) => i.severity !== 'tip').map((i) => i.title), t.name).toEqual([]);
      // Patrol and survey ships carry instruments, not freight, so they fly no cargo route
      if (st.payload <= 0 && st.crew <= 0) continue;
      const ok = legs.some(([a, b]) => planRoute(st, a, b, { ...ctx, refuelAt: (n) => n === a }).feasible);
      expect(ok, `${t.name} cannot fly any reference trip`).toBe(true);
    }
    const lander = DESIGNER_EXAMPLES.find((t) => t.id === 'ex_lander')!;
    const ls = computeDesignStats({ structure: lander.structure, components: lander.components }, known);
    expect(planRoute(ls, 'llo', 'luna_shackleton', { ...ctx, refuelAt: (n) => n === 'llo' }).feasible).toBe(true);
  });

  it('offers a buildable replacement for parts that need unknown technology', () => {
    const d: DesignDraft = { structure: 'aluminium', components: { eng_fusion: 1, tank_hydrogen: 2, cargo_bay: 1, nav_auto: 1, comm_radio: 1, dock_port: 1, pwr_fusion: 1, rad_droplet: 2 } };
    const issues = diagnoseDesign(d, known).filter((i) => i.system === 'tech');
    expect(issues.length).toBeGreaterThanOrEqual(2);
    let cur = d;
    for (let i = 0; i < 12; i++) {
      const next = diagnoseDesign(cur, known).find((x) => x.system === 'tech' && x.fixes.length);
      if (!next) break;
      cur = applyFix(cur, next.fixes[0]);
    }
    expect(computeDesignStats(cur, known).techMissing).toEqual([]);
  });

  it('explains why a ship cannot fly a route and each fix makes that problem go away', () => {
    const d: DesignDraft = { structure: 'steel', components: { eng_methalox: 1, tank_small: 1, cargo_large: 1, nav_auto: 1, comm_radio: 1, dock_port: 1, pwr_solar: 1 } };
    const cases: [string, string][] = [['leo', 'llo'], ['llo', 'luna_shackleton'], ['leo', 'lmo']];
    let fixesTried = 0;
    for (const [a, b] of cases) {
      const plan = (st: ReturnType<typeof computeDesignStats>) => planRoute(st, a, b, ctx);
      const issues = diagnoseMission(d, allKnown, plan);
      expect(issues.length, `${a}→${b}`).toBeGreaterThan(0);
      for (const issue of issues) {
        for (const f of issue.fixes) {
          const d2 = applyFix(d, f);
          const st2 = computeDesignStats(d2, allKnown);
          expect(st2.errors, f.label).toEqual([]);
          const again = diagnoseMission(d2, allKnown, plan);
          expect(again.some((x) => x.id === issue.id), `${a}→${b} ${issue.id} survives "${f.label}"`).toBe(false);
          fixesTried++;
        }
      }
    }
    expect(fixesTried).toBeGreaterThan(4);
  });

  it('reports the state of each basic system', () => {
    const st = computeDesignStats({ structure: 'aluminium', components: { eng_methalox: 1 } }, allKnown);
    const sys = systemStatus(st);
    expect(sys.find((x) => x.id === 'propulsion')!.ok).toBe(true);
    expect(sys.find((x) => x.id === 'propellant')!.ok).toBe(false);
    expect(sys.find((x) => x.id === 'docking')!.ok).toBe(false);
  });

  it('knows every hull material', () => {
    for (const s of STRUCTURES) expect(diagnoseDesign({ structure: s.id, components: { eng_methalox: 1 } }, allKnown).length).toBeGreaterThan(0);
  });
});

describe('registering a design', () => {
  it('keeps a valid paint scheme and layout, and drops a malformed one', () => {
    const s = createGame('paint');
    const comps = { eng_methalox: 1, tank_small: 2, cargo_bay: 1, nav_auto: 1, comm_radio: 1, dock_port: 1, pwr_solar: 1 };
    const a = applyCommand(s, { type: 'createDesign', name: 'Painted', structure: 'aluminium', components: comps, livery: { primary: '#2F5F9E', accent: '#ffd84d', pattern: 'chevron' }, layout: 'radial' });
    expect(a.ok).toBe(true);
    const da = s.designs[(a as { id: string }).id];
    expect(da.livery).toEqual({ primary: '#2f5f9e', accent: '#ffd84d', pattern: 'chevron' });
    expect(da.layout).toBe('radial');
    const b = applyCommand(s, { type: 'createDesign', name: 'Bad paint', structure: 'aluminium', components: comps, livery: { primary: 'red; drop', accent: '#fff', pattern: 'plaid' as never }, layout: 'spiral' as never });
    const db = s.designs[(b as { id: string }).id];
    expect(db.livery).toBeUndefined();
    expect(db.layout).toBeUndefined();
  });
});
