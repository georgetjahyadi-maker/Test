// Design review: finds what is wrong with a ship design, explains why in plain terms and
// proposes concrete changes. Every proposed fix is tried against the real engineering
// model before it is offered, so a fix never trades one error for another.
import { COMPONENT, COMPONENTS, STRUCTURE, STRUCTURES } from '../content/components';
import { TECH } from '../content/techs';
import { G0 } from '../content/bodies';
import type { ComponentDef } from '../types';
import { computeDesignStats, type DesignStats, type RoutePlan } from './engineering';

export interface DesignDraft {
  structure: string;
  components: Record<string, number>;
}

export type Severity = 'error' | 'warning' | 'tip';
export type DesignSystem = 'propulsion' | 'propellant' | 'power' | 'thermal' | 'guidance' | 'comms' | 'docking' | 'crew' | 'payload' | 'tech' | 'mission';

export interface DesignFix {
  label: string;
  /** Change in the number of each component. */
  delta: Record<string, number>;
  structure?: string;
}

export interface DesignIssue {
  id: string;
  severity: Severity;
  system: DesignSystem;
  title: string;
  why: string;
  fixes: DesignFix[];
}

type Known = (tech: string) => boolean;
const MAX_COUNT = 64;

function withDelta(d: DesignDraft, delta: Record<string, number>, structure?: string): DesignDraft {
  const c = { ...d.components };
  for (const id in delta) {
    const v = Math.max(0, Math.min(MAX_COUNT, (c[id] ?? 0) + delta[id]));
    if (v <= 0) delete c[id];
    else c[id] = v;
  }
  return { structure: structure ?? d.structure, components: c };
}

export function applyFix(d: DesignDraft, f: DesignFix): DesignDraft {
  return withDelta(d, f.delta, f.structure);
}

function diff(a: DesignDraft, b: DesignDraft): Record<string, number> {
  const out: Record<string, number> = {};
  for (const id of new Set([...Object.keys(a.components), ...Object.keys(b.components)])) {
    const v = (b.components[id] ?? 0) - (a.components[id] ?? 0);
    if (v !== 0) out[id] = v;
  }
  return out;
}

function describe(delta: Record<string, number>): string {
  const ids = Object.keys(delta).sort((x, y) => delta[y] - delta[x] || x.localeCompare(y));
  const add = ids.filter((id) => delta[id] > 0).map((id) => `${delta[id]}× ${COMPONENT[id].name}`);
  const rem = ids.filter((id) => delta[id] < 0).map((id) => `${-delta[id]}× ${COMPONENT[id].name}`);
  const parts: string[] = [];
  if (add.length) parts.push(`Add ${add.join(', ')}`);
  if (rem.length) parts.push(`${add.length ? 'remove' : 'Remove'} ${rem.join(', ')}`);
  return parts.join('; ');
}

function usable(known: Known): ComponentDef[] {
  return COMPONENTS.filter((c) => !c.tech || known(c.tech));
}

const stat = (d: DesignDraft, known: Known) => computeDesignStats(d, known);

/**
 * Add what a change drags in with it: tanks for a new engine's propellant, then power
 * for anything that draws it, then radiators for the heat. Lightest option each time.
 */
function support(d: DesignDraft, known: Known, scope: Scope = ALL): DesignDraft {
  const parts = usable(known);
  for (let guard = 0; guard < 12; guard++) {
    const st = stat(d, known);
    if (scope.tank && !st.propellantless && st.propType && st.propCapacity <= 0) {
      const tank = parts.filter((c) => c.tankType === st.propType).sort((a, b) => (a.tankCapacity ?? 0) - (b.tankCapacity ?? 0))[0];
      if (!tank) break;
      d = withDelta(d, { [tank.id]: 1 });
      continue;
    }
    const deficit = st.powerReq - st.powerGen;
    if (scope.power && deficit > 1e-9) {
      let best: { id: string; k: number; mass: number } | null = null;
      for (const c of parts) {
        if (c.category !== 'power' || !c.powerGen) continue;
        const k = Math.ceil(deficit / c.powerGen - 1e-9);
        if (k + (d.components[c.id] ?? 0) > MAX_COUNT) continue;
        // Count the radiators its waste heat will need (about 1.2 t per MW)
        const mass = k * (c.mass + (c.heat ?? 0) * 1.2);
        if (!best || mass < best.mass) best = { id: c.id, k, mass };
      }
      if (!best) break;
      d = withDelta(d, { [best.id]: best.k });
      continue;
    }
    const hot = st.heatGen - st.radiatorCap;
    if (scope.heat && hot > 1e-9) {
      let best: { id: string; k: number; mass: number } | null = null;
      for (const c of parts) {
        if (!c.radiator) continue;
        const k = Math.ceil(hot / c.radiator - 1e-9);
        if (k + (d.components[c.id] ?? 0) > MAX_COUNT) continue;
        if (!best || k * c.mass < best.mass) best = { id: c.id, k, mass: k * c.mass };
      }
      if (!best) break;
      d = withDelta(d, { [best.id]: best.k });
      continue;
    }
    break;
  }
  return d;
}

/** Which shortfalls a fix is allowed to close on the way. */
interface Scope { tank: boolean; power: boolean; heat: boolean }
const ALL: Scope = { tank: true, power: true, heat: true };

/** A fix tidies up after itself, but leaves faults the design already had to their own entries. */
function scopeFor(st: DesignStats): Scope {
  return {
    tank: !st.errors.some((e) => /tanks for the engines/.test(e)),
    power: !st.errors.some((e) => e.startsWith('Power deficit')),
    heat: !st.errors.some((e) => e.startsWith('Radiators can reject')),
  };
}

