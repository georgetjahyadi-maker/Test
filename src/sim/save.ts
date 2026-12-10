// Serialization and versioned migration of saved campaigns.
import type { GameState } from './types';
import { SAVE_VERSION } from './systems/init';
import { invalidateModifiers } from './systems/modifiers';
import { resetLogisticsRuntime } from './systems/logistics';
import { ensureGeo } from './systems/geopolitics';
import { seatCarvedStates } from './systems/enlargement';
import { registerCustomSites } from './content/sites';

export function serialize(s: GameState): string {
  return JSON.stringify(s);
}

type Migration = (raw: any) => any;

// Migration chain: MIGRATIONS[v] upgrades a save from version v to v+1.
const MIGRATIONS: Record<number, Migration> = {
  // 1 → 2: governments, disputes, alliances and richer wars; sites surveyed by the player
  1: (raw) => {
    raw.customSites ??= [];
    if (raw.security && raw.nations && raw.une?.delegation) ensureGeo(raw as GameState);
    return raw;
  },
  // 2 → 3: thirteen states leave their regional blocs and sit as delegations of their own
  2: (raw) => {
    if (raw.security && raw.nations && raw.une?.delegation && raw.factions && raw.characters) seatCarvedStates(raw as GameState);
    return raw;
  },
};

export function deserialize(json: string): GameState {
  let raw = JSON.parse(json);
  if (!raw || typeof raw !== 'object' || typeof raw.day !== 'number') throw new Error('Not a HELIOS save file.');
  let v = raw.version ?? 0;
  while (v < SAVE_VERSION) {
    const m = MIGRATIONS[v];
    if (!m) throw new Error(`Cannot migrate save from version ${v}.`);
    raw = m(raw);
    v++;
    raw.version = v;
  }
  if (v > SAVE_VERSION) throw new Error(`Save is from a newer version (${v}).`);
  invalidateModifiers();
  resetLogisticsRuntime();
  registerCustomSites(raw.customSites);
  return raw as GameState;
}

export function registerMigration(from: number, fn: Migration): void {
  MIGRATIONS[from] = fn;
}
