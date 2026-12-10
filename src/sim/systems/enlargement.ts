// The enlargement: states that used to sit inside a regional bloc take seats of their own.
// A campaign begun before it is brought up to date by carving each of them out of its bloc as
// the bloc stands on that day, so that nothing is created or lost.
import type { GameState, GovernmentType, Nation, NationDef } from '../types';
import { CARVED_FROM, NATION } from '../content/actors';
import { clamp } from '../core/util';
import { gaussian, rand } from '../core/rng';
import { makeCharacter } from './characters';
import { INITIAL_PACTS, affinity, atWar, ensureGeo, governmentOf, hasPact, initialGovernment } from './geopolitics';
import { addHistory } from './helpers';
import { projectVote } from './legislature';

type Figure = (d: NationDef) => number;

const population: Figure = (d) => d.population;
const gdp: Figure = (d) => d.gdp;
const states: Figure = (d) => d.states;
const spaceBudget: Figure = (d) => d.gdp * d.spaceBudgetShare;

/** The mean of a rate across the parts of a bloc, as their definitions have it. */
function mean(parts: NationDef[], weight: Figure, value: Figure): number {
  let w = 0, v = 0;
  for (const d of parts) {
    w += weight(d);
    v += weight(d) * value(d);
  }
  return w > 0 ? v / w : 0;
}

/** Where the mix of factions in a definition puts a state on each axis. */
function leaning(s: GameState, d: NationDef, axes: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < axes; i++) {
    let v = 0, w = 0;
    for (const f of Object.keys(d.factionSupport).sort()) {
      v += d.factionSupport[f] * (s.factions[f]?.axes[i] ?? 0);
      w += d.factionSupport[f];
    }
    out.push((v / Math.max(1e-9, w)) * 2);
  }
  return out;
}

/** The bloc's present mix of factions, tilted the way this part of it differs from the whole. */
function tilt(current: Record<string, number>, d: NationDef, parts: NationDef[]): Record<string, number> {
  const out: Record<string, number> = {};
  let before = 0, after = 0;
  for (const f of Object.keys(current).sort()) {
    const whole = mean(parts, population, (p) => p.factionSupport[f] ?? 0);
    const ratio = whole > 0 ? clamp((d.factionSupport[f] ?? 0) / whole, 0.25, 4) : 1;
    out[f] = current[f] * ratio;
    before += current[f];
    after += out[f];
  }
  if (after > 0) for (const f in out) out[f] *= before / after;
  return out;
}

/** A bloc that has changed hands since the campaign began takes its former members with it. */
function inheritedGovernment(bloc: Nation, id: string): { government: GovernmentType; since: number } {
  const g = governmentOf(bloc);
  if (g === initialGovernment(bloc.id)) return { government: initialGovernment(id), since: 0 };
  return { government: g === 'union' ? 'democracy' : g, since: bloc.governmentSince ?? 0 };
}

/** Divide the bloc's seats in the Assembly between it and the states that left, by the usual rule. */
function carveSeats(s: GameState, blocId: string, kids: string[]): void {
  const by = s.une?.assembly?.byConstituency;
  const seats = by?.[blocId];
  if (!by || !seats) return;
  const ids = [blocId, ...kids];
  const w = ids.map((id) => Math.pow(Math.max(1, s.nations[id].population), 0.7));
  const sum = w.reduce((a, v) => a + v, 0);
  const exact = w.map((v) => (v / sum) * seats);
  const out = exact.map((v) => Math.floor(v));
  let left = seats - out.reduce((a, v) => a + v, 0);
  const order = ids.map((_, i) => i).sort((a, b) => exact[b] - out[b] - (exact[a] - out[a]) || a - b);
  for (let i = 0; left > 0; i++, left--) out[order[i % order.length]]++;
  ids.forEach((id, i) => {
    by[id] = out[i];
  });
}

