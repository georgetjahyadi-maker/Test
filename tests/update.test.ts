import { describe, it, expect } from 'vitest';
import { createGame, advanceDays, applyCommand, serialize, deserialize, type GameState } from '../src/sim/index';
import { SITE, SITES } from '../src/sim/content/sites';
import { BODY } from '../src/sim/content/bodies';
import { terrainAt, surveySite, landable, arcBetween, MIN_SITE_SEPARATION } from '../src/sim/content/terrain';
import { worldGrid, nationAt, nationCells, CAPITAL, NATION_ORDER, WORLD_W, WORLD_H } from '../src/sim/content/worldmap';
import { foundingPlan, foundingPlanAt, crewPlan, ROBOTIC_TECH } from '../src/sim/systems/colonies';
import { popOf } from '../src/sim/systems/helpers';
import { shortestPath } from '../src/sim/physics/deltav';
import { GOVERNMENT, governmentOf, openDispute, startWar, warRole, warImpact, diplomacyInfo, hasPact, isSanctioned, sideA, sideB } from '../src/sim/systems/geopolitics';

/** A campaign with money to spend and nothing delegated, so the test alone gives the orders. */
function richGame(seed: string): GameState {
  const s = createGame(seed);
  s.une.treasury = 5e11;
  s.une.politicalCapital = 500;
  return s;
}

const learn = (s: GameState, tech: string) => {
  s.tech[tech] = { ...(s.tech[tech] ?? { progress: 1 }), known: true, knownDay: s.day };
};

describe('worlds', () => {
  it('gives every charted surface site a place on its globe', () => {
    for (const site of SITES) {
      if (site.custom || site.kind !== 'surface') continue;
      expect(site.lat, site.id).toBeTypeOf('number');
      expect(site.lon, site.id).toBeTypeOf('number');
      expect(Math.abs(site.lat!)).toBeLessThanOrEqual(90);
      expect(BODY[site.body], site.id).toBeTruthy();
    }
  });

  it('describes the same ground the same way every time', () => {
    for (const body of ['moon', 'mars', 'earth', 'titan', 'europa', 'mercury']) {
      const a = terrainAt(body, 12.5, -48.25), b = terrainAt(body, 12.5, -48.25);
      expect(a).toEqual(b);
      expect(a.shade).toBeGreaterThanOrEqual(0);
      expect(a.shade).toBeLessThanOrEqual(1);
    }
  });

  it('surveys a usable site anywhere on a solid world, and nowhere on a gas giant', () => {
    expect(landable('jupiter')).toBe(false);
    expect(landable('sun')).toBe(false);
    expect(surveySite('jupiter', 0, 0)).toBeNull();
    for (const [lat, lon] of [[0, 0], [70, 120], [-45, -160], [-88, 10]]) {
      const site = surveySite('mars', lat, lon)!;
      expect(site, `${lat},${lon}`).toBeTruthy();
      expect(site.body).toBe('mars');
      expect(site.custom).toBe(true);
      expect(site.deposits.length).toBeGreaterThan(0);
      for (const d of site.deposits) expect(d.reserve).toBeGreaterThan(0);
      expect(site.gravity).toBeCloseTo(BODY.mars.surfaceG, 2);
    }
  });

  it('draws every member state on the world map with its capital inside its borders', () => {
    const g = worldGrid();
    expect(g.length).toBe(WORLD_W * WORLD_H);
    const cells = nationCells();
    for (const id of NATION_ORDER) {
      expect(cells[id], id).toBeGreaterThan(8);
      expect(nationAt(CAPITAL[id].at[1], CAPITAL[id].at[0]), id).toBe(id);
    }
    expect(nationAt(-30, -140)).toBeNull(); // open Pacific
  });
});

