// Founding settlements and changing their constitutional status.
import type { GameState, CommandResult, Settlement, SiteDef } from '../types';
import { SITE, SITES, registerCustomSites } from '../content/sites';
import { surveySite, landable, arcBetween, MIN_SITE_SEPARATION, suggestName } from '../content/terrain';
import { nextId } from '../core/util';
import { FACILITY, facilityJobs } from '../content/facilities';
import { SETTLEMENT_NAMES } from '../content/misc';
import { TECH } from '../content/techs';
import { mod } from './modifiers';
import { createSettlement, addFacility, addAdults } from './factory';
import { addHistory, debit, actorFunds, known, usable, popOf, STATUS_ORDER, STATUS_LABEL, settlementList, roboticSkill, roboticUpkeep } from './helpers';
import { initSettlementFactions, changeStatus } from './politics';
import { earthHub } from './logistics';
import { planFor } from './designs';
import { freightEstimate } from './markets';
import { SOLAR_CONSTANT } from '../content/bodies';
import { solarFluxFactor } from '../content/bodies';

export interface FoundingPlan {
  ok: boolean;
  error?: string;
  facilities: { type: string; count: number }[];
  mass: number;
  cost: number;
  transport: number;
  crew: number;
  reachableBy?: string;
  automated?: boolean;
}

// ---------------------------------------------------------------------------
// Robotic outposts
// ---------------------------------------------------------------------------
/** Technology that lets machines run a base with nobody present. */
export const ROBOTIC_TECH = 'industrial_ai';

export function roboticsAvailable(s: GameState, actor: string): boolean {
  return usable(s, actor, ROBOTIC_TECH);
}

const ROBOT_MINES: string[] = ['iceMine', 'asteroidMiner', 'regolithRefinery', 'atmosphereProcessor', 'crustalMine', 'he3Harvester', 'gasScoop'];

function roboticPackage(s: GameState, siteId: string, actor: string): { type: string; count: number }[] {
  const site = SITE[siteId];
  const pkg: { type: string; count: number }[] = [];
  const orbital = site.kind === 'orbital';
  const allowed = (type: string) => FACILITY[type].allowed.includes(site.kind) && usable(s, actor, FACILITY[type].tech);
  const hasDeposit = (type: string) => site.deposits.some((d) => FACILITY[type].mining!.depositTypes.includes(d.type));
  if (!orbital && allowed('landingPad')) pkg.push({ type: 'landingPad', count: 1 });
  pkg.push({ type: 'warehouse', count: 1 });
  if (allowed('autoMiner') && hasDeposit('autoMiner')) pkg.push({ type: 'autoMiner', count: 1 });
  else {
    let mines = 0;
    for (const type of ROBOT_MINES) {
      if (mines >= 2) break;
      if (!allowed(type) || !hasDeposit(type)) continue;
      // The giant harvesters and scoop fleets follow once the outpost is running
      if (FACILITY[type].buildCost > 5e9) continue;
      pkg.push({ type, count: 1 });
      mines++;
    }
  }
  if (pkg.some((p) => p.type === 'iceMine') && allowed('propellantPlant')) pkg.push({ type: 'propellantPlant', count: 1 });
  if (orbital && allowed('propellantDepot')) pkg.push({ type: 'propellantDepot', count: 1 });
  if (site.features.includes('radioQuiet') && allowed('observatory')) pkg.push({ type: 'observatory', count: 1 });
  return pkg;
}

