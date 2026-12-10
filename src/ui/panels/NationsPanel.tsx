// Member States: the political map of Earth, the governments on it, and the diplomacy
// that keeps their quarrels from wrecking the federal project.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useGame, run, toast } from '../../client/client';
import { Panel, Bar, PageTitle, useNav, StackBar, Tabs } from '../components';
import { AXES, FACTION } from '../../sim/content/actors';
import { fmtNum, fmtPct, fmtMoney } from '../../sim/core/format';
import { formatDate, yearOf } from '../../sim/core/time';
import { Avatar } from '../avatar';
import { settlementList } from '../../sim/systems/helpers';
import { nationLawInterest } from '../../sim/systems/politics';
import { LAW } from '../../sim/content/laws';
import { nationAt } from '../../sim/content/worldmap';
import {
  GOVERNMENT, governmentOf, diplomacyInfo, warImpact, warRole, warsOf, warOdds, sideA, sideB, isSanctioned, hasPact, pactPartners,
  issueLabel, relationWord, PEACEKEEPING_COST, type DiplomacyCommand,
} from '../../sim/systems/geopolitics';
import { drawWorld, xyToLonLat, nationColors, WORLD_MODES, GOV_COLOR, type WorldMode, type MapRect } from '../../render/worldMap';
import type { GameState, Nation, War, Dispute } from '../../sim/types';

type Tab = 'state' | 'conflicts' | 'delegations' | 'history';

