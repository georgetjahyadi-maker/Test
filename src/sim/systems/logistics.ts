// Physical logistics: Earth launch, route dispatch, propellant, freight economics
// and ship construction.
import type { GameState, Settlement, Route, Stock, Fleet } from '../types';
import { GOOD, GOOD_PRIORITY, LIFE_GOODS, PROPELLANTS } from '../content/goods';
import { SITE } from '../content/sites';
import { FACILITY } from '../content/facilities';
import { clamp } from '../core/util';
import { rand } from '../core/rng';
import { mods } from './modifiers';
import { credit, debit, addAlert, addHistory, regionOf, popOf, actorName, uneGrantsOpen } from './helpers';
import { designStats, planFor, settlementAtNode, netProducer } from './designs';
import { immigrate, price } from './settlements';
import { createFleet } from './factory';
import { nextId } from '../core/util';
import { BD, setExplain } from '../core/breakdown';
import type { RoutePlan } from '../physics/engineering';

const DAYS_MONTH = 365.25 / 12;

/** Price to low Earth orbit in 2048 (cr per tonne), before technology and congestion. */
export const BASE_LAUNCH_PRICE = 150000;

export function earthHub(s: GameState): Settlement | undefined {
  for (const id of Object.keys(s.settlements).sort()) if (s.settlements[id].flags.earthHub) return s.settlements[id];
  return undefined;
}

export function launchPrice(s: GameState): number {
  const m = mods(s);
  const base = BASE_LAUNCH_PRICE * Math.max(0.03, 1 + (m.launchCost ?? 0));
  const cap = monthlyLaunchCap(s);
  const util = cap > 0 ? s.earth.launchDemandMonth / cap : 1;
  const crowd = 1 + 1.5 * Math.max(0, util - 0.85);
  const debris = 1 + Math.max(0, s.earth.debrisRisk - 0.3) * 1.5;
  return base * crowd * debris;
}

export function monthlyLaunchCap(s: GameState): number {
  return (s.earth.launchCapacity * (1 + (mods(s).launchCapacity ?? 0)) * (1 - (s.security.launchDisruption ?? 0))) / 12;
}

type LaunchUse = 'hub' | 'cargo' | 'propellant' | 'ships';
const LAUNCH_USE_LABEL: Record<LaunchUse, string> = {
  hub: 'LEO hub supplies (life support, spares, reserves)',
  cargo: 'Freight cargo for off-world settlements',
  propellant: 'Propellant for spacecraft',
  ships: 'Spacecraft built on Earth',
};
let launchUse: Record<LaunchUse, number> = { hub: 0, cargo: 0, propellant: 0, ships: 0 };
/** Tonnes through each surface spaceport this month. */
const portUsed = new Map<string, number>();
let launchShort: Record<LaunchUse, number> = { hub: 0, cargo: 0, propellant: 0, ships: 0 };

/** Buy goods on Earth and launch them to LEO. Returns tonnes actually launched. */
function launchFromEarth(s: GameState, tonnes: number, use: LaunchUse): number {
  const cap = monthlyLaunchCap(s);
  const avail = Math.max(0, cap - s.earth.launchUsedMonth);
  const t = Math.min(tonnes, avail);
  s.earth.launchUsedMonth += t;
  launchUse[use] += t;
  if (tonnes - t > 1e-6) launchShort[use] += tonnes - t;
  return t;
}

function explainLaunch(s: GameState): void {
  const b = new BD('t', 'Earth launches last month by purpose. Unmet requests are listed separately.');
  for (const k of Object.keys(LAUNCH_USE_LABEL) as LaunchUse[]) if (launchUse[k] > 0) b.add(LAUNCH_USE_LABEL[k], launchUse[k]);
  const short = launchShort.hub + launchShort.cargo + launchShort.propellant + launchShort.ships;
  b.note = `Capacity ${Math.round(monthlyLaunchCap(s))} t/month.${short > 1 ? ` ${Math.round(short)} t of requests could not be launched.` : ''}`;
  setExplain(s, 'earth.launchUse', b);
}

function distributeLaunchRevenue(s: GameState, amount: number): void {
  if (!(amount > 0)) return;
  const shares: [string, number][] = [['argent', 0.42], ['longwei', 0.26], ['vyoma', 0.08]];
  let used = 0;
  for (const [id, sh] of shares) {
    if (s.corporations[id]?.alive) {
      credit(s, id, amount * sh, 'Launch services');
      used += sh;
    }
  }
  const rest = amount * (1 - used);
  let totalCap = 0;
  for (const id in s.nations) totalCap += s.nations[id].launchCapacity;
  for (const id of Object.keys(s.nations).sort()) credit(s, id, rest * (s.nations[id].launchCapacity / Math.max(1, totalCap)), 'Launch services');
}

// ----------------------------------------------------------------------------
// Daily: shipment arrivals
// ----------------------------------------------------------------------------
export function logisticsDaily(s: GameState): void {
  if (s.shipments.length === 0) return;
  const keep = [];
  for (const sh of s.shipments) {
    if (sh.arriveDay > s.day) {
      keep.push(sh);
      continue;
    }
    const dest = s.settlements[sh.to];
    if (!dest) continue;
    for (const g in sh.goods) {
      dest.stock[g] = (dest.stock[g] ?? 0) + sh.goods[g];
      dest.imports[g] = (dest.imports[g] ?? 0) + sh.goods[g];
    }
    if (sh.passengers > 0) {
      const from = s.settlements[sh.from];
      const culture = from && !from.flags.earthHub ? dominantOrigin(from) : 'terran';
      immigrate(dest, sh.passengers, culture);
      dest.pop.immigrants += sh.passengers;
      if (sh.transitPax) dest.flags.transitPax = ((dest.flags.transitPax as number) ?? 0) + Math.min(sh.transitPax, sh.passengers);
    }
  }
  s.shipments = keep;
}