/** Add the generators a package needs to run everything in it. */
function addPower(s: GameState, siteId: string, actor: string, pkg: { type: string; count: number }[]): void {
  const site = SITE[siteId];
  let power = 0;
  for (const p of pkg) power += FACILITY[p.type].power * p.count;
  power = Math.max(1, power * 1.25);
  const flux = solarFluxFactor(site.body) * site.illumination;
  const reactorOk = usable(s, actor, 'surface_fission') && FACILITY.fissionReactor.allowed.includes(site.kind);
  if (flux >= 0.15 || !reactorOk) {
    pkg.push({ type: 'solarArray', count: Math.max(2, Math.ceil(power / Math.max(0.05, FACILITY.solarArray.gen! * flux))) });
    if (site.illumination < 0.7) pkg.push({ type: 'batteryBank', count: Math.max(1, Math.ceil((power * 24 * 3) / FACILITY.batteryBank.storageMWh!)) });
  } else {
    pkg.push({ type: 'fissionReactor', count: Math.max(1, Math.ceil(power / FACILITY.fissionReactor.gen!)) });
  }
}

function packageFor(s: GameState, siteId: string, actor: string): { type: string; count: number }[] {
  const site = SITE[siteId];
  const pkg: { type: string; count: number }[] = [];
  const orbital = site.kind === 'orbital';
  if (orbital) pkg.push({ type: 'orbitalStation', count: 1 });
  else if (site.kind === 'atmospheric') pkg.push({ type: usable(s, actor, 'aerostat_habitats') ? 'aerostatHab' : 'habModule', count: 1 });
  else if (site.features.includes('iceShell') && usable(s, actor, 'ice_shell_habitats') && site.radiation > 1000) pkg.push({ type: 'iceHab', count: 1 });
  else pkg.push({ type: site.radiation > 5000 && usable(s, actor, 'regolith_construction') ? 'buriedHab' : 'habModule', count: site.radiation > 5000 ? 1 : 2 });
  pkg.push({ type: 'lifeSupport', count: 1 });
  const flux = solarFluxFactor(site.body) * site.illumination;
  if (flux >= 0.15) {
    pkg.push({ type: 'solarArray', count: Math.max(2, Math.ceil(3 / Math.max(0.3, flux))) });
    if (site.illumination < 0.7) pkg.push({ type: 'batteryBank', count: 2 });
  } else if (usable(s, actor, 'surface_fission')) {
    pkg.push({ type: 'fissionReactor', count: 1 });
  } else {
    pkg.push({ type: 'solarArray', count: 8 });
  }
  if (!orbital) pkg.push({ type: 'landingPad', count: 1 });
  pkg.push({ type: 'greenhouse', count: 1 });
  if (site.features.includes('radioQuiet')) pkg.push({ type: 'observatory', count: 1 });
  else pkg.push({ type: 'researchLab', count: 1 });
  return pkg;
}

