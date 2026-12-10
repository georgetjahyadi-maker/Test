// Geopolitics on Earth: how states are governed, how they get on with one another, the
// disputes, alliances and wars between them, and what the UNE can do about any of it.
import type { GameState, Nation, War, Dispute, GovernmentType, CommandResult, WarRecord } from '../types';
import { clamp, nextId, cosine } from '../core/util';
import { rand, chance, gaussian, pick } from '../core/rng';
import { addHistory, addAlert, debit, known } from './helpers';
import { worldGrid, WORLD_W, WORLD_H, NATION_ORDER } from '../content/worldmap';
import { BD, setExplain } from '../core/breakdown';
import { NATION, NATIONS } from '../content/actors';

const YEAR = 365.25;

// The chances of a new pact and of a new dispute were set when fifteen delegations sat in the
// Chamber. With more of them, each state's share is smaller, so that a century holds about as
// many as it did.
const CROWDING = 15 / NATIONS.length;
// Trouble at home is thinned by less than that. Most governments fall to a second blow before
// they have recovered from the first, so spreading the same crises over more states would
// leave almost none of them in danger. Each state sees somewhat fewer crises and populist
// waves, and a shaken government is somewhat easier to bring down, which keeps the coups and
// revolutions of a century about where they were.
const UNREST = Math.sqrt(CROWDING);
const FRAGILITY = 1 / UNREST;

// ---------------------------------------------------------------------------
// Governments
// ---------------------------------------------------------------------------
export interface GovernmentDef {
  name: string;
  blurb: string;
  /** Pull on the government's support for the UNE. */
  support: number;
  /** How readily it lets a dispute turn into a war. */
  aggression: number;
  /** Change to what the state pays of its assessment. */
  compliance: number;
}

export const GOVERNMENT: Record<GovernmentType, GovernmentDef> = {
  democracy: { name: 'Democracy', blurb: 'Elected governments that change with public opinion.', support: 0, aggression: 0.7, compliance: 0 },
  union: { name: 'Union of states', blurb: 'A bloc that negotiates common positions. It is slow to act and slow to fight.', support: 0.02, aggression: 0.5, compliance: 0 },
  oneParty: { name: 'One-party state', blurb: 'A single party plans for decades and tolerates little dissent.', support: -0.02, aggression: 1.0, compliance: 0 },
  autocracy: { name: 'Autocracy', blurb: 'Power rests with one leader and a narrow circle.', support: -0.05, aggression: 1.3, compliance: -0.05 },
  monarchy: { name: 'Monarchies', blurb: 'Hereditary rulers who value stability and their own independence.', support: -0.03, aggression: 0.9, compliance: 0 },
  junta: { name: 'Military junta', blurb: 'The army rules. It distrusts federal authority and reaches for force first.', support: -0.12, aggression: 1.8, compliance: -0.15 },
  populist: { name: 'Populist government', blurb: 'Elected on anger at distant elites, the UNE among them.', support: -0.1, aggression: 1.2, compliance: -0.1 },
  technocracy: { name: 'Technocracy', blurb: 'Government by engineers and planners, close to the federal project.', support: 0.06, aggression: 0.5, compliance: 0.05 },
  transitional: { name: 'Transitional government', blurb: 'A caretaker administration between regimes. Weak, and looking for friends.', support: 0.02, aggression: 0.4, compliance: -0.05 },
};

const INITIAL_GOV: Record<string, GovernmentType> = {
  usa: 'democracy', eu: 'union', chn: 'oneParty', ind: 'democracy', jpn: 'democracy', rus: 'autocracy', bra: 'democracy', idn: 'democracy',
  afu: 'union', kor: 'democracy', gbr: 'democracy', mec: 'monarchy', lac: 'union', apg: 'union', oms: 'union',
  can: 'democracy', aus: 'democracy', tur: 'democracy', ukr: 'democracy', kaz: 'autocracy', mex: 'democracy', arg: 'democracy',
  sau: 'monarchy', irn: 'autocracy', egy: 'autocracy', nga: 'democracy', zaf: 'democracy', pak: 'democracy',
};

/** How a state is governed when a campaign begins. */
export function initialGovernment(id: string): GovernmentType {
  return INITIAL_GOV[id] ?? 'democracy';
}

const OPEN = new Set<GovernmentType>(['democracy', 'union', 'technocracy', 'transitional']);
const CLOSED = new Set<GovernmentType>(['oneParty', 'autocracy', 'junta', 'monarchy']);

export function governmentOf(n: Nation): GovernmentType {
  return n.government ?? INITIAL_GOV[n.id] ?? 'democracy';
}

// Long-standing friendships and rivalries that relations drift back toward
const AFFINITY_LIST: [string, string, number][] = [
  ['usa', 'gbr', 0.35], ['usa', 'jpn', 0.3], ['usa', 'kor', 0.3], ['usa', 'eu', 0.25], ['eu', 'gbr', 0.25], ['jpn', 'kor', 0.1], ['bra', 'lac', 0.3],
  ['idn', 'apg', 0.2], ['afu', 'eu', 0.05], ['ind', 'rus', 0.1], ['chn', 'rus', 0.15], ['ind', 'jpn', 0.15], ['eu', 'oms', 0.2], ['usa', 'oms', 0.1],
  ['usa', 'chn', -0.45], ['usa', 'rus', -0.45], ['eu', 'rus', -0.45], ['chn', 'jpn', -0.3], ['chn', 'ind', -0.35], ['chn', 'kor', -0.1],
  ['rus', 'gbr', -0.35], ['ind', 'apg', -0.05], ['chn', 'apg', -0.2], ['rus', 'oms', -0.1], ['lac', 'usa', -0.05], ['rus', 'jpn', -0.2], ['mec', 'ind', -0.05],
  // States with seats of their own
  ['can', 'usa', 0.35], ['can', 'gbr', 0.25], ['can', 'eu', 0.2], ['aus', 'usa', 0.3], ['aus', 'gbr', 0.3], ['aus', 'jpn', 0.15], ['aus', 'can', 0.15],
  ['ukr', 'eu', 0.3], ['ukr', 'usa', 0.15], ['ukr', 'gbr', 0.15], ['ukr', 'can', 0.1], ['kaz', 'rus', 0.1], ['kaz', 'oms', 0.1], ['kaz', 'chn', 0.05], ['kaz', 'tur', 0.1],
  ['mex', 'usa', 0.1], ['lac', 'mex', 0.25], ['arg', 'lac', 0.2], ['arg', 'bra', 0.15], ['arg', 'mex', 0.1], ['mec', 'sau', 0.25], ['sau', 'usa', 0.1], ['egy', 'sau', 0.15],
  ['pak', 'sau', 0.15], ['egy', 'mec', 0.1], ['afu', 'nga', 0.2], ['afu', 'zaf', 0.2], ['nga', 'zaf', 0.05], ['chn', 'pak', 0.3], ['pak', 'tur', 0.15], ['irn', 'rus', 0.15],
  ['chn', 'irn', 0.1], ['eu', 'tur', 0.05],
  ['rus', 'ukr', -0.3], ['ind', 'pak', -0.3], ['irn', 'sau', -0.25], ['irn', 'usa', -0.3], ['irn', 'mec', -0.15], ['rus', 'tur', -0.1], ['irn', 'tur', -0.1],
  ['mec', 'tur', -0.1], ['aus', 'chn', -0.15], ['can', 'rus', -0.1], ['arg', 'gbr', -0.2], ['afu', 'egy', -0.05], ['apg', 'pak', -0.1], ['egy', 'tur', -0.1],
];
const AFFINITY: Record<string, Record<string, number>> = {};
for (const [a, b, v] of AFFINITY_LIST) {
  (AFFINITY[a] ??= {})[b] = v;
  (AFFINITY[b] ??= {})[a] = v;
}

export function affinity(a: string, b: string): number {
  return AFFINITY[a]?.[b] ?? 0;
}

export const INITIAL_PACTS: [string, string][] = [
  ['gbr', 'usa'], ['jpn', 'usa'], ['kor', 'usa'], ['eu', 'gbr'], ['bra', 'lac'],
  ['can', 'usa'], ['aus', 'gbr'], ['mec', 'sau'], ['kaz', 'rus'], ['chn', 'pak'],
];

// ---------------------------------------------------------------------------
// Geography
// ---------------------------------------------------------------------------
let NEIGHBOURS: Set<string> | null = null;

/** Pairs of states whose territory touches or lies within a narrow strait of each other. */
function neighbourPairs(): Set<string> {
  if (NEIGHBOURS) return NEIGHBOURS;
  const g = worldGrid();
  const set = new Set<string>();
  const R = 3;
  for (let y = 0; y < WORLD_H; y++) {
    for (let x = 0; x < WORLD_W; x++) {
      const v = g[y * WORLD_W + x];
      if (v < 2) continue;
      for (let dy = 0; dy <= R; dy++) {
        const yy = y + dy;
        if (yy >= WORLD_H) break;
        for (let dx = -R; dx <= R; dx++) {
          const w = g[yy * WORLD_W + ((x + dx + WORLD_W) % WORLD_W)];
          if (w < 2 || w === v) continue;
          const a = NATION_ORDER[v - 2], b = NATION_ORDER[w - 2];
          set.add(a < b ? `${a}|${b}` : `${b}|${a}`);
        }
      }
    }
  }
  NEIGHBOURS = set;
  return set;
}

export function areNeighbours(a: string, b: string): boolean {
  return neighbourPairs().has(a < b ? `${a}|${b}` : `${b}|${a}`);
}