describe('colonies anywhere', () => {
  it('founds a settlement at a surveyed point and keeps new sites apart', () => {
    const s = richGame('anywhere');
    const before = Object.keys(s.settlements).length;
    const plan = foundingPlanAt(s, 'moon', 20, 30, 'une');
    expect(plan.ok, plan.error).toBe(true);
    expect(plan.site?.lat).toBe(20);
    // Planning alone leaves no trace in the campaign or the registry
    expect(s.customSites).toEqual([]);
    expect(SITES.some((x) => x.custom)).toBe(false);

    const r = applyCommand(s, { type: 'foundSettlementAt', body: 'moon', lat: 20, lon: 30, name: 'Testbed' });
    expect(r.ok, r.error).toBe(true);
    expect(Object.keys(s.settlements).length).toBe(before + 1);
    const st = s.settlements[r.id!];
    expect(st.name).toBe('Testbed');
    const site = SITE[st.siteId];
    expect(site.custom).toBe(true);
    expect(s.customSites!.map((x) => x.id)).toEqual([st.siteId]);
    // The new site is on the transport map
    expect(shortestPath('leo', site.node, { aero: false, aerocaptureTech: false, lowThrust: false })?.dv).toBeGreaterThan(0);
    expect(popOf(st)).toBeGreaterThan(0);

    // Too close to the new base
    const near = applyCommand(s, { type: 'foundSettlementAt', body: 'moon', lat: 21, lon: 31 });
    expect(near.ok).toBe(false);
    expect(arcBetween(20, 30, 21, 31)).toBeLessThan(MIN_SITE_SEPARATION);
    expect(s.customSites!.length).toBe(1);
    // Far enough away
    const far = applyCommand(s, { type: 'foundSettlementAt', body: 'moon', lat: -40, lon: -100 });
    expect(far.ok, far.error).toBe(true);
    expect(s.customSites!.length).toBe(2);
    // Not on a gas giant
    expect(applyCommand(s, { type: 'foundSettlementAt', body: 'jupiter', lat: 0, lon: 0 }).ok).toBe(false);
  });

  it('rolls the survey back when the founding fails', () => {
    const s = createGame('rollback');
    s.une.treasury = 1e6;
    s.une.bondsAuthorized = false;
    const r = applyCommand(s, { type: 'foundSettlementAt', body: 'moon', lat: 5, lon: 5 });
    expect(r.ok).toBe(false);
    expect(s.customSites).toEqual([]);
    expect(SITES.some((x) => x.custom)).toBe(false);
  });

  it('keeps a colony at a surveyed site alive, and survives a save and load', () => {
    const a = richGame('custom-roundtrip');
    for (const k of Object.keys(a.une.delegation)) a.une.delegation[k] = true;
    const r = applyCommand(a, { type: 'foundSettlementAt', body: 'moon', lat: -60, lon: 80 });
    expect(r.ok, r.error).toBe(true);
    advanceDays(a, 365);
    const saved = serialize(a);
    advanceDays(a, 365 * 2);
    const b = deserialize(saved);
    expect(SITE[b.settlements[r.id!].siteId]?.custom).toBe(true);
    advanceDays(b, 365 * 2);
    expect(serialize(b)).toBe(serialize(a));
    const st = a.settlements[r.id!];
    expect(popOf(st)).toBeGreaterThan(5);
    for (const v of Object.values(st.stock)) expect(Number.isFinite(v) && v >= -1e-6).toBe(true);
  });
});