export function foundingPlan(s: GameState, siteId: string, actor: string, automated = false): FoundingPlan {
  const site = SITE[siteId];
  const fail = (e: string): FoundingPlan => ({ ok: false, error: e, facilities: [], mass: 0, cost: 0, transport: 0, crew: 0, automated });
  if (!site) return fail('Unknown site.');
  if (settlementList(s).some((st) => st.siteId === siteId)) return fail('A settlement already exists at this site.');
  if (automated && !roboticsAvailable(s, actor)) return fail(`Robotic outposts need ${TECH[ROBOTIC_TECH]?.name ?? 'Industrial AI'}: machines that can run and repair a base with nobody there.`);
  if (!automated && site.features.includes('machinesOnly')) return fail('Radiation here is lethal within hours. Only autonomous machines can work at this site.');
  if (s.laws.planetary_protection && site.features.includes('biosignatureCandidate')) return fail('The Planetary Protection Act forbids settlement at this site.');
  if (actor !== 'une') {
    if (s.nations[actor] && !mod(s, 'nationalSettlements')) return fail('Member states may not register settlements without the National Settlement Registration law.');
    if (s.corporations[actor] && !mod(s, 'corpCharters')) return fail('Corporations may not found settlements without Corporate Settlement Charters.');
  }
  const pkg = automated ? roboticPackage(s, siteId, actor) : packageFor(s, siteId, actor);
  for (const p of pkg) if (!usable(s, actor, FACILITY[p.type].tech)) return fail(`The founding package needs ${FACILITY[p.type].name}, which requires unavailable technology.`);
  if (automated && !pkg.some((p) => FACILITY[p.type].mining || p.type === 'propellantDepot' || p.type === 'observatory')) return fail('Nothing at this site can be worked by machines with the technology available.');
  // Reachability: some public or owned design must be able to deliver cargo
  const hub = earthHub(s);
  if (!hub) return fail('No Earth orbit hub.');
  const designs = Object.values(s.designs).filter((d) => !d.obsolete && (d.owner === 'public' || d.owner === actor || d.owner === 'une')).sort((a, b) => (a.id < b.id ? -1 : 1));
  const hubNode = SITE[hub.siteId].node;
  let reachableBy = designs.find((d) => {
    const plan = planFor(s, d, hubNode, site.node);
    return plan.feasible && plan.payload >= 10;
  })?.name;
  let crewExtra = 0;
  if (!reachableBy) {
    // One-way delivery: landers refuel for the trip home from a propellant plant the expedition builds
    const oneWay = designs.find((d) => {
      const plan = planFor(s, d, hubNode, site.node, undefined, [site.node]);
      return plan.feasible && plan.payload >= 10;
    });
    const isru = oneWay ? isruPackage(s, siteId, actor) : null;
    if (!oneWay) return fail('No existing ship design can deliver cargo there from Earth orbit. Design a capable ship or research better propulsion.');
    if (!isru) return fail(`Ships cannot fly home from ${site.name} without refuelling there, and no local propellant production is possible yet (it needs water ice or an atmosphere and the right technology).`);
    reachableBy = `${oneWay.name} (one-way, refuelled by local ISRU)`;
    for (const p of isru) {
      const have = pkg.find((x) => x.type === p.type);
      // A robotic package sizes its own power below
      if (automated && (have || FACILITY[p.type].gen)) continue;
      pkg.push(p);
      crewExtra += facilityJobs(FACILITY[p.type]) * p.count;
    }
  }
  if (automated) {
    addPower(s, siteId, actor, pkg);
    let mass = 0, cost = 0;
    for (const p of pkg) {
      const def = FACILITY[p.type];
      for (const g in def.buildMass) mass += def.buildMass[g] * p.count;
      // Machines built to work unattended cost more than ones a crew looks after
      cost += def.buildCost * p.count * 0.85;
    }
    mass += 15; // spare parts and repair drones
    const perT = s.earth.launchPrice + freightEstimate(s, 'earthOrbit', site.region, s.earth.prices.propellant + s.earth.launchPrice);
    const transport = mass * perT * 1.3;
    let discount = 1 - (actor === 'une' ? (s.une.institutions.sda?.effectiveness ?? 1) * 0.1 : 0);
    if (site.region === 'mars') discount *= 1 - (mod(s, 'marsDiscount') ?? 0);
    return { ok: true, facilities: pkg, mass, cost: cost * discount, transport: transport * discount, crew: 0, reachableBy, automated: true };
  }
  // The crew must be able to staff everything it lands with, and have somewhere to live.
  // Beyond the Moon a base also grows its own food from the first day: resupply takes years.
  const farSite = site.region !== 'earthOrbit' && site.region !== 'luna';
  const jobsOf = () => pkg.reduce((a, p) => a + facilityJobs(FACILITY[p.type]) * p.count, 0);
  const minCrew = (site.kind === 'orbital' ? 6 : 8) + Math.ceil(crewExtra);
  const farm = pkg.find((p) => p.type === 'greenhouse');
  if (farSite && farm) {
    for (let i = 0; i < 3; i++) farm.count = Math.max(farm.count, Math.ceil((Math.max(minCrew, Math.ceil(jobsOf() / 0.8)) * 1.2) / 50));
  }
  const crewNeeded = Math.max(minCrew, Math.ceil(jobsOf() / 0.8));
  const hab = pkg.find((p) => (FACILITY[p.type].housing ?? 0) > 0);
  if (hab) {
    const per = FACILITY[hab.type].housing!;
    let housed = 0;
    for (const p of pkg) housed += (FACILITY[p.type].housing ?? 0) * p.count;
    if (housed < crewNeeded) hab.count += Math.ceil((crewNeeded - housed) / per);
  }
  let mass = 0, cost = 0;
  for (const p of pkg) {
    const def = FACILITY[p.type];
    for (const g in def.buildMass) mass += def.buildMass[g] * p.count;
    cost += def.buildCost * p.count * 0.7;
  }
  mass += 25; // consumables and spares
  const perT = s.earth.launchPrice + freightEstimate(s, 'earthOrbit', site.region, s.earth.prices.propellant + s.earth.launchPrice);
  const transport = mass * perT * 1.3;
  let discount = 1 - (actor === 'une' ? (s.une.institutions.sda?.effectiveness ?? 1) * 0.1 : 0);
  if (site.region === 'mars') discount *= 1 - (mod(s, 'marsDiscount') ?? 0);
  return { ok: true, facilities: pkg, mass, cost: cost * discount, transport: transport * discount, crew: crewNeeded, reachableBy };
}