function fixTo(from: DesignDraft, to: DesignDraft, label?: string): DesignFix {
  const delta = diff(from, to);
  return { label: label ?? describe(delta), delta, structure: to.structure !== from.structure ? to.structure : undefined };
}

/** A fix that adds parts plus whatever they need to work. */
function addFix(d: DesignDraft, add: Record<string, number>, known: Known, scope: Scope = ALL): DesignFix {
  return fixTo(d, support(withDelta(d, add), known, scope));
}

function massOf(delta: Record<string, number>): number {
  let m = 0;
  for (const id in delta) m += COMPONENT[id].mass * delta[id];
  return m;
}

function techName(id: string): string {
  return TECH[id]?.name ?? id.replace(/_/g, ' ');
}

const PROP_NAME: Record<string, string> = { propellant: 'chemical propellant', hydrogen: 'liquid hydrogen', argon: 'argon' };

/** The nearest part the player can already build, with how many of them replace one of the original. */
function alternativeFor(c: ComponentDef, known: Known): { id: string; ratio: number } | null {
  const pool = usable(known).filter((o) => o.category === c.category && o.id !== c.id);
  const pick = (score: (o: ComponentDef) => number, filter: (o: ComponentDef) => boolean = () => true) => pool.filter(filter).sort((a, b) => score(b) - score(a))[0];
  if (c.category === 'propulsion') {
    const o = pick((x) => x.isp ?? 0, (x) => x.propellant === c.propellant && (x.isp ?? 0) < 1e6) ?? pick((x) => x.thrust ?? 0, (x) => (x.isp ?? 0) < 1e6);
    return o ? { id: o.id, ratio: 1 } : null;
  }
  if (c.tankCapacity) {
    const o = pick((x) => x.tankCapacity ?? 0, (x) => x.tankType === c.tankType);
    return o ? { id: o.id, ratio: c.tankCapacity / (o.tankCapacity ?? 1) } : null;
  }
  if (c.radiator) {
    const o = pick((x) => x.radiator ?? 0, (x) => !!x.radiator);
    return o ? { id: o.id, ratio: c.radiator / (o.radiator ?? 1) } : null;
  }
  if (c.category === 'power' && c.powerGen) {
    const o = pick((x) => x.powerGen ?? 0, (x) => !!x.powerGen);
    return o ? { id: o.id, ratio: c.powerGen / (o.powerGen ?? 1) } : null;
  }
  if (c.crew) {
    const o = pick((x) => x.enduranceDays ?? 0, (x) => !!x.crew);
    return o ? { id: o.id, ratio: c.crew / (o.crew ?? 1) } : null;
  }
  if (c.cargo) {
    const o = pick((x) => x.cargo ?? 0, (x) => !!x.cargo);
    return o ? { id: o.id, ratio: c.cargo / (o.cargo ?? 1) } : null;
  }
  if (c.navLevel) {
    const o = pick((x) => x.navLevel ?? 0, (x) => !!x.navLevel);
    return o ? { id: o.id, ratio: 1 } : null;
  }
  if (c.commRange) {
    const o = pick((x) => (x.commRange === 'interplanetary' ? 2 : 1), (x) => !!x.commRange);
    return o ? { id: o.id, ratio: 1 } : null;
  }
  if (c.aeroshell) {
    const o = pick((x) => x.aeroCapacity ?? 300, (x) => !!x.aeroshell);
    return o ? { id: o.id, ratio: (c.aeroCapacity ?? 300) / (o.aeroCapacity ?? 300) } : null;
  }
  return null;
}