function dominantOrigin(st: Settlement): string {
  let best = 'terran', bv = -1;
  for (const k of Object.keys(st.pop.cultures).sort()) if (st.pop.cultures[k] > bv) { bv = st.pop.cultures[k]; best = k; }
  return best;
}

// ----------------------------------------------------------------------------
// Monthly
// ----------------------------------------------------------------------------
interface RouteRuntime {
  plans: { fleet: Fleet; plan: RoutePlan }[];
}

export const routeRuntime = new Map<string, RouteRuntime>();

/** Forget per-run caches when a different campaign is created or loaded in this process. */
export function resetLogisticsRuntime(): void {
  routeRuntime.clear();
  urgentNeed.clear();
  portUsed.clear();
}

export function logisticsMonthly(s: GameState): void {
  s.earth.launchUsedMonth = 0;
  s.earth.launchDemandMonth = 0;
  launchUse = { hub: 0, cargo: 0, propellant: 0, ships: 0 };
  portUsed.clear();
  launchShort = { hub: 0, cargo: 0, propellant: 0, ships: 0 };
  clearMonthlyFlags(s);
  for (const id in s.settlements) {
    const st = s.settlements[id];
    st.imports = {};
    st.exports = {};
    st.economy.importsValue = 0;
    st.economy.exportsValue = 0;
  }
  computeInTransit(s);
  computeNeeds(s);
  // record route propellant requests and forwarded needs fresh each month
  for (const id in s.settlements) {
    s.settlements[id].routeDraw = {};
    s.settlements[id].forward = {};
  }
  supplyEarthHub(s);
  // Routes to settlements whose life-support reserves are critical fly first
  const critical = (r: Route) => {
    const d = s.settlements[r.destination];
    if (!d || r.mode === 'export') return 0;
    const rd = d.lifeSupport.reserveDays;
    return Math.min(rd.oxygen ?? 999, rd.water ?? 999, rd.food ?? 999) < 75 ? 1 : 0;
  };
  tidyFleets(s);
  pruneIdleRoutes(s);
  const routes = Object.values(s.routes).filter((r) => r.active).sort((a, b) => critical(b) - critical(a) || a.priority - b.priority || (a.id < b.id ? -1 : 1));
  for (const r of routes) runRoute(s, r);
  progressShipOrders(s);
  growLaunchIndustry(s);
  s.earth.launchPrice = launchPrice(s);
  const lb = new BD('cr/t', 'Earth launch price to low Earth orbit.');
  lb.add('Base price (reusable launch)', BASE_LAUNCH_PRICE);
  lb.add('Technology & law modifiers', BASE_LAUNCH_PRICE * (mods(s).launchCost ?? 0));
  lb.add('Congestion & debris surcharges', s.earth.launchPrice - BASE_LAUNCH_PRICE * Math.max(0.03, 1 + (mods(s).launchCost ?? 0)));
  setExplain(s, 'earth.launchPrice', lb, s.earth.launchPrice);
  explainLaunch(s);
}

function computeInTransit(s: GameState): void {
  for (const id in s.settlements) s.settlements[id].inTransit = {};
  for (const sh of s.shipments) {
    const d = s.settlements[sh.to];
    if (!d) continue;
    for (const g in sh.goods) d.inTransit[g] = (d.inTransit[g] ?? 0) + sh.goods[g];
  }
}

function reserveMonths(st: Settlement, g: string): number {
  const region = regionOf(st);
  const far = region !== 'earthOrbit' && region !== 'luna';
  // Reactor fuel is light and the lights go out without it: keep years in hand
  if (g === 'reactorFuel') return far ? 36 : 24;
  if (g === 'fusionFuel') return far ? 24 : 12;
  if (LIFE_GOODS.includes(g)) return far ? 20 : 5;
  if (g === 'machinery' || g === 'photovoltaics') return far ? 12 : 4;
  // The LEO hub can launch propellant on demand; it only keeps a working buffer
  if (PROPELLANTS.includes(g)) return st.flags.earthHub ? 0 : far ? 6 : 0.5;
  return far ? 8 : 2;
}

/** Part of each settlement's demand needed within weeks rather than for reserves (set by computeNeeds). */
const urgentNeed = new Map<string, Stock>();