/** Local propellant production for a base that ships must refuel at, with the power to run it. */
function isruPackage(s: GameState, siteId: string, actor: string): { type: string; count: number }[] | null {
  const site = SITE[siteId];
  const out: { type: string; count: number }[] = [];
  let power = 0;
  if (site.deposits.some((d) => d.type === 'ice') && usable(s, actor, FACILITY.propellantPlant.tech) && FACILITY.iceMine.allowed.includes(site.kind)) {
    out.push({ type: 'iceMine', count: 1 }, { type: 'propellantPlant', count: 1 });
    power = FACILITY.iceMine.power + FACILITY.propellantPlant.power;
  } else if (site.deposits.some((d) => d.type === 'atmosphere') && usable(s, actor, 'atmospheric_isru')) {
    out.push({ type: 'atmosphereProcessor', count: 1 }, { type: 'sabatierReactor', count: 1 });
    power = FACILITY.atmosphereProcessor.power + FACILITY.sabatierReactor.power;
  } else return null;
  const flux = solarFluxFactor(site.body) * site.illumination;
  if (usable(s, actor, 'surface_fission')) out.push({ type: 'fissionReactor', count: 1 });
  else out.push({ type: 'solarArray', count: Math.ceil((power * 1.2) / Math.max(0.05, 2 * flux)) });
  return out;
}