// ---------------------------------------------------------------------------
// State access
// ---------------------------------------------------------------------------
/** Fill in anything a new or older campaign lacks. Safe to call at any time. */
export function ensureGeo(s: GameState): void {
  const sec = s.security;
  if (!sec.disputes) sec.disputes = [];
  if (!sec.warLog) sec.warLog = [];
  if (sec.nuclearRisk === undefined) sec.nuclearRisk = 0.02;
  if (sec.launchDisruption === undefined) sec.launchDisruption = 0;
  if (!sec.pacts) {
    sec.pacts = [];
    if (s.day <= 31) for (const [a, b] of INITIAL_PACTS) if (s.nations[a] && s.nations[b]) sec.pacts.push({ a, b, since: 0 });
  }
  for (const id in s.nations) {
    const n = s.nations[id];
    if (!n.government) {
      n.government = INITIAL_GOV[id] ?? 'democracy';
      n.governmentSince = 0;
    }
    if (n.warExhaustion === undefined) n.warExhaustion = 0;
    if (!n.diplomacy) n.diplomacy = {};
    if (n.refugees === undefined) n.refugees = 0;
  }
  if (s.une.delegation.diplomacy === undefined) s.une.delegation.diplomacy = false;
}

const rel = (s: GameState, a: string, b: string): number => s.nations[a]?.relations[b] ?? 0;

function setRel(s: GameState, a: string, b: string, v: number): void {
  const c = clamp(v, -1, 1);
  s.nations[a].relations[b] = c;
  s.nations[b].relations[a] = c;
}

function bumpRel(s: GameState, a: string, b: string, d: number): void {
  setRel(s, a, b, rel(s, a, b) + d);
}

export function hasPact(s: GameState, a: string, b: string): boolean {
  return (s.security.pacts ?? []).some((p) => (p.a === a && p.b === b) || (p.a === b && p.b === a));
}

export function pactPartners(s: GameState, id: string): string[] {
  const out: string[] = [];
  for (const p of s.security.pacts ?? []) {
    if (p.a === id) out.push(p.b);
    else if (p.b === id) out.push(p.a);
  }
  return out.sort();
}

export function sideA(w: War): string[] {
  return [w.a, ...(w.alliesA ?? [])];
}

export function sideB(w: War): string[] {
  return [w.b, ...(w.alliesB ?? [])];
}

/** How a state is involved in a war: as one of the two principals, as an ally, or not at all. */
export function warRole(w: War, id: string): { side: 'a' | 'b'; principal: boolean } | null {
  if (w.a === id) return { side: 'a', principal: true };
  if (w.b === id) return { side: 'b', principal: true };
  if (w.alliesA?.includes(id)) return { side: 'a', principal: false };
  if (w.alliesB?.includes(id)) return { side: 'b', principal: false };
  return null;
}

export function warsOf(s: GameState, id: string): War[] {
  return s.security.wars.filter((w) => warRole(w, id));
}

export function atWar(s: GameState, a: string, b: string): boolean {
  return s.security.wars.some((w) => {
    const ra = warRole(w, a), rb = warRole(w, b);
    return !!ra && !!rb && ra.side !== rb.side;
  });
}

export function isSanctioned(s: GameState, n: Nation): boolean {
  return (n.sanctionedUntil ?? 0) > s.day;
}

/** Annual GDP growth a state loses to fighting and to sanctions. */
export function warGrowthHit(s: GameState, id: string): number {
  let hit = 0;
  for (const w of s.security.wars) {
    const r = warRole(w, id);
    if (r) hit -= (r.principal ? 0.08 : 0.025) * w.intensity;
  }
  const n = s.nations[id];
  if (n && isSanctioned(s, n)) hit -= 0.015;
  return hit;
}

/** Change to the share of its assessment a state pays. */
export function complianceAdjust(s: GameState, n: Nation): number {
  let d = GOVERNMENT[governmentOf(n)].compliance;
  for (const w of s.security.wars) {
    const r = warRole(w, n.id);
    if (r) d -= (r.principal ? 0.35 : 0.12) * w.intensity;
  }
  if (isSanctioned(s, n)) d -= 0.3;
  if ((n.diplomacy?.pressureUntil ?? 0) > s.day) d += 0.15;
  return d;
}

/** Pull of the form of government on its support for the UNE. */
export function governmentSupportBias(n: Nation): number {
  return GOVERNMENT[governmentOf(n)].support;
}

/** Share of Earth's launch capacity unavailable to the UNE because of war and sanctions. */
export function launchDisruption(s: GameState): number {
  return s.security.launchDisruption ?? 0;
}

function computeLaunchDisruption(s: GameState): number {
  let total = 0;
  for (const id in s.nations) total += s.nations[id].launchCapacity;
  if (total <= 0) return 0;
  const lost: Record<string, number> = {};
  for (const w of s.security.wars) {
    for (const id of [...sideA(w), ...sideB(w)]) {
      const r = warRole(w, id)!;
      const f = w.intensity * (r.principal ? 0.75 : 0.3) * (w.sanctuary ? 0.5 : 1);
      lost[id] = Math.max(lost[id] ?? 0, f);
    }
  }
  for (const id in s.nations) if (isSanctioned(s, s.nations[id])) lost[id] = Math.max(lost[id] ?? 0, 0.6);
  let d = 0;
  const bd = new BD('share', 'Launch capacity the UNE cannot use: spaceports in states at war fly military payloads or stand idle, and sanctioned states are shut out of federal contracts.');
  for (const id of Object.keys(lost).sort()) {
    const part = (s.nations[id].launchCapacity / total) * lost[id];
    d += part;
    bd.add(s.nations[id].short, part, id);
  }
  const v = clamp(d, 0, 0.85);
  setExplain(s, 'geo.launchDisruption', bd, v);
  return v;
}

// ---------------------------------------------------------------------------
// Monthly update
// ---------------------------------------------------------------------------
export function geopoliticsMonthly(s: GameState): void {
  ensureGeo(s);
  if (s.gameOver) return;
  governmentsMonthly(s);
  relationsMonthly(s);
  pactsMonthly(s);
  disputesMonthly(s);
  warsMonthly(s);
  nationsAftermath(s);
  nuclearMonthly(s);
  s.security.launchDisruption = computeLaunchDisruption(s);
  if (s.une.delegation.diplomacy) secretariatDiplomacy(s);
}

// --------------------------------------------------------------- Governments
const GOV_HEADLINE: Record<string, (n: Nation) => [string, string]> = {
  coup: (n) => [`Military coup in ${n.short}`, `The armed forces seize power in ${n.name}. The junta suspends the constitution and promises order.`],
  revolution: (n) => [`Government of ${n.short} falls`, `Mass protests bring down the government of ${n.name}. A transitional administration takes charge.`],
  populist: (n) => [`Populists win in ${n.short}`, `Voters in ${n.name} elect a government that campaigned against distant elites and federal assessments.`],
  restored: (n) => [`${n.short} returns to the centre`, `Elections in ${n.name} end the populist period. The new government promises to repair relations abroad.`],
  strongman: (n) => [`${n.short} slides into autocracy`, `The leader of ${n.name} dissolves the opposition and rules by decree.`],
  handover: (n) => [`Junta in ${n.short} steps aside`, `The generals of ${n.name} hand power to a transitional government and set a date for elections.`],
  elections: (n) => [`Free elections in ${n.short}`, `${n.name} holds free elections. A new constitutional government takes office.`],
  reform: (n) => [`${n.short} opens its political system`, `A reform movement inside the government of ${n.name} begins a negotiated transition.`],
  technocrats: (n) => [`Technocrats take charge in ${n.short}`, `${n.name} hands economic and industrial policy to planners and engineers, who favour federal projects.`],
  defeat: (n) => [`Regime of ${n.short} collapses after defeat`, `Defeat in war brings down the government of ${n.name}. A transitional administration sues for peace.`],
};

export function setGovernment(s: GameState, n: Nation, to: GovernmentType, how: string): void {
  const from = governmentOf(n);
  if (from === to) return;
  n.government = to;
  n.governmentSince = s.day;
  // A new leader takes office at the next leadership review
  n.nextLeadershipDay = Math.min(n.nextLeadershipDay, s.day);
  const shift = GOVERNMENT[to].support - GOVERNMENT[from].support;
  n.uneSupport = clamp(n.uneSupport + shift * 0.9, 0.02, 0.98);
  if (to === 'junta' || to === 'transitional') n.stability = clamp(n.stability + (to === 'junta' ? 0.12 : 0.06), 0.1, 1);
  if (to === 'junta') n.military *= 1.1;
  const [title, text] = (GOV_HEADLINE[how] ?? GOV_HEADLINE.revolution)(n);
  const big = n.gdp > 1.5e13 || n.military >= 50;
  addHistory(s, title, text, 'politics', big ? 4 : 3, [n.id]);
  addAlert(s, to === 'junta' || to === 'autocracy' || to === 'populist' ? 'warn' : 'info', `${title}. It is now governed as: ${GOVERNMENT[to].name.toLowerCase()}.`, n.id);
  if (how === 'coup') {
    s.events.flags.geoCoup = n.id;
    s.events.flags.geoCoupDay = s.day;
  }
}

interface CrisisDef {
  title: (n: Nation) => string;
  text: (n: Nation) => string;
  stability: number;
  grievances: number;
  unemployment?: number;
  gdp?: number;
  /** Only where governments answer to voters. */
  open?: boolean;
  climate?: boolean;
}

const CRISES: CrisisDef[] = [
  { title: (n) => `Financial crisis in ${n.short}`, text: (n) => `A banking collapse wipes out savings across ${n.name}. Unemployment surges and the government looks for someone to blame.`, stability: -0.2, grievances: 0.3, unemployment: 0.03, gdp: -0.03 },
  { title: (n) => `General strike in ${n.short}`, text: (n) => `Workers displaced by automation shut down ports, railways and factories across ${n.name}.`, stability: -0.16, grievances: 0.35, unemployment: 0.01 },
  { title: (n) => `Corruption scandal in ${n.short}`, text: (n) => `Leaked files show ministers of ${n.name} taking money from launch contractors. Crowds fill the capital.`, stability: -0.18, grievances: 0.25 },
  { title: (n) => `Food riots in ${n.short}`, text: (n) => `A failed harvest and soaring prices bring riots to the cities of ${n.name}.`, stability: -0.24, grievances: 0.4, climate: true },
  { title: (n) => `Separatist unrest in ${n.short}`, text: (n) => `A province of ${n.name} declares that it will go its own way. The army is sent in.`, stability: -0.22, grievances: 0.2 },
  { title: (n) => `Contested election in ${n.short}`, text: (n) => `Both sides claim victory in ${n.name}. The courts, the streets and the army are all being asked to decide.`, stability: -0.2, grievances: 0.25, open: true },
];