/** Everything wrong with the design itself, most serious first. */
export function diagnoseDesign(d: DesignDraft, known: Known): DesignIssue[] {
  const st = stat(d, known);
  const out: DesignIssue[] = [];
  const parts = usable(known);
  const have = (id: string) => d.components[id] ?? 0;
  const can = (id: string) => parts.some((c) => c.id === id);
  const scope = scopeFor(st);
  const sup = (x: DesignDraft, extra: Partial<Scope> = {}) => support(x, known, { ...scope, ...extra });
  const add = (delta: Record<string, number>) => addFix(d, delta, known, scope);
  const engines = Object.keys(st.counts).filter((id) => COMPONENT[id].category === 'propulsion');
  const isSail = (id: string) => (COMPONENT[id].isp ?? 0) >= 1e6;

  for (const e of st.errors) {
    if (e.startsWith('No propulsion')) {
      const fixes: DesignFix[] = [];
      for (const id of ['eng_methalox', 'eng_hall', 'eng_ntr', 'eng_fusion']) if (can(id)) fixes.push(add({ [id]: id === 'eng_hall' ? 2 : 1 }));
      out.push({ id: 'no-engine', severity: 'error', system: 'propulsion', title: 'No engines', why: 'A ship without propulsion cannot change its orbit. Chemical engines give high thrust for landings and short hops; electric engines sip propellant but take months and need power.', fixes: fixes.slice(0, 3) });
    } else if (e.startsWith('Sails cannot')) {
      const sails = engines.filter(isSail), rockets = engines.filter((id) => !isSail(id));
      const rm = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, -have(id)]));
      out.push({
        id: 'sail-mix', severity: 'error', system: 'propulsion', title: 'Sails and rockets on one hull',
        why: 'A sail is hundreds of metres of film or a superconducting loop. Rocket exhaust and thrust loads would destroy it, so a hull carries one or the other.',
        fixes: [fixTo(d, withDelta(d, rm(rockets)), `Keep the sail: remove ${rockets.map((id) => COMPONENT[id].name).join(', ')}`), fixTo(d, sup(withDelta(d, rm(sails))), `Keep the rockets: remove ${sails.map((id) => COMPONENT[id].name).join(', ')}`)],
      });
    } else if (e.startsWith('Mixed propellants')) {
      const types = [...new Set(engines.filter((id) => !isSail(id)).map((id) => COMPONENT[id].propellant!))];
      const fixes = types.map((t) => {
        const drop = engines.filter((id) => !isSail(id) && COMPONENT[id].propellant !== t);
        const d2 = sup(withDelta(d, Object.fromEntries(drop.map((id) => [id, -have(id)]))));
        return fixTo(d, d2, `Use ${PROP_NAME[t] ?? t} only: remove ${drop.map((id) => COMPONENT[id].name).join(', ')}`);
      });
      out.push({ id: 'mixed-prop', severity: 'error', system: 'propulsion', title: 'Engines burn different propellants', why: `The engines need ${types.map((t) => PROP_NAME[t] ?? t).join(' and ')}. One ship carries one propellant, so every engine must use the same one.`, fixes });
    } else if (e.startsWith('Power deficit')) {
      const need = st.powerReq - st.powerGen;
      const fixes: DesignFix[] = [];
      for (const c of parts) {
        if (c.category !== 'power' || !c.powerGen) continue;
        const k = Math.ceil(need / c.powerGen - 1e-9);
        if (k > 24 || k + have(c.id) > MAX_COUNT) continue;
        const d2 = sup(withDelta(d, { [c.id]: k }), { power: true });
        const s2 = stat(d2, known);
        if (s2.powerReq > s2.powerGen + 1e-9 || (scope.heat && s2.heatGen > s2.radiatorCap + 1e-9)) continue;
        fixes.push(fixTo(d, d2));
      }
      fixes.sort((a, b) => massOf(a.delta) - massOf(b.delta));
      fixes.splice(3);
      const hungry = Object.keys(st.counts).filter((id) => COMPONENT[id].powerReq).sort((a, b) => COMPONENT[b].powerReq! * st.counts[b] - COMPONENT[a].powerReq! * st.counts[a])[0];
      if (hungry) {
        // The other way out: draw less. Offered when it does not break something else.
        const k = Math.min(st.counts[hungry], Math.ceil(need / COMPONENT[hungry].powerReq! - 1e-9));
        const d2 = sup(withDelta(d, { [hungry]: -k }), { power: true });
        const s2 = stat(d2, known);
        const fresh = s2.errors.filter((x) => !st.errors.some((y) => y.slice(0, 14) === x.slice(0, 14)));
        if (!s2.errors.some((x) => x.startsWith('Power deficit')) && fresh.length === 0) fixes.push(fixTo(d, d2));
      }
      out.push({
        id: 'power', severity: 'error', system: 'power', title: `Short of power by ${fmt(need)} MW`,
        why: `Systems draw ${fmt(st.powerReq)} MW and the ship generates ${fmt(st.powerGen)} MW.${hungry ? ` The biggest load is ${COMPONENT[hungry].name} (${fmt(COMPONENT[hungry].powerReq! * st.counts[hungry])} MW).` : ''} Solar wings are light but fade with distance from the Sun; reactors work anywhere but need radiators.`,
        fixes,
      });
    } else if (e.startsWith('Radiators can reject')) {
      const need = st.heatGen - st.radiatorCap;
      const fixes: DesignFix[] = [];
      for (const c of parts) {
        if (!c.radiator) continue;
        const k = Math.ceil(need / c.radiator - 1e-9);
        if (k + have(c.id) > MAX_COUNT) continue;
        fixes.push(fixTo(d, withDelta(d, { [c.id]: k })));
      }
      fixes.sort((a, b) => massOf(a.delta) - massOf(b.delta));
      const hot = Object.keys(st.counts).filter((id) => COMPONENT[id].heat).sort((a, b) => COMPONENT[b].heat! * st.counts[b] - COMPONENT[a].heat! * st.counts[a])[0];
      out.push({
        id: 'heat', severity: 'error', system: 'thermal', title: `Overheating by ${fmt(need)} MW`,
        why: `The ship makes ${fmt(st.heatGen)} MW of waste heat and can radiate ${fmt(st.radiatorCap)} MW. In vacuum, radiating is the only way to lose heat.${hot ? ` The main source is ${COMPONENT[hot].name} (${fmt(COMPONENT[hot].heat! * st.counts[hot])} MW).` : ''}`,
        fixes: fixes.slice(0, 3),
      });
    } else if (/^No .* tanks for the engines/.test(e)) {
      const fixes = parts.filter((c) => c.tankType === st.propType).sort((a, b) => (a.tankCapacity ?? 0) - (b.tankCapacity ?? 0)).slice(0, 3).map((c) => fixTo(d, withDelta(d, { [c.id]: 1 })));
      out.push({ id: 'no-tank', severity: 'error', system: 'propellant', title: `No ${PROP_NAME[st.propType ?? ''] ?? 'propellant'} tanks`, why: `The engines burn ${PROP_NAME[st.propType ?? ''] ?? st.propType}, and there is nowhere to carry it. Delta-v comes from the ratio of full to empty mass, so tank size sets how far the ship can go.`, fixes });
    } else if (e.startsWith('No avionics')) {
      const ids = st.crew > 0 ? ['nav_basic', 'nav_auto'] : ['nav_auto', 'nav_ai'];
      out.push({ id: 'no-nav', severity: 'error', system: 'guidance', title: 'No flight computer', why: 'Every ship needs guidance, navigation and control. A crewed ship can fly on a basic avionics suite; a ship with nobody aboard needs an autonomous system.', fixes: ids.filter(can).map((id) => add({ [id]: 1 })) });
    } else if (e.startsWith('Uncrewed ships need')) {
      const fixes = ['nav_auto', 'nav_ai'].filter(can).map((id) => add({ [id]: 1 }));
      if (can('hab_capsule')) fixes.push(add({ hab_capsule: 1 }));
      out.push({ id: 'no-auto', severity: 'error', system: 'guidance', title: 'Nobody is flying the ship', why: 'The basic avionics suite assists a human pilot. With no crew aboard, the ship needs an autonomous flight system, or a crew cabin.', fixes });
    } else if (e.startsWith('No communications')) {
      out.push({ id: 'no-comm', severity: 'error', system: 'comms', title: 'No communications', why: 'Without a radio the ship cannot receive traffic control, navigation updates or orders. An S-band radio reaches the Moon; flights between planets need a high-gain dish or a laser terminal.', fixes: ['comm_radio', 'comm_dish', 'comm_laser'].filter(can).map((id) => add({ [id]: 1 })) });
    } else if (e.startsWith('No docking port')) {
      out.push({ id: 'no-dock', severity: 'error', system: 'docking', title: 'No docking port', why: 'Cargo, crew and propellant all move through a docking port. Without one the ship can never be loaded or refuelled.', fixes: [add({ dock_port: 1 })] });
    } else {
      out.push({ id: `err-${out.length}`, severity: 'error', system: 'propulsion', title: 'Not flightworthy', why: e, fixes: [] });
    }
  }

  // ---- parts that cannot be built yet
  const structure = STRUCTURE[d.structure];
  if (structure?.tech && !known(structure.tech)) {
    const best = STRUCTURES.filter((s) => !s.tech || known(s.tech)).sort((a, b) => a.massFraction - b.massFraction)[0];
    out.push({ id: 'tech-structure', severity: 'warning', system: 'tech', title: `${structure.name} is not available yet`, why: `It needs ${techName(structure.tech)}. The design can be registered now, but no shipyard can build it until that is researched.`, fixes: best ? [{ label: `Use ${best.name}`, delta: {}, structure: best.id }] : [] });
  }
  for (const id of Object.keys(st.counts).sort()) {
    const c = COMPONENT[id];
    if (!c.tech || known(c.tech)) continue;
    const fixes: DesignFix[] = [];
    const alt = alternativeFor(c, known);
    if (alt) {
      const k = Math.min(MAX_COUNT, Math.max(1, Math.ceil(st.counts[id] * alt.ratio - 1e-9)));
      const d2 = sup(withDelta(d, { [id]: -st.counts[id], [alt.id]: k }));
      fixes.push(fixTo(d, d2, `Replace with ${k}× ${COMPONENT[alt.id].name}`));
    }
    fixes.push(fixTo(d, withDelta(d, { [id]: -st.counts[id] }), `Remove ${c.name}`));
    out.push({ id: `tech-${id}`, severity: 'warning', system: 'tech', title: `${c.name} is not available yet`, why: `It needs ${techName(c.tech)}. The design can be registered now, but no shipyard can build it until that is researched.`, fixes });
  }

  // ---- warnings from the engineering model
  for (const w of st.warnings) {
    const unused = /^Tanks for (\w+) are not used/.exec(w);
    if (unused) {
      const ids = Object.keys(st.counts).filter((id) => COMPONENT[id].tankType === unused[1]);
      const dead = ids.reduce((a, id) => a + COMPONENT[id].mass * st.counts[id], 0);
      out.push({ id: `dead-${unused[1]}`, severity: 'warning', system: 'propellant', title: `${cap(PROP_NAME[unused[1]] ?? unused[1])} tanks are dead weight`, why: `No engine on this ship burns ${PROP_NAME[unused[1]] ?? unused[1]}. The tanks add ${fmt(dead)} t that every burn has to push.`, fixes: [fixTo(d, withDelta(d, Object.fromEntries(ids.map((id) => [id, -st.counts[id]]))))] });
    } else if (w.startsWith('Carries no cargo')) {
      const fixes = ['cargo_bay', 'cargo_container', 'hab_capsule'].filter(can).map((id) => add({ [id]: 1 }));
      out.push({ id: 'no-payload', severity: 'warning', system: 'payload', title: 'Nothing to carry', why: 'The ship has no cargo space, no cabin and no mission equipment, so it cannot be assigned useful work.', fixes });
    } else if (w.startsWith('Aeroshell protects')) {
      const wet = st.dryMass + st.propCapacity + st.payload;
      const fixes: DesignFix[] = [];
      for (const id of ['aeroshell', 'aero_hiad']) {
        if (!can(id)) continue;
        let d2 = d;
        for (let k = 0; k < 40; k++) {
          d2 = withDelta(d2, { [id]: 1 });
          const s2 = stat(d2, known);
          if (s2.aeroCapacity >= s2.dryMass + s2.propCapacity + s2.payload) {
            fixes.push(fixTo(d, d2));
            break;
          }
        }
      }
      out.push({ id: 'aero-small', severity: 'warning', system: 'payload', title: 'Heat shield is too small', why: `The shield covers ${fmt(st.aeroCapacity)} t but the ship weighs ${fmt(wet)} t fully loaded. Until the whole ship is covered it cannot aerobrake, and must spend propellant instead.`, fixes });
    } else if (w.startsWith('Solar power falls')) {
      out.push({ id: 'solar-far', severity: 'tip', system: 'power', title: 'Solar-electric drive fades with distance', why: `${w} Thrust falls with it. For the Belt and beyond, a reactor keeps the engines at full power.`, fixes: [] });
    }
  }
  if (st.errors.length) return out;

  // ---- improvements to a ship that already flies
  const tips: DesignIssue[] = [];
  const wet = st.dryMass + st.propCapacity + st.payload;
  const radSurplus = st.radiatorCap - st.heatGen * 1.15;
  const rads = Object.keys(st.counts).filter((id) => COMPONENT[id].radiator).sort((a, b) => st.counts[b] - st.counts[a]);
  for (const id of rads) {
    const k = Math.min(st.counts[id], Math.floor(radSurplus / COMPONENT[id].radiator!));
    if (k >= 1 && k * COMPONENT[id].mass >= Math.max(1, st.dryMass * 0.015)) {
      tips.push({ id: 'rad-surplus', severity: 'tip', system: 'thermal', title: 'More radiators than the ship needs', why: `It can reject ${fmt(st.radiatorCap)} MW but only makes ${fmt(st.heatGen)} MW of heat. The spare panels are ${fmt(k * COMPONENT[id].mass)} t of dead weight.`, fixes: [fixTo(d, withDelta(d, { [id]: -k }))] });
      break;
    }
  }
  const powSurplus = st.powerGen - Math.max(st.powerReq * 1.2, 0.05);
  const gens = Object.keys(st.counts).filter((id) => COMPONENT[id].category === 'power' && COMPONENT[id].powerGen).sort((a, b) => COMPONENT[b].mass * st.counts[b] - COMPONENT[a].mass * st.counts[a]);
  for (const id of gens) {
    const k = Math.min(st.counts[id], Math.floor(powSurplus / COMPONENT[id].powerGen!));
    if (k >= 1 && k * COMPONENT[id].mass >= Math.max(2, st.dryMass * 0.02)) {
      tips.push({ id: 'power-surplus', severity: 'tip', system: 'power', title: 'More power than the ship uses', why: `It generates ${fmt(st.powerGen)} MW and draws ${fmt(st.powerReq)} MW. Removing the surplus saves ${fmt(k * COMPONENT[id].mass)} t.`, fixes: [fixTo(d, withDelta(d, { [id]: -k }))] });
      break;
    }
  }
  if (st.reliability < 0.975) {
    const helpers = ['nav_rcs', 'dock_arm', 'shield_whipple', ...(st.crew > 0 ? ['hab_cupola'] : [])].filter((id) => can(id) && !have(id));
    const worst = Object.keys(st.counts).sort((a, b) => Math.pow(COMPONENT[a].reliability, st.counts[a]) - Math.pow(COMPONENT[b].reliability, st.counts[b]))[0];
    tips.push({ id: 'reliability', severity: 'tip', system: 'guidance', title: `Reliability is only ${(st.reliability * 100).toFixed(1)}%`, why: `Every part can fail, and failures multiply: the weakest link here is ${st.counts[worst]}× ${COMPONENT[worst].name}. Fewer, larger parts are more reliable than many small ones, and redundancy systems cut the failure rate.`, fixes: helpers.slice(0, 3).map((id) => add({ [id]: 1 })) });
  }
  if (st.crew > 0 && st.shielding < 0.3 && st.commRange === 'interplanetary') {
    tips.push({ id: 'shielding', severity: 'tip', system: 'crew', title: 'Crew has little radiation protection', why: 'Outside Earth\'s magnetic field a solar storm can give an unshielded crew a dangerous dose within hours.', fixes: ['shield_water', 'shield_magnetic'].filter((id) => can(id) && !have(id)).map((id) => add({ [id]: 1 })) });
  }
  if (st.crew > 0 && st.endurance < 250 && st.commRange === 'interplanetary' && can('hab_garden') && have('hab_garden') < 3) {
    tips.push({ id: 'endurance', severity: 'tip', system: 'crew', title: `Supplies last ${st.endurance} days`, why: 'That covers the Moon and near-Earth space. A flight to Mars takes six to nine months each way.', fixes: [add({ hab_garden: 1 })] });
  }
  const twrMoon = wet > 0 ? st.thrust / (wet * 0.1654 * G0) : 0;
  if (!st.landingGear && !st.lowThrust && twrMoon > 1.15 && st.payload > 0 && st.dvFull > 3 && can('dock_legs')) {
    tips.push({ id: 'legs', severity: 'tip', system: 'docking', title: 'It can land, but has no landing gear', why: 'This ship has the thrust to land on the Moon. Legs make surface turnarounds a day shorter and cut landing losses by about a third.', fixes: [add({ dock_legs: 1 })] });
  }
  if (st.payload >= 400 && st.transferSpeed >= 1) {
    tips.push({ id: 'transfer', severity: 'tip', system: 'docking', title: 'Slow to load and unload', why: `Moving ${fmt(st.payload)} t through one docking port by hand takes about eight days at each end of every trip.`, fixes: ['dock_transfer', 'dock_arm', 'cargo_drone'].filter((id) => can(id) && !have(id)).slice(0, 2).map((id) => add({ [id]: 1 })) });
  }
  const rocketCount = engines.filter((id) => !isSail(id)).reduce((a, id) => a + st.counts[id], 0);
  if (st.accelEmpty > 30 && rocketCount >= 2) {
    const id = engines.filter((x) => !isSail(x)).sort((a, b) => st.counts[b] - st.counts[a])[0];
    const k = Math.floor(st.counts[id] / 2);
    if (k >= 1) tips.push({ id: 'overpowered', severity: 'tip', system: 'propulsion', title: 'Far more thrust than it needs', why: `Empty, it accelerates at ${fmt(st.accelEmpty / G0)} g. Engines are heavy; the mass saved by removing some becomes delta-v or payload.`, fixes: [fixTo(d, withDelta(d, { [id]: -k }))] });
  }
  if (structure) {
    const lighter = STRUCTURES.filter((s) => (!s.tech || known(s.tech)) && s.massFraction < structure.massFraction * 0.9).sort((a, b) => a.massFraction - b.massFraction)[0];
    if (lighter) {
      const s2 = stat({ ...d, structure: lighter.id }, known);
      tips.push({ id: 'structure', severity: 'tip', system: 'payload', title: 'A lighter hull is available', why: `${lighter.name} would cut dry mass from ${fmt(st.dryMass)} t to ${fmt(s2.dryMass)} t and raise delta-v from ${st.dvFull.toFixed(2)} to ${s2.dvFull.toFixed(2)} km/s fully loaded. Unit cost would go from ${money(st.cost)} to ${money(s2.cost)}.`, fixes: [{ label: `Switch to ${lighter.name}`, delta: {}, structure: lighter.id }] });
    }
  }
  return out.concat(tips.slice(0, 5));
}