export function foundSettlement(s: GameState, siteId: string, actor: string, name?: string, automated = false): CommandResult {
  const plan = foundingPlan(s, siteId, actor, automated);
  if (!plan.ok) return { ok: false, error: plan.error };
  const total = plan.cost + plan.transport;
  const funds = actorFunds(s, actor);
  if (funds < total && !(actor === 'une' && s.une.bondsAuthorized)) return { ok: false, error: `Founding costs ${(total / 1e9).toFixed(1)}B cr, and the available funds are ${(funds / 1e9).toFixed(1)}B cr.` };
  debit(s, actor, total, 'Settlement founding');
  const site = SITE[siteId];
  const nm = name ?? SETTLEMENT_NAMES[siteId]?.[0] ?? `${site.name} Settlement`;
  const sponsors: Record<string, number> = { [actor]: 1 };
  const st = createSettlement(s, siteId, nm, actor, sponsors, 'outpost');
  for (const p of plan.facilities) addFacility(st, p.type, actor, p.count, s.day);
  if (automated) return finishRobotic(s, st, plan, actor);
  addAdults(st.pop, plan.crew);
  // Consumables and spare parts to last until a supply line is running: eighteen months near
  // Earth, four years beyond it, where the first resupply waits for ships and a launch window
  const far = site.region !== 'earthOrbit' && site.region !== 'luna';
  const yrs = far ? 4 : 1.5;
  st.stock = { oxygen: plan.crew * 0.35 * yrs, water: plan.crew * 2.5 * yrs, food: plan.crew * 0.5 * yrs, supplies: plan.crew * 0.15 * yrs, nitrogen: yrs, phosphorus: 0.5 * yrs };
  for (const p of plan.facilities) {
    const m = FACILITY[p.type]?.maintenance ?? {};
    for (const g in m) st.stock[g] = (st.stock[g] ?? 0) + m[g] * p.count * yrs;
    // Farms far from Earth land with twenty years of nutrients
    if (far && p.type === 'greenhouse') {
      st.stock.nitrogen += 0.5 * p.count * 20;
      st.stock.phosphorus += 0.15 * p.count * 20;
    }
  }
  if (plan.facilities.some((p) => p.type === 'sabatierReactor')) st.stock.hydrogen = 20;
  if (plan.facilities.some((p) => p.type === 'propellantPlant' || p.type === 'sabatierReactor')) st.stock.propellant = 150;
  const reactors = plan.facilities.filter((p) => p.type === 'fissionReactor').reduce((a, p) => a + p.count, 0);
  // Reactor fuel is light: far bases land with twenty years of it
  if (reactors > 0) st.stock.reactorFuel = reactors * (FACILITY.fissionReactor.recipe?.in.reactorFuel ?? 0.05) * (far ? 20 : 5);
  initSettlementFactions(s, st);
  const who = actor === 'une' ? 'The Solar Development Authority' : s.nations[actor]?.name ?? s.corporations[actor]?.name ?? actor;
  addHistory(s, `${nm} founded`, `${who} establishes ${nm} at ${site.name}. It is delivered by ${plan.reachableBy} and staffed by ${plan.crew} pioneers.`, 'colony', site.region === 'luna' || site.region === 'earthOrbit' ? 2 : 3, [st.id]);
  return { ok: true, id: st.id };
}

/** Stock and announce an outpost that machines run alone. */
function finishRobotic(s: GameState, st: Settlement, plan: FoundingPlan, actor: string): CommandResult {
  const site = SITE[st.siteId];
  st.automated = true;
  const far = site.region !== 'earthOrbit' && site.region !== 'luna';
  const yrs = (far ? 5 : 2) * roboticUpkeep(s);
  st.stock = {};
  for (const p of plan.facilities) {
    const m = FACILITY[p.type]?.maintenance ?? {};
    for (const g in m) st.stock[g] = (st.stock[g] ?? 0) + m[g] * p.count * yrs;
  }
  if (plan.facilities.some((p) => p.type === 'sabatierReactor')) st.stock.hydrogen = 20;
  if (plan.facilities.some((p) => p.type === 'propellantPlant' || p.type === 'sabatierReactor')) st.stock.propellant = 150;
  const reactors = plan.facilities.filter((p) => p.type === 'fissionReactor').reduce((a, p) => a + p.count, 0);
  if (reactors > 0) st.stock.reactorFuel = reactors * (FACILITY.fissionReactor.recipe?.in.reactorFuel ?? 0.05) * (far ? 25 : 8);
  initSettlementFactions(s, st);
  const who = actor === 'une' ? 'The Solar Development Authority' : s.nations[actor]?.name ?? s.corporations[actor]?.name ?? actor;
  addHistory(s, `Robotic outpost ${st.name} activated`, `${who} lands an unstaffed outpost at ${site.name}. It is delivered by ${plan.reachableBy}. Machines run it alone, and nobody lives there.`, 'colony', site.region === 'luna' || site.region === 'earthOrbit' ? 2 : 3, [st.id]);
  return { ok: true, id: st.id };
}