function domesticCrisis(s: GameState, n: Nation): void {
  const g = governmentOf(n);
  const options = CRISES.filter((c) => (!c.open || OPEN.has(g) || g === 'populist') && (!c.climate || s.earth.climateStress > 0.25));
  const c = pick(s, 'geo', options);
  n.stability = clamp(n.stability + c.stability, 0.1, 1);
  n.grievances = clamp(n.grievances + c.grievances, 0, 2);
  if (c.unemployment) n.unemployment = clamp(n.unemployment + c.unemployment, 0.02, 0.4);
  if (c.gdp) n.gdp *= 1 + c.gdp;
  n.diplomacy!.crisisDay = s.day;
  addHistory(s, c.title(n), c.text(n), 'politics', 2, [n.id]);
  addAlert(s, 'warn', `${c.title(n)}. Development aid or a state visit would steady it; left alone, the government may fall.`, n.id);
}

/** When a government falls, how likely the army is to be the one that takes its place. */
function coupChance(n: Nation): number {
  return 0.65 * clamp(n.military / 10, 0.5, 1);
}

function governmentsMonthly(s: GameState): void {
  for (const id of Object.keys(s.nations).sort()) {
    const n = s.nations[id];
    const g = governmentOf(n);
    const yrs = (s.day - (n.governmentSince ?? 0)) / YEAR;
    const bloc = n.states > 1;
    const open: GovernmentType = bloc ? 'union' : 'democracy';
    // Trouble at home: every state has a bad year now and then
    if (rand(s, 'geo') < 0.0028 * UNREST * (1 + s.earth.climateStress) * (g === 'transitional' ? 2 : 1) * (1 + (n.warExhaustion ?? 0) * 2)) domesticCrisis(s, n);
    const r = rand(s, 'geo');
    const votes = g === 'democracy' || g === 'union' || g === 'technocracy';
    const angry = n.grievances > 0.25 || n.unemployment > 0.13 || n.publicOpinion < 0.36;
    if (n.stability < 0.46 && g !== 'junta' && g !== 'transitional' && yrs > 1 && r < (0.012 + (0.46 - n.stability) * 0.12) * FRAGILITY * (votes ? 0.3 : 1)) {
      if (rand(s, 'geo') < coupChance(n)) setGovernment(s, n, 'junta', 'coup');
      else setGovernment(s, n, 'transitional', 'revolution');
    } else if (votes && yrs > 4 && angry && r < 0.009 * UNREST) {
      setGovernment(s, n, 'populist', 'populist');
    } else if (g === 'populist' && yrs > 3 && r < 0.016) {
      if (n.stability < 0.5 && rand(s, 'geo') < 0.3) setGovernment(s, n, 'autocracy', 'strongman');
      else setGovernment(s, n, open, 'restored');
    } else if (g === 'junta' && yrs > 2.5 && r < 0.012) {
      setGovernment(s, n, 'transitional', 'handover');
    } else if (g === 'transitional' && yrs > 1.5 && r < 0.03) {
      if (rand(s, 'geo') < 0.15) setGovernment(s, n, 'autocracy', 'strongman');
      else setGovernment(s, n, open, 'elections');
    } else if (CLOSED.has(g) && g !== 'junta' && yrs > 15 && n.gdp / n.population > 45000 && r < 0.0005) {
      setGovernment(s, n, 'transitional', 'reform');
    } else if ((g === 'democracy' || g === 'oneParty') && yrs > 12 && known(s, 'industrial_ai') && n.unemployment < 0.07 && r < 0.00015) {
      setGovernment(s, n, 'technocracy', 'technocrats');
    } else if (g === 'democracy' && yrs > 6 && n.stability < 0.52 && r < 0.002) {
      setGovernment(s, n, 'autocracy', 'strongman');
    }
  }
}

// ----------------------------------------------------------------- Relations
/** The level the relations of two states settle at if nothing disturbs them. */
export function relationTarget(s: GameState, a: string, b: string): number {
  const na = s.nations[a], nb = s.nations[b];
  const ga = governmentOf(na), gb = governmentOf(nb);
  let t = 0.25 + affinity(a, b) + cosine(na.ideology, nb.ideology) * 0.15;
  if (ga === gb) t += 0.06;
  if ((OPEN.has(ga) && CLOSED.has(gb)) || (CLOSED.has(ga) && OPEN.has(gb))) t -= 0.1;
  if (ga === 'populist' || gb === 'populist') t -= 0.05;
  if (ga === 'junta' || gb === 'junta') t -= 0.08;
  if (hasPact(s, a, b)) t += 0.25;
  if (na.member && nb.member) t += 0.05;
  t -= (s.security.tension - 0.3) * 0.3;
  for (const d of s.security.disputes ?? []) if ((d.a === a && d.b === b) || (d.a === b && d.b === a)) t -= d.heat * 0.4;
  for (const w of s.security.wars) {
    const ra = warRole(w, a), rb = warRole(w, b);
    if (!ra || !rb) continue;
    if (ra.side === rb.side) t += 0.3;
    else t = ra.principal && rb.principal ? -1 : Math.min(t, -0.6);
  }
  return clamp(t, -1, 0.95);
}

function relationsMonthly(s: GameState): void {
  const ids = Object.keys(s.nations).sort();
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = ids[i], b = ids[j];
      const cur = rel(s, a, b);
      const t = relationTarget(s, a, b);
      setRel(s, a, b, cur + (t - cur) * 0.025 + gaussian(s, 'geo') * 0.028);
    }
  }
}

// --------------------------------------------------------------------- Pacts
function pactsMonthly(s: GameState): void {
  const sec = s.security;
  const ids = Object.keys(s.nations).sort();
  // Broken friendships
  const kept = [];
  for (const p of sec.pacts!) {
    const r = rel(s, p.a, p.b);
    if (r < 0.12 || atWar(s, p.a, p.b) || !s.nations[p.a] || !s.nations[p.b]) {
      addHistory(s, `${s.nations[p.a].short}–${s.nations[p.b].short} pact collapses`, `${s.nations[p.a].name} and ${s.nations[p.b].name} end their mutual defence pact.`, 'politics', 2, [p.a, p.b]);
      continue;
    }
    kept.push(p);
  }
  sec.pacts = kept;
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = ids[i], b = ids[j];
      if (rel(s, a, b) < 0.64 || hasPact(s, a, b)) continue;
      if (pactPartners(s, a).length >= 3 || pactPartners(s, b).length >= 3) continue;
      if (!chance(s, 'geo', 0.012 * CROWDING)) continue;
      sec.pacts.push({ a, b, since: s.day });
      addHistory(s, `${s.nations[a].short} and ${s.nations[b].short} sign a defence pact`, `${s.nations[a].name} and ${s.nations[b].name} promise to come to each other's aid if attacked.`, 'politics', 2, [a, b]);
    }
  }
}

// ------------------------------------------------------------------ Disputes
interface IssueDef {
  id: string;
  label: string;
  neighbours?: boolean;
  space?: boolean;
}

export const ISSUES: IssueDef[] = [
  { id: 'border', label: 'a disputed border', neighbours: true },
  { id: 'water', label: 'shared rivers and water rights', neighbours: true },
  { id: 'refugees', label: 'refugees crossing the frontier', neighbours: true },
  { id: 'minority', label: 'the treatment of a minority across the border', neighbours: true },
  { id: 'sea', label: 'sea lanes and fishing grounds' },
  { id: 'trade', label: 'tariffs and an export embargo' },
  { id: 'cyber', label: 'a cyberattack on power grids and banks' },
  { id: 'resources', label: 'seabed and polar resource claims' },
  { id: 'orbit', label: 'orbital slots and an anti-satellite test', space: true },
  { id: 'lunar', label: 'overlapping claims near the lunar poles', space: true },
];

export function issueLabel(id: string): string {
  return ISSUES.find((x) => x.id === id)?.label ?? id;
}

/** Whether two states are close or powerful enough to come to blows. */
function inContact(s: GameState, a: string, b: string): number {
  if (areNeighbours(a, b)) return 1;
  const ma = s.nations[a].military, mb = s.nations[b].military;
  if (ma >= 50 && mb >= 50) return 0.8;
  // A great power reaches across the world, but it picks its quarrels with states that count
  if (ma >= 50 || mb >= 50) return Math.min(ma, mb) >= 12 ? 0.35 : 0.12;
  return 0.04;
}

/**
 * How much of its old chance of a quarrel a pair keeps. The pairs that have multiplied are the
 * ones with a lesser state in them, so those give up the most. The rivalries of the great
 * powers give up the least: they still drive most of the world's wars, and its nuclear risk.
 */
function crowding(s: GameState, a: string, b: string): number {
  const great = (s.nations[a].military >= 50 ? 1 : 0) + (s.nations[b].military >= 50 ? 1 : 0);
  return CROWDING ** (great === 2 ? 0.5 : great === 1 ? 0.8 : 2);
}

function aggression(s: GameState, a: string, b: string): number {
  return (GOVERNMENT[governmentOf(s.nations[a])].aggression + GOVERNMENT[governmentOf(s.nations[b])].aggression) / 2;
}

function disputeBetween(s: GameState, a: string, b: string): Dispute | undefined {
  return s.security.disputes!.find((d) => (d.a === a && d.b === b) || (d.a === b && d.b === a));
}

