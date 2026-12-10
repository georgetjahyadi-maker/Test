import { describe, it, expect } from 'vitest';
import { createGame, advanceDays, serialize, deserialize, type GameState } from '../src/sim/index';
import { NATIONS, NATION, CARVED_FROM } from '../src/sim/content/actors';
import { NAME_POOLS } from '../src/sim/content/misc';
import { nationAt, nationCells, CAPITAL, MAP_LABEL, NATION_ORDER } from '../src/sim/content/worldmap';
import { GOVERNMENT, governmentOf, hasPact } from '../src/sim/systems/geopolitics';
import { SAVE_VERSION } from '../src/sim/systems/init';

const CARVED = Object.keys(CARVED_FROM).sort();
const EXTENSIVE = ['population', 'gdp', 'industry', 'energyTW', 'science', 'launchCapacity', 'military', 'spaceFunds', 'emigrantsYear', 'spaceInvestYear', 'refugees'];

const world = (s: { nations: Record<string, any> }, field: string): number => Object.values(s.nations).reduce((a, n) => a + (n[field] ?? 0), 0);

/**
 * A campaign as the build with fifteen delegations would have saved it: every carved state is
 * folded back into its bloc and every trace of it removed.
 */
function saveFromBefore(s: GameState): any {
  const raw = JSON.parse(serialize(s));
  for (const id of CARVED) {
    const child = raw.nations[id], bloc = raw.nations[CARVED_FROM[id]];
    for (const f of EXTENSIVE) bloc[f] = (bloc[f] ?? 0) + (child[f] ?? 0);
    bloc.states += child.states;
    delete raw.nations[id];
    const by = raw.une.assembly.byConstituency;
    if (by[id] !== undefined) {
      by[bloc.id] = (by[bloc.id] ?? 0) + by[id];
      delete by[id];
    }
  }
  const gone = new Set(CARVED);
  for (const n of Object.values<any>(raw.nations)) for (const id of CARVED) delete n.relations[id];
  for (const c of Object.values<any>(raw.characters)) if (gone.has(c.nationId)) delete raw.characters[c.id];
  raw.security.pacts = raw.security.pacts.filter((p: any) => !gone.has(p.a) && !gone.has(p.b));
  raw.security.disputes = raw.security.disputes.filter((d: any) => !gone.has(d.a) && !gone.has(d.b));
  raw.security.wars = raw.security.wars.filter((w: any) => !gone.has(w.a) && !gone.has(w.b));
  for (const w of raw.security.wars) {
    w.alliesA = (w.alliesA ?? []).filter((id: string) => !gone.has(id));
    w.alliesB = (w.alliesB ?? []).filter((id: string) => !gone.has(id));
  }
  for (const st of Object.values<any>(raw.settlements)) {
    for (const id of CARVED) {
      if (st.sponsors[id] === undefined) continue;
      st.sponsors[CARVED_FROM[id]] = (st.sponsors[CARVED_FROM[id]] ?? 0) + st.sponsors[id];
      delete st.sponsors[id];
    }
  }
  for (const b of raw.bills) for (const id of CARVED) delete b.tally?.byNation[id];
  raw.version = 2;
  return raw;
}

