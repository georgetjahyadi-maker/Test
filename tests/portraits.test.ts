import { describe, it, expect } from 'vitest';
import { NAME_POOLS } from '../src/sim/content/misc';
import { FEMININE_GIVEN, MASCULINE_GIVEN, cultureFromName, portraitAgeBucket, portraitTraits, presentsFeminine } from '../src/render/portraits';

// The painter needs a canvas, but who a character is drawn as is plain data.
describe('portrait traits', () => {
  it('presentation follows the given name where the name is clear', () => {
    for (const name of FEMININE_GIVEN) expect(MASCULINE_GIVEN.has(name), name).toBe(false);
    for (const [culture, pool] of Object.entries(NAME_POOLS)) {
      for (const given of pool.given) {
        const id = `${culture}-${given}`;
        const fem = presentsFeminine(id, `${given} ${pool.family[0]}`);
        if (FEMININE_GIVEN.has(given)) expect(fem, given).toBe(true);
        else if (MASCULINE_GIVEN.has(given)) expect(fem, given).toBe(false);
        expect(portraitTraits({ id, name: `${given} ${pool.family[0]}`, culture }).fem).toBe(fem);
      }
    }
  });

  it('names outside both sets split by id, and stay put', () => {
    let fem = 0;
    for (let i = 0; i < 400; i++) {
      const f = presentsFeminine(`ch${i}`, 'Zzyx Quorn');
      expect(presentsFeminine(`ch${i}`, 'Zzyx Quorn')).toBe(f);
      if (f) fem++;
    }
    expect(fem).toBeGreaterThan(140);
    expect(fem).toBeLessThan(260);
  });

  it('recovers the name pool of generated names', () => {
    for (const [culture, pool] of Object.entries(NAME_POOLS)) {
      const hits = pool.given.filter((g) => cultureFromName(`${g} ${pool.family[0]}`) === culture);
      expect(hits.length, culture).toBeGreaterThan(pool.given.length * 0.7);
    }
    expect(cultureFromName('Zzyx Quorn')).toBeUndefined();
  });

  it('is deterministic and tolerates unknown cultures and roles', () => {
    const spec = { id: 'ch42', name: 'Quill Zed', age: 51, culture: 'martian', role: 'archivist' };
    expect(portraitTraits(spec)).toEqual(portraitTraits({ ...spec }));
    expect(portraitTraits({ id: 'ch42' }).skin.every((v) => Number.isFinite(v))).toBe(true);
  });

  it('keeps the same person while they age', () => {
    for (let i = 0; i < 60; i++) {
      const culture = Object.keys(NAME_POOLS)[i % Object.keys(NAME_POOLS).length];
      const pool = NAME_POOLS[culture];
      const base = { id: `ch${i}`, name: `${pool.given[i % pool.given.length]} ${pool.family[i % pool.family.length]}`, culture, role: 'leader' };
      let prev = portraitTraits({ ...base, age: 30 });
      for (let age = 34; age <= 100; age += 4) {
        const t = portraitTraits({ ...base, age });
        expect(t.fem).toBe(prev.fem);
        expect(t.tone).toBe(prev.tone);
        expect(t.eye).toEqual(prev.eye);
        expect(t.hairBase).toEqual(prev.hairBase);
        expect(t.grey).toBeGreaterThanOrEqual(prev.grey);
        expect(t.recede).toBeGreaterThanOrEqual(prev.recede);
        expect(t.af).toBeGreaterThanOrEqual(prev.af);
        prev = t;
      }
    }
  });

  it('buckets ages so portraits change only every few years', () => {
    expect(portraitAgeBucket(47.2)).toBe(portraitAgeBucket(48.9));
    expect(portraitAgeBucket(44)).not.toBe(portraitAgeBucket(52));
    expect(portraitAgeBucket(NaN)).toBe(48);
    expect(portraitAgeBucket(400)).toBe(108);
  });
});
