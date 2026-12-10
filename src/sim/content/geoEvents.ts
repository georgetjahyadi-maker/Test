// Decisions that geopolitics on Earth puts in front of the Secretary-General.
import type { GameState } from '../types';
import type { EventDef } from '../systems/events';
import { addHistory, debit } from '../systems/helpers';
import { clamp } from '../core/util';
import { fmtMoney, fmtInt } from '../core/format';
import { rand } from '../core/rng';
import { GOVERNMENT, governmentOf, diplomacyCommand, diplomacyInfo, issueLabel, setGovernment, type DiplomacyCommand } from '../systems/geopolitics';

const blocked = (s: GameState, cmd: DiplomacyCommand) => diplomacyInfo(s, cmd).disabled ?? null;
/** Whether someone is minding the shop: a decision the player ignores is only acted on if the Secretariat has been told to. */
export const hands = (s: GameState) => !!(s.une.delegation.events || s.une.delegation.diplomacy);
const bump = (s: GameState, key: 'recentSuccess' | 'recentFailure', d: number) => {
  s.events.flags[key] = ((s.events.flags[key] as number) ?? 0) + d;
};
const support = (s: GameState, id: string, d: number) => {
  const n = s.nations[id];
  if (n) n.uneSupport = clamp(n.uneSupport + d, 0, 1);
};