// ---------------------------------------------------------------------------
// Sites the player surveys at a chosen point
// ---------------------------------------------------------------------------
/** Why a colony cannot be founded at this point, or null if it can. */
export function sitePlacementError(s: GameState, body: string, lat: number, lon: number): string | null {
  if (!landable(body)) return 'Settlements cannot be placed freely on this world. Use its charted sites.';
  for (const x of SITES) {
    if (x.body !== body || x.lat === undefined || x.lon === undefined) continue;
    if (x.kind !== 'surface' && x.kind !== 'atmospheric') continue;
    const d = arcBetween(lat, lon, x.lat, x.lon);
    if (d < MIN_SITE_SEPARATION) {
      const st = settlementList(s).find((y) => y.siteId === x.id);
      return `Too close to ${st ? st.name : x.name} (${d.toFixed(1)}° away; sites must be at least ${MIN_SITE_SEPARATION}° apart).`;
    }
  }
  if ((s.customSites?.length ?? 0) >= 400) return 'The survey office cannot register any more sites.';
  return null;
}

function customSiteDef(s: GameState, body: string, lat: number, lon: number, id: string): SiteDef | null {
  const sv = surveySite(body, lat, lon);
  return sv ? { ...sv, id, node: id } : null;
}

/** Run `fn` with a provisional site registered at the point, then put the registry back. */
function withProvisionalSite<T>(s: GameState, body: string, lat: number, lon: number, fn: (siteId: string) => T, orElse: (error: string) => T): T {
  const err = sitePlacementError(s, body, lat, lon);
  if (err) return orElse(err);
  const def = customSiteDef(s, body, lat, lon, 'site_provisional');
  if (!def) return orElse('This point cannot be surveyed.');
  const before = s.customSites ?? [];
  registerCustomSites([...before, def]);
  try {
    return fn(def.id);
  } finally {
    registerCustomSites(before);
  }
}

/** The survey report and founding plan for a colony at any point on a world. */
export function foundingPlanAt(s: GameState, body: string, lat: number, lon: number, actor: string, automated = false): FoundingPlan & { site?: SiteDef } {
  const fail = (e: string): FoundingPlan => ({ ok: false, error: e, facilities: [], mass: 0, cost: 0, transport: 0, crew: 0, automated });
  return withProvisionalSite<FoundingPlan & { site?: SiteDef }>(s, body, lat, lon, (id) => ({ ...foundingPlan(s, id, actor, automated), site: { ...SITE[id] } }), (e) => ({ ...fail(e), site: customSiteDef(s, body, lat, lon, 'site_provisional') ?? undefined }));
}

/** Survey a point, register it as a site of this campaign and found a settlement there. */
export function foundSettlementAt(s: GameState, body: string, lat: number, lon: number, actor: string, name?: string, automated = false): CommandResult {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { ok: false, error: 'Choose a point on the surface.' };
  const err = sitePlacementError(s, body, lat, lon);
  if (err) return { ok: false, error: err };
  const before = s.customSites ?? [];
  const id = nextId(s, 'site');
  const def = customSiteDef(s, body, lat, lon, id);
  if (!def) return { ok: false, error: 'This point cannot be surveyed.' };
  s.customSites = [...before, def];
  registerCustomSites(s.customSites);
  const r = foundSettlement(s, id, actor, name ?? suggestName(body, def.lat!, def.lon!), automated);
  if (!r.ok) {
    s.customSites = before;
    registerCustomSites(before);
  }
  return r;
}

// ---------------------------------------------------------------------------
// Sending a crew to a robotic outpost
// ---------------------------------------------------------------------------
export interface CrewPlan {
  ok: boolean;
  error?: string;
  facilities: { type: string; count: number }[];
  crew: number;
  cost: number;
}