describe('robotic outposts', () => {
  it('needs the technology, and then runs with nobody aboard', () => {
    const s = richGame('robots');
    // Polar ice is something the machines of 2048 already know how to mine
    expect(foundingPlan(s, 'luna_peary', 'une', true).ok).toBe(false);
    expect(applyCommand(s, { type: 'foundSettlement', siteId: 'luna_peary', automated: true }).ok).toBe(false);
    learn(s, ROBOTIC_TECH);
    const plan = foundingPlan(s, 'luna_peary', 'une', true);
    expect(plan.ok, plan.error).toBe(true);
    expect(plan.crew).toBe(0);
    const r = applyCommand(s, { type: 'foundSettlement', siteId: 'luna_peary', automated: true });
    expect(r.ok, r.error).toBe(true);
    const st = s.settlements[r.id!];
    expect(st.automated).toBe(true);
    expect(popOf(st)).toBe(0);
    advanceDays(s, 365 * 3);
    expect(popOf(st)).toBe(0);
    expect(st.facilities.some((f) => f.utilization > 0.05)).toBe(true);
    expect(Object.values(st.production).some((v) => v > 0)).toBe(true);
    for (const v of Object.values(st.stock)) expect(Number.isFinite(v) && v >= -1e-6).toBe(true);
    expect(s.milestones.first_robotic_outpost).toBeDefined();

    // A crew can be sent later, and then it is an ordinary settlement
    const cp = crewPlan(s, st, 'une');
    expect(cp.ok, cp.error).toBe(true);
    const c = applyCommand(s, { type: 'crewSettlement', settlementId: st.id });
    expect(c.ok, c.error).toBe(true);
    expect(st.automated).toBeFalsy();
    expect(popOf(st)).toBeGreaterThan(0);
    advanceDays(s, 365);
    expect(popOf(st)).toBeGreaterThan(0);
  });

  it('lets machines work where people cannot', () => {
    const s = richGame('io');
    learn(s, ROBOTIC_TECH);
    expect(foundingPlan(s, 'io', 'une', false).ok).toBe(false);
    expect(foundingPlan(s, 'io', 'une', false).error).toMatch(/machines/i);
  });
});