describe('the twenty-eight delegations', () => {
  it('gives every state territory, a capital, a label, a colour and a pool of names', () => {
    const cells = nationCells();
    expect([...NATION_ORDER].sort()).toEqual(NATIONS.map((d) => d.id).sort());
    // Older states keep their place in the raster index
    expect(NATION_ORDER.slice(0, 15)).toEqual(['usa', 'eu', 'chn', 'ind', 'jpn', 'rus', 'bra', 'idn', 'afu', 'kor', 'gbr', 'mec', 'lac', 'apg', 'oms']);
    for (const d of NATIONS) {
      expect(cells[d.id], d.id).toBeGreaterThan(8);
      expect(CAPITAL[d.id], d.id).toBeTruthy();
      expect(nationAt(CAPITAL[d.id].at[1], CAPITAL[d.id].at[0]), d.id).toBe(d.id);
      const label = MAP_LABEL[d.id];
      expect(label, d.id).toBeTruthy();
      expect(Math.abs(label[0]), d.id).toBeLessThanOrEqual(180);
      expect(Math.abs(label[1]), d.id).toBeLessThanOrEqual(90);
      const pool = NAME_POOLS[d.nameCulture];
      expect(pool, `${d.id}: ${d.nameCulture}`).toBeTruthy();
      expect(pool.given.length, d.nameCulture).toBeGreaterThanOrEqual(8);
      expect(pool.family.length, d.nameCulture).toBeGreaterThanOrEqual(8);
      const support = Object.values(d.factionSupport).reduce((a, v) => a + v, 0);
      expect(support, d.id).toBeGreaterThan(0.97);
      expect(support, d.id).toBeLessThan(1.03);
    }
    expect(new Set(NATIONS.map((d) => d.color)).size).toBe(NATIONS.length);
    expect(NATIONS.length).toBe(28);
    for (const id of CARVED) expect(NATION[CARVED_FROM[id]], id).toBeTruthy();
  });

  it('leaves the world the size it was before the blocs were divided', () => {
    const total = (f: (d: (typeof NATIONS)[number]) => number) => NATIONS.reduce((a, d) => a + f(d), 0);
    expect(total((d) => d.population) / 9.626e9).toBeCloseTo(1, 1.7);
    expect(total((d) => d.gdp) / 2.093e14).toBeCloseTo(1, 1.7);
    expect(total((d) => d.science) / 1918).toBeCloseTo(1, 1.7);
    expect(total((d) => d.launchCapacity) / 25050).toBeCloseTo(1, 1.7);
    expect(total((d) => d.military) / 649).toBeCloseTo(1, 1.7);
    expect(total((d) => d.energyTW) / 23.28).toBeCloseTo(1, 1.7);
    expect(total((d) => d.states)).toBe(194);
  });

  it('starts a campaign with a full delegation for each of them', () => {
    const s = createGame('twenty-eight');
    const ids = Object.keys(s.nations).sort();
    expect(ids.length).toBe(28);
    for (const id of ids) {
      const n = s.nations[id];
      expect(n.member, id).toBe(true);
      const leader = s.characters[n.leaderId];
      expect(leader?.alive && leader.nationId === id, id).toBe(true);
      expect(GOVERNMENT[governmentOf(n)], id).toBeTruthy();
      expect(n.diplomacy, id).toBeTruthy();
      for (const o of ids) {
        if (o === id) continue;
        expect(n.relations[o], `${id}-${o}`).toBeTypeOf('number');
        expect(n.relations[o], `${id}-${o}`).toBe(s.nations[o].relations[id]);
      }
      expect(s.une.assembly.byConstituency[id], id).toBeGreaterThanOrEqual(3);
    }
    expect(hasPact(s, 'can', 'usa')).toBe(true);
    expect(Object.values(s.une.assembly.byConstituency).reduce((a, v) => a + v, 0)).toBe(s.une.assembly.total);
  });

  it('plays out the same way twice from the same seed', () => {
    const run = (seed: string): GameState => {
      const s = createGame(seed);
      for (const k of Object.keys(s.une.delegation)) s.une.delegation[k] = true;
      advanceDays(s, 365 * 4);
      return s;
    };
    const a = run('twenty-eight'), b = run('twenty-eight');
    expect(serialize(a)).toBe(serialize(b));
    expect(Object.keys(a.nations).length).toBe(28);
    const other = run('twenty-nine');
    expect(JSON.stringify(other.nations)).not.toBe(JSON.stringify(a.nations));
  });
});