function carve(s: GameState, bloc: Nation, kids: string[]): void {
  const blocDef = NATION[bloc.id];
  const parts = [blocDef, ...kids.map((k) => NATION[k])];
  const share = (d: NationDef, f: Figure) => {
    const t = parts.reduce((a, p) => a + f(p), 0);
    return t > 0 ? f(d) / t : 0;
  };
  // What a part of the bloc differs by from the bloc as a whole, laid over the bloc's present value
  const shifted = (d: NationDef, now: number, weight: Figure, value: Figure, lo: number, hi: number) => clamp(now + value(d) - mean(parts, weight, value), lo, hi);
  const was = { ...bloc, refugees: bloc.refugees ?? 0 };
  const fighting = new Set(Object.keys(s.nations).filter((o) => atWar(s, bloc.id, o)));
  const axes = bloc.ideology.length;
  const blocLeaning = leaning(s, blocDef, axes);
  const wholeLeaning = blocLeaning.map((_, i) => {
    let v = 0, w = 0;
    for (const d of parts) {
      v += d.population * leaning(s, d, axes)[i];
      w += d.population;
    }
    return w > 0 ? v / w : 0;
  });
  const budgetShare = (d: NationDef) => clamp(was.spaceBudgetShare * (d.spaceBudgetShare / Math.max(1e-9, mean(parts, gdp, (p) => p.spaceBudgetShare))), 0.00005, 0.01);
  const stateOf = (d: NationDef) => ({
    popGrowth: shifted(d, was.popGrowth, population, (p) => p.popGrowth, -0.02, 0.05),
    baseGrowth: shifted(d, was.baseGrowth, gdp, (p) => p.baseGrowth, 0, 0.1),
    gdpGrowth: was.gdpGrowth + (d.baseGrowth - mean(parts, gdp, (p) => p.baseGrowth)) * 0.35,
    debtRatio: shifted(d, was.debtRatio, gdp, (p) => p.debtRatio, 0, 5),
    publicOpinion: shifted(d, was.publicOpinion, population, (p) => p.publicOpinion, 0.02, 0.98),
    uneSupport: shifted(d, was.uneSupport, states, (p) => p.uneSupport, 0.02, 0.98),
    integrationPref: shifted(d, was.integrationPref, states, (p) => p.integrationPref, -1, 1),
    stability: shifted(d, was.stability, population, (p) => p.stability, 0.1, 1),
    spaceBudgetShare: budgetShare(d),
    offworldInterest: clamp(budgetShare(d) * 700, 0, 1),
    ideology: was.ideology.map((v, i) => clamp(v + leaning(s, d, axes)[i] - wholeLeaning[i], -1, 1)),
    factionSupport: tilt(was.factionSupport, d, parts),
    factionBase: was.factionBase ? tilt(was.factionBase, d, parts) : undefined,
  });

  for (const k of kids) {
    const d = NATION[k];
    const gov = inheritedGovernment(bloc, k);
    const n: Nation = {
      id: d.id, name: d.name, short: d.short, color: d.color, states: d.states, description: d.description, member: was.member,
      population: was.population * share(d, population), gdp: was.gdp * share(d, gdp), industry: was.industry * share(d, gdp),
      energyTW: was.energyTW * share(d, (p) => p.energyTW), science: was.science * share(d, (p) => p.science),
      launchCapacity: was.launchCapacity * share(d, (p) => p.launchCapacity), military: was.military * share(d, (p) => p.military),
      spaceFunds: was.spaceFunds * share(d, spaceBudget), emigrantsYear: was.emigrantsYear * share(d, population),
      spaceInvestYear: was.spaceInvestYear * share(d, spaceBudget), refugees: was.refugees * share(d, population),
      ...stateOf(d),
      relations: {}, leaderId: '', leadershipCycle: d.leadershipCycle,
      nextLeadershipDay: s.day + Math.floor(rand(s, 'enlargement') * d.leadershipCycle * 365),
      unemployment: was.unemployment, grievances: was.grievances, compliance: was.compliance, nameCulture: d.nameCulture,
      government: gov.government, governmentSince: gov.since, warExhaustion: was.warExhaustion ?? 0, diplomacy: { ...(was.diplomacy ?? {}) },
    };
    if (was.sanctionedUntil !== undefined) n.sanctionedUntil = was.sanctionedUntil;
    if (was.partnershipUntil !== undefined) n.partnershipUntil = was.partnershipUntil;
    if (!n.factionBase) delete n.factionBase;
    s.nations[k] = n;
    for (const f of ['population', 'gdp', 'industry', 'energyTW', 'science', 'launchCapacity', 'military', 'spaceFunds', 'emigrantsYear', 'spaceInvestYear', 'refugees'] as const) {
      bloc[f] = (bloc[f] ?? 0) - (n[f] ?? 0);
    }
  }
  Object.assign(bloc, stateOf(blocDef));
  if (!bloc.factionBase) delete bloc.factionBase;
  bloc.states = Math.max(1, bloc.states - kids.length);
  bloc.description = blocDef.description;

  // Each new delegation sees the world much as its bloc did, apart from its own old friends and rivals
  for (const k of kids) {
    const n = s.nations[k];
    for (const o of Object.keys(s.nations).sort()) {
      if (o === k || n.relations[o] !== undefined) continue;
      let r: number;
      if (o === bloc.id) r = 0.45 + affinity(k, o);
      else if (kids.includes(o)) r = 0.35 + affinity(k, o);
      else {
        const base = was.relations[o] ?? 0.3;
        // The new state is not a party to the wars of the bloc it left
        r = (fighting.has(o) ? Math.max(base, -0.4) : base) + affinity(k, o) - affinity(bloc.id, o);
      }
      r = clamp(r + gaussian(s, 'enlargement') * 0.05, -0.9, 0.9);
      n.relations[o] = r;
      s.nations[o].relations[k] = r;
    }
    n.leaderId = makeCharacter(s, 'leader', { nationId: k, ideology: n.ideology.map((v) => clamp(v + gaussian(s, 'enlargement') * 0.1, -1, 1)) }).id;
  }
  carveSeats(s, bloc.id, kids);
}