export function computeNeeds(s: GameState): void {
  urgentNeed.clear();
  for (const id of Object.keys(s.settlements).sort()) {
    const st = s.settlements[id];
    const need: Stock = {};
    const urgent: Stock = {};
    urgentNeed.set(id, urgent);
    const surplus: Stock = {};
    const cons: Stock = { ...st.consumption };
    // route propellant draws count as consumption for depots, and so do inputs facilities lacked
    for (const g in st.routeDraw) cons[g] = (cons[g] ?? 0) + st.routeDraw[g];
    for (const g in st.shortfall ?? {}) cons[g] = (cons[g] ?? 0) + st.shortfall![g];
    const constr: Stock = {};
    for (const p of st.construction) {
      const months = Math.max(1, p.monthsTotal);
      for (const g in p.materials) {
        const rem = Math.max(0, p.materials[g]);
        const soon = Math.min(rem, (p.materialsTotal[g] ?? 0) * (6 / months) + (p.progress === 0 ? rem * 0.5 : 0));
        constr[g] = (constr[g] ?? 0) + soon;
      }
    }
    for (const so of s.shipOrders) {
      if (so.shipyard !== st.id) continue;
      for (const g in so.materials) constr[g] = (constr[g] ?? 0) + Math.max(0, so.materials[g]);
    }
    // Grand projects hosted here draw their materials from local stock too
    for (const gp of s.grandProjects) {
      if (gp.completedDay !== undefined || gp.settlementId !== st.id) continue;
      for (const g in gp.materials) constr[g] = (constr[g] ?? 0) + Math.min(Math.max(0, gp.materials[g]), (gp.materialsTotal[g] ?? 0) * 0.25);
    }
    const goods = new Set([...Object.keys(cons), ...Object.keys(st.production), ...Object.keys(st.stock), ...Object.keys(constr)]);
    const fwd = st.forward ?? {};
    for (const g in fwd) goods.add(g);
    for (const g of [...goods].sort()) {
      const net = (cons[g] ?? 0) - (st.production[g] ?? 0) - (st.idleCapacity?.[g] ?? 0);
      const reserve = reserveMonths(st, g);
      const target = Math.max(0, net) * (reserve + 1) + (constr[g] ?? 0) + (fwd[g] ?? 0);
      const have = (st.stock[g] ?? 0) + (st.inTransit[g] ?? 0);
      const n = target - have;
      if (n > 1e-3) need[g] = n;
      // The next six weeks of use (and what shuttles pass on) ship before reserve top-ups
      const soon = Math.min(Math.max(0, n), Math.max(0, net) * 1.5 + (fwd[g] ?? 0) - have);
      if (soon > 1e-3) urgent[g] = soon;
      let spare = (st.stock[g] ?? 0) - Math.max(0, net) * reserve - (constr[g] ?? 0);
      // A hub passes on what its shuttles asked for instead of keeping it all as its own reserve
      if ((fwd[g] ?? 0) > 0) spare = Math.max(spare, Math.min((st.stock[g] ?? 0) * 0.5, fwd[g]));
      if (spare > 1e-3) surplus[g] = spare;
    }
    // Ensure new settlements with no history keep minimum life reserves
    const pop = popOf(st);
    if (pop > 0) {
      const minRes: Stock = { oxygen: pop * 0.03, water: pop * 0.2, food: pop * 0.06, supplies: pop * 0.02 };
      for (const g in minRes) {
        const have = (st.stock[g] ?? 0) + (st.inTransit[g] ?? 0);
        if (have < minRes[g]) {
          need[g] = Math.max(need[g] ?? 0, minRes[g] - have);
          urgent[g] = Math.max(urgent[g] ?? 0, minRes[g] - have);
        }
      }
    }
    if (st.flags.earthHub) for (const g of PROPELLANTS) delete need[g];
    // Informational: a self-governing settlement living far beyond its means
    st.flags.insolvent = st.economy.treasury < -Math.max(2e9, st.economy.gdp * 3) && !st.flags.earthHub && st.status !== 'outpost' && st.status !== 'territory';
    st.demand = need;
    st.surplus = surplus;
  }
}

/** The Earth hub in LEO is supplied directly by surface launches. */
function supplyEarthHub(s: GameState): void {
  const hub = earthHub(s);
  if (!hub) return;
  const lp = s.earth.launchPrice;
  // Propellant is launched on demand when ships refuel, never stockpiled here
  const goods = Object.keys(hub.demand).filter((g) => !PROPELLANTS.includes(g)).sort((a, b) => (GOOD_PRIORITY[a] ?? 5) - (GOOD_PRIORITY[b] ?? 5));
  let cost = 0, launchFees = 0;
  for (const g of goods) {
    const want = hub.demand[g];
    s.earth.launchDemandMonth += want;
    const t = launchFromEarth(s, want, 'hub');
    if (t <= 0) continue;
    hub.stock[g] = (hub.stock[g] ?? 0) + t;
    hub.imports[g] = (hub.imports[g] ?? 0) + t;
    hub.demand[g] -= t;
    cost += t * ((s.earth.prices[g] ?? GOOD[g].price) + lp);
    launchFees += t * lp;
  }
  hub.economy.treasury -= cost;
  hub.economy.importsValue += cost * 12;
  distributeLaunchRevenue(s, launchFees);
}

function sourcePrice(s: GameState, origin: Settlement, g: string): number {
  if (origin.flags.earthHub) return (s.earth.prices[g] ?? GOOD[g].price) + s.earth.launchPrice;
  return price(s, origin, g);
}

/** Take goods from an origin. Earth hub can buy from Earth (launch-limited). */
function takeFromOrigin(s: GameState, origin: Settlement, g: string, want: number, launched: { t: number; fees: number }): number {
  if (want <= 0) return 0;
  if (origin.flags.earthHub) {
    const fromStock = Math.min(want, Math.max(0, (origin.surplus[g] ?? 0)));
    if (fromStock > 0) {
      origin.stock[g] = (origin.stock[g] ?? 0) - fromStock;
      origin.surplus[g] -= fromStock;
    }
    const rest = want - fromStock;
    s.earth.launchDemandMonth += rest;
    const t = launchFromEarth(s, rest, 'cargo');
    launched.t += t;
    launched.fees += t * s.earth.launchPrice;
    return fromStock + t;
  }
  const avail = Math.max(0, Math.min(origin.surplus[g] ?? 0, origin.stock[g] ?? 0));
  const t = Math.min(want, avail);
  if (t > 0) {
    origin.stock[g] -= t;
    origin.surplus[g] -= t;
    origin.exports[g] = (origin.exports[g] ?? 0) + t;
  }
  return t;
}

/** Draw propellant for ships at a node. Returns fraction available. */
function propAvailability(s: GameState, node: string, good: string, amount: number): number {
  if (amount <= 0) return 1;
  const id = settlementAtNode(s, node);
  if (!id) return 0;
  const st = s.settlements[id];
  if (st.flags.earthHub) {
    const cap = monthlyLaunchCap(s) - s.earth.launchUsedMonth + Math.max(0, st.stock[good] ?? 0);
    return clamp(cap / amount, 0, 1);
  }
  return clamp((st.stock[good] ?? 0) / amount, 0, 1);
}

/** Operating costs incurred by the route currently running (for cost-based freight billing). */
let routeSpend = 0;