describe('geopolitics', () => {
  it('starts every state with a government and the world with alliances', () => {
    const s = createGame('geo-init');
    for (const n of Object.values(s.nations)) expect(GOVERNMENT[governmentOf(n)], n.id).toBeTruthy();
    expect(s.security.pacts!.length).toBeGreaterThan(0);
    expect(hasPact(s, 'usa', 'jpn')).toBe(true);
    expect(s.security.wars).toEqual([]);
  });

  it('lets the Secretary-General cool a dispute and pay for it in political capital', () => {
    const s = richGame('geo-dispute');
    const d = openDispute(s, 'chn', 'ind', 'border', 0.6)!;
    expect(d).toBeTruthy();
    const info = diplomacyInfo(s, { type: 'diplo:mediateDispute', disputeId: d.id });
    expect(info.disabled).toBeUndefined();
    const pc = s.une.politicalCapital;
    const r = applyCommand(s, { type: 'diplo:mediateDispute', disputeId: d.id });
    expect(r.ok, r.error).toBe(true);
    expect(s.une.politicalCapital).toBe(pc - info.pc);
    // Talks cannot be called again at once
    expect(applyCommand(s, { type: 'diplo:mediateDispute', disputeId: d.id }).ok).toBe(false);
  });

  it('makes a war cost the UNE launch capacity and assessments, and lets it be managed', () => {
    const s = richGame('geo-war');
    const w = startWar(s, 'rus', 'eu', 'border', 'a');
    expect(w.id).toBeTruthy();
    expect(warRole(w, 'rus')).toEqual({ side: 'a', principal: true });
    // Allies join, and nobody fights on both sides
    const a = new Set(sideA(w)), b = new Set(sideB(w));
    for (const id of a) expect(b.has(id)).toBe(false);
    const cap0 = s.security.launchDisruption ?? 0;
    advanceDays(s, 62);
    expect(s.security.wars.length).toBe(1);
    expect(s.security.launchDisruption!).toBeGreaterThan(cap0);
    const im = warImpact(s);
    expect(im.launchLost).toBeGreaterThan(0);
    expect(im.assessmentsLost).toBeGreaterThan(0);
    expect(w.casualties!).toBeGreaterThan(0);

    const talks = w.talks ?? 0;
    const r = applyCommand(s, { type: 'diplo:mediateWar', warId: w.id });
    expect(r.ok, r.error).toBe(true);
    expect(w.talks!).toBeGreaterThan(talks);

    const sanction = applyCommand(s, { type: 'diplo:sanction', nationId: 'rus' });
    expect(sanction.ok, sanction.error).toBe(true);
    expect(isSanctioned(s, s.nations.rus)).toBe(true);
    expect(applyCommand(s, { type: 'diplo:liftSanctions', nationId: 'rus' }).ok).toBe(true);
    expect(isSanctioned(s, s.nations.rus)).toBe(false);

    // Taking a side ends the UNE's role as mediator
    expect(applyCommand(s, { type: 'diplo:stance', warId: w.id, stance: 'backB' }).ok).toBe(true);
    expect(diplomacyInfo(s, { type: 'diplo:mediateWar', warId: w.id }).disabled).toBeTruthy();
  });

  it('keeps the world coherent over sixty years of quarrels', () => {
    const s = createGame('geo-long');
    for (const k of Object.keys(s.une.delegation)) s.une.delegation[k] = true;
    advanceDays(s, 365 * 60);
    const sec = s.security;
    expect(sec.nuclearRisk!).toBeGreaterThanOrEqual(0);
    expect(sec.nuclearRisk!).toBeLessThanOrEqual(1);
    expect(sec.launchDisruption!).toBeGreaterThanOrEqual(0);
    expect(sec.launchDisruption!).toBeLessThan(0.9);
    for (const d of sec.disputes ?? []) {
      expect(d.heat).toBeGreaterThanOrEqual(0);
      expect(d.heat).toBeLessThanOrEqual(1);
      expect(s.nations[d.a] && s.nations[d.b]).toBeTruthy();
    }
    for (const w of sec.wars) {
      const a = new Set(sideA(w));
      for (const id of sideB(w)) expect(a.has(id)).toBe(false);
      expect(Number.isFinite(w.casualties ?? 0)).toBe(true);
    }
    for (const n of Object.values(s.nations)) {
      expect(GOVERNMENT[governmentOf(n)], n.id).toBeTruthy();
      expect(n.stability).toBeGreaterThan(0);
      expect(n.stability).toBeLessThanOrEqual(1);
      expect(Number.isFinite(n.gdp) && n.gdp > 0, n.id).toBe(true);
      for (const [o, v] of Object.entries(n.relations)) {
        expect(v, `${n.id}-${o}`).toBeGreaterThanOrEqual(-1);
        expect(v, `${n.id}-${o}`).toBeLessThanOrEqual(1);
      }
    }
    // The century is not peaceful: something has happened
    const events = s.history.filter((h) => /dispute$|^War between|coup|Populists/.test(h.title)).length;
    expect(events).toBeGreaterThan(2);
  });
});

describe('save migration', () => {
  it('upgrades a version 1 save with governments, pacts and an empty survey list', () => {
    const s = createGame('migrate');
    advanceDays(s, 200);
    const raw = JSON.parse(serialize(s));
    raw.version = 1;
    delete raw.customSites;
    for (const k of ['disputes', 'pacts', 'warLog', 'nuclearRisk', 'launchDisruption']) delete raw.security[k];
    for (const n of Object.values<any>(raw.nations)) for (const k of ['government', 'governmentSince', 'warExhaustion', 'diplomacy', 'refugees']) delete n[k];
    delete raw.une.delegation.diplomacy;
    const m = deserialize(JSON.stringify(raw));
    expect(m.version).toBe(2);
    expect(m.customSites).toEqual([]);
    expect(Array.isArray(m.security.disputes)).toBe(true);
    expect(Array.isArray(m.security.pacts)).toBe(true);
    for (const n of Object.values(m.nations)) expect(GOVERNMENT[governmentOf(n)]).toBeTruthy();
    expect(m.une.delegation.diplomacy).toBe(false);
    advanceDays(m, 400);
    expect(Number.isFinite(m.une.treasury)).toBe(true);
  });
});