describe('enlargement of an older campaign', () => {
  it('carves the thirteen states out of their blocs and keeps the world whole', () => {
    const s = createGame('enlarge');
    for (const k of Object.keys(s.une.delegation)) s.une.delegation[k] = true;
    advanceDays(s, 365 * 3);
    const raw = saveFromBefore(s);
    expect(Object.keys(raw.nations).length).toBe(15);
    const before = { population: world(raw, 'population'), gdp: world(raw, 'gdp'), states: world(raw, 'states'), launch: world(raw, 'launchCapacity'), funds: world(raw, 'spaceFunds') };
    const seats = Object.values<number>(raw.une.assembly.byConstituency).reduce((a, v) => a + v, 0);
    const blocs = Object.fromEntries([...new Set(Object.values(CARVED_FROM))].map((id) => [id, { ...raw.nations[id] }]));

    const m = deserialize(JSON.stringify(raw));
    expect(m.version).toBe(SAVE_VERSION);
    expect(SAVE_VERSION).toBe(3);
    const ids = Object.keys(m.nations).sort();
    expect(ids.length).toBe(28);
    expect(Math.abs(world(m, 'population') / before.population - 1)).toBeLessThan(0.01);
    expect(Math.abs(world(m, 'gdp') / before.gdp - 1)).toBeLessThan(0.01);
    expect(Math.abs(world(m, 'launchCapacity') / before.launch - 1)).toBeLessThan(0.01);
    expect(Math.abs(world(m, 'spaceFunds') / before.funds - 1)).toBeLessThan(0.01);
    expect(world(m, 'states')).toBe(before.states);
    expect(Object.values(m.une.assembly.byConstituency).reduce((a, v) => a + v, 0)).toBe(seats);

    for (const id of CARVED) {
      const n = m.nations[id], bloc = m.nations[CARVED_FROM[id]], was = blocs[CARVED_FROM[id]], def = NATION[id];
      expect(n, id).toBeTruthy();
      // The same share of the bloc as the definitions give it
      const share = def.population / (NATION[bloc.id].population + CARVED.filter((k) => CARVED_FROM[k] === bloc.id).reduce((a, k) => a + NATION[k].population, 0));
      expect(n.population / was.population, id).toBeCloseTo(share, 6);
      expect(n.population, id).toBeGreaterThan(0);
      expect(n.gdp, id).toBeGreaterThan(0);
      expect(n.member, id).toBe(was.member);
      const leader = m.characters[n.leaderId];
      expect(leader?.alive && leader.role === 'leader' && leader.nationId === id, id).toBe(true);
      expect(GOVERNMENT[governmentOf(n)], id).toBeTruthy();
      expect(n.diplomacy, id).toBeTruthy();
      expect(n.warExhaustion, id).toBeTypeOf('number');
      expect(n.nextLeadershipDay, id).toBeGreaterThanOrEqual(m.day);
      expect(n.ideology.length, id).toBe(bloc.ideology.length);
      expect(Object.values(n.factionSupport).reduce((a, v) => a + v, 0), id).toBeCloseTo(1, 1);
      for (const o of ids) {
        if (o === id) continue;
        expect(n.relations[o], `${id}-${o}`).toBeTypeOf('number');
        expect(Math.abs(n.relations[o]), `${id}-${o}`).toBeLessThanOrEqual(1);
        expect(m.nations[o].relations[id], `${o}-${id}`).toBe(n.relations[o]);
      }
      expect(m.une.assembly.byConstituency[id], id).toBeGreaterThan(0);
      for (const v of Object.values(n)) if (typeof v === 'number') expect(Number.isFinite(v), id).toBe(true);
    }
    for (const [id, was] of Object.entries<any>(blocs)) {
      expect(m.nations[id].states, id).toBe(NATION[id].states);
      expect(m.nations[id].population, id).toBeLessThan(was.population);
      expect(m.nations[id].description, id).toBe(NATION[id].description);
    }
    expect(m.history.some((h) => /Enlargement/.test(h.title))).toBe(true);

    // Loading is a pure function of the file, and the campaign carries on from it
    const again = deserialize(JSON.stringify(raw));
    expect(serialize(again)).toBe(serialize(m));
    advanceDays(m, 365 * 2);
    advanceDays(again, 365 * 2);
    expect(serialize(again)).toBe(serialize(m));
    expect(Object.keys(m.nations).length).toBe(28);
    for (const n of Object.values(m.nations)) expect(Number.isFinite(n.gdp) && n.gdp > 0 && n.population > 0, n.id).toBe(true);
  });

  it('copes with blocs that have left the Compact, changed hands or gone to war', () => {
    const s = createGame('enlarge-hard');
    advanceDays(s, 500);
    const raw = saveFromBefore(s);
    raw.nations.oms.member = false;
    raw.nations.afu.government = 'junta';
    raw.nations.afu.governmentSince = raw.day - 300;
    raw.nations.mec.government = 'transitional';
    raw.nations.lac.government = 'populist';
    raw.nations.apg.sanctionedUntil = raw.day + 700;
    raw.security.wars.push({ id: 'war_test', a: 'mec', b: 'rus', startDay: raw.day - 100, intensity: 0.6, alliesA: [], alliesB: [], progress: 0.1, casualties: 1000, refugees: 5000, talks: 0, stance: 'neutral', name: 'MEC–RUS War', cause: 'border', aggressor: 'b' });
    raw.nations.mec.relations.rus = -1;
    raw.nations.rus.relations.mec = -1;
    const before = { population: world(raw, 'population'), gdp: world(raw, 'gdp') };

    const m = deserialize(JSON.stringify(raw));
    expect(Object.keys(m.nations).length).toBe(28);
    expect(Math.abs(world(m, 'population') / before.population - 1)).toBeLessThan(0.01);
    expect(Math.abs(world(m, 'gdp') / before.gdp - 1)).toBeLessThan(0.01);
    for (const id of ['can', 'aus', 'tur', 'ukr', 'kaz']) expect(m.nations[id].member, id).toBe(false);
    for (const id of ['egy', 'nga', 'zaf']) expect(governmentOf(m.nations[id]), id).toBe('junta');
    for (const id of ['sau', 'irn']) expect(governmentOf(m.nations[id]), id).toBe('transitional');
    for (const id of ['mex', 'arg']) expect(governmentOf(m.nations[id]), id).toBe('populist');
    expect(m.nations.pak.sanctionedUntil).toBe(raw.nations.apg.sanctionedUntil);
    // The states that left a bloc at war are not at war themselves
    expect(m.security.wars.length).toBe(1);
    expect(m.nations.sau.relations.rus).toBeGreaterThan(-0.95);
    advanceDays(m, 365 * 2);
    for (const n of Object.values(m.nations)) {
      expect(GOVERNMENT[governmentOf(n)], n.id).toBeTruthy();
      expect(Number.isFinite(n.gdp) && n.gdp > 0, n.id).toBe(true);
    }
    expect(Number.isFinite(m.une.treasury)).toBe(true);
  });

  it('leaves a campaign that already has the states alone', () => {
    const s = createGame('enlarge-noop');
    advanceDays(s, 100);
    const raw = JSON.parse(serialize(s));
    raw.version = 2;
    const m = deserialize(JSON.stringify(raw));
    expect(m.version).toBe(3);
    m.version = s.version;
    expect(serialize(m)).toBe(serialize(s));
  });
});