function drawPropellant(s: GameState, node: string, good: string, amount: number, payer: string): number {
  if (amount <= 0) return 0;
  const id = settlementAtNode(s, node);
  if (!id) return 0;
  const st = s.settlements[id];
  let cost = 0;
  let got = Math.min(amount, st.stock[good] ?? 0);
  st.stock[good] = (st.stock[good] ?? 0) - got;
  cost += got * price(s, st, good);
  if (st.flags.earthHub && got < amount) {
    s.earth.launchDemandMonth += amount - got;
    const t = launchFromEarth(s, amount - got, 'propellant');
    cost += t * ((s.earth.prices[good] ?? 0) + s.earth.launchPrice);
    distributeLaunchRevenue(s, t * s.earth.launchPrice);
    got += t;
  } else {
    st.economy.treasury += got * price(s, st, good);
  }
  debit(s, payer, cost, 'Fleet propellant');
  routeSpend += cost;
  return got;
}

/** Record propellant that visiting ships want at a node (served or not). */
function requestDraw(s: GameState, node: string, good: string, amount: number): void {
  if (!(amount > 0)) return;
  const id = settlementAtNode(s, node);
  if (!id) return;
  const st = s.settlements[id];
  st.routeDraw[good] = (st.routeDraw[good] ?? 0) + amount;
}