export function NationsPanel() {
  const s = useGame()!;
  const nav = useNav();
  const sel = nav.selection.nations ?? 'usa';
  const n = s.nations[sel] ?? Object.values(s.nations)[0];
  const [tab, setTab] = useState<Tab>('state');
  const wars = s.security.wars;
  const disputes = s.security.disputes ?? [];
  const select = (id: string) => {
    nav.select('nations', id);
    setTab('state');
  };
  return (
    <div className="page">
      <PageTitle title="Member States" sub="Sovereign governments that pursue their own interests, quarrel, change and sometimes fight" />
      <div className="world-grid">
        <Panel title="The world" accent="politics" bodyStyle={{ padding: 0 }}>
          <WorldMap s={s} selected={n.id} onSelect={select} />
        </Panel>
        <div className="col" style={{ gap: 12, minWidth: 0 }}>
          <ImpactPanel s={s} />
          <Panel title="Wars and crises" accent="security" right={<button className="btn small" onClick={() => setTab('conflicts')}>Manage</button>}>
            {wars.length === 0 && disputes.length === 0 && <div className="small muted">No state is at war and no dispute is open. It will not last.</div>}
            {wars.map((w) => (
              <div key={w.id} className="conflict-line war click" onClick={() => setTab('conflicts')}>
                <span className="tag c-bad">war</span>
                <span className="hl">{w.name ?? `${s.nations[w.a]?.short}–${s.nations[w.b]?.short} war`}</span>
                <span className="muted tiny" style={{ marginLeft: 'auto' }}>talks {fmtPct(w.talks ?? 0, 0)}</span>
              </div>
            ))}
            {[...disputes].sort((a, b) => b.heat - a.heat).map((d) => (
              <div key={d.id} className="conflict-line click" onClick={() => setTab('conflicts')}>
                <span className="tag" style={{ borderColor: d.heat >= 0.72 ? 'var(--c-bad)' : 'var(--c-warn)', color: d.heat >= 0.72 ? 'var(--c-bad)' : 'var(--c-warn)' }}>{d.heat >= 0.72 ? 'crisis' : 'dispute'}</span>
                <span>{s.nations[d.a]?.short} – {s.nations[d.b]?.short}</span>
                <span style={{ width: 70, marginLeft: 'auto' }}><Bar thin value={d.heat} color={d.heat >= 0.72 ? 'var(--c-bad)' : 'var(--c-warn)'} title="How close the dispute is to war" /></span>
              </div>
            ))}
          </Panel>
        </div>
      </div>
      <div style={{ margin: '12px 0 8px' }}>
        <Tabs<Tab>
          tabs={[
            { id: 'state', label: n.short },
            { id: 'conflicts', label: `Wars & crises (${wars.length + disputes.length})` },
            { id: 'delegations', label: 'All delegations' },
            { id: 'history', label: 'Alliances & past wars' },
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>
      {tab === 'state' && <StateTab s={s} n={n} onSelect={select} />}
      {tab === 'conflicts' && <ConflictsTab s={s} onSelect={select} />}
      {tab === 'delegations' && <DelegationsTab s={s} selected={n.id} onSelect={select} />}
      {tab === 'history' && <HistoryTab s={s} onSelect={select} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The map
// ---------------------------------------------------------------------------
function WorldMap({ s, selected, onSelect }: { s: GameState; selected: string; onSelect: (id: string) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<WorldMode>('political');
  const [links, setLinks] = useState(true);
  const [tip, setTip] = useState<{ id: string; x: number; y: number } | null>(null);
  const live = useRef({ s, mode, selected, links, hover: null as string | null, onSelect });
  live.current = { ...live.current, s, mode, selected, links, onSelect };

  useEffect(() => {
    const canvas = canvasRef.current!;
    const g = canvas.getContext('2d')!;
    const el = wrap.current!;
    let w = 0, h = 0, dpr = 1, raf = 0, last = 0;
    let rect: MapRect | null = null;
    let lastKey = '';
    const resize = () => {
      dpr = window.devicePixelRatio || 1;
      w = el.clientWidth;
      h = el.clientHeight;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      lastKey = '';
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (w < 10 || h < 10) return;
      const p = live.current;
      // Still maps are drawn once; fronts and crises are animated
      const busy = p.s.security.wars.length > 0 || (p.s.security.disputes?.length ?? 0) > 0;
      const key = `${p.s.day}|${p.mode}|${p.selected}|${p.hover}|${p.links}`;
      if (key === lastKey && (!busy || now - last < 80)) return;
      lastKey = key;
      last = now;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      rect = drawWorld(g, w, h, p.s, p.mode, p.selected, p.hover, { pacts: p.links, spaceports: true, capitals: true, labels: true }, now);
    };
    raf = requestAnimationFrame(loop);
    const at = (e: PointerEvent | MouseEvent): string | null => {
      if (!rect) return null;
      const b = canvas.getBoundingClientRect();
      const ll = xyToLonLat(rect, e.clientX - b.left, e.clientY - b.top);
      if (!ll) return null;
      const id = nationAt(ll[1], ll[0]);
      return id && live.current.s.nations[id] ? id : null;
    };
    const move = (e: PointerEvent) => {
      const id = at(e);
      live.current.hover = id;
      canvas.style.cursor = id ? 'pointer' : 'default';
      const b = el.getBoundingClientRect();
      setTip(id ? { id, x: e.clientX - b.left, y: e.clientY - b.top } : null);
    };
    const leave = () => {
      live.current.hover = null;
      setTip(null);
    };
    const click = (e: MouseEvent) => {
      const id = at(e);
      if (id) live.current.onSelect(id);
    };
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerleave', leave);
    canvas.addEventListener('click', click);
    // Lets tests find a state on the canvas
    (canvas as any).__world = { rect: () => rect };
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('click', click);
    };
  }, []);

  const tn = tip ? s.nations[tip.id] : null;
  return (
    <>
    <div className="worldmap" ref={wrap}>
      <canvas ref={canvasRef} />
      <div className="map-modes">
        {WORLD_MODES.map((m) => (
          <button key={m.id} className={mode === m.id ? 'on' : ''} onClick={() => setMode(m.id)}>{m.label}</button>
        ))}
        <button className={links ? 'on' : ''} onClick={() => setLinks(!links)} title="Show defence pacts">Pacts</button>
      </div>
      <WorldLegend s={s} mode={mode} selected={selected} />
      {tip && tn && (
        <div className="map-tip" style={{ left: Math.min(tip.x + 14, (wrap.current?.clientWidth ?? 600) - 210), top: tip.y + 14 }}>
          <div className="hl">{tn.name}</div>
          <div className="tiny" style={{ color: GOV_COLOR[governmentOf(tn)] }}>{GOVERNMENT[governmentOf(tn)].name}{!tn.member ? ' · withdrawn from the UNE' : ''}</div>
          <div className="tiny muted">
            UNE support {fmtPct(tn.uneSupport, 0)} · stability {fmtPct(tn.stability, 0)}
            {tip.id !== selected && s.nations[selected] ? ` · ${relationWord(s.nations[selected].relations[tip.id] ?? 0)} with ${s.nations[selected].short}` : ''}
          </div>
          {warsOf(s, tn.id).length > 0 && <div className="tiny bad">At war: {warsOf(s, tn.id).map((w) => w.name).join(', ')}</div>}
          {isSanctioned(s, tn) && <div className="tiny warn">Under UNE sanctions</div>}
        </div>
      )}
    </div>
    <WorldKey s={s} mode={mode} selected={selected} onSelect={onSelect} />
    </>
  );
}

/** Every delegation in the colour it has on the map, so that small states can be found and picked. */
function WorldKey({ s, mode, selected, onSelect }: { s: GameState; mode: WorldMode; selected: string; onSelect: (id: string) => void }) {
  const colors = nationColors(s, mode, selected);
  const list = Object.values(s.nations).sort((a, b) => (a.short < b.short ? -1 : 1));
  return (
    <div className="world-key">
      {list.map((x) => {
        const c = colors[x.id] ?? [136, 136, 136];
        return (
          <button key={x.id} className={x.id === selected ? 'on' : ''} style={{ opacity: x.member ? 1 : 0.55 }} title={`${x.name}${x.member ? '' : ' (withdrawn from the UNE)'}`} onClick={() => onSelect(x.id)}>
            <i style={{ background: `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})` }} />{x.short}
          </button>
        );
      })}
    </div>
  );
}

function WorldLegend({ s, mode, selected }: { s: GameState; mode: WorldMode; selected: string }) {
  let items: [string, string][] = [];
  let note = '';
  if (mode === 'conflict') items = [['At war', '#e13c32'], ['Fighting as an ally', '#e6823c'], ['In a dispute', '#e2be50'], ['Under sanctions', '#9664be'], ['At peace', '#465c74']];
  else if (mode === 'government') {
    const present = new Set(Object.values(s.nations).map((x) => governmentOf(x)));
    items = Object.keys(GOV_COLOR).filter((k) => present.has(k as never)).map((k) => [GOVERNMENT[k as keyof typeof GOVERNMENT].name, GOV_COLOR[k]]);
  } else if (mode === 'support') items = [['Hostile to the UNE', '#d64541'], ['Divided', '#e8be50'], ['Supportive', '#50be78'], ['Withdrawn', '#464a52']];
  else if (mode === 'stability') items = [['Close to collapse', '#d64541'], ['Uneasy', '#e8be50'], ['Stable', '#50be78']];
  else if (mode === 'relations') {
    items = [['Hostile', '#dc3c37'], ['Indifferent', '#78808c'], ['Close', '#4696ff']];
    note = `How others see ${s.nations[selected]?.short ?? 'the selected state'}`;
  } else note = 'Each colour is a state or bloc, named in the key under the map. Hatched states have left the UNE.';
  return (
    <div className="map-legend">
      {note && <div className="tiny muted" style={{ marginBottom: 4 }}>{note}</div>}
      {items.map(([l, c]) => (
        <div className="chip" key={l}><i style={{ background: c }} />{l}</div>
      ))}
      <div className="tiny muted" style={{ marginTop: 3 }}>
        <span style={{ color: '#ffd84d' }}>■</span> capital · <span style={{ color: '#e8f1ff' }}>▲</span> spaceport (<span style={{ color: '#ff5c5c' }}>▲</span> closed) · <span style={{ color: '#6ee7ff' }}>—</span> pact · <span style={{ color: '#f0c850' }}>- -</span> dispute · <span style={{ color: '#ff4632' }}>—</span> war
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// What it costs
// ---------------------------------------------------------------------------
function ImpactPanel({ s }: { s: GameState }) {
  const im = warImpact(s);
  const risk = im.nuclearRisk;
  const quiet = im.launchLost < 0.005 && im.assessmentsLost < 1e8 && im.refugees < 1000 && risk < 0.02;
  return (
    <Panel title="What Earth's quarrels cost you" accent="security">
      {quiet ? (
        <div className="small muted">Nothing at present. When states fight or are sanctioned, their spaceports close to federal cargo, they stop paying assessments, and colonies they sponsor lose their backers.</div>
      ) : (
        <div className="kv small">
          <span className="k">Earth launch capacity lost</span><span className="v" style={{ color: im.launchLost > 0.1 ? 'var(--c-bad)' : undefined }}>{fmtPct(im.launchLost, 0)}</span>
          <span className="k">Assessments withheld</span><span className="v">{fmtMoney(im.assessmentsLost)}/yr</span>
          <span className="k">Displaced people</span><span className="v">{fmtNum(im.refugees)}</span>
          <span className="k">Colonies with sponsors at war</span><span className="v">{im.coloniesAtRisk.length}</span>
        </div>
      )}
      <div className="row tiny" style={{ marginTop: 8, justifyContent: 'space-between' }}>
        <span className="muted">Risk of nuclear exchange</span>
        <span style={{ color: risk > 0.35 ? 'var(--c-bad)' : risk > 0.15 ? 'var(--c-warn)' : undefined }}>{fmtPct(risk, 0)}</span>
      </div>
      <div className="riskbar" title="If the risk passes 60% the missiles fly and the game ends">
        <i style={{ width: `${Math.min(1, risk / 0.6) * 100}%`, background: risk > 0.35 ? 'var(--c-bad)' : risk > 0.15 ? 'var(--c-warn)' : 'var(--c-good)' }} />
      </div>
      <div className="tiny muted" style={{ marginTop: 3 }}>The bar fills at 60%. Past that, the missiles fly and the game ends.</div>
      <label className="row" style={{ marginTop: 8, cursor: 'pointer', flexWrap: 'nowrap' }}>
        <input type="checkbox" checked={!!s.une.delegation.diplomacy} onChange={(e) => run({ type: 'setDelegation', domain: 'diplomacy', value: e.target.checked })} />
        <span className="small">Let the Secretariat handle routine diplomacy</span>
      </label>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------
function Act({ cmd, danger }: { cmd: DiplomacyCommand; danger?: boolean }) {
  const s = useGame()!;
  const info = diplomacyInfo(s, cmd);
  const cost = [info.pc ? `${info.pc} PC` : '', info.credits ? fmtMoney(info.credits) : ''].filter(Boolean).join(' + ') || 'free';
  return (
    <button
      className={`act ${danger ? 'danger' : ''}`}
      disabled={!!info.disabled}
      onClick={async () => {
        const r = await run(cmd);
        if (r.ok && r.info) toast(r.info, 'ok');
      }}
    >
      <span className="act-h"><span className="act-l">{info.label}</span><span className="act-c">{cost}</span></span>
      <span className="act-d">{info.disabled ? <span className="warn">{info.disabled}</span> : info.desc}</span>
    </button>
  );
}

function GovTag({ n }: { n: Nation }) {
  const g = governmentOf(n);
  return <span className="tag" style={{ borderColor: GOV_COLOR[g], color: GOV_COLOR[g] }}>{GOVERNMENT[g].name}</span>;
}

// ---------------------------------------------------------------------------
// One state
// ---------------------------------------------------------------------------
function StateTab({ s, n, onSelect }: { s: GameState; n: Nation; onSelect: (id: string) => void }) {
  const nav = useNav();
  const leader = s.characters[n.leaderId];
  const gov = GOVERNMENT[governmentOf(n)];
  const sponsored = settlementList(s).filter((st) => (st.sponsors[n.id] ?? 0) > 0);
  const wars = warsOf(s, n.id);
  const disputes = (s.security.disputes ?? []).filter((d) => d.a === n.id || d.b === n.id);
  const sanctioned = isSanctioned(s, n);
  const others = Object.values(s.nations).filter((x) => x.id !== n.id).sort((a, b) => (n.relations[b.id] ?? 0) - (n.relations[a.id] ?? 0));
  const [partner, setPartner] = useState('');
  const pactWith = partner && partner !== n.id && s.nations[partner] ? partner : others.find((x) => !hasPact(s, n.id, x.id))?.id ?? others[0]?.id;
  return (
    <>
      <div className="grid g3">
        <Panel title={n.name} accent="politics">
          <div className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
            {leader && <Avatar id={leader.id} size={56} />}
            <div className="col" style={{ gap: 2 }}>
              <div className="hl">{leader?.name}</div>
              <div className="small muted">Head of government · {leader?.background}</div>
              <div className="small muted">Next transition: {formatDate(n.nextLeadershipDay)}</div>
            </div>
          </div>
          <div className="row" style={{ flexWrap: 'wrap', gap: 4, margin: '8px 0 4px' }}>
            <GovTag n={n} />
            {!n.member && <span className="tag c-bad">withdrawn from the UNE</span>}
            {wars.length > 0 && <span className="tag c-bad">at war</span>}
            {sanctioned && <span className="tag" style={{ borderColor: '#b98cff', color: '#b98cff' }}>sanctioned until {yearOf(n.sanctionedUntil ?? 0)}</span>}
            {(n.partnershipUntil ?? 0) > s.day && <span className="tag c-good">space partner until {yearOf(n.partnershipUntil ?? 0)}</span>}
          </div>
          <div className="small muted">{gov.blurb}{n.governmentSince !== undefined && n.governmentSince > 0 ? ` In power since ${yearOf(n.governmentSince)}.` : ''}</div>
          <div className="small" style={{ margin: '8px 0' }}>{n.description}</div>
          <div className="kv small">
            <span className="k">Population</span><span className="v">{fmtNum(n.population)}</span>
            <span className="k">GDP</span><span className="v">{fmtMoney(n.gdp)} <span style={{ color: n.gdpGrowth < 0 ? 'var(--c-bad)' : 'var(--c-dim)' }}>({fmtPct(n.gdpGrowth)})</span></span>
            <span className="k">UNE support (government)</span><span className="v">{fmtPct(n.uneSupport, 0)}</span>
            <span className="k">Public opinion of the UNE</span><span className="v">{fmtPct(n.publicOpinion, 0)}</span>
            <span className="k">Stability</span><span className="v" style={{ color: n.stability < 0.45 ? 'var(--c-bad)' : undefined }}>{fmtPct(n.stability, 0)}</span>
            <span className="k">Grievances</span><span className="v" style={{ color: n.grievances > 0.5 ? 'var(--c-bad)' : undefined }}>{n.grievances.toFixed(2)}</span>
            <span className="k">Unemployment</span><span className="v">{fmtPct(n.unemployment)}</span>
            <span className="k">Compliance with UNE law</span><span className="v">{fmtPct(n.compliance, 0)}</span>
            <span className="k">Military index</span><span className="v">{fmtNum(n.military)}</span>
            <span className="k">War exhaustion</span><span className="v">{fmtPct(n.warExhaustion ?? 0, 0)}</span>
            <span className="k">Launch capacity</span><span className="v">{fmtNum(n.launchCapacity)} t/yr</span>
            <span className="k">Space budget</span><span className="v">{fmtMoney(n.gdp * n.spaceBudgetShare)}/yr</span>
            <span className="k">Science output</span><span className="v">{fmtNum(n.science)} RP/yr</span>
            {(n.refugees ?? 0) > 1000 && <><span className="k">Refugees sheltered</span><span className="v">{fmtNum(n.refugees ?? 0)}</span></>}
          </div>
        </Panel>
        <Panel title={`Diplomacy with ${n.short}`} accent="politics" right={<span className="tiny muted">{Math.floor(s.une.politicalCapital)} PC available</span>}>
          <div className="acts">
            <Act cmd={{ type: 'diplo:summit', nationId: n.id }} />
            <Act cmd={{ type: 'diplo:aid', nationId: n.id }} />
            <Act cmd={{ type: 'diplo:partnership', nationId: n.id }} />
            <Act cmd={{ type: 'diplo:techTransfer', nationId: n.id }} />
            {!n.member && <Act cmd={{ type: 'diplo:invite', nationId: n.id }} />}
            {n.member && <Act cmd={{ type: 'diplo:pressure', nationId: n.id }} danger />}
            {sanctioned ? <Act cmd={{ type: 'diplo:liftSanctions', nationId: n.id }} /> : <Act cmd={{ type: 'diplo:sanction', nationId: n.id }} danger />}
          </div>
          {pactWith && (
            <>
              <div className="hr" />
              <div className="row small" style={{ gap: 6, marginBottom: 6 }}>
                <span className="muted">Defence pact with</span>
                <select value={pactWith} onChange={(e) => setPartner(e.target.value)}>
                  {others.map((x) => <option key={x.id} value={x.id}>{x.short} ({relationWord(n.relations[x.id] ?? 0)})</option>)}
                </select>
              </div>
              <div className="acts"><Act cmd={{ type: 'diplo:brokerPact', a: n.id, b: pactWith }} /></div>
            </>
          )}
        </Panel>
        <Panel title="Friends and enemies" accent="politics">
          {(wars.length > 0 || disputes.length > 0) && (
            <div style={{ marginBottom: 8 }}>
              {wars.map((w) => <div key={w.id} className="small bad">At war: {w.name} ({warRole(w, n.id)?.principal ? 'principal' : 'ally'})</div>)}
              {disputes.map((d) => {
                const o = s.nations[d.a === n.id ? d.b : d.a];
                return <div key={d.id} className="small warn">Dispute with {o?.short} over {issueLabel(d.issue)}</div>;
              })}
            </div>
          )}
          <div className="scroll rel-list">
          <table className="t">
            <tbody>
              {others.map((x) => {
                const v = n.relations[x.id] ?? 0;
                const war = s.security.wars.find((w) => {
                  const a = warRole(w, n.id), b = warRole(w, x.id);
                  return a && b && a.side !== b.side;
                });
                return (
                  <tr key={x.id} className="click" onClick={() => onSelect(x.id)}>
                    <td><i style={{ display: 'inline-block', width: 8, height: 8, background: x.color, marginRight: 6 }} />{x.short}</td>
                    <td style={{ width: 90 }}>
                      <div className="relbar"><i style={{ left: `${50 + Math.min(0, v) * 50}%`, width: `${Math.abs(v) * 50}%`, background: v >= 0 ? 'var(--c-politics)' : 'var(--c-bad)' }} /></div>
                    </td>
                    <td className="tiny" style={{ color: war ? 'var(--c-bad)' : v < -0.2 ? 'var(--c-warn)' : 'var(--c-dim)' }}>
                      {war ? 'at war' : hasPact(s, n.id, x.id) ? <span style={{ color: '#6ee7ff' }}>ally</span> : relationWord(v)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </Panel>
      </div>
      <div className="grid g2" style={{ marginTop: 12 }}>
        <Panel title="Government ideology & public mood" accent="politics">
          {AXES.map((a, i) => {
            const [pos, neg] = a.split(' ↔ ');
            const v = n.ideology[i] ?? 0;
            return (
              <div key={a} style={{ marginBottom: 6 }}>
                <div className="row tiny"><span className="muted">{neg}</span><span style={{ marginLeft: 'auto' }} className="muted">{pos}</span></div>
                <div className="bar" style={{ height: 8 }}>
                  <i style={{ left: `${50 + Math.min(0, v) * 50}%`, width: `${Math.abs(v) * 50}%`, background: v > 0 ? 'var(--c-politics)' : 'var(--c-industry)' }} />
                </div>
              </div>
            );
          })}
          <div className="hr" />
          <div className="tiny muted" style={{ marginBottom: 4 }}>FACTION SUPPORT AMONG CITIZENS</div>
          <StackBar parts={Object.keys(n.factionSupport).sort((a, b) => n.factionSupport[b] - n.factionSupport[a]).map((f) => ({ label: FACTION[f]?.name ?? f, value: n.factionSupport[f], color: s.factions[f]?.color ?? '#888' }))} />
          <div className="legend">
            {Object.keys(n.factionSupport).sort((a, b) => n.factionSupport[b] - n.factionSupport[a]).slice(0, 8).map((f) => (
              <span className="chip" key={f}><i style={{ background: s.factions[f]?.color }} />{FACTION[f]?.short} {fmtPct(n.factionSupport[f], 0)}</span>
            ))}
          </div>
        </Panel>
        <Panel title="Interests & presence" accent="politics">
          <div className="tiny muted" style={{ marginBottom: 4 }}>VIEW OF LAWS IN FORCE</div>
          {Object.keys(s.laws).length === 0 && <div className="small muted">No UNE laws enacted yet.</div>}
          {Object.keys(s.laws).map((id) => {
            const v = nationLawInterest(s, n.id, id);
            return (
              <div key={id} className="row small" style={{ justifyContent: 'space-between' }}>
                <span>{LAW[id]?.name}</span>
                <span style={{ color: v > 0.15 ? 'var(--c-good)' : v < -0.15 ? 'var(--c-bad)' : 'var(--c-dim)' }}>{v > 0.15 ? 'favours' : v < -0.15 ? 'opposes' : 'neutral'}</span>
              </div>
            );
          })}
          <div className="hr" />
          <div className="tiny muted" style={{ marginBottom: 4 }}>STAKES IN SETTLEMENTS</div>
          {sponsored.length === 0 && <div className="small muted">None.</div>}
          {sponsored.map((st) => (
            <div key={st.id} className="row small click" style={{ justifyContent: 'space-between', cursor: 'pointer' }} onClick={() => nav.go('colonies', st.id)}>
              <span>{st.name}</span>
              <span className="muted">{fmtPct(st.sponsors[n.id] / Object.values(st.sponsors).reduce((a, v) => a + v, 0), 0)}</span>
            </div>
          ))}
          <div className="hr" />
          <div className="kv small">
            <span className="k">Member states represented</span><span className="v">{n.states}</span>
            <span className="k">Debt / GDP</span><span className="v">{fmtPct(n.debtRatio, 0)}</span>
            <span className="k">Space funds available</span><span className="v">{fmtMoney(n.spaceFunds)}</span>
            <span className="k">Integration preference</span><span className="v">{n.integrationPref > 0.2 ? 'Deeper union' : n.integrationPref < -0.2 ? 'Looser union' : 'Neutral'}</span>
          </div>
        </Panel>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Wars and disputes
// ---------------------------------------------------------------------------
function Side({ s, ids, onSelect }: { s: GameState; ids: string[]; onSelect: (id: string) => void }) {
  return (
    <span>
      {ids.map((id, i) => (
        <span key={id} className="click" style={{ cursor: 'pointer', fontWeight: i === 0 ? 700 : 400, color: i === 0 ? '#fff' : 'var(--c-dim)' }} onClick={() => onSelect(id)}>
          {i > 0 && ', '}<i style={{ display: 'inline-block', width: 8, height: 8, background: s.nations[id]?.color, marginRight: 4 }} />{s.nations[id]?.short}
        </span>
      ))}
    </span>
  );
}

function WarCard({ s, w, onSelect }: { s: GameState; w: War; onSelect: (id: string) => void }) {
  const a = s.nations[w.a], b = s.nations[w.b];
  if (!a || !b) return null;
  const progress = w.progress ?? 0;
  const odds = warOdds(s, w);
  const stance = w.stance === 'backA' ? `Backing ${a.short}` : w.stance === 'backB' ? `Backing ${b.short}` : w.peacekeepers ? 'Peacekeeping' : w.stance === 'mediating' ? 'Mediating' : 'Neutral';
  return (
    <Panel title={w.name ?? `${a.short}–${b.short} war`} accent="security" right={<span className="tiny muted">since {formatDate(w.startDay)}</span>}>
      <div className="small" style={{ marginBottom: 6 }}>
        <Side s={s} ids={sideA(w)} onSelect={onSelect} /> <span className="muted">against</span> <Side s={s} ids={sideB(w)} onSelect={onSelect} />
        {w.cause && <span className="muted"> · began over {issueLabel(w.cause)}</span>}
        <span className="muted"> · {(w.aggressor === 'b' ? b : a).short} struck first</span>
      </div>
      <div className="row tiny" style={{ justifyContent: 'space-between' }}><span>{a.short} {progress > 0.1 ? 'advancing' : ''}</span><span className="muted">the front</span><span>{progress < -0.1 ? 'advancing' : ''} {b.short}</span></div>
      <div className="front"><i style={{ width: `${50 + progress * 50}%`, background: a.color }} /><b style={{ background: b.color }} /></div>
      <div className="grid g2" style={{ gap: 10, margin: '8px 0' }}>
        <div className="kv small">
          <span className="k">Intensity</span><span className="v">{fmtPct(w.intensity, 0)}</span>
          <span className="k">Dead</span><span className="v">{fmtNum(w.casualties ?? 0)}</span>
          <span className="k">Displaced</span><span className="v">{fmtNum(w.refugees ?? 0)}</span>
          <span className="k">Satellites destroyed</span><span className="v">{w.satellitesLost ?? 0}</span>
        </div>
        <div className="kv small">
          <span className="k">Balance of forces</span><span className="v">{Math.abs(odds) < 0.08 ? 'even' : `${(odds > 0 ? a : b).short} stronger`}</span>
          <span className="k">Exhaustion</span><span className="v">{a.short} {fmtPct(a.warExhaustion ?? 0, 0)} · {b.short} {fmtPct(b.warExhaustion ?? 0, 0)}</span>
          <span className="k">UNE position</span><span className="v">{stance}</span>
          <span className="k">Orbit</span><span className="v" style={{ color: w.sanctuary ? 'var(--c-good)' : 'var(--c-warn)' }}>{w.sanctuary ? 'sanctuary agreed' : 'a battlefield'}</span>
        </div>
      </div>
      <div className="row tiny" style={{ justifyContent: 'space-between' }}><span className="muted">Peace talks</span><span>{fmtPct(w.talks ?? 0, 0)}</span></div>
      <Bar value={w.talks ?? 0} color="var(--c-good)" title="An armistice is signed when talks reach 100%" />
      <div className="hr" />
      <div className="acts cols">
        <Act cmd={{ type: 'diplo:mediateWar', warId: w.id }} />
        {w.peacekeepers ? <Act cmd={{ type: 'diplo:peacekeepers', warId: w.id, deploy: false }} /> : <Act cmd={{ type: 'diplo:peacekeepers', warId: w.id, deploy: true }} />}
        <Act cmd={{ type: 'diplo:sanctuary', warId: w.id }} />
        <Act cmd={{ type: 'diplo:humanitarian', warId: w.id }} />
        {w.stance === 'backA' || w.stance === 'backB' ? (
          <Act cmd={{ type: 'diplo:stance', warId: w.id, stance: 'neutral' }} />
        ) : (
          <>
            <Act cmd={{ type: 'diplo:stance', warId: w.id, stance: 'backA' }} danger />
            <Act cmd={{ type: 'diplo:stance', warId: w.id, stance: 'backB' }} danger />
          </>
        )}
        {!isSanctioned(s, a) && <SanctionAct n={a} />}
        {!isSanctioned(s, b) && <SanctionAct n={b} />}
      </div>
      {w.peacekeepers && <div className="tiny muted" style={{ marginTop: 6 }}>The peacekeeping mission costs {fmtMoney(PEACEKEEPING_COST)} a year.</div>}
    </Panel>
  );
}

function SanctionAct({ n }: { n: Nation }) {
  const s = useGame()!;
  const info = diplomacyInfo(s, { type: 'diplo:sanction', nationId: n.id });
  return (
    <button className="act danger" disabled={!!info.disabled} onClick={async () => {
      const r = await run({ type: 'diplo:sanction', nationId: n.id });
      if (r.ok) toast(r.info ?? `Sanctions imposed on ${n.short}`, 'ok');
    }}>
      <span className="act-h"><span className="act-l">Sanction {n.short}</span><span className="act-c">{info.pc} PC</span></span>
      <span className="act-d">{info.disabled ? <span className="warn">{info.disabled}</span> : `Three years of federal sanctions weaken ${n.short}'s war effort and close its spaceports. It may leave the UNE.`}</span>
    </button>
  );
}

function DisputeCard({ s, d, onSelect }: { s: GameState; d: Dispute; onSelect: (id: string) => void }) {
  const a = s.nations[d.a], b = s.nations[d.b];
  if (!a || !b) return null;
  const crisis = d.heat >= 0.72;
  return (
    <Panel title={`${a.short} – ${b.short}: ${crisis ? 'crisis' : 'dispute'}`} accent={crisis ? 'security' : 'politics'} right={<span className="tiny muted">since {formatDate(d.startDay)}</span>}>
      <div className="small" style={{ marginBottom: 6 }}>
        <Side s={s} ids={[d.a]} onSelect={onSelect} /> <span className="muted">and</span> <Side s={s} ids={[d.b]} onSelect={onSelect} /> <span className="muted">are quarrelling over {issueLabel(d.issue)}.</span>
        {hasPact(s, d.a, d.b) ? '' : pactPartners(s, d.a).length + pactPartners(s, d.b).length > 0 ? <span className="muted"> A war would draw in their allies.</span> : ''}
      </div>
      <div className="row tiny" style={{ justifyContent: 'space-between' }}><span className="muted">settled</span><span style={{ color: crisis ? 'var(--c-bad)' : 'var(--c-warn)' }}>{crisis ? 'Armies are mobilising' : 'Tension'} {fmtPct(d.heat, 0)}</span><span className="muted">war</span></div>
      <div className="heat"><i style={{ width: `${d.heat * 100}%`, background: crisis ? 'var(--c-bad)' : 'var(--c-warn)' }} /><em style={{ left: '72%' }} /></div>
      <div className="hr" />
      <div className="acts cols">
        <Act cmd={{ type: 'diplo:mediateDispute', disputeId: d.id }} />
        <Act cmd={{ type: 'diplo:arbitrate', disputeId: d.id, favor: 'a' }} />
        <Act cmd={{ type: 'diplo:arbitrate', disputeId: d.id, favor: 'b' }} />
      </div>
    </Panel>
  );
}

function ConflictsTab({ s, onSelect }: { s: GameState; onSelect: (id: string) => void }) {
  const wars = s.security.wars;
  const disputes = [...(s.security.disputes ?? [])].sort((a, b) => b.heat - a.heat);
  if (!wars.length && !disputes.length) {
    return (
      <Panel title="Wars and crises" accent="security">
        <div className="small muted">The world is at peace. Disputes begin between states whose relations have soured; a dispute left alone can become a crisis and then a war. Keeping relations warm, brokering pacts and passing arms control all lower the odds.</div>
      </Panel>
    );
  }
  return (
    <div className="grid g2">
      {wars.map((w) => <WarCard key={w.id} s={s} w={w} onSelect={onSelect} />)}
      {disputes.map((d) => <DisputeCard key={d.id} s={s} d={d} onSelect={onSelect} />)}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------
function DelegationsTab({ s, selected, onSelect }: { s: GameState; selected: string; onSelect: (id: string) => void }) {
  const list = Object.values(s.nations).sort((a, b) => b.gdp - a.gdp);
  return (
    <Panel title="Delegations" accent="politics">
      <div className="scroll">
        <table className="t">
          <thead>
            <tr><th>State / bloc</th><th>Government</th><th className="n">Population</th><th className="n">GDP</th><th className="n">Growth</th><th>UNE support</th><th>Public opinion</th><th className="n">Stability</th><th className="n">Space budget</th><th className="n">Unemployment</th><th>Status</th></tr>
          </thead>
          <tbody>
            {list.map((x) => (
              <tr key={x.id} className={`click ${x.id === selected ? 'sel' : ''}`} onClick={() => onSelect(x.id)} style={{ opacity: x.member ? 1 : 0.6 }}>
                <td><i style={{ display: 'inline-block', width: 9, height: 9, background: x.color, marginRight: 6 }} />{x.name}</td>
                <td style={{ color: GOV_COLOR[governmentOf(x)] }}>{GOVERNMENT[governmentOf(x)].name}</td>
                <td className="n">{fmtNum(x.population)}</td>
                <td className="n">{fmtMoney(x.gdp)}</td>
                <td className="n" style={{ color: x.gdpGrowth < 0 ? 'var(--c-bad)' : undefined }}>{fmtPct(x.gdpGrowth)}</td>
                <td style={{ width: 90 }}><Bar value={x.uneSupport} color={x.uneSupport < 0.35 ? 'var(--c-bad)' : undefined} /></td>
                <td style={{ width: 90 }}><Bar value={x.publicOpinion} color="var(--c-population)" /></td>
                <td className="n" style={{ color: x.stability < 0.45 ? 'var(--c-bad)' : undefined }}>{fmtPct(x.stability, 0)}</td>
                <td className="n">{fmtMoney(x.gdp * x.spaceBudgetShare)}/yr</td>
                <td className="n">{fmtPct(x.unemployment)}</td>
                <td>
                  {!x.member && <span className="tag c-bad">withdrawn</span>}
                  {warsOf(s, x.id).length > 0 && <span className="tag c-bad">at war</span>}
                  {isSanctioned(s, x) && <span className="tag" style={{ borderColor: '#b98cff', color: '#b98cff' }}>sanctioned</span>}
                  {(s.security.disputes ?? []).some((d) => d.a === x.id || d.b === x.id) && <span className="tag c-warn">dispute</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function HistoryTab({ s, onSelect }: { s: GameState; onSelect: (id: string) => void }) {
  const pacts = s.security.pacts ?? [];
  const log = useMemo(() => [...(s.security.warLog ?? [])].reverse(), [s.security.warLog]);
  return (
    <div className="grid g2">
      <Panel title="Defence pacts" accent="politics">
        {pacts.length === 0 && <div className="small muted">No state has bound itself to defend another.</div>}
        <div className="scroll rel-list">
        <table className="t">
          <tbody>
            {pacts.map((p) => (
              <tr key={p.a + p.b}>
                <td><span className="click" style={{ cursor: 'pointer' }} onClick={() => onSelect(p.a)}>{s.nations[p.a]?.short}</span> <span className="muted">and</span> <span className="click" style={{ cursor: 'pointer' }} onClick={() => onSelect(p.b)}>{s.nations[p.b]?.short}</span></td>
                <td className="tiny muted">{p.since > 0 ? `since ${yearOf(p.since)}` : 'long-standing'}{p.brokered ? ' · brokered by the UNE' : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        <div className="tiny muted" style={{ marginTop: 6 }}>Allies join each other's wars. Pacts form between states on good terms and lapse when relations sour.</div>
      </Panel>
      <Panel title="Past wars" accent="security">
        {log.length === 0 && <div className="small muted">No war has been fought since the Compact was signed.</div>}
        <table className="t">
          <tbody>
            {log.map((r, i) => (
              <tr key={r.name + i}>
                <td>{r.name}</td>
                <td className="tiny muted">{yearOf(r.startDay)}–{yearOf(r.endDay)}</td>
                <td className="tiny">{r.outcome}</td>
                <td className="n tiny">{fmtNum(r.casualties)} dead</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </div>
  );
}