export function openDispute(s: GameState, a: string, b: string, issue?: string, heat?: number): Dispute | null {
  if (a === b || !s.nations[a] || !s.nations[b] || disputeBetween(s, a, b) || atWar(s, a, b)) return null;
  const near = areNeighbours(a, b);
  const space = s.nations[a].offworldInterest > 0.35 && s.nations[b].offworldInterest > 0.35;
  const options = ISSUES.filter((x) => (!x.neighbours || near) && (!x.space || space));
  const iss = issue ?? pick(s, 'geo', options).id;
  const d: Dispute = { id: nextId(s, 'dsp'), a, b, startDay: s.day, issue: iss, heat: heat ?? 0.3 + rand(s, 'geo') * 0.2 };
  s.security.disputes!.push(d);
  bumpRel(s, a, b, -0.08);
  addHistory(s, `${s.nations[a].short}–${s.nations[b].short} dispute`, `${s.nations[a].name} and ${s.nations[b].name} fall out over ${issueLabel(iss)}. Ambassadors are recalled.`, 'security', 2, [a, b]);
  addAlert(s, 'warn', `Dispute: ${s.nations[a].short} and ${s.nations[b].short} quarrel over ${issueLabel(iss)}.`, d.id);
  return d;
}

function disputesMonthly(s: GameState): void {
  const sec = s.security;
  const ids = Object.keys(s.nations).sort();
  const legit = s.une.metrics.legitimacy ?? 0.6;
  // New disputes
  if (sec.disputes!.length < 3) {
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = ids[i], b = ids[j];
        const r = rel(s, a, b);
        if (r > 0.45 || hasPact(s, a, b) || disputeBetween(s, a, b) || atWar(s, a, b)) continue;
        const p = 0.004 * crowding(s, a, b) * clamp((0.5 - r) / 0.5, 0.05, 1.5) * inContact(s, a, b) * aggression(s, a, b) * (0.5 + s.security.tension);
        if (rand(s, 'geo') < p && sec.disputes!.length < 3) openDispute(s, a, b);
      }
    }
  }
  // Running disputes heat up or cool down
  const arms = s.laws.arms_control ? 0.006 : 0;
  for (const d of [...sec.disputes!]) {
    const na = s.nations[d.a], nb = s.nations[d.b];
    if (!na || !nb) {
      sec.disputes = sec.disputes!.filter((x) => x !== d);
      continue;
    }
    const drift = 0.016 * aggression(s, d.a, d.b) * (0.5 + s.security.tension) - 0.012 - rel(s, d.a, d.b) * 0.02 - legit * 0.008 - arms + gaussian(s, 'geo') * 0.035;
    d.heat = clamp(d.heat + drift, 0, 1);
    if (d.heat >= 0.72 && !d.crisisDay) {
      d.crisisDay = s.day;
      addAlert(s, 'crit', `Crisis: ${na.short} and ${nb.short} mobilise over ${issueLabel(d.issue)}. War is close.`, d.id);
    }
    if (d.heat >= 1) {
      sec.disputes = sec.disputes!.filter((x) => x !== d);
      // The more aggressive government strikes first
      const ga = GOVERNMENT[governmentOf(na)].aggression * (0.8 + rand(s, 'geo') * 0.4);
      const gb = GOVERNMENT[governmentOf(nb)].aggression * (0.8 + rand(s, 'geo') * 0.4);
      startWar(s, d.a, d.b, d.issue, ga >= gb ? 'a' : 'b');
    } else if (d.heat <= 0.02 && s.day - d.startDay > 120) {
      sec.disputes = sec.disputes!.filter((x) => x !== d);
      bumpRel(s, d.a, d.b, 0.12);
      addHistory(s, `${na.short}–${nb.short} dispute settled`, `${na.name} and ${nb.name} settle their quarrel over ${issueLabel(d.issue)}.`, 'security', 2, [d.a, d.b]);
    }
  }
}

// ---------------------------------------------------------------------- Wars
export function startWar(s: GameState, a: string, b: string, cause: string, aggressor: 'a' | 'b' = 'a'): War {
  const na = s.nations[a], nb = s.nations[b];
  const w: War = {
    id: nextId(s, 'war'), a, b, startDay: s.day, intensity: 0.45, name: `${na.short}–${nb.short} War`, cause, aggressor,
    alliesA: [], alliesB: [], progress: 0, casualties: 0, refugees: 0, talks: 0, stance: 'neutral', satellitesLost: 0, aidGiven: 0,
  };
  // Pact partners honour their promises, mostly, and more readily for the side that was attacked
  const taken = new Set([a, b]);
  for (const [who, list, attacked] of [[a, w.alliesA!, aggressor === 'b'], [b, w.alliesB!, aggressor === 'a']] as [string, string[], boolean][]) {
    const other = who === a ? b : a;
    for (const p of pactPartners(s, who)) {
      if (taken.has(p) || list.length >= 2) continue;
      if (hasPact(s, p, other) || rel(s, p, other) > 0.45) continue;
      if (rand(s, 'geo') < (attacked ? 0.7 : 0.35)) {
        list.push(p);
        taken.add(p);
      }
    }
  }
  s.security.wars.push(w);
  setRel(s, a, b, -1);
  const allies = [...w.alliesA!, ...w.alliesB!].map((x) => s.nations[x].short);
  const attacker = aggressor === 'a' ? na : nb, defender = aggressor === 'a' ? nb : na;
  addHistory(
    s,
    `War between ${na.short} and ${nb.short}`,
    `Talks over ${issueLabel(cause)} collapse and ${attacker.name} attacks ${defender.name}.${allies.length ? ` ${allies.join(', ')} ${allies.length > 1 ? 'are' : 'is'} drawn in under defence pacts.` : ''} Spaceports close to civilian traffic and military satellites are being targeted.`,
    'security', 5, [a, b],
  );
  addAlert(s, 'crit', `War: ${attacker.short} attacks ${defender.short}. Assessments, launch capacity and colony funding from the states involved will suffer.`, w.id);
  s.earth.orbitalObjects += 0.2;
  s.events.flags.warStarted = s.day;
  s.events.flags.warsFought = ((s.events.flags.warsFought as number) ?? 0) + 1;
  return w;
}

function sidePower(s: GameState, w: War, side: 'a' | 'b'): number {
  let p = 0;
  for (const id of side === 'a' ? sideA(w) : sideB(w)) {
    const n = s.nations[id];
    if (!n) continue;
    const principal = id === w.a || id === w.b;
    p += n.military * (0.5 + 0.5 * n.stability) * (1 - 0.6 * (n.warExhaustion ?? 0)) * (1 + Math.log10(Math.max(1, n.gdp / 1e12)) * 0.15) * (principal ? 1 : 0.5) * (isSanctioned(s, n) ? 0.85 : 1);
  }
  if ((side === 'a' && w.stance === 'backA') || (side === 'b' && w.stance === 'backB')) p *= 1.15;
  return Math.max(0.1, p);
}

export function warOdds(s: GameState, w: War): number {
  const pa = sidePower(s, w, 'a'), pb = sidePower(s, w, 'b');
  return (pa - pb) / (pa + pb);
}

function endWar(s: GameState, w: War, outcome: 'negotiated' | 'victoryA' | 'victoryB' | 'stalemate'): void {
  const na = s.nations[w.a], nb = s.nations[w.b];
  s.security.wars = s.security.wars.filter((x) => x !== w);
  const years = ((s.day - w.startDay) / YEAR).toFixed(1);
  const dead = Math.round(w.casualties ?? 0).toLocaleString('en-US');
  const uneRole = w.stance === 'mediating' || w.peacekeepers || (w.lastMediationDay ?? -1e9) > s.day - 400;
  let label = '';
  if (outcome === 'negotiated') {
    label = 'Negotiated peace';
    setRel(s, w.a, w.b, -0.1);
    addHistory(s, `Peace between ${na.short} and ${nb.short}`, `After ${years} years and ${dead} dead, ${na.name} and ${nb.name} sign a peace treaty${uneRole ? ' brokered by the UNE' : ''}.`, 'security', 4, [w.a, w.b]);
    if (uneRole) {
      s.events.flags.recentSuccess = ((s.events.flags.recentSuccess as number) ?? 0) + 0.6;
      s.une.politicalCapital += 15;
      na.uneSupport = clamp(na.uneSupport + 0.05, 0, 1);
      nb.uneSupport = clamp(nb.uneSupport + 0.05, 0, 1);
    }
  } else if (outcome === 'stalemate') {
    label = 'Armistice';
    setRel(s, w.a, w.b, -0.35);
    addHistory(s, `Armistice between ${na.short} and ${nb.short}`, `Exhausted after ${years} years and ${dead} dead, ${na.name} and ${nb.name} stop fighting along the front line. Nothing is settled.`, 'security', 3, [w.a, w.b]);
  } else {
    const win = outcome === 'victoryA' ? na : nb, lose = outcome === 'victoryA' ? nb : na;
    label = `${win.short} victory`;
    setRel(s, w.a, w.b, -0.45);
    lose.stability = clamp(lose.stability - 0.2, 0.1, 1);
    lose.gdp *= 0.95;
    lose.military *= 0.7;
    win.stability = clamp(win.stability + 0.05, 0.1, 1);
    win.military *= 0.9;
    addHistory(s, `${win.short} defeats ${lose.short}`, `After ${years} years and ${dead} dead, ${lose.name} accepts the terms of ${win.name}.`, 'security', 4, [w.a, w.b]);
    if (rand(s, 'geo') < 0.6 && governmentOf(lose) !== 'transitional') setGovernment(s, lose, 'transitional', 'defeat');
    // A federation that backed the loser, or watched an aggressor win, looks weak
    const aggressorWon = (w.aggressor === 'a') === (outcome === 'victoryA');
    if (aggressorWon && w.stance !== (outcome === 'victoryA' ? 'backA' : 'backB')) s.events.flags.recentFailure = ((s.events.flags.recentFailure as number) ?? 0) + 0.4;
  }
  if (w.stance === 'neutral' && !uneRole && s.day - w.startDay > YEAR) s.events.flags.recentFailure = ((s.events.flags.recentFailure as number) ?? 0) + 0.3;
  const rec: WarRecord = { name: w.name ?? `${na.short}–${nb.short} War`, a: w.a, b: w.b, startDay: w.startDay, endDay: s.day, outcome: label, casualties: w.casualties ?? 0 };
  s.security.warLog!.push(rec);
  if (s.security.warLog!.length > 40) s.security.warLog!.shift();
  addAlert(s, 'info', `${rec.name} ends: ${label.toLowerCase()}.`, w.id);
}