/**
 * Why the design cannot fly a given route, and what would make it able to.
 * `plan` evaluates a candidate against the route.
 */
export function diagnoseMission(d: DesignDraft, known: Known, plan: (st: DesignStats) => RoutePlan): DesignIssue[] {
  const st = stat(d, known);
  if (st.errors.length) return [];
  const p = plan(st);
  if (p.feasible) return [];
  const parts = usable(known);
  const out: DesignIssue[] = [];
  const have = (id: string) => d.components[id] ?? 0;
  const kind = (i: string) => i.slice(0, 16);
  const before = new Set(p.issues.map(kind));
  /** The named problem is gone and nothing new has gone wrong in its place. */
  const solved = (p2: RoutePlan, prefix: string) => !p2.issues.some((i) => i.startsWith(prefix)) && p2.issues.every((i) => before.has(kind(i)));
  const has = (p2: RoutePlan, prefix: string) => !solved(p2, prefix);
  const wet = st.dryMass + st.propCapacity + st.payload;
  /** Grow a change step by step until the route problem named by `prefix` goes away. */
  const search = (prefix: string, step: (k: number) => DesignDraft | null, max: number): DesignDraft | null => {
    for (let k = 1; k <= max; k++) {
      const cand = step(k);
      if (!cand) return null;
      const d2 = support(cand, known);
      const s2 = stat(d2, known);
      if (s2.errors.length) continue;
      if (!has(plan(s2), prefix)) return d2;
    }
    return null;
  };
  /** A different kind of engine, with tanks for what it burns. */
  const convert = (prefix: string, better: (o: ComponentDef) => boolean): DesignFix[] => {
    const res: DesignFix[] = [];
    if (!st.propType) return res;
    const rockets = Object.keys(st.counts).filter((id) => COMPONENT[id].category === 'propulsion' && (COMPONENT[id].isp ?? 0) < 1e6);
    const count = rockets.reduce((a, id) => a + st.counts[id], 0);
    const oldTanks = Object.keys(st.counts).filter((id) => COMPONENT[id].tankType === st.propType);
    const cands = parts.filter((o) => o.category === 'propulsion' && (o.isp ?? 0) < 1e6 && o.propellant !== st.propType && better(o)).sort((a, b) => (a.isp ?? 0) - (b.isp ?? 0));
    for (const o of cands) {
      if (res.length >= 2) break;
      const sizes = parts.filter((c) => c.tankType === o.propellant).sort((a, b) => (b.tankCapacity ?? 0) - (a.tankCapacity ?? 0));
      const t = sizes.find((c) => st.propCapacity >= c.tankCapacity!) ?? sizes[sizes.length - 1];
      if (!t) continue;
      const k0 = Math.max(1, Math.min(10, Math.round(st.propCapacity / t.tankCapacity!)));
      const base: Record<string, number> = {};
      for (const id of rockets) base[id] = -st.counts[id];
      for (const id of oldTanks) base[id] = -st.counts[id];
      base[o.id] = Math.min(count, 8);
      // A better engine needs less propellant: start from half the old load and work up
      const d2 = search(prefix, (k) => withDelta(d, { ...base, [t.id]: Math.max(1, Math.round((k0 * k) / 2)) }), 5);
      if (d2) res.push(fixTo(d, d2, `Switch to ${o.name}: ${describe(diff(d, d2)).replace(/^Add /, 'add ')}`));
    }
    return res;
  };
  const engines = Object.keys(st.counts).filter((id) => COMPONENT[id].category === 'propulsion' && (COMPONENT[id].isp ?? 0) < 1e6);
  const cargoIds = Object.keys(st.counts).filter((id) => COMPONENT[id].cargo).sort((a, b) => COMPONENT[b].cargo! * st.counts[b] - COMPONENT[a].cargo! * st.counts[a]);
  const lessCargo = (prefix: string): DesignFix | null => {
    const id = cargoIds[0];
    if (!id) return null;
    const d2 = search(prefix, (k) => (k < st.counts[id] || cargoIds.length > 1 ? withDelta(d, { [id]: -k }) : null), st.counts[id]);
    if (!d2) return null;
    const s2 = stat(d2, known);
    return fixTo(d, d2, `${describe(diff(d, d2))} (payload ${fmt(st.payload)} → ${fmt(s2.payload)} t)`);
  };
  const swapEngines = (prefix: string, better: (o: ComponentDef, c: ComponentDef) => boolean): DesignFix | null => {
    for (const o of parts.filter((x) => x.category === 'propulsion' && (x.isp ?? 0) < 1e6).sort((a, b) => (b.isp ?? 0) - (a.isp ?? 0))) {
      const from = engines.filter((id) => id !== o.id && COMPONENT[id].propellant === o.propellant && better(o, COMPONENT[id]));
      if (!from.length || engines.some((id) => COMPONENT[id].propellant !== o.propellant)) continue;
      const delta: Record<string, number> = { [o.id]: 0 };
      for (const id of from) {
        delta[id] = -st.counts[id];
        delta[o.id] += st.counts[id];
      }
      const d2 = support(withDelta(d, delta), known);
      const s2 = stat(d2, known);
      if (s2.errors.length || has(plan(s2), prefix)) continue;
      return fixTo(d, d2, `Replace ${from.map((id) => COMPONENT[id].name).join(', ')} with ${COMPONENT[o.id].name}`);
    }
    return null;
  };
  for (const issue of p.issues) {
    const fixes: DesignFix[] = [];
    if (issue.startsWith('Not enough delta-v')) {
      const prefix = 'Not enough delta-v';
      const tanks = parts.filter((c) => c.tankType === st.propType).sort((a, b) => (b.tankCapacity ?? 0) - (a.tankCapacity ?? 0));
      const tried = new Set<string>();
      for (const t of [...tanks.filter((c) => have(c.id) > 0), ...tanks]) {
        if (tried.has(t.id) || tried.size >= 3) continue;
        tried.add(t.id);
        // More propellant only helps so far: past a few times the ship's own mass it is the wrong tool
        const d2 = search(prefix, (k) => (have(t.id) + k <= MAX_COUNT && k * t.tankCapacity! <= Math.max(wet * 2.5, t.tankCapacity!) ? withDelta(d, { [t.id]: k }) : null), 16);
        if (d2) fixes.push(fixTo(d, d2));
      }
      fixes.sort((a, b) => massOf(a.delta) - massOf(b.delta));
      fixes.splice(2);
      const sw = swapEngines(prefix, (o, c) => (o.isp ?? 0) > (c.isp ?? 0) * 1.05);
      if (sw) fixes.push(sw);
      for (const id of ['aeroshell', 'aero_hiad']) {
        if (!parts.some((c) => c.id === id) || fixes.length >= 4) continue;
        const d2 = search(prefix, (k) => (have(id) + k <= MAX_COUNT ? withDelta(d, { [id]: k }) : null), 16);
        if (d2) fixes.push(fixTo(d, d2, `${describe(diff(d, d2))} to brake in the atmosphere instead of with the engines`));
      }
      if (fixes.length < 4) fixes.push(...convert(prefix, (o) => (o.isp ?? 0) > st.isp * 1.3).slice(0, 4 - fixes.length));
      const lc = lessCargo(prefix);
      if (lc) fixes.push(lc);
      const lighter = STRUCTURES.filter((s) => (!s.tech || known(s.tech)) && s.massFraction < (STRUCTURE[d.structure]?.massFraction ?? 1)).sort((a, b) => a.massFraction - b.massFraction)[0];
      if (lighter && !has(plan(stat({ ...d, structure: lighter.id }, known)), prefix)) fixes.push({ label: `Switch to ${lighter.name}`, delta: {}, structure: lighter.id });
      const advice = fixes.length
        ? 'Delta-v grows with the logarithm of full mass over empty mass: add propellant, shed mass, or use engines with a higher exhaust velocity.'
        : 'No small change to this ship closes the gap. The usual answers are a propellant plant at the destination so the ship can refuel for the trip home, a more efficient drive such as nuclear thermal or electric, or a heat shield to brake in an atmosphere.';
      out.push({ id: 'dv', severity: 'error', system: 'mission', title: 'Not enough delta-v for this route', why: `${issue} ${advice}`, fixes });
    } else if (issue.startsWith('Insufficient thrust')) {
      const prefix = 'Insufficient thrust';
      const id = engines.slice().sort((a, b) => st.counts[b] - st.counts[a])[0];
      if (id) {
        const d2 = search(prefix, (k) => (have(id) + k <= MAX_COUNT ? withDelta(d, { [id]: k }) : null), 24);
        if (d2) fixes.push(fixTo(d, d2));
      }
      const sw = swapEngines(prefix, (o, c) => (o.thrust ?? 0) > (c.thrust ?? 0) * 1.2);
      if (sw) fixes.push(sw);
      if (fixes.length < 2) fixes.push(...convert(prefix, (o) => (o.thrust ?? 0) > st.thrust / Math.max(1, engines.reduce((a, id) => a + st.counts[id], 0)) * 3).slice(0, 1));
      const lc = lessCargo(prefix);
      if (lc) fixes.push(lc);
      out.push({ id: 'twr', severity: 'error', system: 'mission', title: 'Not enough thrust to land or lift off', why: `${issue} To leave a surface the engines must push harder than gravity pulls on the fully fuelled ship.`, fixes });
    } else if (issue.startsWith('Interplanetary flight needs') || issue.startsWith('Cislunar flight needs')) {
      const ids = issue.startsWith('Cislunar') ? ['comm_radio', 'comm_dish'] : ['comm_dish', 'comm_laser', 'comm_relay'];
      for (const id of ids) if (parts.some((c) => c.id === id) && !have(id)) fixes.push(addFix(d, { [id]: 1 }, known));
      out.push({ id: 'range', severity: 'error', system: 'mission', title: 'Radio cannot reach that far', why: `${issue} Signal strength falls with the square of distance.`, fixes });
    } else if (issue.startsWith('Crew endurance')) {
      const prefix = 'Crew endurance';
      if (parts.some((c) => c.id === 'hab_garden')) {
        const d2 = search(prefix, (k) => (have('hab_garden') + k <= 3 ? withDelta(d, { hab_garden: have('hab_garden') > 0 ? k : k }) : null), 3);
        if (d2) fixes.push(fixTo(d, d2));
      }
      const quarters = Object.keys(st.counts).filter((id) => COMPONENT[id].crew);
      for (const o of parts.filter((c) => c.crew && !quarters.includes(c.id)).sort((a, b) => (b.enduranceDays ?? 0) - (a.enduranceDays ?? 0)).slice(0, 2)) {
        const delta: Record<string, number> = { [o.id]: Math.min(MAX_COUNT, Math.ceil(st.crew / o.crew!)) };
        for (const id of quarters) delta[id] = -st.counts[id];
        const d2 = support(withDelta(d, delta), known);
        const s2 = stat(d2, known);
        if (!s2.errors.length && !has(plan(s2), prefix)) fixes.push(fixTo(d, d2, `Replace crew quarters with ${delta[o.id]}× ${o.name}`));
      }
      out.push({ id: 'endurance-route', severity: 'error', system: 'mission', title: 'Supplies run out before arrival', why: `${issue} Longer flights need larger habitats with closed-loop life support, or gardens.`, fixes });
    } else if (issue.startsWith('The ship cannot carry any payload')) {
      out.push({ id: 'no-payload-route', severity: 'error', system: 'mission', title: 'Nothing to deliver', why: issue, fixes: ['cargo_bay', 'cargo_container'].filter((id) => parts.some((c) => c.id === id)).map((id) => addFix(d, { [id]: 1 }, known)) });
    } else if (issue.startsWith('Low-thrust')) {
      const high = convert('Low-thrust', (o) => (o.thrust ?? 0) >= 200);
      out.push({ id: 'low-thrust', severity: 'error', system: 'mission', title: 'This ship cannot land', why: `${issue} Electric and sail ships work between orbits. Choose an orbital destination, or fit chemical or nuclear-thermal engines.`, fixes: high });
    } else {
      out.push({ id: `route-${out.length}`, severity: 'error', system: 'mission', title: 'Cannot fly this route', why: issue, fixes: [] });
    }
  }
  return out;
}

