import React, { useMemo, useRef, useState } from 'react';
import { useGame, run, toast } from '../../client/client';
import { Panel, PageTitle, Tabs, PixelCanvas } from '../components';
import { COMPONENTS, COMPONENT, STRUCTURES, STRUCTURE } from '../../sim/content/components';
import { DESIGN_TEMPLATES, DESIGNER_EXAMPLES } from '../../sim/content/templates';
import { TECH } from '../../sim/content/techs';
import { G0 } from '../../sim/content/bodies';
import { fmtNum, fmtMoney, fmtPct, fmtTonnes, fmtPower, fmtSci, fmtDays } from '../../sim/core/format';
import { formatDate } from '../../sim/core/time';
import { actorName } from '../../sim/systems/helpers';
import { computeDesignStats, planRoute, type DesignStats, type PlanContext } from '../../sim/physics/engineering';
import { applyFix, autoFix, diagnoseDesign, diagnoseMission, systemStatus, type DesignFix, type DesignIssue } from '../../sim/physics/designAdvisor';
import { getGraph } from '../../sim/physics/deltav';
import { designStats, refuelPredicate } from '../../sim/systems/designs';
import { mod } from '../../sim/systems/modifiers';
import { collectorMods } from '../../sim/systems/dyson';
import { computeCollectorStats, CELL_TYPES, COLLECTOR_STRUCTURES, TRANSMISSION, STATION_KEEPING, REPAIR } from '../../sim/physics/dysonCalc';
import { defaultLivery, LIVERY_ACCENTS, LIVERY_PRIMARIES } from '../../render/shipModel';
import { makeCanvas, ctx2d } from '../../render/pixel';
import { PartThumb, ShipThumb, ShipViewport } from '../ShipView';
import { PlanView } from './LogisticsPanel';
import type { CollectorDesign, ComponentCategory, GameState, Livery, LiveryPattern, ShipLayout } from '../../sim/types';

type Tab = 'designer' | 'designs' | 'collectors';

interface Draft {
  name: string;
  structure: string;
  components: Record<string, number>;
  livery?: Livery;
  layout?: ShipLayout;
}

const CATEGORY_ORDER: { id: ComponentCategory; label: string }[] = [
  { id: 'propulsion', label: 'Engines' },
  { id: 'tank', label: 'Tanks' },
  { id: 'power', label: 'Power' },
  { id: 'thermal', label: 'Cooling' },
  { id: 'habitation', label: 'Crew' },
  { id: 'shielding', label: 'Shields' },
  { id: 'cargo', label: 'Cargo' },
  { id: 'navigation', label: 'Guidance' },
  { id: 'communication', label: 'Comms' },
  { id: 'docking', label: 'Docking' },
  { id: 'aero', label: 'Aero' },
  { id: 'weapon', label: 'Weapons' },
  { id: 'sensor', label: 'Sensors' },
];

const PATTERNS: { id: LiveryPattern; label: string }[] = [
  { id: 'plain', label: 'Plain' },
  { id: 'bands', label: 'Bands' },
  { id: 'stripe', label: 'Stripes' },
  { id: 'chevron', label: 'Chevron' },
  { id: 'checker', label: 'Checks' },
  { id: 'half', label: 'Two-tone' },
];

const HULL_SHORT: Record<string, string> = { aluminium: 'Aluminium', steel: 'Steel', titanium: 'Titanium', composite: 'Composite', nanotube: 'Nanotube' };

const STARTER: Draft = { name: 'New design', structure: 'aluminium', components: { eng_methalox: 1, tank_small: 2, cargo_bay: 1, nav_auto: 1, comm_radio: 1, dock_port: 1, pwr_solar: 1 } };

export function EngineeringPanel() {
  const [tab, setTab] = useState<Tab>('designer');
  const [draft, setDraft] = useState<Draft>(STARTER);
  return (
    <div className="page" style={{ maxWidth: 'none' }}>
      <PageTitle title="Engineering" sub="Designs obey the rocket equation, thermodynamics and orbital mechanics. Every number shown is computed, not assigned." />
      <Tabs tabs={[{ id: 'designer', label: 'Ship designer' }, { id: 'designs', label: 'Design registry' }, { id: 'collectors', label: 'Helios collectors' }]} value={tab} onChange={setTab} />
      {tab === 'designer' && <Designer draft={draft} setDraft={setDraft} />}
      {tab === 'designs' && <Designs onEdit={(d) => { setDraft(d); setTab('designer'); }} />}
      {tab === 'collectors' && <Collectors />}
    </div>
  );
}

function techName(id: string): string {
  return TECH[id]?.name ?? id.replace(/_/g, ' ');
}

/** Reference trips for the "where can it go" table. */
const ENVELOPE: { from: string; to: string; label: string }[] = [
  { from: 'leo', to: 'geo', label: 'Geostationary orbit' },
  { from: 'leo', to: 'llo', label: 'Lunar orbit' },
  { from: 'llo', to: 'luna_shackleton', label: 'Moon landing (from lunar orbit)' },
  { from: 'leo', to: 'nea_bennu', label: 'Near-Earth asteroid' },
  { from: 'leo', to: 'lmo', label: 'Mars orbit' },
  { from: 'lmo', to: 'mars_arcadia', label: 'Mars landing (from Mars orbit)' },
  { from: 'leo', to: 'ceres_orbit', label: 'Ceres' },
  { from: 'leo', to: 'callisto_lo', label: 'Jupiter system' },
  { from: 'leo', to: 'titan_lo', label: 'Saturn system' },
];