export function crewPlan(s: GameState, st: Settlement, actor: string): CrewPlan {
  const fail = (e: string): CrewPlan => ({ ok: false, error: e, facilities: [], crew: 0, cost: 0 });
  const site = SITE[st.siteId];
  if (!st.automated) return fail('This settlement already has a crew.');
  if (site.features.includes('machinesOnly')) return fail('Radiation here is lethal within hours. This outpost can never be crewed.');
  let jobs = 0;
  for (const f of st.facilities) jobs += facilityJobs(FACILITY[f.type]) * f.count;
  const pkg = packageFor(s, st.siteId, actor).filter((p) => ['habitat', 'lifeSupport', 'food'].includes(FACILITY[p.type].category));
  for (const p of pkg) if (!usable(s, actor, FACILITY[p.type].tech)) return fail(`Housing a crew needs ${FACILITY[p.type].name}, which requires unavailable technology.`);
  const crew = Math.max(8, Math.ceil(jobs / 0.8));
  const far = site.region !== 'earthOrbit' && site.region !== 'luna';
  const farm = pkg.find((p) => p.type === 'greenhouse');
  if (far && farm) farm.count = Math.max(farm.count, Math.ceil((crew * 1.2) / 50));
  const hab = pkg.find((p) => (FACILITY[p.type].housing ?? 0) > 0);
  if (!hab) return fail('No habitat can be built here.');
  hab.count = Math.max(hab.count, Math.ceil(crew / FACILITY[hab.type].housing!));
  const ls = pkg.find((p) => p.type === 'lifeSupport');
  if (ls) ls.count = Math.max(1, Math.ceil(crew / (FACILITY.lifeSupport.lifeSupportCapacity ?? 100)));
  let mass = 25 + crew * 4, cost = 0, power = 0;
  for (const p of pkg) {
    const def = FACILITY[p.type];
    for (const g in def.buildMass) mass += def.buildMass[g] * p.count;
    cost += def.buildCost * p.count * 0.7;
    power += def.power * p.count;
  }
  // Extra power for the people, if the outpost has none to spare
  const spare = st.energy.gen - st.energy.demand;
  if (spare < power * 1.2) {
    const extra: { type: string; count: number }[] = [];
    const flux = solarFluxFactor(site.body) * site.illumination;
    if (flux >= 0.15 || !usable(s, actor, 'surface_fission')) extra.push({ type: 'solarArray', count: Math.ceil((power * 1.3 - Math.max(0, spare)) / Math.max(0.05, FACILITY.solarArray.gen! * flux)) });
    else extra.push({ type: 'fissionReactor', count: 1 });
    for (const p of extra) {
      const def = FACILITY[p.type];
      for (const g in def.buildMass) mass += def.buildMass[g] * p.count;
      cost += def.buildCost * p.count * 0.7;
      pkg.push(p);
    }
  }
  const perT = s.earth.launchPrice + freightEstimate(s, 'earthOrbit', site.region, s.earth.prices.propellant + s.earth.launchPrice);
  return { ok: true, facilities: pkg, crew, cost: cost + mass * perT * 1.3 };
}