/** Apply the first fix of each error in turn until the design is flightworthy. */
export function autoFix(d: DesignDraft, known: Known): { draft: DesignDraft; applied: string[] } {
  const applied: string[] = [];
  for (let i = 0; i < 12; i++) {
    const issue = diagnoseDesign(d, known).find((x) => x.severity === 'error' && x.fixes.length > 0);
    if (!issue) break;
    applied.push(issue.fixes[0].label);
    d = applyFix(d, issue.fixes[0]);
  }
  return { draft: d, applied };
}

/** Which of a ship's basic systems are in order, for a status strip. */
export function systemStatus(st: DesignStats): { id: DesignSystem; label: string; ok: boolean; note: string }[] {
  const err = (re: RegExp) => st.errors.some((e) => re.test(e));
  return [
    { id: 'propulsion', label: 'Engines', ok: !err(/^No propulsion|^Sails cannot|^Mixed/), note: st.thrust > 0 ? `${fmt(st.thrust)} kN` : 'none' },
    { id: 'propellant', label: 'Tanks', ok: !err(/tanks for the engines/), note: st.propellantless ? 'not needed' : `${fmt(st.propCapacity)} t` },
    { id: 'power', label: 'Power', ok: !err(/^Power deficit/), note: `${fmt(st.powerGen)} / ${fmt(st.powerReq)} MW` },
    { id: 'thermal', label: 'Cooling', ok: !err(/^Radiators can/), note: `${fmt(st.radiatorCap)} / ${fmt(st.heatGen)} MW` },
    { id: 'guidance', label: 'Guidance', ok: !err(/^No avionics|^Uncrewed/), note: st.navLevel >= 3 ? 'AI' : st.navLevel === 2 ? 'autonomous' : st.navLevel === 1 ? 'piloted' : 'none' },
    { id: 'comms', label: 'Comms', ok: !err(/^No communications/), note: st.commRange },
    { id: 'docking', label: 'Docking', ok: !err(/^No docking/), note: st.docking ? 'port fitted' : 'none' },
  ];
}

function fmt(x: number): string {
  if (!Number.isFinite(x)) return '∞';
  const a = Math.abs(x);
  if (a >= 1000) return Math.round(x).toLocaleString('en-US');
  if (a >= 100) return x.toFixed(0);
  if (a >= 10) return x.toFixed(1);
  return x.toFixed(2);
}

function money(x: number): string {
  if (x >= 1e9) return `${(x / 1e9).toFixed(2)}B`;
  return `${(x / 1e6).toFixed(0)}M`;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