function warsMonthly(s: GameState): void {
  const legit = s.une.metrics.legitimacy ?? 0.6;
  for (const w of [...s.security.wars]) {
    const na = s.nations[w.a], nb = s.nations[w.b];
    if (!na || !nb) {
      s.security.wars = s.security.wars.filter((x) => x !== w);
      continue;
    }
    // Campaigns from before this system kept less detail
    w.progress ??= 0;
    w.talks ??= 0;
    w.casualties ??= 0;
    w.refugees ??= 0;
    w.stance ??= 'neutral';
    w.name ??= `${na.short}–${nb.short} War`;
    const parts = [...sideA(w), ...sideB(w)];
    const adv = warOdds(s, w);
    w.progress = clamp(w.progress + adv * 0.08 * w.intensity + gaussian(s, 'geo') * 0.03, -1, 1);
    let exA = 0, exB = 0;
    for (const id of parts) {
      const n = s.nations[id];
      const r = warRole(w, id)!;
      const losing = (r.side === 'a' ? -1 : 1) * w.progress > 0.3;
      n.warExhaustion = clamp((n.warExhaustion ?? 0) + 0.016 * w.intensity * (r.principal ? 1 : 0.45) * (losing ? 1.4 : 1) * (isSanctioned(s, n) ? 1.3 : 1), 0, 1);
      n.stability = clamp(n.stability - 0.004 * w.intensity * (r.principal ? 1 : 0.4), 0.1, 1);
      // War budgets swallow the space programme, and with it the money that kept colonies supplied
      n.spaceFunds *= 1 - (r.principal ? 0.05 : 0.02) * w.intensity;
      n.offworldInterest = clamp(n.offworldInterest + 0.0015 * w.intensity, 0, 1);
      n.grievances = clamp(n.grievances + (w.stance === 'neutral' && !w.peacekeepers ? 0.004 : 0), 0, 2);
      if (id === w.a) exA = n.warExhaustion;
      if (id === w.b) exB = n.warExhaustion;
    }
    // Intensity: stalemates grind on, exhaustion, talks and peacekeepers wind them down
    const esc = gaussian(s, 'geo') * 0.04 + 0.012 * (1 - Math.abs(w.progress)) - 0.03 * w.talks - (w.peacekeepers ? 0.03 : 0) - 0.02 * ((exA + exB) / 2) + (s.security.tension - 0.4) * 0.01;
    w.intensity = clamp(w.intensity + esc, 0.05, 1);
    const people = na.population + nb.population;
    const dead = people * 3e-5 * w.intensity * w.intensity * (w.peacekeepers ? 0.6 : 1);
    w.casualties += dead;
    na.population -= dead * 0.5;
    nb.population -= dead * 0.5;
    const fled = dead * 9;
    w.refugees += fled;
    // The displaced shelter in neighbouring states
    const hosts = Object.keys(s.nations).sort().filter((id) => !warRole(w, id) && (areNeighbours(id, w.a) || areNeighbours(id, w.b)));
    for (const id of hosts) s.nations[id].refugees = (s.nations[id].refugees ?? 0) + fled / hosts.length;
    // Orbit
    if (!w.sanctuary && w.intensity > 0.5 && chance(s, 'geo', 0.05 * w.intensity)) {
      const add = 0.12 + rand(s, 'geo') * 0.2;
      s.earth.orbitalObjects += add;
      w.satellitesLost = (w.satellitesLost ?? 0) + 1;
      s.events.flags.asatDay = s.day;
      addHistory(s, 'Anti-satellite strikes', `${na.short} and ${nb.short} destroy each other's military satellites. The debris spreads through low Earth orbit and threatens every launch.`, 'security', 3, [w.a, w.b]);
      addAlert(s, 'crit', `Anti-satellite strikes in the ${w.name} are filling low orbit with debris.`, w.id);
    }
    // Standing by while member states fight costs the federation its authority
    if (w.stance === 'neutral' && !w.peacekeepers) s.events.flags.recentFailure = ((s.events.flags.recentFailure as number) ?? 0) + 0.012 * w.intensity;
    if (w.peacekeepers) {
      debit(s, 'une', PEACEKEEPING_COST / 12, 'Peacekeeping');
      if (chance(s, 'geo', 0.025 * w.intensity)) {
        s.events.flags.recentFailure = ((s.events.flags.recentFailure as number) ?? 0) + 0.08;
        addHistory(s, 'Peacekeepers killed', `UNE peacekeepers die in an ambush in the ${w.name}. Member states ask what the mission is for.`, 'security', 2, [w.a, w.b]);
      }
      const usf = s.une.institutions.securityForces;
      if (!usf?.active) w.peacekeepers = false;
    }
    // Talks: the worn-out want a way out; a mediator gives them one
    const backing = w.stance === 'backA' || w.stance === 'backB';
    w.talks = clamp(w.talks + 0.03 * ((exA + exB) / 2) + (w.stance === 'mediating' ? 0.012 * (0.4 + legit) : 0) + (w.peacekeepers ? 0.006 : 0) - (w.intensity > 0.8 ? 0.008 : 0) - (backing ? 0.004 : 0), 0, 1);
    const years = (s.day - w.startDay) / YEAR;
    if (w.talks >= 1) endWar(s, w, 'negotiated');
    else if (w.progress >= 0.999) endWar(s, w, 'victoryA');
    else if (w.progress <= -0.999) endWar(s, w, 'victoryB');
    else if ((exA > 0.85 && exB > 0.85) || years > 9 || w.intensity <= 0.06) endWar(s, w, 'stalemate');
  }
}

/** Recovery, sanctions, refugees and partnerships outside the fighting itself. */
function nationsAftermath(s: GameState): void {
  let refugees = 0;
  for (const id of Object.keys(s.nations).sort()) {
    const n = s.nations[id];
    const fighting = warsOf(s, id).length > 0;
    if (!fighting) n.warExhaustion = Math.max(0, (n.warExhaustion ?? 0) - 0.012);
    // Arms follow fear: states rearm when their neighbours turn hostile and stand down in calm years
    let worst = 0;
    for (const o in n.relations) worst = Math.min(worst, n.relations[o]);
    const base = NATION[id]?.military ?? n.military;
    const want = base * (1 + 0.5 * -worst + 0.4 * (s.security.tension - 0.3) + (fighting ? 0.3 : 0)) * (governmentOf(n) === 'junta' ? 1.2 : 1) * (s.laws.arms_control ? 0.9 : 1);
    n.military += (want - n.military) * 0.01;
    if (isSanctioned(s, n)) {
      n.gdp *= 1 - 0.012 / 12;
      n.grievances = clamp(n.grievances + 0.006, 0, 2);
      n.stability = clamp(n.stability - 0.0015, 0.1, 1);
    } else if (n.sanctionedUntil) {
      n.sanctionedUntil = undefined;
      addAlert(s, 'info', `UNE sanctions on ${n.short} have expired.`, id);
    }
    if ((n.partnershipUntil ?? 0) > s.day && n.member) n.spaceFunds += (n.gdp * n.spaceBudgetShare * 0.3) / 12;
    const r = n.refugees ?? 0;
    if (r > 0) {
      // Hosting the displaced strains a state; some of them look beyond Earth for a new start
      n.grievances = clamp(n.grievances + Math.min(0.01, (r / Math.max(1, n.population)) * 0.5), 0, 2);
      n.offworldInterest = clamp(n.offworldInterest + Math.min(0.002, (r / Math.max(1, n.population)) * 0.1), 0, 1);
      n.refugees = r * 0.985;
      if (n.refugees < 1000) n.refugees = 0;
    }
    refugees += n.refugees ?? 0;
  }
  s.events.flags.refugees = refugees;
}

function nuclearMonthly(s: GameState): void {
  const sec = s.security;
  const legit = s.une.metrics.legitimacy ?? 0.6;
  let target = 0.02;
  const bd = new BD('risk', 'Danger that a war between nuclear powers escalates beyond control.');
  bd.add('Standing arsenals', 0.02);
  for (const w of sec.wars) {
    const ma = Math.max(...sideA(w).map((id) => s.nations[id]?.military ?? 0));
    const mb = Math.max(...sideB(w).map((id) => s.nations[id]?.military ?? 0));
    const both = ma >= 50 && mb >= 50;
    const one = ma >= 50 || mb >= 50;
    // A power facing defeat is the most dangerous
    const desperate = Math.abs(w.progress ?? 0) > 0.6 ? 1.3 : 1;
    const v = (both ? 0.55 : one ? 0.15 : 0.03) * w.intensity * desperate;
    target += v;
    bd.add(w.name ?? 'War', v, w.id);
  }
  const law = s.laws.arms_control ? 0.5 : 1;
  if (law < 1) bd.add('Arms control treaty', -(target - 0.02) * 0.5);
  const moral = (target - 0.02) * law * 0.25 * legit;
  bd.add('UNE authority', -moral);
  target = clamp(0.02 + (target - 0.02) * law - moral, 0.01, 1);
  const prev = sec.nuclearRisk ?? 0.02;
  sec.nuclearRisk = clamp(prev + (target - prev) * 0.08, 0.01, 1);
  bd.note = `Risk moves toward ${(target * 100).toFixed(0)}%. Above 60%, a general exchange becomes possible.`;
  setExplain(s, 'geo.nuclearRisk', bd, sec.nuclearRisk);
  if (sec.nuclearRisk > 0.45 && prev <= 0.45) {
    addHistory(s, 'Nuclear forces on alert', 'Strategic forces go to their highest alert in a century. Only a ceasefire will bring them back down.', 'security', 4);
    addAlert(s, 'crit', 'Nuclear forces are on high alert. End the war or cool it down before it escalates.');
  }
  if (sec.nuclearRisk > 0.6 && chance(s, 'geo', (sec.nuclearRisk - 0.6) * 0.012)) {
    const w = [...sec.wars].sort((x, y) => y.intensity - x.intensity)[0];
    const who = w ? `The war between ${s.nations[w.a].name} and ${s.nations[w.b].name}` : 'A confrontation between great powers';
    s.gameOver = { day: s.day, reason: `${who} escalated to a general nuclear exchange.`, title: 'Global Nuclear War' };
    addHistory(s, 'Global nuclear war', s.gameOver.reason, 'disaster', 5);
  }
}