/**
 * Give every state in CARVED_FROM that a campaign lacks a delegation of its own, taken out of
 * the bloc it belonged to. Returns the states that were seated.
 */
export function seatCarvedStates(s: GameState): string[] {
  if (!s.nations || !s.security || !s.une) return [];
  ensureGeo(s);
  const seated: string[] = [];
  for (const blocId of [...new Set(Object.values(CARVED_FROM))].sort()) {
    const bloc = s.nations[blocId];
    if (!bloc || !NATION[blocId]) continue;
    const kids = Object.keys(CARVED_FROM).filter((k) => CARVED_FROM[k] === blocId && !s.nations[k] && NATION[k]).sort();
    if (!kids.length) continue;
    carve(s, bloc, kids);
    seated.push(...kids);
  }
  if (!seated.length) return seated;
  for (const [a, b] of INITIAL_PACTS) {
    if (!seated.includes(a) && !seated.includes(b)) continue;
    if (!s.nations[a] || !s.nations[b] || hasPact(s, a, b) || atWar(s, a, b) || (s.nations[a].relations[b] ?? 0) < 0.3) continue;
    s.security.pacts!.push({ a, b, since: s.day });
  }
  for (const b of s.bills ?? []) if (b.stage === 'debate') b.tally = projectVote(s, b);
  const names = seated.map((k) => s.nations[k].short).sort();
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} leave the caucuses of their regions and take seats` : `${names[0]} leaves the caucus of its region and takes a seat`;
  addHistory(s, 'Enlargement of the Chamber of Nations', `${list} of their own. The blocs they sat in are smaller by as much.`, 'politics', 3, seated);
  return seated;
}