function runRoute(s: GameState, r: Route): void {
  routeSpend = 0;
  const origin = s.settlements[r.origin];
  const dest = s.settlements[r.destination];
  r.stats.deliveredMonth = 0;
  r.stats.returnedMonth = 0;
  r.stats.propellantMonth = 0;
  r.stats.limiting = undefined;
  if (!origin || !dest) {
    r.active = false;
    return;
  }
  const oNode = SITE[origin.siteId].node;
  const dNode = SITE[dest.siteId].node;
  const fleets = Object.values(s.fleets).filter((f) => f.routeId === r.id && f.count > 0).sort((a, b) => (a.id < b.id ? -1 : 1));
  const rt: RouteRuntime = { plans: [] };
  routeRuntime.set(r.id, rt);
  if (fleets.length === 0) {
    r.stats.limiting = 'No ships assigned';
    r.stats.capacityYear = 0;
    return;
  }
  const m = mods(s);
  // Surface landing capacity is shared by every route using a spaceport this month
  const surfaceLimit = (st: Settlement) => {
    const kind = SITE[st.siteId].kind;
    if (kind === 'orbital') return Infinity;
    return Math.max(0, st.landingCapacity / 12 + (st.massDriverCapacity > 0 ? st.massDriverCapacity / 12 : 0) - (portUsed.get(st.id) ?? 0));
  };
  let landingLeft = Math.min(surfaceLimit(origin), surfaceLimit(dest));
  if (landingLeft <= 0) r.stats.limiting = origin.landingCapacity + dest.landingCapacity > 0 ? 'Spaceport capacity exhausted' : 'No spaceport at a surface endpoint';
  let capYear = 0;
  // Demand to carry outbound
  const outboundNeeds = r.mode === 'export' ? exportList(s, origin, dest) : supplyList(dest);
  const wantedAtStart = outboundNeeds.map((i) => ({ good: i.good, amount: i.amount }));
  // Passengers for the destination itself and for settlements its shuttles serve
  const ownPax = (dest.flags.migrationDemand as number) ?? 0;
  const onwardPax = Math.max(0, ((dest.flags.paxForwardPrev as number) ?? 0) - ((dest.flags.transitPax as number) ?? 0));
  let paxWanted = r.mode === 'export' ? 0 : Math.max(0, ownPax + onwardPax - ((dest.flags.paxBooked as number) ?? 0));
  // Off the Earth hub, a shuttle can only carry travellers who have arrived to change ships
  const hubLeg = r.transship && !origin.flags.earthHub;
  const onwardWanted = hubLeg ? paxWanted : 0;
  if (hubLeg) paxWanted = Math.min(paxWanted, (origin.flags.transitPax as number) ?? 0);
  let paxLeft = paxWanted;
  const shipGoods: Stock = {};
  let shipPax = 0;
  let transitDays = 0;
  let totalCost = 0;
  let tonnesOut = 0;
  let limiting: string | undefined;
  const launched = { t: 0, fees: 0 };
  for (const fleet of fleets) {
    const design = s.designs[fleet.designId];
    if (!design) continue;
    let plan = planFor(s, design, oNode, dNode);
    if (!plan.feasible) {
      rt.plans.push({ fleet, plan });
      limiting = plan.issues[0] ?? 'Route infeasible for this design';
      continue;
    }
    const stats = designStats(s, design);
    const tripsCap = (fleet.count * Math.min(1, fleet.condition + 0.1) * DAYS_MONTH) / Math.max(1, plan.rttDays);
    // Trips this fleet would fly with unlimited propellant
    let cargoWanted = 0;
    for (const item of outboundNeeds) cargoWanted += Math.max(0, item.amount);
    const wanted = (p: RoutePlan, cap: number) => Math.min(cap, Math.max(p.payload > 0 ? cargoWanted / p.payload : 0, p.passengers > 0 ? paxLeft / p.passengers : 0));
    let tripsWanted = wanted(plan, tripsCap);
    // Refuelling stops that are short this month: carry return propellant instead, if physics allows
    if (plan.propType && tripsWanted > 0) {
      const short = Object.keys(plan.propDraw).sort().filter((n) => n !== oNode && propAvailability(s, n, plan.propType!, plan.propDraw[n] * tripsWanted) < 0.999);
      if (short.length) {
        const alt = planFor(s, design, oNode, dNode, short);
        if (alt.feasible && alt.payload > 0) {
          plan = alt;
          tripsWanted = wanted(plan, (fleet.count * Math.min(1, fleet.condition + 0.1) * DAYS_MONTH) / Math.max(1, plan.rttDays));
        }
      }
    }
    rt.plans.push({ fleet, plan });
    transitDays = Math.max(transitDays, plan.transitDays);
    let tripsMax = (fleet.count * Math.min(1, fleet.condition + 0.1) * DAYS_MONTH) / Math.max(1, plan.rttDays);
    capYear += tripsMax * 12 * plan.payload;
    // The requested draw becomes demand at each refuelling point, even when it cannot be served.
    const propGood = plan.propType;
    if (propGood && tripsWanted > 0) {
      // A local producer fuels its own routes; its shortfalls limit trips rather than create imports
      const selfFuelled = !origin.flags.earthHub && !r.transship;
      for (const node of Object.keys(plan.propDraw).sort()) {
        if (selfFuelled && node === oNode) continue;
        requestDraw(s, node, propGood, plan.propDraw[node] * tripsWanted);
      }
    }
    // Propellant availability limits the trips actually flown
    tripsMax = Math.min(tripsMax, Math.max(tripsWanted, 1e-9) * 1.0001);
    if (propGood) {
      for (const node of Object.keys(plan.propDraw).sort()) {
        const f = propAvailability(s, node, propGood, plan.propDraw[node] * tripsMax);
        if (f < 1) {
          tripsMax *= f;
          const sid = settlementAtNode(s, node);
          const isHub = !!(sid && s.settlements[sid].flags.earthHub);
          if (tripsWanted > 0.05) limiting = isHub ? 'Earth launch capacity exhausted' : `Propellant shortage at ${nodeName(s, node)}`;
        }
      }
    }
    if (tripsMax <= 1e-6) continue;
    // Load cargo
    const portBound = landingLeft < tripsMax * plan.payload;
    let capLeft = Math.min(tripsMax * plan.payload, landingLeft);
    let loaded = 0;
    for (const item of outboundNeeds) {
      if (capLeft <= 1e-6) break;
      const want = Math.min(item.amount, capLeft);
      const got = takeFromOrigin(s, origin, item.good, want, launched);
      if (origin.flags.earthHub && got < want - 1e-6 && monthlyLaunchCap(s) - s.earth.launchUsedMonth < 1) limiting = 'Earth launch capacity exhausted';
      if (got <= 0) continue;
      item.amount -= got;
      shipGoods[item.good] = (shipGoods[item.good] ?? 0) + got;
      capLeft -= got;
      loaded += got;
      totalCost += got * sourcePrice(s, origin, item.good);
    }
    // Passengers
    let paxTrips = 0;
    if (plan.passengers > 0 && paxLeft > 0) {
      const paxCap = tripsMax * plan.passengers;
      const p = Math.min(paxCap, paxLeft);
      paxLeft -= p;
      shipPax += p;
      paxTrips = p / plan.passengers;
    }
    const cargoTrips = plan.payload > 0 ? loaded / plan.payload : 0;
    let tripsUsed = Math.min(tripsMax, Math.max(cargoTrips, paxTrips));
    if (tripsUsed <= 0) continue;
    // Minimum crew-rotation flight each quarter for crewed outposts
    landingLeft -= loaded;
    for (const end of [origin, dest]) if (SITE[end.siteId].kind !== 'orbital') portUsed.set(end.id, (portUsed.get(end.id) ?? 0) + loaded);
    if (portBound && cargoWanted > loaded + 1) {
      limiting = 'Spaceport capacity exhausted';
      for (const end of [origin, dest]) if (SITE[end.siteId].kind !== 'orbital' && surfaceLimit(end) <= 1) end.flags.portLimited = true;
    }
    tonnesOut += loaded;
    // Propellant draws
    let propUsed = 0;
    if (propGood) {
      for (const node of Object.keys(plan.propDraw).sort()) propUsed += drawPropellant(s, node, propGood, plan.propDraw[node] * tripsUsed, r.owner);
    }
    if (plan.fusionFuelPerTrip > 0) {
      const ff = plan.fusionFuelPerTrip * tripsUsed;
      const got = Math.min(ff, origin.stock.fusionFuel ?? 0);
      origin.stock.fusionFuel = (origin.stock.fusionFuel ?? 0) - got;
      const fc = (ff - got) * (s.earth.prices.fusionFuel ?? 2e9) + got * price(s, origin, 'fusionFuel');
      debit(s, r.owner, fc, 'Fleet propellant');
      routeSpend += fc;
    }
    r.stats.propellantMonth += propUsed;
    // Operating costs
    const opex = plan.opexPerTrip * tripsUsed * Math.max(0.5, 1 + (m.freightCost ?? 0));
    debit(s, r.owner, opex, 'Fleet operations');
    routeSpend += opex;
    // Wear and accidents
    fleet.condition = clamp(fleet.condition - 0.0005, 0.6, 1);
    const expectLoss = tripsUsed * plan.lossChance;
    const lost = Math.floor(expectLoss) + (rand(s, 'accidents') < expectLoss - Math.floor(expectLoss) ? 1 : 0);
    if (lost > 0 && fleet.count > 0) {
      const n = Math.min(lost, fleet.count);
      fleet.count -= n;
      r.stats.lostYear += n;
      const frac = Math.min(1, n / Math.max(1, tripsUsed));
      for (const g in shipGoods) shipGoods[g] *= 1 - frac * 0.5;
      const crewLost = design && stats.crew > 0 ? Math.round(Math.min(stats.crew, 2 + shipPax * frac)) : 0;
      shipPax = Math.max(0, shipPax * (1 - frac));
      s.events.flags.lastAccident = { route: r.id, day: s.day, crew: crewLost, design: design.name };
      addAlert(s, 'warn', `${design.name} lost on ${r.name}${crewLost > 0 ? ` with ${crewLost} aboard` : ''}`, r.id);
      // The chronicle records a loss on a busy lane only now and then, or when many die
      const lastLogged = r.lastLossLogged;
      if (crewLost > 0 && (crewLost >= 20 || lastLogged === undefined || s.day - lastLogged > 365 * 5)) {
        addHistory(s, `Spacecraft lost on ${r.name}`, `A ${design.name} operated by ${actorName(s, r.owner)} was destroyed in flight. ${crewLost} people died.`, 'disaster', 2, [r.id]);
        r.lastLossLogged = s.day;
      }
    }
  }
  if (launched.fees > 0) distributeLaunchRevenue(s, launched.fees);
  // A crewed shuttle asks the route feeding its hub to bring travellers for it
  if (onwardWanted > 0 && rt.plans.some((p) => p.plan.feasible && p.plan.passengers > 0)) origin.flags.paxForward = ((origin.flags.paxForward as number) ?? 0) + onwardWanted;
  // Distribution legs pass their whole monthly need up the chain, so the hub restocks
  // what they take instead of alternating between empty and full
  if (r.transship && !origin.flags.earthHub && r.mode !== 'export') {
    let room = 0;
    for (const p of rt.plans) if (p.plan.feasible) room += (p.fleet.count * DAYS_MONTH / Math.max(1, p.plan.rttDays)) * p.plan.payload;
    const fwd = (origin.forward ??= {});
    for (const item of wantedAtStart) {
      if (room <= 1e-6) break;
      if (!(item.amount > 1e-3)) continue;
      const f = Math.min(item.amount, room);
      fwd[item.good] = (fwd[item.good] ?? 0) + f;
      room -= f;
    }
  }
  // Dispatch outbound shipment
  let total = 0;
  for (const g in shipGoods) total += shipGoods[g];
  const exportToEarth = r.mode === 'export' && !!dest.flags.earthHub;
  const toHub: Stock = {};
  const toEarth: Stock = {};
  if (exportToEarth) {
    for (const g in shipGoods) {
      const hubNeed = Math.max(0, dest.demand[g] ?? 0);
      const h = Math.min(shipGoods[g], hubNeed);
      if (h > 0) toHub[g] = h;
      if (shipGoods[g] - h > 1e-9) toEarth[g] = shipGoods[g] - h;
    }
  }
  const cargo = exportToEarth ? toHub : shipGoods;
  let cargoT = 0;
  for (const g in cargo) cargoT += cargo[g];
  if (cargoT > 1e-6 || shipPax > 0.01) {
    const arrive = s.day + Math.max(1, Math.round(transitDays));
    const transitPax = ownPax + onwardPax > 0 ? shipPax * (onwardPax / (ownPax + onwardPax)) : 0;
    s.shipments.push({ id: nextId(s, 'shp'), routeId: r.id, from: origin.id, to: dest.id, goods: cargo, passengers: shipPax, transitPax: transitPax > 0.01 ? transitPax : undefined, departDay: s.day, arriveDay: arrive, owner: r.owner });
    if (hubLeg && shipPax > 0) {
      // Travellers leave the hub's population as they board
      origin.flags.transitPax = Math.max(0, ((origin.flags.transitPax as number) ?? 0) - shipPax);
      const k = Math.min(1, shipPax / Math.max(1, popOf(origin)));
      for (let i = 0; i < origin.pop.bands.length; i++) origin.pop.bands[i] *= 1 - k;
    }
    for (const g in cargo) dest.demand[g] = Math.max(0, (dest.demand[g] ?? 0) - cargo[g]);
    dest.flags.paxBooked = ((dest.flags.paxBooked as number) ?? 0) + shipPax;
  }
  void total;
  // Economics: freight and goods payments
  // Freight is billed at what the flights actually cost the operator, plus a margin
  const freightRate = estimateFreightRate(s, r, tonnesOut, rt);
  const carried = tonnesOut + shipPax * 1.5;
  const freight = carried > 0 ? Math.max(routeSpend, carried * freightRate * 0.5) : 0;
  r.stats.costPerTonne = carried > 0 ? freight / carried : freightRate;
  const markup = s.corporations[r.owner] ? 1.2 : 1.05;
  const destPays = totalCost + freight * markup;
  if (exportToEarth) {
    // Merchant sells to the LEO hub what it needs and the rest down to Earth
    let revenue = 0;
    for (const g in toHub) {
      const v = toHub[g] * price(s, dest, g);
      revenue += v;
      dest.economy.treasury -= v;
    }
    for (const g in toEarth) {
      revenue += toEarth[g] * ((s.earth.prices[g] ?? GOOD[g].price) - 20000);
      s.earth.spaceDeliveries[g] = (s.earth.spaceDeliveries[g] ?? 0) + toEarth[g];
    }
    for (const g in shipGoods) origin.economy.treasury += shipGoods[g] * price(s, origin, g);
    credit(s, r.owner, Math.max(0, revenue), 'Export sales');
    debit(s, r.owner, totalCost, 'Export purchases');
    origin.economy.exportsValue += totalCost * 12;
  } else {
    dest.economy.treasury -= destPays;
    dest.economy.importsValue += destPays * 12;
    if (!origin.flags.earthHub) {
      origin.economy.treasury += totalCost;
      origin.economy.exportsValue += totalCost * 12;
    }
    // What delivery into a region really costs feeds its import-parity prices
    const ro = regionOf(origin), rd = regionOf(dest);
    const mk = s.markets[rd];
    if (ro !== rd && mk && carried > 0) {
      const fi = (mk.freightIn ??= { t: 0, cost: 0 });
      fi.t += carried;
      fi.cost += freight * markup;
    }
    credit(s, r.owner, freight * markup, 'Freight revenue');
    const subsidy = (m.freightSubsidy ?? 0) * freight * markup;
    if (subsidy > 0 && uneGrantsOpen(s)) {
      debit(s, 'une', subsidy, 'Freight subsidy');
      dest.economy.treasury += subsidy;
    }
  }
  // Interplanetary commerce levy
  const levy = (m.commercialLevy ?? 0) * totalCost * (rt.plans.some((p) => p.plan.helio) ? 1 : 0.3);
  if (levy > 0) {
    credit(s, 'une', levy, 'Commerce levy');
    dest.economy.treasury -= levy;
  }
  r.stats.deliveredMonth = tonnesOut;
  r.stats.deliveredYear = r.stats.deliveredYear * (11 / 12) + tonnesOut;
  r.stats.passengersYear = r.stats.passengersYear * (11 / 12) + shipPax;
  r.stats.capacityYear = capYear;
  r.stats.utilization = capYear > 0 ? clamp((tonnesOut * 12) / capYear, 0, 1) : 0;
  r.stats.limiting = limiting ?? r.stats.limiting;
  // Return leg for two-way routes
  if (r.mode === 'both' && rt.plans.some((p) => p.plan.feasible)) {
    const back = supplyList(origin);
    const retGoods: Stock = {};
    let capLeft = rt.plans.reduce((a, p) => a + (p.plan.feasible ? (p.fleet.count * DAYS_MONTH) / Math.max(1, p.plan.rttDays) * p.plan.payload : 0), 0);
    let value = 0;
    for (const item of back) {
      if (capLeft <= 1e-6) break;
      if (dest.flags.earthHub) continue;
      const avail = Math.max(0, Math.min(dest.surplus[item.good] ?? 0, dest.stock[item.good] ?? 0));
      const t = Math.min(avail, item.amount, capLeft);
      if (t <= 0) continue;
      dest.stock[item.good] -= t;
      dest.surplus[item.good] -= t;
      dest.exports[item.good] = (dest.exports[item.good] ?? 0) + t;
      retGoods[item.good] = t;
      capLeft -= t;
      value += t * price(s, dest, item.good);
    }
    let tot = 0;
    for (const g in retGoods) tot += retGoods[g];
    if (tot > 0) {
      s.shipments.push({ id: nextId(s, 'shp'), routeId: r.id, from: dest.id, to: origin.id, goods: retGoods, passengers: 0, departDay: s.day, arriveDay: s.day + Math.max(1, Math.round(transitDays)), owner: r.owner });
      dest.economy.treasury += value;
      origin.economy.treasury -= value + tot * freightRate * markup;
      credit(s, r.owner, tot * freightRate * markup, 'Freight revenue');
      r.stats.returnedMonth = tot;
    }
  }
}