// ---------------------------------------------------------------------------
// Diplomacy: what the Secretary-General can do
// ---------------------------------------------------------------------------
export const PEACEKEEPING_COST = 1.8e10; // cr per year

export type DiplomacyCommand =
  | { type: 'diplo:summit'; nationId: string }
  | { type: 'diplo:aid'; nationId: string }
  | { type: 'diplo:partnership'; nationId: string }
  | { type: 'diplo:techTransfer'; nationId: string }
  | { type: 'diplo:pressure'; nationId: string }
  | { type: 'diplo:sanction'; nationId: string }
  | { type: 'diplo:liftSanctions'; nationId: string }
  | { type: 'diplo:invite'; nationId: string }
  | { type: 'diplo:mediateDispute'; disputeId: string }
  | { type: 'diplo:arbitrate'; disputeId: string; favor: 'a' | 'b' }
  | { type: 'diplo:brokerPact'; a: string; b: string }
  | { type: 'diplo:mediateWar'; warId: string }
  | { type: 'diplo:peacekeepers'; warId: string; deploy: boolean }
  | { type: 'diplo:sanctuary'; warId: string }
  | { type: 'diplo:humanitarian'; warId: string }
  | { type: 'diplo:stance'; warId: string; stance: 'neutral' | 'backA' | 'backB' };

export interface DiplomacyInfo {
  label: string;
  desc: string;
  /** Political capital spent. */
  pc: number;
  /** Credits spent from the treasury. */
  credits: number;
  /** Why the action is unavailable now, if it is. */
  disabled?: string;
}

const COOLDOWN: Record<string, number> = { summit: 365, aid: 365, techTransfer: 730, pressure: 365, invite: 730, partnership: 365 };

function cooldownLeft(s: GameState, n: Nation, kind: string): number {
  const last = n.diplomacy?.[kind];
  if (last === undefined) return 0;
  return Math.max(0, last + (COOLDOWN[kind] ?? 0) - s.day);
}

const months = (days: number) => `${Math.max(1, Math.ceil(days / 30.4))} month${Math.ceil(days / 30.4) > 1 ? 's' : ''}`;
const diplomats = (s: GameState) => clamp(s.une.institutions.secretariat?.effectiveness ?? 1, 0.3, 1.3);
const legitimacy = (s: GameState) => s.une.metrics.legitimacy ?? 0.6;
const success = (s: GameState, d: number) => (s.events.flags.recentSuccess = ((s.events.flags.recentSuccess as number) ?? 0) + d);
const failure = (s: GameState, d: number) => (s.events.flags.recentFailure = ((s.events.flags.recentFailure as number) ?? 0) + d);
const support = (n: Nation | undefined, d: number) => {
  if (n) n.uneSupport = clamp(n.uneSupport + d, 0, 1);
};

/** Cost, effect and availability of a diplomatic action, for the interface and the command alike. */
export function diplomacyInfo(s: GameState, cmd: DiplomacyCommand): DiplomacyInfo {
  const sec = s.security;
  const pcLeft = s.une.politicalCapital;
  const out = (label: string, desc: string, pc: number, credits: number, why?: string | null): DiplomacyInfo => {
    let disabled = why ?? undefined;
    if (!disabled && pcLeft < pc) disabled = `Needs ${pc} political capital.`;
    if (!disabled && credits > 0 && s.une.treasury < credits && !s.une.bondsAuthorized) disabled = 'The treasury cannot afford it.';
    return { label, desc, pc, credits, disabled };
  };
  const cool = (n: Nation, kind: string) => {
    const left = cooldownLeft(s, n, kind);
    return left > 0 ? `Available again in ${months(left)}.` : null;
  };
  switch (cmd.type) {
    case 'diplo:summit': {
      const n = s.nations[cmd.nationId];
      if (!n) return out('State visit', '', 10, 0, 'Unknown state.');
      return out('State visit', 'The Secretary-General visits in person. The government warms to the UNE and public grievances ease.', 10, 0, cool(n, 'summit'));
    }
    case 'diplo:aid': {
      const n = s.nations[cmd.nationId];
      if (!n) return out('Development aid', '', 0, 0, 'Unknown state.');
      return out('Development aid', 'A federal grant for infrastructure and jobs. It steadies the state and wins over its public.', 0, Math.max(2e9, n.gdp * 0.0004), cool(n, 'aid') ?? (isSanctioned(s, n) ? 'The state is under UNE sanctions.' : null));
    }
    case 'diplo:partnership': {
      const n = s.nations[cmd.nationId];
      if (!n) return out('Space partnership', '', 5, 1e10, 'Unknown state.');
      const why = !n.member ? 'Only member states can join federal space programmes.' : isSanctioned(s, n) ? 'The state is under UNE sanctions.' : (n.partnershipUntil ?? 0) > s.day ? `A partnership runs until ${Math.floor(2048 + (n.partnershipUntil ?? 0) / YEAR)}.` : warsOf(s, n.id).length ? 'The state is at war.' : null;
      return out('Space partnership', 'Co-fund the national space programme for five years. Its space budget, off-world ambitions and support for the UNE all grow.', 5, 1e10, why);
    }
    case 'diplo:techTransfer': {
      const n = s.nations[cmd.nationId];
      if (!n) return out('Technology transfer', '', 10, 0, 'Unknown state.');
      return out('Technology transfer', 'Share federal research. The state grows faster and is grateful; its rivals are not.', 10, 0, cool(n, 'techTransfer') ?? (isSanctioned(s, n) ? 'The state is under UNE sanctions.' : null));
    }
    case 'diplo:pressure': {
      const n = s.nations[cmd.nationId];
      if (!n) return out('Demand payment', '', 15, 0, 'Unknown state.');
      return out('Demand payment', 'Press the state to pay its assessment in full for two years. It pays, and resents it.', 15, 0, !n.member ? 'Not a member state.' : cool(n, 'pressure'));
    }
    case 'diplo:sanction': {
      const n = s.nations[cmd.nationId];
      if (!n) return out('Impose sanctions', '', 20, 0, 'Unknown state.');
      const why = isSanctioned(s, n) ? 'Already under sanctions.' : legitimacy(s) < 0.4 ? 'The UNE lacks the legitimacy to make sanctions stick (needs 40%).' : null;
      return out('Impose sanctions', 'Three years of federal sanctions. Its economy and war effort suffer, it stops paying assessments, its spaceports are closed to federal cargo, and it may leave the UNE.', 20, 0, why);
    }
    case 'diplo:liftSanctions': {
      const n = s.nations[cmd.nationId];
      return out('Lift sanctions', 'End the sanctions early as a gesture of goodwill.', 0, 0, !n ? 'Unknown state.' : !isSanctioned(s, n) ? 'Not under sanctions.' : null);
    }
    case 'diplo:invite': {
      const n = s.nations[cmd.nationId];
      if (!n) return out('Court for membership', '', 15, 0, 'Unknown state.');
      return out('Court for membership', 'A campaign to bring the state back into the UNE. Its public warms to rejoining.', 15, 0, n.member ? 'Already a member state.' : cool(n, 'invite'));
    }
    case 'diplo:mediateDispute': {
      const d = sec.disputes?.find((x) => x.id === cmd.disputeId);
      if (!d) return out('Mediate', '', 15, 0, 'This dispute is over.');
      const left = (d.lastMediationDay ?? -1e9) + 180 - s.day;
      return out('Mediate', `Invite both governments to talks. Chance of progress ${Math.round(mediationChance(s) * 100)}%.`, 15, 0, left > 0 ? `Talks can resume in ${months(left)}.` : null);
    }
    case 'diplo:arbitrate': {
      const d = sec.disputes?.find((x) => x.id === cmd.disputeId);
      if (!d) return out('Court ruling', '', 25, 0, 'This dispute is over.');
      const win = s.nations[cmd.favor === 'a' ? d.a : d.b], lose = s.nations[cmd.favor === 'a' ? d.b : d.a];
      const court = s.une.institutions.court;
      return out(`Rule for ${win.short}`, `The Earth Compact Court rules for ${win.short}. ${lose.short} accepts with a chance of ${Math.round(rulingChance(s, lose) * 100)}%, which ends the dispute. If it defies the court, the crisis deepens.`, 25, 0, !court?.active ? 'The Earth Compact Court is not sitting.' : null);
    }
    case 'diplo:brokerPact': {
      const a = s.nations[cmd.a], b = s.nations[cmd.b];
      if (!a || !b || a === b) return out('Broker a pact', '', 20, 0, 'Choose two states.');
      const why = hasPact(s, a.id, b.id) ? 'They already have a pact.' : atWar(s, a.id, b.id) ? 'They are at war.' : rel(s, a.id, b.id) < 0.3 ? `Relations are too poor (${rel(s, a.id, b.id).toFixed(2)}; needs 0.30).` : pactPartners(s, a.id).length >= 3 || pactPartners(s, b.id).length >= 3 ? 'One of them has all the allies it wants.' : null;
      return out('Broker a pact', `A mutual defence pact between ${a.short} and ${b.short}. They draw closer, and each will join the other's wars.`, 20, 0, why);
    }
    case 'diplo:mediateWar': {
      const w = sec.wars.find((x) => x.id === cmd.warId);
      if (!w) return out('Lead peace talks', '', 30, 0, 'This war is over.');
      const left = (w.lastMediationDay ?? -1e9) + 120 - s.day;
      const why = w.stance === 'backA' || w.stance === 'backB' ? 'The UNE has taken a side and cannot mediate.' : left > 0 ? `The parties will meet again in ${months(left)}.` : null;
      return out('Lead peace talks', 'Bring both sides to the table. Talks advance with the legitimacy of the UNE, and the fighting eases.', 30, 0, why);
    }
    case 'diplo:peacekeepers': {
      const w = sec.wars.find((x) => x.id === cmd.warId);
      if (!w) return out('Peacekeepers', '', 25, 0, 'This war is over.');
      if (!cmd.deploy) return out('Withdraw peacekeepers', 'Bring the mission home.', 0, 0, !w.peacekeepers ? 'No mission is deployed.' : null);
      const usf = s.une.institutions.securityForces;
      const why = w.peacekeepers ? 'A mission is already deployed.' : !usf?.active ? 'Requires the UNE Security Forces.' : w.stance === 'backA' || w.stance === 'backB' ? 'The UNE has taken a side.' : legitimacy(s) < 0.45 ? 'The UNE lacks the legitimacy to deploy (needs 45%).' : null;
      return out('Deploy peacekeepers', `A federal mission separates the armies. It costs ${(PEACEKEEPING_COST / 1e9).toFixed(0)}B cr a year, cuts the fighting and the dying, and will take casualties of its own.`, 25, 0, why);
    }
    case 'diplo:sanctuary': {
      const w = sec.wars.find((x) => x.id === cmd.warId);
      if (!w) return out('Orbital sanctuary', '', 20, 0, 'This war is over.');
      const left = ((s.events.flags[`sanctuaryTry:${w.id}`] as number) ?? -1e9) + 365 - s.day;
      return out('Orbital sanctuary', `Ask both sides to keep the war out of orbit: no strikes on satellites, and half the lost launch capacity restored. Chance of agreement ${Math.round(sanctuaryChance(s, w) * 100)}%.`, 20, 0, w.sanctuary ? 'Already agreed.' : left > 0 ? `They will hear the proposal again in ${months(left)}.` : null);
    }
    case 'diplo:humanitarian': {
      const w = sec.wars.find((x) => x.id === cmd.warId);
      if (!w) return out('Humanitarian relief', '', 0, 0, 'This war is over.');
      const left = ((s.events.flags[`aidDay:${w.id}`] as number) ?? -1e9) + 180 - s.day;
      return out('Humanitarian relief', 'Fund camps, food and medicine for the displaced. Neighbouring states are relieved and citizens everywhere approve.', 0, 3e9 + (w.refugees ?? 0) * 1500, left > 0 ? `The next appeal opens in ${months(left)}.` : null);
    }
    case 'diplo:stance': {
      const w = sec.wars.find((x) => x.id === cmd.warId);
      if (!w) return out('Take a side', '', 20, 0, 'This war is over.');
      if (cmd.stance === 'neutral') return out('Return to neutrality', 'Withdraw federal backing and stand between the parties again.', 0, 0, w.stance === 'neutral' || w.stance === 'mediating' || w.stance === 'peacekeeping' ? 'The UNE has taken no side.' : null);
      const side = cmd.stance === 'backA' ? s.nations[w.a] : s.nations[w.b], other = cmd.stance === 'backA' ? s.nations[w.b] : s.nations[w.a];
      const just = (w.aggressor === 'a') !== (cmd.stance === 'backA');
      return out(`Back ${side.short}`, `Name ${other.short} the aggressor and put federal weight behind ${side.short}. ${side.short} fights with an advantage. ${other.short} will be furious and may leave the UNE. ${just ? `${other.short} did strike first, so most members will accept it.` : `${side.short} struck first: members will see the UNE rewarding aggression.`}`, 20, 0, w.stance === cmd.stance ? 'Already the federal position.' : w.peacekeepers ? 'Withdraw the peacekeepers first.' : null);
    }
  }
}