const MASS_GROUPS: { id: string; label: string; color: string; cats: ComponentCategory[] }[] = [
  { id: 'eng', label: 'Engines', color: '#ff9f43', cats: ['propulsion'] },
  { id: 'tank', label: 'Tanks', color: '#4da3ff', cats: ['tank'] },
  { id: 'pwr', label: 'Power and cooling', color: '#ffd84d', cats: ['power', 'thermal'] },
  { id: 'hab', label: 'Crew and shielding', color: '#5fd38a', cats: ['habitation', 'shielding'] },
  { id: 'sys', label: 'Cargo bays and systems', color: '#b98cff', cats: ['cargo', 'navigation', 'communication', 'docking', 'aero', 'weapon', 'sensor'] },
];

function Gauge({ label, text, value, max, color, mark, bad }: { label: string; text: string; value: number; max: number; color: string; mark?: number; bad?: boolean }) {
  const w = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className="gauge">
      <div className="gh"><span className="muted">{label}</span><span style={{ color: bad ? 'var(--c-bad)' : '#fff' }}>{text}</span></div>
      <div className="gb">
        <i style={{ width: `${w}%`, background: bad ? 'var(--c-bad)' : color }} />
        {mark !== undefined && max > 0 && mark <= max && <em style={{ left: `${Math.min(100, (mark / max) * 100)}%` }} />}
      </div>
    </div>
  );
}

function IssueCard({ issue, onFix }: { issue: DesignIssue; onFix: (f: DesignFix) => void }) {
  return (
    <div className={`issue ${issue.severity}`}>
      <div className="t"><span className="sev">{issue.severity === 'error' ? 'PROBLEM' : issue.severity === 'warning' ? 'WARNING' : 'IDEA'}</span>{issue.title}</div>
      <div className="w">{issue.why}</div>
      {issue.fixes.length > 0 && (
        <div className="fx">
          {issue.fixes.map((f, i) => <button key={i} className="fix" onClick={() => onFix(f)}>{f.label}</button>)}
        </div>
      )}
    </div>
  );
}