function nodeName(s: GameState, node: string): string {
  const id = settlementAtNode(s, node);
  return id ? s.settlements[id].name : node;
}

function supplyList(dest: Settlement): { good: string; amount: number }[] {
  const byPriority = (a: string, b: string) => (GOOD_PRIORITY[a] ?? 5) - (GOOD_PRIORITY[b] ?? 5) || (a < b ? -1 : 1);
  const goods = Object.keys(dest.demand).filter((g) => dest.demand[g] > 1e-3).sort(byPriority);
  // What is needed within weeks loads first, in priority order; reserve top-ups and construction follow
  const urgent = urgentNeed.get(dest.id) ?? {};
  const out: { good: string; amount: number }[] = [];
  for (const g of goods) {
    const u = Math.min(dest.demand[g], urgent[g] ?? 0);
    if (u > 1e-3) out.push({ good: g, amount: u });
  }
  for (const g of goods) {
    const rest = dest.demand[g] - Math.min(dest.demand[g], urgent[g] ?? 0);
    if (rest > 1e-3) out.push({ good: g, amount: rest });
  }
  return out;
}

function exportList(s: GameState, origin: Settlement, dest: Settlement): { good: string; amount: number }[] {
  const items: { good: string; amount: number; v: number }[] = [];
  for (const g of Object.keys(origin.surplus).sort()) {
    const amt = origin.surplus[g];
    if (!(amt > 1e-3)) continue;
    let v: number;
    if (dest.flags.earthHub) {
      // Deliver what the LEO hub needs first, then what Earth values
      const hubNeed = dest.demand[g] ?? 0;
      v = hubNeed > 0 ? price(s, dest, g) : s.earth.prices[g] ?? 0;
      const take = hubNeed > 0 ? Math.min(amt, hubNeed + amt) : amt;
      items.push({ good: g, amount: take, v });
    } else {
      const want = dest.demand[g] ?? 0;
      if (want <= 0) continue;
      v = price(s, dest, g);
      items.push({ good: g, amount: Math.min(amt, want), v });
    }
  }
  items.sort((a, b) => b.v - a.v);
  return items;
}