function mediationChance(s: GameState): number {
  return clamp(0.3 + legitimacy(s) * 0.5 + (diplomats(s) - 1) * 0.2, 0.1, 0.92);
}

function rulingChance(s: GameState, loser: Nation): number {
  return clamp(0.2 + legitimacy(s) * 0.5 + loser.uneSupport * 0.35 - GOVERNMENT[governmentOf(loser)].aggression * 0.08, 0.05, 0.9);
}

function sanctuaryChance(s: GameState, w: War): number {
  return clamp(0.2 + legitimacy(s) * 0.4 + ((s.nations[w.a].uneSupport + s.nations[w.b].uneSupport) / 2) * 0.4 - w.intensity * 0.15, 0.05, 0.9);
}

/** Carry out a diplomatic action. `auto` marks actions the Secretariat takes on its own. */
export function diplomacyCommand(s: GameState, cmd: DiplomacyCommand, auto = false): CommandResult {
  ensureGeo(s);
  const info = diplomacyInfo(s, cmd);
  if (info.disabled) return { ok: false, error: info.disabled };
  s.une.politicalCapital -= info.pc;
  const sec = s.security;
  const by = auto ? 'The Secretariat' : 'The Secretary-General';
  switch (cmd.type) {
    case 'diplo:summit': {
      const n = s.nations[cmd.nationId];
      n.diplomacy!.summit = s.day;
      support(n, 0.04 * diplomats(s));
      n.publicOpinion = clamp(n.publicOpinion + 0.02, 0, 1);
      n.grievances = Math.max(0, n.grievances - 0.05);
      return { ok: true, info: `${n.short} government support rises.` };
    }
    case 'diplo:aid': {
      const n = s.nations[cmd.nationId];
      debit(s, 'une', info.credits, 'Development aid');
      n.diplomacy!.aid = s.day;
      n.stability = clamp(n.stability + 0.04, 0.1, 1);
      n.publicOpinion = clamp(n.publicOpinion + 0.04, 0, 1);
      n.grievances = Math.max(0, n.grievances - 0.1);
      n.unemployment = Math.max(0.02, n.unemployment - 0.003);
      support(n, 0.03);
      return { ok: true, info: `${n.short} is steadier and friendlier.` };
    }
    case 'diplo:partnership': {
      const n = s.nations[cmd.nationId];
      debit(s, 'une', info.credits, 'Space partnerships');
      n.diplomacy!.partnership = s.day;
      n.partnershipUntil = s.day + Math.round(5 * YEAR);
      n.spaceFunds += info.credits;
      n.offworldInterest = clamp(n.offworldInterest + 0.12, 0, 1);
      n.launchCapacity *= 1.03;
      s.earth.launchCapacity += n.launchCapacity * 0.03;
      support(n, 0.04);
      addHistory(s, `Space partnership with ${n.short}`, `The UNE and ${n.name} agree to five years of joint missions and shared launch infrastructure.`, 'politics', 2, [n.id]);
      return { ok: true };
    }
    case 'diplo:techTransfer': {
      const n = s.nations[cmd.nationId];
      n.diplomacy!.techTransfer = s.day;
      n.science *= 1.06;
      n.gdpGrowth += 0.002;
      support(n, 0.05);
      for (const id in s.nations) if (id !== n.id && rel(s, id, n.id) < 0) support(s.nations[id], -0.02);
      return { ok: true, info: `${n.short} is grateful. Its rivals take note.` };
    }
    case 'diplo:pressure': {
      const n = s.nations[cmd.nationId];
      n.diplomacy!.pressure = s.day;
      n.diplomacy!.pressureUntil = s.day + Math.round(2 * YEAR);
      support(n, -0.06);
      n.grievances = clamp(n.grievances + 0.1, 0, 2);
      return { ok: true, info: `${n.short} will pay more of its assessment for two years.` };
    }
    case 'diplo:sanction': {
      const n = s.nations[cmd.nationId];
      n.sanctionedUntil = s.day + Math.round(3 * YEAR);
      n.partnershipUntil = undefined;
      support(n, -0.15);
      n.grievances = clamp(n.grievances + 0.25, 0, 2);
      for (const id of Object.keys(s.nations).sort()) {
        if (id === n.id) continue;
        if (hasPact(s, id, n.id)) support(s.nations[id], -0.04);
        else if (rel(s, id, n.id) < 0) support(s.nations[id], 0.02);
      }
      // Sanctioning the state that started a war is what members expect of the UNE
      const aggressor = sec.wars.some((w) => (w.aggressor === 'a' ? w.a : w.b) === n.id);
      const victim = sec.wars.some((w) => (w.aggressor === 'a' ? w.b : w.a) === n.id);
      if (aggressor) success(s, 0.15);
      else if (victim) failure(s, 0.2);
      addHistory(s, `UNE sanctions ${n.short}`, `${by} imposes federal sanctions on ${n.name}: its spaceports are closed to federal cargo and its assets abroad are frozen.`, 'security', 3, [n.id]);
      return { ok: true };
    }
    case 'diplo:liftSanctions': {
      const n = s.nations[cmd.nationId];
      n.sanctionedUntil = undefined;
      support(n, 0.05);
      addHistory(s, `Sanctions on ${n.short} lifted`, `The UNE ends its sanctions on ${n.name}.`, 'security', 2, [n.id]);
      return { ok: true };
    }
    case 'diplo:invite': {
      const n = s.nations[cmd.nationId];
      n.diplomacy!.invite = s.day;
      n.publicOpinion = clamp(n.publicOpinion + 0.1, 0, 1);
      support(n, 0.1);
      return { ok: true, info: `Opinion in ${n.short} warms to rejoining.` };
    }
    case 'diplo:mediateDispute': {
      const d = sec.disputes!.find((x) => x.id === cmd.disputeId)!;
      d.lastMediationDay = s.day;
      const na = s.nations[d.a], nb = s.nations[d.b];
      // Envoys of the Secretariat carry less weight than the Secretary-General in person
      if (rand(s, 'geo') < mediationChance(s) * (auto ? 0.55 : 1)) {
        d.heat = clamp(d.heat - (auto ? 0.2 : 0.3), 0, 1);
        bumpRel(s, d.a, d.b, 0.05);
        success(s, 0.08);
        addHistory(s, `Talks ease ${na.short}–${nb.short} dispute`, `${by} brings ${na.name} and ${nb.name} to the table over ${issueLabel(d.issue)}. Troops pull back from the frontier.`, 'security', 2, [d.a, d.b]);
        return { ok: true, info: 'The talks made progress.' };
      }
      d.heat = clamp(d.heat - 0.04, 0, 1);
      return { ok: true, info: 'The talks ended without agreement.' };
    }
    case 'diplo:arbitrate': {
      const d = sec.disputes!.find((x) => x.id === cmd.disputeId)!;
      const win = s.nations[cmd.favor === 'a' ? d.a : d.b], lose = s.nations[cmd.favor === 'a' ? d.b : d.a];
      support(win, 0.06);
      support(lose, -0.1);
      lose.grievances = clamp(lose.grievances + 0.15, 0, 2);
      if (rand(s, 'geo') < rulingChance(s, lose)) {
        sec.disputes = sec.disputes!.filter((x) => x !== d);
        bumpRel(s, d.a, d.b, 0.08);
        success(s, 0.15);
        addHistory(s, `Court settles ${win.short}–${lose.short} dispute`, `The Earth Compact Court rules for ${win.name} over ${issueLabel(d.issue)}. ${lose.name} accepts the judgment.`, 'security', 3, [d.a, d.b]);
        return { ok: true, info: `${lose.short} accepted the ruling.` };
      }
      d.heat = clamp(d.heat + 0.12, 0, 1);
      failure(s, 0.15);
      addHistory(s, `${lose.short} defies the Court`, `The Earth Compact Court rules for ${win.name} over ${issueLabel(d.issue)}. ${lose.name} rejects the judgment and the authority of the court.`, 'security', 3, [d.a, d.b]);
      return { ok: true, info: `${lose.short} rejected the ruling. The crisis deepens.` };
    }
    case 'diplo:brokerPact': {
      sec.pacts!.push({ a: cmd.a < cmd.b ? cmd.a : cmd.b, b: cmd.a < cmd.b ? cmd.b : cmd.a, since: s.day, brokered: true });
      bumpRel(s, cmd.a, cmd.b, 0.15);
      support(s.nations[cmd.a], 0.03);
      support(s.nations[cmd.b], 0.03);
      addHistory(s, `${s.nations[cmd.a].short} and ${s.nations[cmd.b].short} sign a defence pact`, `${by} brokers a mutual defence pact between ${s.nations[cmd.a].name} and ${s.nations[cmd.b].name}.`, 'politics', 2, [cmd.a, cmd.b]);
      return { ok: true };
    }
    case 'diplo:mediateWar': {
      const w = sec.wars.find((x) => x.id === cmd.warId)!;
      w.lastMediationDay = s.day;
      if (w.stance === 'neutral' || !w.stance) w.stance = 'mediating';
      const gain = (0.1 + 0.3 * legitimacy(s)) * diplomats(s) * (0.7 + rand(s, 'geo') * 0.6) * (auto ? 0.6 : 1);
      w.talks = clamp((w.talks ?? 0) + gain, 0, 1);
      w.intensity = clamp(w.intensity - 0.08 * legitimacy(s), 0.05, 1);
      return { ok: true, info: `Peace talks advance to ${Math.round(w.talks * 100)}%.` };
    }
    case 'diplo:peacekeepers': {
      const w = sec.wars.find((x) => x.id === cmd.warId)!;
      if (!cmd.deploy) {
        w.peacekeepers = false;
        if (w.stance === 'peacekeeping') w.stance = 'mediating';
        addHistory(s, 'Peacekeepers withdrawn', `The UNE mission in the ${w.name} goes home.`, 'security', 2, [w.a, w.b]);
        return { ok: true };
      }
      w.peacekeepers = true;
      w.stance = 'peacekeeping';
      w.intensity = clamp(w.intensity - 0.1, 0.05, 1);
      addHistory(s, 'UNE peacekeepers deployed', `${by} sends the Security Forces to separate the armies of ${s.nations[w.a].name} and ${s.nations[w.b].name}.`, 'security', 3, [w.a, w.b]);
      return { ok: true };
    }
    case 'diplo:sanctuary': {
      const w = sec.wars.find((x) => x.id === cmd.warId)!;
      s.events.flags[`sanctuaryTry:${w.id}`] = s.day;
      if (rand(s, 'geo') < sanctuaryChance(s, w)) {
        w.sanctuary = true;
        success(s, 0.1);
        addHistory(s, 'Orbital sanctuary agreed', `${s.nations[w.a].name} and ${s.nations[w.b].name} agree to keep their war out of orbit. Civilian launches resume from most spaceports.`, 'security', 3, [w.a, w.b]);
        return { ok: true, info: 'Both sides agreed.' };
      }
      return { ok: true, info: 'The proposal was rejected.' };
    }
    case 'diplo:humanitarian': {
      const w = sec.wars.find((x) => x.id === cmd.warId)!;
      debit(s, 'une', info.credits, 'Humanitarian relief');
      s.events.flags[`aidDay:${w.id}`] = s.day;
      w.aidGiven = (w.aidGiven ?? 0) + info.credits;
      w.refugees = (w.refugees ?? 0) * 0.6;
      for (const id in s.nations) {
        const n = s.nations[id];
        n.refugees = (n.refugees ?? 0) * 0.6;
        n.publicOpinion = clamp(n.publicOpinion + (warRole(w, id) ? 0.03 : 0.01), 0, 1);
      }
      success(s, 0.08);
      return { ok: true, info: 'Relief is reaching the displaced.' };
    }
    case 'diplo:stance': {
      const w = sec.wars.find((x) => x.id === cmd.warId)!;
      if (cmd.stance === 'neutral') {
        w.stance = 'neutral';
        return { ok: true };
      }
      const backedA = cmd.stance === 'backA';
      w.stance = cmd.stance;
      w.talks = (w.talks ?? 0) * 0.5;
      for (const id of sideA(w)) {
        const principal = id === w.a;
        support(s.nations[id], (backedA ? 0.12 : -0.25) * (principal ? 1 : 0.5));
        if (!backedA) s.nations[id].grievances = clamp(s.nations[id].grievances + (principal ? 0.4 : 0.15), 0, 2);
      }
      for (const id of sideB(w)) {
        const principal = id === w.b;
        support(s.nations[id], (backedA ? -0.25 : 0.12) * (principal ? 1 : 0.5));
        if (backedA) s.nations[id].grievances = clamp(s.nations[id].grievances + (principal ? 0.4 : 0.15), 0, 2);
      }
      const just = (w.aggressor === 'a') !== backedA;
      if (just) success(s, 0.15);
      else failure(s, 0.4);
      const side = s.nations[backedA ? w.a : w.b], other = s.nations[backedA ? w.b : w.a];
      addHistory(s, `UNE backs ${side.short}`, `${by} names ${other.name} the aggressor in the ${w.name} and puts federal weight behind ${side.name}.`, 'security', 4, [w.a, w.b]);
      return { ok: true };
    }
  }
}