function Designer({ draft, setDraft }: { draft: Draft; setDraft: (d: Draft) => void }) {
  const s = useGame()!;
  const knownCount = Object.values(s.tech).filter((t) => t.known).length;
  const known = (t: string) => !!s.tech[t]?.known;
  const core = useMemo(() => ({ structure: draft.structure, components: draft.components }), [draft.structure, draft.components]);
  const stats = useMemo(() => computeDesignStats(core, known), [core, knownCount]);
  const issues = useMemo(() => diagnoseDesign(core, known), [core, knownCount]);
  const [cat, setCat] = useState<ComponentCategory>('propulsion');
  const [selected, setSelected] = useState<string | null>(null);
  const history = useRef<Draft[]>([]);
  const [, bump] = useState(0);

  const change = (next: Draft) => {
    history.current.push(draft);
    if (history.current.length > 60) history.current.shift();
    setDraft(next);
  };
  const undo = () => {
    const prev = history.current.pop();
    if (prev) setDraft(prev);
    bump((x) => x + 1);
  };
  const set = (id: string, n: number) => {
    const c = { ...draft.components };
    if (n <= 0) delete c[id];
    else c[id] = Math.min(64, n);
    change({ ...draft, components: c });
  };
  const fix = (f: DesignFix) => {
    const next = applyFix(core, f);
    change({ ...draft, structure: next.structure, components: next.components });
    const added = Object.keys(f.delta).find((id) => f.delta[id] > 0);
    if (added) {
      setSelected(added);
      setCat(COMPONENT[added].category);
    }
  };
  const fixAll = () => {
    const r = autoFix(core, known);
    if (!r.applied.length) return;
    change({ ...draft, structure: r.draft.structure, components: r.draft.components });
    toast(`Applied ${r.applied.length} fix${r.applied.length > 1 ? 'es' : ''}: the design is now flightworthy.`, 'ok');
  };
  const select = (id: string | null) => {
    setSelected(id);
    if (id && COMPONENT[id]) setCat(COMPONENT[id].category);
  };

  const nodes = useMemo(() => {
    const g = getGraph();
    return Object.values(g.nodes).sort((a, b) => a.label.localeCompare(b.label));
  }, []);
  const [from, setFrom] = useState('leo');
  const [to, setTo] = useState('llo');
  const month = s.day - (s.day % 30);
  const ctxFor = (st: DesignStats, origin: string): PlanContext => ({
    aerocaptureTech: known('aerocapture'),
    refuelAt: refuelPredicate(s, st.propellantless ? null : st.propType, origin),
    beamNetworkW: s.swarm.transmittedW,
    reliabilityBonus: mod(s, 'reliability'),
  });
  const plan = useMemo(() => planRoute(stats, from, to, ctxFor(stats, from)), [stats, from, to, month]);
  const missionIssues = useMemo(() => (plan.feasible ? [] : diagnoseMission(core, known, (st) => planRoute(st, from, to, ctxFor(st, from)))), [core, knownCount, from, to, month, plan.feasible]);
  const envelope = useMemo(() => ENVELOPE.map((e) => ({ ...e, plan: planRoute(stats, e.from, e.to, ctxFor(stats, e.from)) })), [stats, month]);

  const wetFull = stats.dryMass + stats.propCapacity + stats.payload;
  const twr = (gs: number) => (wetFull > 0 ? stats.thrust / (wetFull * gs * G0) : 0);
  const livery = draft.livery ?? defaultLivery(draft.structure);
  const shipDesign = useMemo(() => ({ structure: draft.structure, components: draft.components, livery: draft.livery, layout: draft.layout }), [draft.structure, draft.components, draft.livery, draft.layout]);
  const errors = issues.filter((i) => i.severity === 'error');
  const fixable = errors.some((i) => i.fixes.length > 0);
  const catCount = (id: ComponentCategory) => Object.keys(draft.components).reduce((a, k) => a + (COMPONENT[k]?.category === id ? draft.components[k] : 0), 0);
  const sel = selected && COMPONENT[selected] ? COMPONENT[selected] : null;
  const selN = sel ? draft.components[sel.id] ?? 0 : 0;
  const selLocked = !!sel?.tech && !known(sel.tech);

  const groupMass = MASS_GROUPS.map((g) => ({ ...g, mass: Object.keys(stats.counts).reduce((a, id) => a + (g.cats.includes(COMPONENT[id].category) ? COMPONENT[id].mass * stats.counts[id] : 0), 0) }));
  const massParts = [
    { label: 'Hull structure', color: '#7d8b99', mass: stats.structureMass },
    ...groupMass,
    { label: 'Propellant', color: '#2f5f9e', mass: stats.propCapacity },
    { label: 'Payload', color: '#e6edf3', mass: stats.payload },
  ].filter((p) => p.mass > 0);
  const dvMax = Math.max(10, stats.dvEmpty * 1.08);
  const sys = systemStatus(stats);

  return (
    <div className="designer">
      {/* ------------------------------------------------------------ parts */}
      <Panel title="Parts" accent="science" right={<span className="tiny muted">{Object.values(draft.components).reduce((a, b) => a + b, 0)} fitted</span>}>
        <div className="tiny muted" style={{ marginBottom: 3 }}>HULL MATERIAL</div>
        <div className="hulls">
          {STRUCTURES.map((st) => {
            const locked = !!st.tech && !known(st.tech);
            return (
              <button key={st.id} className={`hull ${draft.structure === st.id ? 'on' : ''}`} disabled={locked} title={`${st.description}${locked ? ` Requires ${techName(st.tech!)}.` : ''}`} onClick={() => change({ ...draft, structure: st.id })}>
                <i style={{ background: defaultLivery(st.id).primary }} />
                <span>{HULL_SHORT[st.id] ?? st.name}</span>
                <b>{fmtPct(st.massFraction, 0)}</b>
              </button>
            );
          })}
        </div>
        <div className="tiny muted" style={{ margin: '4px 0 8px' }}>{STRUCTURE[draft.structure]?.description} The hull weighs {fmtPct(STRUCTURE[draft.structure]?.massFraction ?? 0, 1)} of what it carries.</div>
        <div className="cat-grid">
          {CATEGORY_ORDER.map((c) => {
            const n = catCount(c.id);
            return <button key={c.id} className={cat === c.id ? 'on' : ''} onClick={() => setCat(c.id)}>{c.label}{n > 0 && <b>{n}</b>}</button>;
          })}
        </div>
        <div className="col parts-list">
          {COMPONENTS.filter((c) => c.category === cat).map((c) => {
            const locked = !!c.tech && !known(c.tech);
            const n = draft.components[c.id] ?? 0;
            return (
              <div key={c.id} className={`part ${n > 0 ? 'fitted' : ''} ${selected === c.id ? 'sel' : ''} ${locked ? 'locked' : ''}`} onClick={() => setSelected(selected === c.id ? null : c.id)} title={c.description}>
                <PartThumb id={c.id} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap', gap: 4 }}>
                    <span className="hl small" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
                    <span className="stepper" onClick={(e) => e.stopPropagation()}>
                      <button className="btn small" disabled={n <= 0} onClick={() => set(c.id, n - 1)}>−</button>
                      <span className="n">{n}</span>
                      <button className="btn small" onClick={() => { set(c.id, n + 1); setSelected(c.id); }}>+</button>
                    </span>
                  </div>
                  <div className="tiny muted">{componentSummary(c.id)}</div>
                  {locked && <div className="tiny warn">Needs {techName(c.tech!)}</div>}
                </div>
              </div>
            );
          })}
        </div>
      </Panel>

      {/* ------------------------------------------------------------ ship */}
      <div className="col" style={{ gap: 12, minWidth: 0 }}>
        <Panel title="Ship" accent="science" right={<>
          <span className="tag c-science">{stats.role}</span>
          {errors.length === 0 ? <span className="tag c-good">flightworthy</span> : <span className="tag c-bad">{errors.length} problem{errors.length > 1 ? 's' : ''}</span>}
        </>}>
          <ShipViewport design={shipDesign} height={360} selected={selected} onSelect={select} countOf={(id) => draft.components[id] ?? 0} />
          <div className="sys-strip">
            {sys.map((x) => (
              <div key={x.id} className={`sys ${x.ok ? '' : 'bad'}`} title={x.ok ? `${x.label}: in order` : `${x.label}: see the design review below`}>
                <div className="k">{x.ok ? '✓' : '✕'} {x.label}</div>
                <div className="v">{x.note}</div>
              </div>
            ))}
          </div>
          <div className="sel-bar">
            {sel ? (
              <>
                <PartThumb id={sel.id} width={92} height={60} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                    <span className="hl">{sel.name} <span className="muted small">× {selN}</span></span>
                    <span className="stepper">
                      <button className="btn small" disabled={selN <= 0} onClick={() => set(sel.id, selN - 1)}>−</button>
                      <button className="btn small" onClick={() => set(sel.id, selN + 1)}>+</button>
                      <button className="btn small danger" disabled={selN <= 0} onClick={() => set(sel.id, 0)}>Remove</button>
                    </span>
                  </div>
                  <div className="tiny muted">{componentSummary(sel.id)}</div>
                  <div className="small" style={{ color: '#aebccb' }}>{sel.description}</div>
                  {selLocked && <div className="tiny warn">Needs {techName(sel.tech!)}</div>}
                </div>
              </>
            ) : (
              <span className="small muted">Click any part of the ship, or a card on the left, to see what it is and change how many are fitted.</span>
            )}
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <input type="text" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} style={{ flex: 1, minWidth: 120 }} />
            <button className="btn primary" disabled={stats.errors.length > 0} title={stats.errors.length > 0 ? 'Fix the problems in the design review first' : 'Add this design to the registry so shipyards can build it'} onClick={async () => {
              const r = await run({ type: 'createDesign', name: draft.name, structure: draft.structure, components: draft.components, livery: draft.livery, layout: draft.layout });
              if (r.ok) toast(`Design registered: ${draft.name}`, 'ok');
            }}>Register design</button>
            <button className="btn" disabled={history.current.length === 0} onClick={undo}>Undo</button>
            <select value="" onChange={(e) => {
              const v = e.target.value;
              if (v === 'blank') return change({ name: 'New design', structure: draft.structure, components: {}, livery: draft.livery });
              const t = DESIGN_TEMPLATES.find((x) => x.id === v) ?? DESIGNER_EXAMPLES.find((x) => x.id === v);
              if (t) change({ name: `${t.name} (variant)`, structure: t.structure, components: { ...t.components }, livery: draft.livery });
            }}>
              <option value="">start from…</option>
              <option value="blank">Empty hull (the review will guide you)</option>
              <optgroup label="Example builds">
                {DESIGNER_EXAMPLES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </optgroup>
              <optgroup label="Published designs">
                {DESIGN_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </optgroup>
            </select>
          </div>
          <div className="paint">
            <div>
              <div className="tiny muted">HULL PAINT</div>
              <div className="swatches">{LIVERY_PRIMARIES.map((c) => <button key={c} className={`swatch ${livery.primary === c ? 'on' : ''}`} style={{ background: c }} title={c} onClick={() => setDraft({ ...draft, livery: { ...livery, primary: c } })} />)}</div>
            </div>
            <div>
              <div className="tiny muted">MARKINGS</div>
              <div className="swatches">{LIVERY_ACCENTS.map((c) => <button key={c} className={`swatch ${livery.accent === c ? 'on' : ''}`} style={{ background: c }} title={c} onClick={() => setDraft({ ...draft, livery: { ...livery, accent: c } })} />)}</div>
            </div>
            <div>
              <div className="tiny muted">PATTERN</div>
              <div className="row" style={{ gap: 3 }}>{PATTERNS.map((p) => <button key={p.id} className={`btn small ${livery.pattern === p.id ? 'primary' : ''}`} onClick={() => setDraft({ ...draft, livery: { ...livery, pattern: p.id } })}>{p.label}</button>)}</div>
            </div>
            <div>
              <div className="tiny muted">TANK LAYOUT</div>
              <div className="row" style={{ gap: 3 }}>
                <button className={`btn small ${(draft.layout ?? 'inline') === 'inline' ? 'primary' : ''}`} title="Tanks stacked along the spine" onClick={() => setDraft({ ...draft, layout: 'inline' })}>In line</button>
                <button className={`btn small ${draft.layout === 'radial' ? 'primary' : ''}`} title="Tanks clustered around a central core" onClick={() => setDraft({ ...draft, layout: 'radial' })}>Clustered</button>
              </div>
            </div>
          </div>
        </Panel>

        <Panel title="Design review" accent="science" right={fixable ? <button className="btn small primary" onClick={fixAll}>Fix all problems</button> : undefined}>
          {issues.length === 0 && <div className="note good small">No problems found. This design is flightworthy and nothing obvious is being wasted.</div>}
          {issues.length > 0 && errors.length === 0 && <div className="note good small" style={{ marginBottom: 6 }}>Flightworthy. The notes below are ways to make it better.</div>}
          {issues.map((i) => <IssueCard key={i.id} issue={i} onFix={fix} />)}
          <div className="tiny muted">Each suggestion is tried against the engineering model before it is offered. Use Undo to take one back.</div>
        </Panel>

        <Panel title="Route analysis" accent="science">
          <div className="row">
            <select value={from} onChange={(e) => setFrom(e.target.value)}>{nodes.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}</select>
            <span className="muted">→</span>
            <select value={to} onChange={(e) => setTo(e.target.value)}>{nodes.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}</select>
          </div>
          <PlanView plan={plan} />
          {missionIssues.length > 0 && <div style={{ marginTop: 8 }}>{missionIssues.map((i) => <IssueCard key={i.id} issue={i} onFix={fix} />)}</div>}
          <div className="tiny muted" style={{ marginTop: 6 }}>Refuelling is assumed wherever an existing settlement stocks this design's propellant (the Earth hub always does).</div>
        </Panel>
      </div>

      {/* ------------------------------------------------------------ numbers */}
      <div className="col" style={{ gap: 12, minWidth: 0 }}>
        <Panel title="Performance" accent="science">
          <Gauge label="Delta-v, empty" text={`${stats.dvEmpty.toFixed(2)} km/s`} value={stats.dvEmpty} max={dvMax} color="var(--c-science)" />
          <Gauge label="Delta-v, full load" text={`${stats.dvFull.toFixed(2)} km/s`} value={stats.dvFull} max={dvMax} color="#8a68cc" />
          <Gauge label="Thrust to weight on the Moon" text={stats.lowThrust ? 'low thrust' : twr(0.1654).toFixed(2)} value={Math.min(3, twr(0.1654))} max={3} mark={1.15} color={twr(0.1654) >= 1.15 ? 'var(--c-good)' : 'var(--c-warn)'} />
          <Gauge label="Thrust to weight on Mars" text={stats.lowThrust ? 'low thrust' : twr(0.3794).toFixed(2)} value={Math.min(3, twr(0.3794))} max={3} mark={1.15} color={twr(0.3794) >= 1.15 ? 'var(--c-good)' : 'var(--c-warn)'} />
          <Gauge label="Power: generated / needed" text={`${stats.powerGen.toFixed(2)} / ${stats.powerReq.toFixed(2)} MW`} value={stats.powerGen} max={Math.max(stats.powerGen, stats.powerReq) * 1.1 || 1} mark={stats.powerReq} color="var(--c-energy)" bad={stats.powerReq > stats.powerGen + 1e-9} />
          <Gauge label="Cooling: radiators / waste heat" text={`${stats.radiatorCap.toFixed(2)} / ${stats.heatGen.toFixed(2)} MW`} value={stats.radiatorCap} max={Math.max(stats.radiatorCap, stats.heatGen) * 1.1 || 1} mark={stats.heatGen} color="#6ee7ff" bad={stats.heatGen > stats.radiatorCap + 1e-9} />
          <Gauge label="Reliability per mission" text={fmtPct(stats.reliability, 2)} value={Math.max(0, stats.reliability - 0.9)} max={0.1} color={stats.reliability >= 0.975 ? 'var(--c-good)' : 'var(--c-warn)'} />
          <div className="tiny muted" style={{ margin: '8px 0 3px' }}>MASS, FULLY LOADED: {fmtTonnes(wetFull)}</div>
          <div className="stack">{massParts.map((p) => <i key={p.label} style={{ width: `${(p.mass / Math.max(1e-9, wetFull)) * 100}%`, background: p.color }} title={`${p.label}: ${fmtTonnes(p.mass)}`} />)}</div>
          <div className="legend">{massParts.map((p) => <span key={p.label} className="chip"><i style={{ background: p.color }} />{p.label} {fmtTonnes(p.mass)}</span>)}</div>
        </Panel>
        <Panel title="Where it can go" accent="science">
          <div className="env">
            {envelope.map((e) => (
              <React.Fragment key={e.to}>
                <span style={{ color: e.plan.feasible ? 'var(--c-good)' : 'var(--c-bad)' }}>{e.plan.feasible ? '✓' : '✕'}</span>
                <span className={e.plan.feasible ? 'hl' : 'muted'} style={{ cursor: 'pointer' }} title={e.plan.feasible ? 'Show this trip in the route analysis' : e.plan.issues[0] ?? ''} onClick={() => { setFrom(e.from); setTo(e.to); }}>{e.label}</span>
                <span className="muted">{e.plan.feasible ? fmtDays(e.plan.transitDays) : ''}</span>
                <span>{e.plan.feasible ? (e.plan.payload > 0 ? fmtTonnes(e.plan.payload) : e.plan.passengers > 0 ? `${e.plan.passengers} pax` : '') : ''}</span>
              </React.Fragment>
            ))}
          </div>
          <div className="tiny muted" style={{ marginTop: 6 }}>One-way transit time and payload per trip, with the refuelling points that exist today. Click a line to see why.</div>
        </Panel>
        <Panel title="Numbers" accent="science">
          <div className="kv small">
            <span className="k">Dry mass</span><span className="v">{fmtTonnes(stats.dryMass)}</span>
            <span className="k">Propellant</span><span className="v">{fmtTonnes(stats.propCapacity)} {stats.propType ?? ''}</span>
            <span className="k">Payload</span><span className="v">{fmtTonnes(stats.payload)}</span>
            <span className="k">Crew / passengers</span><span className="v">{stats.crew} / {stats.crew > 2 ? stats.crew - 2 : 0}</span>
            <span className="k">Specific impulse</span><span className="v">{fmtNum(stats.isp)} s ({stats.ve.toFixed(2)} km/s)</span>
            <span className="k">Thrust</span><span className="v">{fmtNum(stats.thrust)} kN</span>
            <span className="k">Acceleration (full)</span><span className="v">{stats.accelFull < 0.01 ? `${(stats.accelFull * 1000).toFixed(2)} mm/s²` : `${stats.accelFull.toFixed(2)} m/s²`}</span>
            <span className="k">Heat shield covers</span><span className="v">{stats.aeroCapacity > 0 ? fmtTonnes(stats.aeroCapacity) : 'none'}</span>
            <span className="k">Landing gear</span><span className="v">{stats.landingGear ? 'yes' : 'no'}</span>
            <span className="k">Crew endurance</span><span className="v">{Number.isFinite(stats.endurance) ? `${stats.endurance} days` : 'n/a'}</span>
            <span className="k">Spin gravity</span><span className="v">{stats.spinGravity ? 'yes' : 'no'}</span>
            <span className="k">Radiation shielding</span><span className="v">{fmtPct(stats.shielding, 0)}</span>
            <span className="k">Combat rating</span><span className="v">{stats.combatRating > 0 ? stats.combatRating.toFixed(1) : '—'}</span>
            <span className="k">Unit cost</span><span className="v">{fmtMoney(stats.cost)}</span>
            <span className="k">Cost incl. launch to LEO</span><span className="v">{fmtMoney(stats.cost + stats.dryMass * s.earth.launchPrice)}</span>
            <span className="k">Build time</span><span className="v">{Math.round(stats.buildMonths)} months</span>
            <span className="k">Maintenance</span><span className="v">{fmtMoney(stats.maintenancePerYear)}/yr</span>
          </div>
          <div className="hr" />
          <div className="tiny muted" style={{ marginBottom: 4 }}>MATERIALS TO BUILD ONE</div>
          <div className="small">{Object.entries(stats.goods).filter(([, v]) => v > 0.01).sort((a, b) => b[1] - a[1]).map(([g, v]) => `${g} ${fmtNum(v)} t`).join(' · ')}</div>
          <div className="hr" />
          <div className="tiny muted">Δv = vₑ · ln(m_wet / m_dry). Payload lowers Δv, and every tonne of propellant also has to be pushed. Engines, reactors and electronics all dump waste heat that radiators must reject.</div>
        </Panel>
      </div>
    </div>
  );
}

function componentSummary(id: string): string {
  const c = COMPONENT[id];
  const p: string[] = [`${c.mass} t`, fmtMoney(c.cost)];
  if (c.thrust) p.push(`${fmtNum(c.thrust)} kN`);
  if (c.isp) p.push(c.isp >= 1e6 ? 'no propellant' : `Isp ${fmtNum(c.isp)} s`);
  if (c.propellant && (c.isp ?? 0) < 1e6) p.push(c.propellant);
  if (c.tankCapacity) p.push(`${c.tankCapacity} t ${c.tankType}`);
  if (c.powerGen) p.push(`+${c.powerGen} MW${c.solar ? ' @1 AU' : ''}`);
  if (c.powerReq) p.push(`−${c.powerReq} MW`);
  if (c.heat) p.push(`${c.heat} MW heat`);
  if (c.radiator) p.push(`rejects ${c.radiator} MW`);
  if (c.crew) p.push(`${c.crew} people, ${c.enduranceDays} d`);
  if (c.cargo) p.push(`${fmtNum(c.cargo)} t cargo`);
  if (c.navLevel) p.push(`nav L${c.navLevel}`);
  if (c.commRange) p.push(c.commRange);
  if (c.combat) p.push(`attack ${c.combat}`);
  if (c.defense) p.push(`defense ${c.defense}`);
  if (c.sensor) p.push(`sensor ${c.sensor}`);
  if (c.shielding) p.push(`${Math.round(c.shielding * 100)}% shield`);
  if (c.aeroshell) p.push(`shields ${fmtNum(c.aeroCapacity ?? 300)} t`);
  if (c.landingGear) p.push('landing gear');
  if (c.enduranceMult) p.push(`+${Math.round((c.enduranceMult - 1) * 100)}% endurance`);
  if (c.failureMult) p.push(`−${Math.round((1 - c.failureMult) * 100)}% failures`);
  if (c.transferSpeed && c.transferSpeed < 1) p.push(`${Math.round((1 / c.transferSpeed - 1) * 100)}% faster loading`);
  return p.join(' · ');
}

function Designs({ onEdit }: { onEdit: (d: Draft) => void }) {
  const s = useGame()!;
  const [show, setShow] = useState<'mine' | 'all'>('all');
  const list = Object.values(s.designs).filter((d) => show === 'all' || d.owner === 'une').sort((a, b) => Number(!!a.obsolete) - Number(!!b.obsolete) || b.created - a.created);
  const inService = (id: string) => Object.values(s.fleets).filter((f) => f.designId === id).reduce((a, f) => a + f.count, 0);
  return (
    <Panel title="Design registry" accent="science" right={<select value={show} onChange={(e) => setShow(e.target.value as any)}><option value="all">All designs</option><option value="mine">UNE designs</option></select>}>
      <table className="t">
        <thead><tr><th /><th>Design</th><th>Owner</th><th>Role</th><th className="n">Payload</th><th className="n">Crew</th><th className="n">Δv empty</th><th className="n">Unit cost</th><th className="n">In service</th><th>Registered</th><th /></tr></thead>
        <tbody>
          {list.map((d) => {
            const st = designStats(s, d);
            return (
              <tr key={d.id} style={{ opacity: d.obsolete ? 0.45 : 1 }}>
                <td style={{ width: 150 }}><ShipThumb design={d} width={140} height={58} /></td>
                <td className="hl">{d.name}{st.techMissing.length > 0 && <span className="tag c-warn" style={{ marginLeft: 6 }}>tech missing</span>}{st.errors.length > 0 && <span className="tag c-bad" style={{ marginLeft: 6 }}>invalid</span>}</td>
                <td className="muted">{d.owner === 'public' ? 'Public (design bureaus)' : actorName(s, d.owner)}</td>
                <td>{st.role}</td>
                <td className="n">{fmtNum(st.payload)} t</td>
                <td className="n">{st.crew || ''}</td>
                <td className="n">{st.dvEmpty.toFixed(1)} km/s</td>
                <td className="n">{fmtMoney(st.cost)}</td>
                <td className="n">{inService(d.id) || ''}</td>
                <td className="small muted">{formatDate(d.created)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="btn small" onClick={() => onEdit({ name: `${d.name} Mk II`, structure: d.structure, components: { ...d.components }, livery: d.livery, layout: d.layout })}>Derive</button>
                  {d.owner === 'une' && !d.obsolete && <button className="btn small danger" onClick={() => run({ type: 'retireDesign', designId: d.id })}>Retire</button>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Helios collector designer
// ---------------------------------------------------------------------------
type CDraft = Omit<CollectorDesign, 'id' | 'created' | 'owner'> & { id?: string };

function Collectors() {
  const s = useGame()!;
  const designs = Object.values(s.swarm.designs).sort((a, b) => b.created - a.created);
  const base = designs[0];
  const [d, setD] = useState<CDraft>(() => base ? { ...base } : { name: 'Helios-I', radiusAU: 0.3, areaM2: 1e6, cell: 'pv_basic', structure: 'foil', radiatorRatio: 0.5, stationKeeping: 'sail', transmission: 'microwave', computeFraction: 0.1, repair: 'none' });
  const known = (t: string) => !!s.tech[t]?.known;
  const cm = collectorMods(s);
  const st = useMemo(() => computeCollectorStats({ ...d, id: d.id ?? 'draft', owner: 'une', created: s.day } as CollectorDesign, known, cm), [d, cm.tempBonus, cm.failureMult, cm.densityMult, Object.values(s.tech).filter((t) => t.known).length]);
  const upd = (p: Partial<CDraft>) => setD({ ...d, ...p });
  const diagram = useMemo(() => collectorDiagram(d.radiusAU, st.temperature, st.tmax), [d.radiusAU, Math.round(st.temperature), st.tmax]);
  const logArea = Math.log10(d.areaM2);
  const sel = (label: string, value: string, opts: Record<string, { name: string; tech?: string; description: string }>, key: keyof CDraft) => (
    <div className="col" style={{ gap: 2 }}>
      <span className="tiny muted">{label}</span>
      <select value={value} onChange={(e) => upd({ [key]: e.target.value } as Partial<CDraft>)}>
        {Object.entries(opts).map(([id, o]) => <option key={id} value={id}>{o.name}{o.tech && !known(o.tech) ? ' (locked)' : ''}</option>)}
      </select>
      <span className="tiny muted">{opts[value]?.description}</span>
    </div>
  );
  return (
    <div className="grid g3">
      <Panel title="Collector design" accent="energy">
        {!known('dyson_collectors') && <div className="note warn small" style={{ marginBottom: 8 }}>Collector manufacturing requires {techName('dyson_collectors')}. You can still explore the design space.</div>}
        <div className="col">
          <input type="text" value={d.name} onChange={(e) => upd({ name: e.target.value })} />
          <div className="col" style={{ gap: 2 }}>
            <span className="tiny muted">Orbital radius: {d.radiusAU.toFixed(2)} AU (flux {fmtNum(st.flux)} W/m², {(1 / (d.radiusAU * d.radiusAU)).toFixed(1)}× Earth)</span>
            <input type="range" min={0.05} max={1.5} step={0.01} value={d.radiusAU} onChange={(e) => upd({ radiusAU: Number(e.target.value) })} />
          </div>
          <div className="col" style={{ gap: 2 }}>
            <span className="tiny muted">Collector area: {fmtSci(d.areaM2)} m² ({fmtNum(Math.sqrt(d.areaM2) / 1000)} km square)</span>
            <input type="range" min={3} max={10} step={0.1} value={logArea} onChange={(e) => upd({ areaM2: Math.pow(10, Number(e.target.value)) })} />
          </div>
          {sel('Photovoltaic cells', d.cell, CELL_TYPES, 'cell')}
          {sel('Structure', d.structure, COLLECTOR_STRUCTURES, 'structure')}
          <div className="col" style={{ gap: 2 }}>
            <span className="tiny muted">Radiator area ratio: {d.radiatorRatio.toFixed(2)} × collector area</span>
            <input type="range" min={0} max={4} step={0.05} value={d.radiatorRatio} onChange={(e) => upd({ radiatorRatio: Number(e.target.value) })} />
          </div>
          {sel('Power transmission', d.transmission, TRANSMISSION, 'transmission')}
          <div className="col" style={{ gap: 2 }}>
            <span className="tiny muted">Share of power used for on-board computing: {fmtPct(d.computeFraction, 0)}</span>
            <input type="range" min={0} max={1} step={0.01} value={d.computeFraction} onChange={(e) => upd({ computeFraction: Number(e.target.value) })} />
          </div>
          {sel('Station keeping', d.stationKeeping, STATION_KEEPING, 'stationKeeping')}
          {sel('Maintenance', d.repair, REPAIR, 'repair')}
          <div className="row">
            <button className="btn primary" disabled={st.errors.length > 0} onClick={async () => { const r = await run({ type: 'saveCollectorDesign', design: { ...d, id: undefined } }); if (r.ok) toast(`Collector design saved: ${d.name}`, 'ok'); }}>Save as new design</button>
            {d.id && s.swarm.designs[d.id] && <button className="btn" onClick={async () => { const r = await run({ type: 'saveCollectorDesign', design: d }); if (r.ok) toast('Design updated', 'ok'); }}>Update</button>}
          </div>
        </div>
      </Panel>
      <Panel title="Physics" accent="energy">
        <PixelCanvas source={diagram} scale={2} style={{ width: '100%' }} />
        {st.errors.map((e, i) => <div key={i} className="note bad small" style={{ marginTop: 6 }}>{e}</div>)}
        {st.techMissing.length > 0 && <div className="note warn small" style={{ marginTop: 6 }}>Requires {st.techMissing.map(techName).join(', ')}</div>}
        {st.warnings.map((e, i) => <div key={i} className="note warn small" style={{ marginTop: 6 }}>{e}</div>)}
        <div className="kv small" style={{ marginTop: 8 }}>
          <span className="k">Incident sunlight</span><span className="v">{fmtPower(st.incident)}</span>
          <span className="k">Equilibrium temperature</span><span className="v" style={{ color: st.temperature > st.tmax ? 'var(--c-bad)' : undefined }}>{st.temperature.toFixed(0)} K (limit {st.tmax.toFixed(0)} K)</span>
          <span className="k">Electrical output</span><span className="v hl">{fmtPower(st.electrical)}</span>
          <span className="k">Transmitted power</span><span className="v">{fmtPower(st.transmitted)}</span>
          <span className="k">Computing power</span><span className="v">{fmtPower(st.compute)}</span>
          <span className="k">Waste heat</span><span className="v">{fmtPower(st.heat)}</span>
          <span className="k">Mass</span><span className="v">{fmtTonnes(st.mass)}</span>
          <span className="k">Specific power</span><span className="v">{fmtNum(st.specificPower)} W/kg</span>
          <span className="k">Unit cost</span><span className="v">{fmtMoney(st.cost)}</span>
          <span className="k">Mean lifetime</span><span className="v">{st.lifetime.toFixed(1)} years</span>
          <span className="k">Failure rate</span><span className="v">{fmtPct(st.failureRate, 2)}/yr</span>
          <span className="k">Share of the Sun per collector</span><span className="v">{fmtSci(st.interceptFraction)}</span>
          <span className="k">Collectors for 1% of the Sun</span><span className="v">{fmtSci(0.01 / Math.max(1e-30, st.interceptFraction))}</span>
        </div>
        <div className="hr" />
        <div className="tiny muted">MATERIALS PER COLLECTOR</div>
        <div className="small">{Object.entries(st.goods).filter(([, v]) => v > 1e-6).map(([g, v]) => `${g} ${fmtNum(v)} t`).join(' · ')}</div>
        <div className="tiny muted" style={{ marginTop: 6 }}>Flux scales as 1/r². Closer orbits collect more power but run hotter, and temperature follows (absorbed heat / σ·radiating area)^¼.</div>
      </Panel>
      <Panel title="Registered collector designs" accent="energy">
        {designs.length === 0 && <div className="small muted">No collector designs yet.</div>}
        {designs.map((x) => {
          const xs = computeCollectorStats(x, known, cm);
          const active = s.swarm.activeDesign === x.id;
          return (
            <div key={x.id} style={{ border: '1px solid var(--border)', padding: 7, marginBottom: 6, background: active ? '#1a1a0d' : undefined }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="hl">{x.name}</span>
                {active ? <span className="tag c-energy">in production</span> : <button className="btn small" onClick={() => run({ type: 'setActiveCollector', designId: x.id })}>Produce</button>}
              </div>
              <div className="tiny muted">{x.radiusAU.toFixed(2)} AU · {fmtSci(x.areaM2)} m² · {CELL_TYPES[x.cell]?.name} · {TRANSMISSION[x.transmission]?.name}</div>
              <div className="small">{fmtPower(xs.electrical)} · {fmtTonnes(xs.mass)} · {xs.lifetime.toFixed(0)} yr life · {xs.temperature.toFixed(0)} K</div>
              <button className="btn small ghost" onClick={() => setD({ ...x })}>Load into designer</button>
            </div>
          );
        })}
      </Panel>
    </div>
  );
}

function collectorDiagram(rAU: number, T: number, tmax: number): HTMLCanvasElement {
  const W = 200, H = 60;
  const c = makeCanvas(W, H);
  const g = ctx2d(c);
  g.fillStyle = '#04070c';
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 40; i++) {
    g.fillStyle = i % 3 ? '#1b2533' : '#39485c';
    g.fillRect((i * 53) % W, (i * 29) % H, 1, 1);
  }
  // Sun
  const cy = H / 2;
  for (let y = -18; y <= 18; y++) for (let x = -18; x <= 0; x++) {
    const d = Math.sqrt(x * x + y * y);
    if (d > 18) continue;
    g.fillStyle = d > 15 ? '#ff9f43' : d > 10 ? '#ffd84d' : '#fff3b0';
    g.fillRect(x + 12, cy + y, 1, 1);
  }
  // orbit scale: 0..1.5 AU across the width
  const px = (au: number) => 14 + (au / 1.5) * (W - 24);
  g.fillStyle = '#2d3d52';
  for (let x = 14; x < W - 6; x += 2) g.fillRect(x, cy, 1, 1);
  for (const [au, label] of [[0.387, 'Me'], [0.723, 'V'], [1, 'E']] as const) {
    g.fillStyle = '#7d8b99';
    g.fillRect(Math.round(px(au)), cy - 3, 1, 7);
    g.fillStyle = '#9aa7b8';
    g.font = '6px monospace';
    g.fillText(label, Math.round(px(au)) - 2, cy + 12);
  }
  // collector
  const hot = Math.max(0, Math.min(1, (T - 250) / Math.max(1, tmax - 150)));
  const col = T > tmax + 200 ? '#ff5c5c' : T > tmax ? '#ffb347' : hot > 0.6 ? '#ffd84d' : '#4da3ff';
  const x = Math.round(px(rAU));
  g.fillStyle = col;
  g.fillRect(x - 1, cy - 8, 2, 16);
  g.fillStyle = '#e6edf3';
  g.fillRect(x, cy - 1, 1, 2);
  return c;
}

export type { GameState };