function estimateFreightRate(s: GameState, r: Route, tonnes: number, rt: RouteRuntime): number {
  // Cost per tonne from plans: propellant + opex per payload tonne
  let best = Infinity;
  for (const { fleet, plan } of rt.plans) {
    if (!plan.feasible || plan.payload <= 0) continue;
    const design = s.designs[fleet.designId];
    if (!design) continue;
    let propCost = 0;
    const g = plan.propType;
    if (g) {
      for (const node in plan.propDraw) {
        const id = settlementAtNode(s, node);
        const st = id ? s.settlements[id] : undefined;
        const pr = st ? (st.flags.earthHub && (st.stock[g] ?? 0) < plan.propDraw[node] ? (s.earth.prices[g] ?? 0) + s.earth.launchPrice : price(s, st, g)) : 0;
        propCost += plan.propDraw[node] * pr;
      }
    }
    const perT = (propCost + plan.opexPerTrip) / plan.payload;
    best = Math.min(best, perT);
  }
  return Number.isFinite(best) ? best : 0;
}

// ----------------------------------------------------------------------------
// Shipyards
// ----------------------------------------------------------------------------
function progressShipOrders(s: GameState): void {
  const done: string[] = [];
  for (const o of s.shipOrders) {
    const design = s.designs[o.designId];
    if (!design) {
      done.push(o.id);
      continue;
    }
    const stats = designStats(s, design);
    let step = 1 / Math.max(1, o.monthsTotal);
    if (o.shipyard === 'earth') {
      const mass = (stats.dryMass * o.count) / Math.max(1, o.monthsTotal);
      s.earth.launchDemandMonth += mass;
      const t = launchFromEarth(s, mass, 'ships');
      step *= mass > 0 ? t / mass : 1;
    } else {
      const yard = s.settlements[o.shipyard];
      if (!yard) {
        done.push(o.id);
        continue;
      }
      const capRatio = yard.shipyardCapacity > 0 ? Math.min(1, (yard.shipyardCapacity / 12) / Math.max(1, (stats.dryMass * o.count) / o.monthsTotal)) : 0;
      let matRatio = 1;
      for (const g in o.materials) {
        const want = Math.min(o.materials[g], (stats.goods[g] ?? 0) * o.count * step);
        if (want <= 0) continue;
        matRatio = Math.min(matRatio, (yard.stock[g] ?? 0) / want);
      }
      matRatio = clamp(matRatio, 0, 1);
      step *= Math.min(capRatio, matRatio);
      for (const g in o.materials) {
        const amt = Math.min(o.materials[g], (stats.goods[g] ?? 0) * o.count * step);
        const got = Math.min(amt, yard.stock[g] ?? 0);
        yard.stock[g] = (yard.stock[g] ?? 0) - got;
        o.materials[g] -= got;
        yard.economy.treasury += got * price(s, yard, g);
        debit(s, o.owner, got * price(s, yard, g), 'Shipbuilding materials');
      }
    }
    o.progress += step;
    if (o.progress >= 0.999) {
      createFleet(s, o.owner, o.designId, o.count, o.routeId);
      done.push(o.id);
      if (o.owner === 'une') addAlert(s, 'info', `${o.count} × ${design.name} delivered`, o.routeId);
    }
  }
  if (done.length) s.shipOrders = s.shipOrders.filter((o) => !done.includes(o.id));
}