/** The Secretariat handles crises itself when diplomacy is delegated to it. */
function secretariatDiplomacy(s: GameState): void {
  const sec = s.security;
  const pc = () => s.une.politicalCapital;
  for (const w of [...sec.wars].sort((a, b) => b.intensity - a.intensity)) {
    if (pc() >= 45 && w.stance !== 'backA' && w.stance !== 'backB') diplomacyCommand(s, { type: 'diplo:mediateWar', warId: w.id }, true);
    if (pc() >= 60 && !w.sanctuary) diplomacyCommand(s, { type: 'diplo:sanctuary', warId: w.id }, true);
    if ((w.refugees ?? 0) > 5e5 && s.une.treasury > 6e10) diplomacyCommand(s, { type: 'diplo:humanitarian', warId: w.id }, true);
  }
  for (const d of [...sec.disputes!].sort((a, b) => b.heat - a.heat)) {
    // The Secretariat waits for a crisis before it spends political capital on a quarrel
    if (d.heat >= 0.72 && pc() >= 30 && s.day - (d.lastMediationDay ?? -1e9) >= 540) diplomacyCommand(s, { type: 'diplo:mediateDispute', disputeId: d.id }, true);
  }
  if (pc() >= 75) {
    const ids = Object.keys(s.nations).sort().filter((id) => s.nations[id].member && cooldownLeft(s, s.nations[id], 'summit') <= 0);
    ids.sort((a, b) => s.nations[a].uneSupport - s.nations[b].uneSupport || (a < b ? -1 : 1));
    if (ids.length && s.nations[ids[0]].uneSupport < 0.5) diplomacyCommand(s, { type: 'diplo:summit', nationId: ids[0] }, true);
  }
}

// ---------------------------------------------------------------------------
// Summaries for the interface
// ---------------------------------------------------------------------------
export interface WarImpact {
  launchLost: number; // share of Earth launch capacity
  assessmentsLost: number; // cr per year
  coloniesAtRisk: string[]; // settlement ids whose sponsors are fighting
  refugees: number;
  nuclearRisk: number;
}

/** What war and sanctions are costing the UNE right now. */
export function warImpact(s: GameState, assessmentRate = 0.0004): WarImpact {
  let lost = 0;
  const fighting = new Set<string>();
  for (const id in s.nations) {
    const n = s.nations[id];
    if (!n.member) continue;
    let d = 0;
    for (const w of s.security.wars) {
      const r = warRole(w, id);
      if (r) {
        d += (r.principal ? 0.35 : 0.12) * w.intensity;
        fighting.add(id);
      }
    }
    if (isSanctioned(s, n)) d += 0.3;
    lost += n.gdp * assessmentRate * 0.35 * Math.min(d, n.compliance + d);
  }
  const colonies: string[] = [];
  for (const id of Object.keys(s.settlements).sort()) {
    const st = s.settlements[id];
    for (const k in st.sponsors) if (fighting.has(k) && st.sponsors[k] >= 0.2) {
      colonies.push(id);
      break;
    }
  }
  return { launchLost: launchDisruption(s), assessmentsLost: lost, coloniesAtRisk: colonies, refugees: (s.events.flags.refugees as number) ?? 0, nuclearRisk: s.security.nuclearRisk ?? 0 };
}

/** One-word description of how two states get on. */
export function relationWord(v: number): string {
  if (v <= -0.6) return 'hostile';
  if (v <= -0.2) return 'tense';
  if (v < 0.2) return 'cool';
  if (v < 0.5) return 'cordial';
  if (v < 0.75) return 'friendly';
  return 'close';
}