export const GEO_EVENTS: EventDef[] = [
  {
    id: 'geo_coup', category: 'security', cooldownDays: 200, deadlineDays: 60, pause: true,
    trigger: (s) => {
      const id = s.events.flags.geoCoup as string | undefined;
      const day = (s.events.flags.geoCoupDay as number) ?? -1e9;
      if (!id || s.day - day > 90 || !s.nations[id] || governmentOf(s.nations[id]) !== 'junta') return null;
      return { nation: id };
    },
    title: (s, c) => `The generals of ${s.nations[c.nation]?.short} ask for recognition`,
    text: (s, c) => `The junta that seized power in ${s.nations[c.nation]?.name} sends an envoy to the Assembly. It asks the UNE to recognise the new government and promises to keep paying its assessment. The deposed ministers ask you to refuse.`,
    options: (s) => [
      { id: 'recognise', label: 'Recognise the junta', desc: 'The junta is grateful and pays its dues. Citizens of the democracies are appalled.', effect: (s, c) => {
        support(s, c.nation, 0.12);
        s.events.flags.geoCoup = '';
        for (const id in s.nations) {
          const n = s.nations[id];
          const g = governmentOf(n);
          if (id !== c.nation && (g === 'democracy' || g === 'union')) n.publicOpinion = clamp(n.publicOpinion - 0.03, 0, 1);
        }
        bump(s, 'recentFailure', 0.25);
      }, ai: 0.6 },
      { id: 'refuse', label: 'Refuse recognition', desc: 'The UNE stands by the constitution. The junta turns hostile and stops paying.', effect: (s, c) => {
        support(s, c.nation, -0.15);
        s.nations[c.nation].grievances = clamp(s.nations[c.nation].grievances + 0.3, 0, 2);
        s.events.flags.geoCoup = '';
        bump(s, 'recentSuccess', 0.2);
      }, ai: hands(s) ? 1 : 0.1 },
      { id: 'elections', label: 'Demand elections within two years', desc: 'Spend 20 political capital. With enough federal authority the generals agree to a transition.', available: (s) => (s.une.politicalCapital < 20 ? 'Needs 20 political capital' : null), effect: (s, c) => {
        s.une.politicalCapital -= 20;
        s.events.flags.geoCoup = '';
        const n = s.nations[c.nation];
        if (rand(s, 'geo') < 0.25 + (s.une.metrics.legitimacy ?? 0.5) * 0.6) {
          setGovernment(s, n, 'transitional', 'handover');
          bump(s, 'recentSuccess', 0.4);
        } else {
          support(s, c.nation, -0.08);
          addHistory(s, `Junta of ${n.short} rejects UNE demand`, `The generals of ${n.name} refuse to name a date for elections.`, 'politics', 2, [n.id]);
        }
      }, ai: hands(s) ? 1.4 : 0.1 },
    ],
  },
  {
    id: 'geo_crisis', category: 'security', cooldownDays: 150, deadlineDays: 40, pause: true,
    trigger: (s) => {
      const d = (s.security.disputes ?? []).find((x) => x.heat >= 0.72 && !s.events.flags[`crisisAsked:${x.id}`]);
      return d ? { dispute: d.id } : null;
    },
    title: (s, c) => {
      const d = s.security.disputes?.find((x) => x.id === c.dispute);
      return d ? `Brink of war: ${s.nations[d.a].short} and ${s.nations[d.b].short}` : 'Brink of war';
    },
    text: (s, c) => {
      s.events.flags[`crisisAsked:${c.dispute}`] = s.day;
      const d = s.security.disputes?.find((x) => x.id === c.dispute);
      if (!d) return 'Two member states are close to war.';
      const na = s.nations[d.a], nb = s.nations[d.b];
      return `${na.name} (${GOVERNMENT[governmentOf(na)].name.toLowerCase()}) and ${nb.name} (${GOVERNMENT[governmentOf(nb)].name.toLowerCase()}) have mobilised their armies over ${issueLabel(d.issue)}. Reservists are called up and embassies are closing. A war between them would close spaceports, cut assessments and starve the colonies they sponsor.`;
    },
    options: (s, c) => {
      const d = s.security.disputes?.find((x) => x.id === c.dispute);
      const a = d ? s.nations[d.a].short : 'the first', b = d ? s.nations[d.b].short : 'the second';
      return [
        { id: 'mediate', label: 'Call emergency talks', desc: 'Spend 15 political capital. If the talks work, the armies pull back.', available: () => blocked(s, { type: 'diplo:mediateDispute', disputeId: c.dispute }), effect: (s2, c2) => { diplomacyCommand(s2, { type: 'diplo:mediateDispute', disputeId: c.dispute }, !!c2.auto); }, ai: hands(s) ? 2 : 0.1 },
        { id: 'ruleA', label: `Court ruling for ${a}`, desc: `Spend 25 political capital. If ${b} accepts the judgment the dispute ends; if it defies the court, war comes closer.`, available: () => blocked(s, { type: 'diplo:arbitrate', disputeId: c.dispute, favor: 'a' }), effect: (s2, c2) => { diplomacyCommand(s2, { type: 'diplo:arbitrate', disputeId: c.dispute, favor: 'a' }, !!c2.auto); }, ai: hands(s) ? 0.5 : 0.05 },
        { id: 'ruleB', label: `Court ruling for ${b}`, desc: `Spend 25 political capital. If ${a} accepts the judgment the dispute ends; if it defies the court, war comes closer.`, available: () => blocked(s, { type: 'diplo:arbitrate', disputeId: c.dispute, favor: 'b' }), effect: (s2, c2) => { diplomacyCommand(s2, { type: 'diplo:arbitrate', disputeId: c.dispute, favor: 'b' }, !!c2.auto); }, ai: hands(s) ? 0.5 : 0.05 },
        { id: 'wait', label: 'Let them settle it', desc: 'The UNE keeps out of a quarrel between sovereign states.', effect: () => undefined, ai: 0.8 },
      ];
    },
  },
  {
    id: 'geo_refugees', category: 'security', cooldownDays: 700, deadlineDays: 60, pause: true,
    trigger: (s) => (((s.events.flags.refugees as number) ?? 0) > 2e6 ? {} : null),
    title: () => 'Millions displaced by war',
    text: (s) => `${fmtInt((s.events.flags.refugees as number) ?? 0)} people have fled the fighting and are sheltering in neighbouring states, which say they cannot cope alone. Some of the displaced are asking for passage off Earth.`,
    options: (s) => {
      const cost = 4e9 + ((s.events.flags.refugees as number) ?? 0) * 1200;
      return [
        { id: 'relief', label: 'Fund a federal relief effort', desc: `Costs ${fmtMoney(cost)}. Host states are relieved and citizens everywhere approve.`, available: (s2) => (s2.une.treasury < cost && !s2.une.bondsAuthorized ? 'The treasury cannot afford it' : null), effect: (s2) => {
          debit(s2, 'une', cost, 'Humanitarian relief');
          for (const id in s2.nations) {
            const n = s2.nations[id];
            if ((n.refugees ?? 0) > 0) {
              n.refugees = (n.refugees ?? 0) * 0.5;
              n.grievances = Math.max(0, n.grievances - 0.1);
              support(s2, id, 0.03);
            }
            n.publicOpinion = clamp(n.publicOpinion + 0.015, 0, 1);
          }
          bump(s2, 'recentSuccess', 0.2);
        }, ai: hands(s) ? 1.5 : 0.05 },
        { id: 'offworld', label: 'Offer resettlement off Earth', desc: 'Open colony berths to the displaced. Interest in emigrating rises in every host state.', effect: (s2) => {
          for (const id in s2.nations) {
            const n = s2.nations[id];
            if ((n.refugees ?? 0) > 0) {
              n.offworldInterest = clamp(n.offworldInterest + 0.08, 0, 1);
              n.refugees = (n.refugees ?? 0) * 0.85;
            }
          }
          bump(s2, 'recentSuccess', 0.1);
          addHistory(s2, 'Resettlement beyond Earth', 'The UNE offers berths in its colonies to people displaced by war.', 'colony', 2);
        }, ai: hands(s) ? 1 : 0.05 },
        { id: 'states', label: 'Leave it to the host states', desc: 'Costs nothing. Host governments resent being left alone with it.', effect: (s2) => {
          for (const id in s2.nations) if ((s2.nations[id].refugees ?? 0) > 0) {
            support(s2, id, -0.05);
            s2.nations[id].grievances = clamp(s2.nations[id].grievances + 0.15, 0, 2);
          }
          bump(s2, 'recentFailure', 0.15);
        }, ai: 0.3 },
      ];
    },
  },
  {
    id: 'geo_asat', category: 'security', cooldownDays: 500, deadlineDays: 45, pause: true,
    trigger: (s) => {
      const day = (s.events.flags.asatDay as number) ?? -1e9;
      if (s.day - day > 60) return null;
      const w = s.security.wars.find((x) => !x.sanctuary && (x.satellitesLost ?? 0) > 0);
      return w ? { war: w.id } : null;
    },
    title: () => 'Debris from the war threatens every orbit',
    text: (s, c) => {
      const w = s.security.wars.find((x) => x.id === c.war);
      return `Satellite strikes in the ${w?.name ?? 'war'} have left thousands of fragments in low Earth orbit. The Orbital Safety Authority warns that a few more strikes could start a cascade and close the road to space for everyone.`;
    },
    options: (s, c) => [
      { id: 'sanctuary', label: 'Demand an orbital sanctuary', desc: 'Spend 20 political capital asking both sides to keep the war out of orbit.', available: () => blocked(s, { type: 'diplo:sanctuary', warId: c.war }), effect: (s2, c2) => { diplomacyCommand(s2, { type: 'diplo:sanctuary', warId: c.war }, !!c2.auto); }, ai: hands(s) ? 2 : 0.05 },
      { id: 'cleanup', label: 'Fund an emergency clean-up', desc: 'Costs 15B cr. Tugs and lasers clear the worst of the debris.', available: (s2) => (s2.une.treasury < 1.5e10 && !s2.une.bondsAuthorized ? 'The treasury cannot afford it' : null), effect: (s2) => {
        debit(s2, 'une', 1.5e10, 'Debris clean-up');
        s2.earth.orbitalObjects = Math.max(0, s2.earth.orbitalObjects - 0.4);
      }, ai: hands(s) ? 1 : 0.05 },
      { id: 'nothing', label: 'Issue a statement', desc: 'The strikes continue.', effect: () => undefined, ai: 0.2 },
    ],
  },
];