export function shipOrderCost(s: GameState, designId: string, count: number, shipyard: string): number {
  const d = s.designs[designId];
  if (!d) return 0;
  const st = designStats(s, d);
  if (shipyard === 'earth') return (st.cost + st.dryMass * s.earth.launchPrice) * count;
  return st.cost * 0.7 * count;
}

/**
 * The launch industry answers sustained demand: capacity grows toward 125% of what
 * customers ask for (up to about 27% a year), financed by launch providers.
 */
function growLaunchIndustry(s: GameState): void {
  const cap = s.earth.launchCapacity;
  const wanted = s.earth.launchDemandMonth * 12;
  const smooth = ((s.events.flags.launchDemandAvg as number) ?? wanted) * 0.9 + wanted * 0.1;
  s.events.flags.launchDemandAvg = smooth;
  const effCap = cap * (1 + (mods(s).launchCapacity ?? 0));
  if (smooth <= effCap * 0.8) return;
  const add = Math.min(cap * 0.02, Math.max(0, smooth * 1.25 - effCap) * 0.05) + 100;
  s.earth.launchCapacity += add;
  // Providers pay for new pads and vehicles out of launch revenue
  const providers = ['argent', 'longwei', 'vyoma'].filter((id) => s.corporations[id]?.alive);
  for (const id of providers) debit(s, id, (add * 4e5) / providers.length, 'Launch capacity investment');
  let totalNat = 0;
  for (const id in s.nations) totalNat += s.nations[id].launchCapacity;
  for (const id of Object.keys(s.nations).sort()) s.nations[id].launchCapacity += add * 0.3 * (s.nations[id].launchCapacity / Math.max(1, totalNat));
}

/** Remove fleets whose last ships were lost or scrapped, and merge duplicates. */
/** Hulls are retired once past their service life, so fleets renew with current designs. */
const SERVICE_LIFE_DAYS = 25 * 365;

function tidyFleets(s: GameState): void {
  const seen = new Map<string, string>();
  for (const id of Object.keys(s.fleets).sort()) {
    const f = s.fleets[id];
    if (s.day - f.built > SERVICE_LIFE_DAYS && f.count > 0) {
      const expect = f.count * 0.015;
      const n = Math.floor(expect) + (rand(s, 'fleets') < expect - Math.floor(expect) ? 1 : 0);
      f.count -= Math.min(f.count, n);
    }
    if (!(f.count > 0.5)) {
      delete s.fleets[id];
      continue;
    }
    f.count = Math.round(f.count);
    const key = `${f.owner}|${f.designId}|${f.routeId ?? ''}|${f.patrolRegion ?? ''}`;
    const into = seen.get(key);
    if (into) {
      const g = s.fleets[into];
      g.condition = (g.condition * g.count + f.condition * f.count) / (g.count + f.count);
      g.built = Math.round((g.built * g.count + f.built * f.count) / (g.count + f.count));
      g.count += f.count;
      delete s.fleets[id];
    } else seen.set(key, id);
  }
}

/**
 * AI-created routes that never received ships are closed after a year. Local
 * supply routes whose origin stopped producing the ships' propellant are closed
 * after six months, releasing their ships for other work.
 */
function pruneIdleRoutes(s: GameState): void {
  const withShips = new Set<string>();
  for (const f of Object.values(s.fleets)) if (f.routeId && f.count > 0) withShips.add(f.routeId);
  for (const o of s.shipOrders) if (o.routeId) withShips.add(o.routeId);
  const hub = earthHub(s);
  for (const id of Object.keys(s.routes).sort()) {
    const r = s.routes[id];
    if (r.owner === 'une' && !s.une.delegation.logistics) continue;
    if (!withShips.has(id)) {
      if (s.day - r.created >= 365) delete s.routes[id];
      continue;
    }
    const origin = s.settlements[r.origin];
    if (!origin || r.origin === hub?.id || r.transship) continue;
    const fleet = Object.values(s.fleets).find((f) => f.routeId === id && s.designs[f.designId]);
    const propType = fleet ? designStats(s, s.designs[fleet.designId]).propType : null;
    if (!propType || netProducer(origin, propType)) {
      r.badMonths = 0;
      continue;
    }
    r.badMonths = (r.badMonths ?? 0) + 1;
    if (r.badMonths >= 6) {
      for (const f of Object.values(s.fleets)) if (f.routeId === id) f.routeId = undefined;
      delete s.routes[id];
    }
  }
}

export function clearMonthlyFlags(s: GameState): void {
  for (const id in s.settlements) {
    const f = s.settlements[id].flags;
    f.paxBooked = 0;
    f.portLimited = false;
    f.paxForwardPrev = (f.paxForward as number) ?? 0;
    f.paxForward = 0;
  }
}

export { FACILITY };