/** Land habitats, life support and a crew at a robotic outpost, making it an ordinary settlement. */
export function crewSettlement(s: GameState, settlementId: string, actor: string): CommandResult {
  const st = s.settlements[settlementId];
  if (!st) return { ok: false, error: 'Unknown settlement.' };
  const plan = crewPlan(s, st, actor);
  if (!plan.ok) return { ok: false, error: plan.error };
  const funds = actorFunds(s, actor);
  if (funds < plan.cost && !(actor === 'une' && s.une.bondsAuthorized)) return { ok: false, error: `Sending a crew costs ${(plan.cost / 1e9).toFixed(1)}B cr, and the available funds are ${(funds / 1e9).toFixed(1)}B cr.` };
  debit(s, actor, plan.cost, 'Settlement founding');
  for (const p of plan.facilities) addFacility(st, p.type, actor, p.count, s.day);
  st.automated = false;
  addAdults(st.pop, plan.crew);
  const site = SITE[st.siteId];
  const far = site.region !== 'earthOrbit' && site.region !== 'luna';
  const yrs = far ? 4 : 1.5;
  const add: Record<string, number> = { oxygen: plan.crew * 0.35 * yrs, water: plan.crew * 2.5 * yrs, food: plan.crew * 0.5 * yrs, supplies: plan.crew * 0.15 * yrs, nitrogen: yrs, phosphorus: 0.5 * yrs };
  for (const p of plan.facilities) {
    const m = FACILITY[p.type]?.maintenance ?? {};
    for (const g in m) add[g] = (add[g] ?? 0) + m[g] * p.count * yrs;
    if (far && p.type === 'greenhouse') {
      add.nitrogen += 0.5 * p.count * 20;
      add.phosphorus += 0.15 * p.count * 20;
    }
  }
  for (const g in add) st.stock[g] = (st.stock[g] ?? 0) + add[g];
  addHistory(s, `A crew arrives at ${st.name}`, `${plan.crew} people move into new habitats at ${st.name}. The robotic outpost becomes a settlement.`, 'colony', 2, [st.id]);
  return { ok: true, id: st.id };
}

export function statusRequirements(s: GameState, st: Settlement, next: string): { ok: boolean; reason?: string; cost: number } {
  const pop = popOf(st);
  switch (next) {
    case 'territory':
      return pop >= 40 ? { ok: true, cost: 5 } : { ok: false, reason: 'Needs at least 40 permanent residents.', cost: 5 };
    case 'selfGoverning':
      return pop >= 1000 ? { ok: true, cost: s.laws.self_government ? 10 : 25 } : { ok: false, reason: 'Needs at least 1,000 residents.', cost: 25 };
    case 'commonwealth':
      return pop >= 20000 ? { ok: true, cost: 35 } : { ok: false, reason: 'Needs at least 20,000 residents.', cost: 35 };
    case 'member':
      if (!s.laws.offworld_representation) return { ok: false, reason: 'Requires the Off-World Representation Act.', cost: 50 };
      return pop >= 100000 ? { ok: true, cost: 50 } : { ok: false, reason: 'Needs at least 100,000 residents.', cost: 50 };
    case 'associated':
    case 'independent':
      return { ok: true, cost: 0 };
    default:
      return { ok: false, reason: 'Unknown status.', cost: 0 };
  }
}

/**
 * An outpost that has grown into a small town is administered as a federal territory as a
 * matter of routine. Without this step families cannot settle and the base can only shrink.
 */
export function routineStatusMonthly(s: GameState): void {
  for (const id of Object.keys(s.settlements).sort()) {
    const st = s.settlements[id];
    if (st.status === 'outpost' && popOf(st) >= 40 && s.day - st.founded > 365 * 2) {
      changeStatus(s, st, 'territory', 'Routine designation of an established outpost.');
    }
  }
}

export function grantStatus(s: GameState, settlementId: string, status: Settlement['status']): CommandResult {
  const st = s.settlements[settlementId];
  if (!st) return { ok: false, error: 'Unknown settlement.' };
  const cur = STATUS_ORDER.indexOf(st.status);
  const nxt = STATUS_ORDER.indexOf(status);
  if (status !== 'independent' && status !== 'associated' && nxt !== cur + 1) return { ok: false, error: 'Status can only advance one step at a time.' };
  const req = statusRequirements(s, st, status);
  if (!req.ok) return { ok: false, error: req.reason };
  if (s.une.politicalCapital < req.cost) return { ok: false, error: `Needs ${req.cost} political capital.` };
  s.une.politicalCapital -= req.cost;
  changeStatus(s, st, status, 'The Executive Council approved the change.');
  st.politics.grievances *= 0.6;
  st.politics.sentiment = Math.min(1, st.politics.sentiment + 0.15);
  return { ok: true };
}

export { STATUS_LABEL, SOLAR_CONSTANT, known, roboticSkill, roboticUpkeep };
