// Planetary terrain: what the ground is like at any latitude and longitude of a
// world. One model serves two purposes. The renderer paints the 2.5D globes
// from it, and the simulation reads it when a colony is founded at a point the
// player picked, so what you see on the globe is what the site contains.
import type { DepositDef, SiteDef } from '../types';
import { fbm3, noise3, hashStr } from '../core/noise';
import { SITES, regHighland, regMare, lunarIce, he3, marsAtmo, marsRegolith, marsIce, icyMoon } from './sites';
import { isLand, nationAt } from './worldmap';

export interface Biome {
  id: string;
  name: string;
  /** Colours from sunlit to shadowed ground. */
  ramp: [string, string, string];
  blurb: string;
  deposits: () => DepositDef[];
  features?: string[];
  /** Multiplier on the body's usual sunlight at a site of this kind. */
  light?: number;
  /** Multiplier on the body's usual radiation dose. */
  radiation?: number;
}

export interface TerrainSample {
  biome: string;
  /** 0 = lightest colour of the biome ramp, 1 = darkest. */
  shade: number;
}

/** A named surface feature: centre, radii in degrees of arc, and the terrain it marks. */
export interface Feature {
  name: string;
  lat: number;
  lon: number;
  rx: number;
  ry?: number;
  biome?: string;
  /** Added to the shade inside the feature (negative brightens). */
  tone?: number;
  /** Shown as a label on the globe. */
  label?: boolean;
}

const D2R = Math.PI / 180;

function unit(lat: number, lon: number): [number, number, number] {
  const la = lat * D2R, lo = lon * D2R;
  return [Math.cos(la) * Math.cos(lo), Math.sin(la), Math.cos(la) * Math.sin(lo)];
}

function wrapLon(d: number): number {
  return ((((d + 180) % 360) + 360) % 360) - 180;
}

/** Normalised distance into a feature: below 1 is inside. */
function inside(f: Feature, lat: number, lon: number): number {
  const dx = (wrapLon(lon - f.lon) * Math.cos(((lat + f.lat) / 2) * D2R)) / f.rx;
  const dy = (lat - f.lat) / (f.ry ?? f.rx);
  return Math.sqrt(dx * dx + dy * dy);
}

/** Great-circle separation of two points in degrees of arc. */
export function arcBetween(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const s = Math.sin(lat1 * D2R) * Math.sin(lat2 * D2R) + Math.cos(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.cos((lon1 - lon2) * D2R);
  return Math.acos(Math.max(-1, Math.min(1, s))) / D2R;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Impact craters at two scales: dark floors and bright rims. */
function craters(p: [number, number, number], seed: number, amount = 1): number {
  let d = 0;
  const a = noise3(p[0] * 7, p[1] * 7, p[2] * 7, seed + 5);
  if (a > 0.78) d += 0.22;
  else if (a > 0.73) d -= 0.12;
  const b = noise3(p[0] * 17, p[1] * 17, p[2] * 17, seed + 9);
  if (b > 0.8) d += 0.14;
  else if (b > 0.76) d -= 0.08;
  return d * amount;
}

// ---------------------------------------------------------------------------
// Deposits used by terrain that the predefined sites do not already provide
// ---------------------------------------------------------------------------
const kreep = (): DepositDef => ({ type: 'kreep', name: 'KREEP basalts', reserve: 4e9, grade: 1, difficulty: 1.5, yields: { thorium: 1.5e-5, uranium: 4e-6, rareEarths: 5e-4, phosphorus: 0.004, potassium: 0.003 } });
const basinFloor = (): DepositDef => ({ type: 'regolith', name: 'Basin-floor norite', reserve: 8e11, grade: 1.1, difficulty: 1.1, yields: { oxygen: 0.2, silicon: 0.1, iron: 0.09, aluminium: 0.05, titanium: 0.012 } });
const sulfates = (): DepositDef => ({ type: 'minerals', name: 'Layered sulfates and clays', reserve: 4e9, grade: 1, difficulty: 1.3, yields: { sulfur: 0.04, phosphorus: 0.002, lithium: 2e-5, water: 0.05 } });
const hematite = (): DepositDef => ({ type: 'minerals', name: 'Hematite-rich plains', reserve: 6e9, grade: 1.2, difficulty: 1.1, yields: { iron: 0.3, oxygen: 0.12 } });
const basalt = (): DepositDef => ({ type: 'minerals', name: 'Volcanic basalt flows', reserve: 5e9, grade: 1, difficulty: 1.2, yields: { iron: 0.1, titanium: 0.02, nickel: 0.001, copper: 6e-5 } });
const mercuryCrust = (grade = 1): DepositDef => ({ type: 'crust', name: 'Sulfur-rich silicate crust', reserve: 5e17, grade, difficulty: 1.2, yields: { oxygen: 0.4, silicon: 0.25, aluminium: 0.06, iron: 0.045, sulfur: 0.03, titanium: 0.003 } });
const venusAir = (): DepositDef => ({ type: 'atmosphere', name: 'CO₂–N₂ atmosphere', reserve: 4.8e17, grade: 1, difficulty: 1, yields: { oxygen: 0.7, carbon: 0.26, nitrogen: 0.035, sulfur: 0.001 } });
const clays = (): DepositDef => ({ type: 'carbonaceous', name: 'Ammoniated clays', reserve: 5e15, grade: 1.1, difficulty: 1.1, yields: { water: 0.1, carbon: 0.1, nitrogen: 0.01, phosphorus: 0.001, iron: 0.08 } });
const salts = (): DepositDef => ({ type: 'minerals', name: 'Carbonate and chloride salts', reserve: 2e10, grade: 1.2, difficulty: 1.1, yields: { carbon: 0.08, lithium: 4e-5, phosphorus: 0.002, water: 0.2 } });
const eucrite = (): DepositDef => ({ type: 'regolith', name: 'Eucrite basalt', reserve: 5e14, grade: 1.1, difficulty: 1, yields: { oxygen: 0.4, silicon: 0.22, iron: 0.12, aluminium: 0.06, titanium: 0.005 } });
const diogenite = (): DepositDef => ({ type: 'minerals', name: 'Exposed mantle olivine', reserve: 2e13, grade: 1.1, difficulty: 1.3, yields: { iron: 0.14, nickel: 0.004, silicon: 0.18, oxygen: 0.4 } });
const darkLag = (): DepositDef => ({ type: 'carbonaceous', name: 'Dark silicate lag', reserve: 5e14, grade: 0.8, difficulty: 1.2, yields: { carbon: 0.03, iron: 0.08, silicon: 0.1, nitrogen: 0.002 } });
const chaosSalts = (): DepositDef => ({ type: 'minerals', name: 'Chaos-terrain salts', reserve: 5e10, grade: 1, difficulty: 1.4, yields: { sulfur: 0.05, lithium: 2e-5, phosphorus: 0.001 } });
const ioSulfur = (grade = 1): DepositDef => ({ type: 'sulfur', name: 'Volcanic sulfur and silicates', reserve: 5e15, grade, difficulty: 1.3, yields: { sulfur: 0.35, silicon: 0.1, oxygen: 0.15, iron: 0.05 } });
const titanAir = (): DepositDef => ({ type: 'atmosphere', name: 'Nitrogen–methane atmosphere', reserve: 9e18, grade: 1, difficulty: 1, yields: { nitrogen: 0.95, carbon: 0.037, hydrogen: 0.012 } });
const titanSea = (): DepositDef => ({ type: 'hydrocarbon', name: 'Liquid methane-ethane seas', reserve: 5e13, grade: 1, difficulty: 1, yields: { carbon: 0.78, hydrogen: 0.22 } });
const tholins = (): DepositDef => ({ type: 'carbonaceous', name: 'Organic dune sands', reserve: 1e14, grade: 1, difficulty: 1.1, yields: { carbon: 0.5, nitrogen: 0.05, hydrogen: 0.05 } });
const nitrogenIce = (water: number): DepositDef => ({ type: 'ice', name: 'Nitrogen and water ice', reserve: 5e16, grade: 1, difficulty: 1.1, yields: { nitrogen: 0.9 - water, water, carbon: 0.02 } });
const plume = (): DepositDef => ({ type: 'ice', name: 'Plume organics', reserve: 5e11, grade: 1, difficulty: 1.2, yields: { water: 0.9, carbon: 0.01, nitrogen: 0.01, phosphorus: 0.001 } });

// ---------------------------------------------------------------------------
// Biomes
// ---------------------------------------------------------------------------
const B = (id: string, name: string, ramp: [string, string, string], blurb: string, deposits: () => DepositDef[], extra: Partial<Biome> = {}): Biome => ({ id, name, ramp, blurb, deposits, ...extra });

const BIOMES: Record<string, Biome[]> = {
  moon: [
    B('highland', 'Highland regolith', ['#e4e3df', '#bbbab5', '#8c8b87'], 'Bright, ancient anorthosite crust. Aluminium and oxygen everywhere, but two-week nights.', () => [regHighland()]),
    B('mare', 'Mare basalt plains', ['#909194', '#6c6d71', '#4c4d52'], 'Dark basalt seas rich in iron, titanium and implanted helium-3.', () => [regMare(1e12, 1), he3(6e10)]),
    B('kreep', 'KREEP terrane', ['#a09a8c', '#7b7568', '#585348'], 'Basalts unusually rich in thorium, uranium, rare earths and phosphorus.', () => [regMare(8e11, 1), kreep()]),
    B('basin', 'Deep impact basin', ['#aaa69d', '#86827a', '#615e58'], 'The floor of the largest impact basin on the Moon, where iron-rich lower crust is exposed.', () => [basinFloor(), he3(3e10, 0.8)]),
    B('polar', 'Polar cold traps', ['#dfe4ec', '#abb3be', '#6b7480'], 'Permanently shadowed craters holding water ice beside rims in near-constant sunlight.', () => [lunarIce(3e8, 1), regHighland(5e11)], { features: ['polarIce'], light: 1.6 }),
    B('ray', 'Fresh crater rays', ['#f4f3ef', '#d0cfca', '#a09f9a'], 'Bright ejecta from a young crater: fresh, glassy highland material.', () => [regHighland(8e11, 1.05)]),
  ],
  mars: [
    B('dust', 'Bright dust plains', ['#e6a570', '#ca8450', '#9f6238'], 'Rolling plains under a blanket of fine oxidised dust.', () => [marsAtmo(), marsRegolith(0.9)]),
    B('highland', 'Cratered highlands', ['#cc7f4a', '#a65f33', '#774020'], 'Old, heavily cratered southern terrain.', () => [marsAtmo(), marsRegolith()]),
    B('north', 'Northern lowlands', ['#c58a5e', '#a46a43', '#784b2e'], 'Smooth plains with thick sheets of water ice a few metres down.', () => [marsIce(6e10, 1), marsAtmo(), marsRegolith()], { features: ['groundIce'] }),
    B('volcanic', 'Volcanic province', ['#dc955e', '#b66d3c', '#864a25'], 'Shield volcanoes and lava plains laced with lava tubes that shelter from radiation.', () => [marsAtmo(0.6), marsRegolith(1.2), basalt()], { features: ['lavaTubes'], radiation: 0.85 }),
    B('canyon', 'Canyon floor', ['#a85d36', '#804225', '#562a17'], 'Kilometres below the plateau: thicker air, layered sulfates and walls that block cosmic rays.', () => [marsAtmo(1.1), marsRegolith(1.1), sulfates()], { features: ['sheltered'], radiation: 0.8 }),
    B('basin', 'Deep basin floor', ['#e2a373', '#c28152', '#95603a'], 'The lowest ground on Mars. Air pressure is double the average and the sky filters more radiation.', () => [marsIce(2e10, 0.8), marsAtmo(1.15), marsRegolith()], { features: ['thickAir'], radiation: 0.65 }),
    B('dark', 'Dark basalt sands', ['#8c5438', '#6c3c27', '#492618'], 'Wind-swept basaltic sand, richer in iron and titanium than the dusty plains.', () => [marsAtmo(), marsRegolith(1.15), basalt()]),
    B('hematite', 'Hematite plains', ['#9c6c4c', '#7b4d35', '#543222'], 'Flat plains strewn with iron-oxide spherules left by ancient groundwater.', () => [marsAtmo(), marsRegolith(1.2), hematite()]),
    B('icecap', 'Polar ice cap', ['#f7f7f3', '#dddcd6', '#b8b7af'], 'Kilometres of layered water ice under seasonal carbon-dioxide frost. Winter is months of darkness.', () => [marsIce(5e11, 1.3), marsAtmo(0.9)], { features: ['groundIce', 'polarNight'], light: 0.6 }),
  ],
  mercury: [
    B('cratered', 'Cratered plains', ['#d6cec2', '#a29a90', '#6d6760'], 'Sun-baked, heavily cratered crust rich in sulfur and metals.', () => [mercuryCrust()]),
    B('smooth', 'Smooth volcanic plains', ['#e0d6c4', '#b3a894', '#7f7566'], 'Broad lava plains, easier to build and mine on than the cratered terrain.', () => [mercuryCrust(1.1)]),
    B('polar', 'Polar cold traps', ['#dfe3ea', '#a9afb9', '#6a707a'], 'Crater floors that never see the Sun, holding water ice a few kilometres from blazing sunlight.', () => [icyMoon(2e10, 0.3, 1), mercuryCrust()], { features: ['polarIce'], light: 0.9 }),
  ],
  venus: [
    B('equatorial', 'Equatorial cloud deck', ['#fff3c9', '#ecca82', '#c99a52'], 'The temperate layer 52 km up, with Earth-like pressure and the strongest sunlight.', () => [venusAir()]),
    B('midlat', 'Mid-latitude cloud bands', ['#f8e6b4', '#dcb56f', '#b28443'], 'Fast zonal winds carry a floating city around the planet in four days.', () => [venusAir()], { light: 0.85 }),
    B('vortex', 'Polar vortex', ['#e9d6a2', '#c4a060', '#94713a'], 'A permanent double-eyed storm. Colder, dimmer and far more turbulent.', () => [venusAir()], { light: 0.5, features: ['turbulent'] }),
  ],
  ceres: [
    B('regolith', 'Icy regolith', ['#cdc7be', '#98928a', '#68635d'], 'Dark clay-rich soil over a mantle of water ice.', () => [icyMoon(5e15, 0.22, 1), clays()]),
    B('salts', 'Bright salt deposits', ['#f6f4ee', '#d2cfc6', '#a3a097'], 'Carbonate and chloride salts erupted from a deep brine reservoir.', () => [salts(), icyMoon(5e15, 0.25, 1)]),
    B('polar', 'Polar cold traps', ['#dfe2e8', '#aab0b8', '#70767e'], 'Shadowed craters with exposed surface ice.', () => [icyMoon(8e15, 0.4, 1.1), clays()], { light: 0.7 }),
  ],
  vesta: [
    B('eucrite', 'Basaltic crust', ['#d8d1c4', '#aaa192', '#7b7365'], 'A crust of ancient basalt, dry and metal-bearing.', () => [eucrite()]),
    B('basin', 'Rheasilvia basin', ['#c9c0ae', '#998f7c', '#6b6353'], 'A giant impact scar that dug into the mantle and exposed olivine and nickel-iron.', () => [eucrite(), diogenite()]),
  ],
  callisto: [
    B('dark', 'Dark cratered ice', ['#b6aea2', '#847c70', '#595249'], 'The most heavily cratered surface known: water ice under a dark silicate lag, outside Jupiter\'s worst radiation.', () => [icyMoon(5e16, 0.45), darkLag()]),
    B('bright', 'Bright impact rings', ['#e6e1d8', '#bbb5aa', '#8a8479'], 'Clean ice thrown up by a multi-ring impact basin.', () => [icyMoon(8e16, 0.7)]),
  ],
  ganymede: [
    B('grooved', 'Bright grooved terrain', ['#dcd7cf', '#ada59a', '#7c7468'], 'Younger ice, faulted into parallel ridges.', () => [icyMoon(5e16, 0.6)]),
    B('regio', 'Dark regio', ['#a59c8e', '#786f62', '#50493f'], 'Ancient dark crust with more rock and organics mixed into the ice.', () => [icyMoon(5e16, 0.4), darkLag()]),
  ],
  europa: [
    B('plains', 'Ridged ice plains', ['#f5f0e7', '#dbcdb7', '#b59c7b'], 'A young ice shell criss-crossed by ridges, above a global ocean.', () => [icyMoon(1e18, 0.95)]),
    B('chaos', 'Chaos terrain', ['#e2c9a6', '#b99670', '#855f44'], 'Broken ice rafts where the ocean has reached the surface, leaving salts behind.', () => [icyMoon(1e18, 0.9), chaosSalts()]),
  ],
  io: [
    B('sulfur', 'Sulfur plains', ['#fff6a2', '#e9d34c', '#c9902c'], 'Frozen sulfur and sulfur-dioxide frost in yellows and whites.', () => [ioSulfur()]),
    B('patera', 'Volcanic paterae', ['#d98a2c', '#8a4a1c', '#2e2018'], 'Lava lakes and active vents: the most volcanically active ground in the Solar System.', () => [ioSulfur(1.3)], { features: ['volcanic'] }),
  ],
  titan: [
    B('plains', 'Organic plains', ['#f1c67a', '#d89946', '#a66a2b'], 'Undifferentiated plains of organic sediment under a thick orange haze.', () => [titanAir(), tholins()]),
    B('dunes', 'Equatorial dune seas', ['#c98e3f', '#9c6826', '#6a4317'], 'Hundred-metre dunes of organic sand that circle the equator.', () => [titanAir(), tholins()]),
    B('sea', 'Hydrocarbon seas', ['#7a5a2c', '#4f3a1e', '#2a2014'], 'Lakes and seas of liquid methane and ethane: fuel and feedstock lying open on the surface.', () => [titanAir(), titanSea()], { features: ['hydrocarbonSea'] }),
    B('highland', 'Icy highlands', ['#f6d595', '#e0ad5c', '#b17d38'], 'Bright uplands of water-ice bedrock washed clean by methane rain.', () => [titanAir(), icyMoon(5e16, 0.8)]),
  ],
  enceladus: [
    B('ice', 'Fresh ice plains', ['#ffffff', '#e3edf4', '#b8cbd7'], 'The whitest surface in the Solar System, resurfaced by its own snowfall.', () => [icyMoon(2e16, 0.95)]),
    B('plume', 'Tiger-stripe plume field', ['#e9f6ff', '#b9d6ea', '#7fa3bd'], 'Warm fractures venting ocean water, salts and organics into space.', () => [icyMoon(5e16, 0.95), plume()], { features: ['plumes'] }),
  ],
  triton: [
    B('cantaloupe', 'Cantaloupe terrain', ['#f2e2da', '#d0b8ad', '#a08a80'], 'Dimpled ice unlike anything else known, on a captured Kuiper-belt world.', () => [nitrogenIce(0.4)]),
    B('cap', 'Southern nitrogen cap', ['#fff1ec', '#f0cfc6', '#c9a59b'], 'Pink nitrogen frost streaked by geyser plumes.', () => [nitrogenIce(0.2)], { features: ['geysers'] }),
  ],
  pluto: [
    B('highland', 'Water-ice highlands', ['#f0dcc6', '#cfae8e', '#9c7a5c'], 'Mountains of water ice as hard as rock at 40 K.', () => [nitrogenIce(0.6)]),
    B('glacier', 'Nitrogen glacier', ['#fff8ec', '#f2e2c8', '#cdb89a'], 'A basin of slowly convecting nitrogen ice a thousand kilometres across.', () => [nitrogenIce(0.15)]),
    B('tholin', 'Dark tholin belt', ['#8a4f38', '#623425', '#3e2018'], 'An equatorial band stained dark red by organic tholins.', () => [nitrogenIce(0.5), tholins()]),
  ],
  // Worlds drawn on the globe but with no surface to found a colony on
  earth: [
    B('ocean', 'Ocean', ['#3f86d8', '#2a66b8', '#1d4a94'], '', () => []),
    B('forest', 'Temperate lands', ['#5fae62', '#3f8a4a', '#2c6638'], '', () => []),
    B('tropics', 'Tropical forest', ['#3f9a4c', '#2a7a3a', '#1c5a2c'], '', () => []),
    B('desert', 'Desert', ['#e8d39a', '#c9ad70', '#a08650'], '', () => []),
    B('boreal', 'Boreal forest and tundra', ['#7f9a6a', '#5f7a50', '#465c3c'], '', () => []),
    B('ice', 'Ice sheet', ['#ffffff', '#e6f0f8', '#c4d6e6'], '', () => []),
  ],
  jupiter: [B('bands', 'Cloud bands', ['#f6e7cf', '#d0a274', '#8c5a3a'], '', () => []), B('storm', 'Storm', ['#e8a07a', '#c96a44', '#9a4326'], '', () => [])],
  saturn: [B('bands', 'Cloud bands', ['#fbf1d6', '#dcc086', '#a58a50'], '', () => [])],
  uranus: [B('bands', 'Methane haze', ['#e6fbff', '#a9e6f0', '#62b4c8'], '', () => [])],
  neptune: [B('bands', 'Methane clouds', ['#b9d2ff', '#5f8ef0', '#2c4eb4'], '', () => []), B('storm', 'Dark storm', ['#3c5fd0', '#27429c', '#182c6e'], '', () => [])],
  sun: [B('photosphere', 'Photosphere', ['#fff6c8', '#ffd24a', '#ff9a1f'], '', () => [])],
  rock: [B('rock', 'Cratered rock', ['#b8aea2', '#857b70', '#554e46'], '', () => [])],
  metal: [B('rock', 'Metallic surface', ['#dcd7cc', '#aaa59b', '#74706a'], '', () => [])],
};

const BIOME_INDEX: Record<string, Record<string, Biome>> = {};
for (const body in BIOMES) BIOME_INDEX[body] = Object.fromEntries(BIOMES[body].map((b) => [b.id, b]));

const SMALL_METAL = new Set(['amun', 'psyche']);

function biomeSet(body: string): string {
  if (BIOMES[body]) return body;
  return SMALL_METAL.has(body) ? 'metal' : 'rock';
}

export function biomeOf(body: string, id: string): Biome {
  const set = biomeSet(body);
  return BIOME_INDEX[set][id] ?? BIOMES[set][0];
}

export function biomesOf(body: string): Biome[] {
  return BIOMES[biomeSet(body)];
}

// ---------------------------------------------------------------------------
// Named features (longitude east-positive)
// ---------------------------------------------------------------------------
export const FEATURES: Record<string, Feature[]> = {
  moon: [
    { name: 'Oceanus Procellarum', lat: 18, lon: -57, rx: 21, ry: 29, biome: 'mare', label: true },
    { name: 'Mare Imbrium', lat: 33, lon: -16, rx: 16, biome: 'mare', label: true },
    { name: 'Mare Serenitatis', lat: 28, lon: 17.5, rx: 10, biome: 'mare', label: true },
    { name: 'Mare Tranquillitatis', lat: 8.5, lon: 31, rx: 11, biome: 'mare', label: true },
    { name: 'Mare Crisium', lat: 17, lon: 59, rx: 7.5, biome: 'mare', label: true },
    { name: 'Mare Fecunditatis', lat: -8, lon: 51, rx: 8, ry: 12, biome: 'mare' },
    { name: 'Mare Nectaris', lat: -15, lon: 35, rx: 5.5, biome: 'mare' },
    { name: 'Mare Nubium', lat: -21, lon: -17, rx: 10, biome: 'mare', label: true },
    { name: 'Mare Humorum', lat: -24, lon: -39, rx: 6.5, biome: 'mare' },
    { name: 'Mare Frigoris', lat: 56, lon: 0, rx: 28, ry: 4.5, biome: 'mare' },
    { name: 'Mare Vaporum', lat: 13, lon: 4, rx: 4, biome: 'mare' },
    { name: 'Mare Cognitum', lat: -10, lon: -23, rx: 6, biome: 'mare' },
    { name: 'Mare Orientale', lat: -19.5, lon: -93, rx: 5, biome: 'mare', label: true },
    { name: 'Mare Moscoviense', lat: 27, lon: 147, rx: 5, biome: 'mare', label: true },
    { name: 'Mare Ingenii', lat: -34, lon: 163, rx: 5, biome: 'mare' },
    { name: 'Mare Smythii', lat: 1, lon: 87, rx: 6, biome: 'mare' },
    { name: 'Mare Australe', lat: -39, lon: 93, rx: 9, biome: 'mare' },
    { name: 'Fra Mauro highlands', lat: -4, lon: -17, rx: 7, biome: 'kreep' },
    { name: 'Aristarchus Plateau', lat: 26, lon: -50, rx: 5, biome: 'kreep', label: true },
    { name: 'South Pole–Aitken Basin', lat: -53, lon: -169, rx: 34, biome: 'basin', label: true },
    { name: 'Tycho', lat: -43, lon: -11, rx: 4, biome: 'ray', label: true },
    { name: 'Copernicus', lat: 10, lon: -20, rx: 3.5, biome: 'ray', label: true },
    { name: 'Kepler', lat: 8, lon: -38, rx: 2, biome: 'ray' },
    { name: 'Giordano Bruno', lat: 36, lon: 103, rx: 2.5, biome: 'ray' },
    { name: 'Jackson', lat: 22, lon: -163, rx: 3.5, biome: 'ray' },
  ],
  mars: [
    { name: 'Tharsis', lat: 0, lon: -112, rx: 22, ry: 27, biome: 'volcanic', label: true },
    { name: 'Olympus Mons', lat: 18.6, lon: -134, rx: 5.5, biome: 'volcanic', tone: 0.2, label: true },
    { name: 'Elysium Mons', lat: 25, lon: 147, rx: 8, biome: 'volcanic', label: true },
    { name: 'Valles Marineris', lat: -7, lon: -88, rx: 9, ry: 3, biome: 'canyon' },
    { name: 'Valles Marineris', lat: -11, lon: -73, rx: 9, ry: 3.5, biome: 'canyon', label: true },
    { name: 'Valles Marineris', lat: -13, lon: -60, rx: 8, ry: 3.5, biome: 'canyon' },
    { name: 'Eos Chasma', lat: -10, lon: -45, rx: 7, ry: 4, biome: 'canyon' },
    { name: 'Hellas Planitia', lat: -42, lon: 70, rx: 15, ry: 11, biome: 'basin', label: true },
    { name: 'Argyre Planitia', lat: -50, lon: -44, rx: 7, biome: 'basin', label: true },
    { name: 'Isidis Planitia', lat: 13, lon: 87, rx: 7, biome: 'basin' },
    { name: 'Syrtis Major', lat: 8, lon: 70, rx: 7, ry: 11, biome: 'dark', label: true },
    { name: 'Meridiani Planum', lat: -1, lon: -3, rx: 8, biome: 'hematite', label: true },
    { name: 'Sinus Sabaeus', lat: -8, lon: 20, rx: 18, ry: 4, biome: 'dark' },
    { name: 'Mare Cimmerium', lat: -20, lon: 140, rx: 24, ry: 6, biome: 'dark' },
    { name: 'Mare Erythraeum', lat: -25, lon: -40, rx: 14, ry: 7, biome: 'dark' },
    { name: 'Acidalia Planitia', lat: 46, lon: -30, rx: 16, ry: 9, tone: 0.3, label: true },
    { name: 'Utopia Planitia', lat: 47, lon: 118, rx: 18, ry: 10, tone: 0.12, label: true },
    { name: 'Arcadia Planitia', lat: 47, lon: -175, rx: 16, ry: 9, label: true },
    { name: 'Amazonis Planitia', lat: 25, lon: -163, rx: 14, ry: 10, tone: -0.1 },
    { name: 'Arabia Terra', lat: 20, lon: 25, rx: 20, ry: 12, tone: -0.1, label: true },
  ],
  mercury: [
    { name: 'Caloris Planitia', lat: 31, lon: 160, rx: 16, biome: 'smooth', label: true },
    { name: 'Borealis Planitia', lat: 72, lon: -80, rx: 40, ry: 12, biome: 'smooth', label: true },
    { name: 'Rembrandt', lat: -33, lon: 88, rx: 8, biome: 'smooth' },
    { name: 'Hokusai', lat: 58, lon: 17, rx: 3, tone: -0.35 },
    { name: 'Debussy', lat: -34, lon: 13, rx: 3, tone: -0.35 },
  ],
  venus: [
    { name: 'Aphrodite Terra', lat: -8, lon: 105, rx: 40, ry: 10, label: true },
    { name: 'Ishtar Terra', lat: 68, lon: -5, rx: 25, ry: 8, label: true },
  ],
  ceres: [
    { name: 'Occator', lat: 19.8, lon: -120.7, rx: 5, biome: 'salts', label: true },
    { name: 'Ahuna Mons', lat: -10.5, lon: -43.6, rx: 3, biome: 'salts', label: true },
    { name: 'Kerwan', lat: -11, lon: 124, rx: 12, tone: -0.1, label: true },
  ],
  vesta: [{ name: 'Rheasilvia', lat: -72, lon: -59, rx: 40, biome: 'basin', label: true }],
  callisto: [
    { name: 'Valhalla', lat: 15, lon: -56, rx: 13, biome: 'bright', label: true },
    { name: 'Asgard', lat: 32, lon: -140, rx: 9, biome: 'bright', label: true },
  ],
  ganymede: [
    { name: 'Galileo Regio', lat: 35, lon: -137, rx: 24, biome: 'regio', label: true },
    { name: 'Nicholson Regio', lat: -20, lon: 5, rx: 20, biome: 'regio', label: true },
    { name: 'Marius Regio', lat: 5, lon: 170, rx: 18, biome: 'regio' },
    { name: 'Perrine Regio', lat: 35, lon: 30, rx: 15, biome: 'regio' },
  ],
  europa: [
    { name: 'Conamara Chaos', lat: 9.7, lon: 87.3, rx: 9, biome: 'chaos', label: true },
    { name: 'Thera Macula', lat: -47, lon: 179, rx: 8, biome: 'chaos', label: true },
    { name: 'Dyfed Regio', lat: 10, lon: -110, rx: 14, biome: 'chaos' },
  ],
  io: [
    { name: 'Loki Patera', lat: 13, lon: 51.2, rx: 6, biome: 'patera', label: true },
    { name: 'Pele', lat: -18.7, lon: 104.3, rx: 8, biome: 'patera', label: true },
    { name: 'Prometheus', lat: -1.5, lon: -153, rx: 4, biome: 'patera' },
  ],
  titan: [
    { name: 'Kraken Mare', lat: 68, lon: 50, rx: 26, ry: 9, biome: 'sea', label: true },
    { name: 'Ligeia Mare', lat: 79, lon: 110, rx: 14, ry: 5, biome: 'sea', label: true },
    { name: 'Ontario Lacus', lat: -72, lon: 175, rx: 6, ry: 3, biome: 'sea' },
    { name: 'Xanadu', lat: -10, lon: -100, rx: 20, ry: 14, biome: 'highland', label: true },
    { name: 'Shangri-La', lat: -10, lon: -165, rx: 22, ry: 10, biome: 'dunes', label: true },
  ],
  enceladus: [{ name: 'Tiger Stripes', lat: -82, lon: -40, rx: 60, ry: 16, biome: 'plume', label: true }],
  triton: [{ name: 'Bubembe Regio', lat: 20, lon: 10, rx: 30, ry: 18, label: true }],
  pluto: [
    { name: 'Sputnik Planitia', lat: 20, lon: 178, rx: 14, ry: 19, biome: 'glacier', label: true },
    { name: 'Cthulhu Macula', lat: -8, lon: 105, rx: 38, ry: 10, biome: 'tholin', label: true },
    { name: 'Lowell Regio', lat: 80, lon: 0, rx: 180, ry: 14, tone: -0.2 },
  ],
};

/** Hot, dry regions of Earth, drawn as desert on the globe. */
const EARTH_DESERTS: Feature[] = [
  { name: 'Sahara', lat: 23, lon: 12, rx: 30, ry: 8 },
  { name: 'Arabia', lat: 23, lon: 47, rx: 9, ry: 8 },
  { name: 'Iran and Thar', lat: 30, lon: 62, rx: 10, ry: 5 },
  { name: 'Gobi and Taklamakan', lat: 41, lon: 95, rx: 18, ry: 5 },
  { name: 'Australia', lat: -25, lon: 132, rx: 14, ry: 7 },
  { name: 'Kalahari', lat: -23, lon: 21, rx: 6 },
  { name: 'Great Basin', lat: 35, lon: -113, rx: 7, ry: 6 },
  { name: 'Atacama', lat: -24, lon: -69, rx: 2.5, ry: 7 },
  { name: 'Patagonia', lat: -44, lon: -68, rx: 4, ry: 6 },
];

const SEEDS: Record<string, number> = {};
const seedOf = (body: string) => (SEEDS[body] ??= hashStr(body));

function featureHit(body: string, lat: number, lon: number, wobble: number): { biome?: string; tone: number } {
  const list = FEATURES[body];
  let biome: string | undefined;
  let tone = 0;
  if (!list) return { biome, tone };
  for (const f of list) {
    const d = inside(f, lat, lon);
    if (d < 1 + wobble) {
      if (f.biome && !biome) biome = f.biome;
      if (f.tone) tone += f.tone * clamp01((1 + wobble - d) * 3);
    }
  }
  return { biome, tone };
}

/** The terrain at a point. Deterministic: the geography is the same in every campaign. */
export function terrainAt(body: string, lat: number, lon: number): TerrainSample {
  const p = unit(lat, lon);
  const seed = seedOf(body);
  const n = fbm3(p[0] * 2.2, p[1] * 2.2, p[2] * 2.2, seed, 5);
  const fine = fbm3(p[0] * 6, p[1] * 6, p[2] * 6, seed + 31, 3);
  const wobble = (fine - 0.5) * 0.5;
  const al = Math.abs(lat);
  switch (body) {
    case 'moon': {
      const f = featureHit(body, lat, lon, wobble);
      let biome = f.biome ?? 'highland';
      if (al > 84 + wobble * 8) biome = 'polar';
      let shade = 0.3 + (n - 0.5) * 0.9 + craters(p, seed) + f.tone;
      if (biome === 'ray') shade -= 0.15;
      if (biome === 'mare' || biome === 'kreep') shade = 0.35 + (n - 0.5) * 0.6 + craters(p, seed, 0.5);
      return { biome, shade: clamp01(shade) };
    }
    case 'mars': {
      const f = featureHit(body, lat, lon, wobble);
      let biome = f.biome;
      if (lat > 80 + wobble * 6 || lat < -83 + wobble * 6) biome = 'icecap';
      else if (!biome) biome = lat > 36 + (n - 0.5) * 30 ? 'north' : n > 0.52 || lat < -30 ? 'highland' : 'dust';
      let shade = 0.35 + (n - 0.5) * 0.9 + f.tone;
      if (biome === 'highland') shade += craters(p, seed, 0.7);
      if (biome === 'icecap') shade = 0.15 + (fine - 0.5) * 0.5;
      // Frost collar around the caps
      if (biome !== 'icecap' && al > 72 && fine > 0.5) shade -= 0.25;
      return { biome, shade: clamp01(shade) };
    }
    case 'mercury': {
      const f = featureHit(body, lat, lon, wobble);
      const biome = al > 82 + wobble * 6 ? 'polar' : f.biome ?? 'cratered';
      const shade = 0.4 + (n - 0.5) * 0.8 + craters(p, seed, biome === 'smooth' ? 0.6 : 1.1) + f.tone;
      return { biome, shade: clamp01(shade) };
    }
    case 'venus': {
      const biome = al > 68 ? 'vortex' : al > 32 ? 'midlat' : 'equatorial';
      const swirl = fbm3(p[0] * 1.3 + lat * 0.01, p[1] * 5, p[2] * 1.3, seed, 4);
      const shade = 0.3 + (swirl - 0.5) * 0.9 + Math.sin(lat * 0.16 + swirl * 4 + lon * 0.03) * 0.14;
      return { biome, shade: clamp01(shade) };
    }
    case 'ceres': {
      const f = featureHit(body, lat, lon, wobble * 0.5);
      const biome = f.biome ?? (al > 78 ? 'polar' : 'regolith');
      const shade = biome === 'salts' ? 0.1 + (fine - 0.5) * 0.4 : 0.45 + (n - 0.5) * 0.7 + craters(p, seed) + f.tone;
      return { biome, shade: clamp01(shade) };
    }
    case 'vesta': {
      const f = featureHit(body, lat, lon, wobble);
      return { biome: f.biome ?? 'eucrite', shade: clamp01(0.4 + (n - 0.5) * 0.8 + craters(p, seed)) };
    }
    case 'callisto': {
      const f = featureHit(body, lat, lon, wobble);
      const spark = noise3(p[0] * 23, p[1] * 23, p[2] * 23, seed + 3) > 0.8;
      return { biome: f.biome ?? (spark ? 'bright' : 'dark'), shade: clamp01(0.45 + (n - 0.5) * 0.7 + craters(p, seed, 1.2)) };
    }
    case 'ganymede': {
      const f = featureHit(body, lat, lon, wobble);
      const biome = f.biome ?? (n > 0.6 ? 'regio' : 'grooved');
      const groove = Math.abs(Math.sin((p[0] * 9 + p[2] * 6 + fine * 2) * 3));
      return { biome, shade: clamp01(0.4 + (n - 0.5) * 0.6 + (biome === 'grooved' && groove < 0.15 ? 0.2 : 0) + craters(p, seed, 0.6)) };
    }
    case 'europa': {
      const f = featureHit(body, lat, lon, wobble);
      const line = Math.abs(Math.sin((p[0] * 7 + p[2] * 5) * 3 + fbm3(p[0] * 4, p[1] * 4, p[2] * 4, seed + 1) * 6));
      const line2 = Math.abs(Math.sin((p[1] * 6 - p[0] * 4) * 3 + fine * 5));
      const biome = f.biome ?? 'plains';
      return { biome, shade: clamp01(0.2 + (n - 0.5) * 0.5 + (line < 0.07 || line2 < 0.05 ? 0.55 : 0)) };
    }
    case 'io': {
      const f = featureHit(body, lat, lon, wobble * 0.5);
      const spot = noise3(p[0] * 9, p[1] * 9, p[2] * 9, seed + 9);
      const biome = f.biome ?? (spot > 0.82 ? 'patera' : 'sulfur');
      return { biome, shade: clamp01(biome === 'patera' ? 0.6 + (fine - 0.5) * 0.8 : 0.3 + (n - 0.5) * 0.9 + (al > 60 ? 0.2 : 0)) };
    }
    case 'titan': {
      const f = featureHit(body, lat, lon, wobble);
      const lakes = lat > 60 && noise3(p[0] * 12, p[1] * 12, p[2] * 12, seed + 4) > 0.72;
      const biome = f.biome ?? (lakes ? 'sea' : al < 22 + (n - 0.5) * 20 ? 'dunes' : 'plains');
      return { biome, shade: clamp01(0.4 + (n - 0.5) * 0.5 + (fine - 0.5) * 0.2) };
    }
    case 'enceladus': {
      const f = featureHit(body, lat, lon, wobble * 0.3);
      const stripe = lat < -60 && Math.abs(Math.sin(lon * 0.09 + lat * 0.05)) < 0.12;
      return { biome: f.biome ?? 'ice', shade: clamp01(0.2 + (n - 0.5) * 0.5 + (stripe ? 0.6 : 0) + (lat > 20 ? craters(p, seed, 0.8) : 0)) };
    }
    case 'triton': {
      const biome = lat < -12 + (n - 0.5) * 20 ? 'cap' : 'cantaloupe';
      const streak = biome === 'cap' && noise3(p[0] * 14, p[1] * 5, p[2] * 14, seed + 6) > 0.74;
      const dimple = biome === 'cantaloupe' ? (noise3(p[0] * 20, p[1] * 20, p[2] * 20, seed + 2) - 0.5) * 0.5 : 0;
      return { biome, shade: clamp01(0.3 + (n - 0.5) * 0.5 + dimple + (streak ? 0.5 : 0)) };
    }
    case 'pluto': {
      const f = featureHit(body, lat, lon, wobble);
      const biome = f.biome ?? 'highland';
      return { biome, shade: clamp01((biome === 'glacier' ? 0.15 : 0.45) + (n - 0.5) * 0.6 + f.tone + (biome === 'highland' ? craters(p, seed, 0.5) : 0)) };
    }
    case 'earth': {
      if (!isLand(lat, lon)) return { biome: 'ocean', shade: clamp01(0.45 + (n - 0.5) * 0.8) };
      let biome = 'forest';
      if (al > 68 + wobble * 6 || (lat > 59 && lon > -60 && lon < -18)) biome = 'ice';
      else if (al > 50 + wobble * 8) biome = 'boreal';
      else if (al < 14 + wobble * 8) biome = 'tropics';
      if (biome !== 'ice') for (const d of EARTH_DESERTS) if (inside(d, lat, lon) < 1 + wobble) biome = 'desert';
      return { biome, shade: clamp01(0.4 + (n - 0.5) * 0.9 + (fine - 0.5) * 0.3) };
    }
    case 'jupiter':
    case 'saturn': {
      const turb = fbm3(p[0] * 3, p[1] * 3, p[2] * 3, seed, 3);
      const band = Math.sin(lat * (body === 'saturn' ? 0.24 : 0.31) + turb * 2.4);
      let biome = 'bands';
      let shade = 0.45 + band * 0.3 + (turb - 0.5) * 0.35;
      if (body === 'jupiter') {
        const spot = inside({ name: 'Great Red Spot', lat: -22, lon: 60, rx: 11, ry: 6 }, lat, lon);
        if (spot < 1) {
          biome = 'storm';
          shade = 0.3 + spot * 0.4;
        }
      }
      return { biome, shade: clamp01(shade) };
    }
    case 'uranus':
      return { biome: 'bands', shade: clamp01(0.35 + Math.sin(lat * 0.1) * 0.08 + (n - 0.5) * 0.25 + (al > 60 ? -0.12 : 0)) };
    case 'neptune': {
      const spot = inside({ name: 'Great Dark Spot', lat: -20, lon: -30, rx: 12, ry: 6 }, lat, lon);
      if (spot < 1) return { biome: 'storm', shade: clamp01(0.3 + spot * 0.3) };
      const streak = fbm3(p[0] * 1.5, p[1] * 9, p[2] * 1.5, seed, 3);
      return { biome: 'bands', shade: clamp01(0.5 + Math.sin(lat * 0.14) * 0.15 + (streak - 0.5) * 0.7) };
    }
    case 'sun': {
      const g = fbm3(p[0] * 9, p[1] * 9, p[2] * 9, seed, 3);
      const spot = al < 35 && noise3(p[0] * 6, p[1] * 6, p[2] * 6, seed + 8) > 0.84;
      return { biome: 'photosphere', shade: clamp01(0.15 + (g - 0.5) * 0.7 + (spot ? 0.7 : 0)) };
    }
    default: {
      return { biome: 'rock', shade: clamp01(0.4 + (n - 0.5) * 0.9 + craters(p, seed, 1.2)) };
    }
  }
}

/** Earth's political colouring uses the same raster as its coastlines. */
export function earthNationAt(lat: number, lon: number): string | null {
  return nationAt(lat, lon);
}

// ---------------------------------------------------------------------------
// Founding sites at a chosen point
// ---------------------------------------------------------------------------
const LANDABLE = new Set(['moon', 'mars', 'mercury', 'venus', 'ceres', 'vesta', 'callisto', 'ganymede', 'europa', 'io', 'titan', 'enceladus', 'triton', 'pluto']);

/** Worlds large enough to hold many separate settlements. */
export function landable(body: string): boolean {
  return LANDABLE.has(body);
}

/** Closest two colony sites may stand, in degrees of arc. */
export const MIN_SITE_SEPARATION = 5;

function referenceSite(body: string): SiteDef | undefined {
  return SITES.find((x) => x.body === body && !x.custom && (x.kind === 'surface' || x.kind === 'atmospheric'));
}

export function coordLabel(lat: number, lon: number): string {
  const la = `${Math.abs(lat).toFixed(0)}°${lat >= 0 ? 'N' : 'S'}`;
  const lo = `${Math.abs(wrapLon(lon)).toFixed(0)}°${wrapLon(lon) >= 0 ? 'E' : 'W'}`;
  return `${la} ${lo}`;
}

/** The named feature a point lies in, or the nearest one within reach. */
export function featureNear(body: string, lat: number, lon: number): string | null {
  const list = FEATURES[body];
  if (!list) return null;
  let best: string | null = null, bd = Infinity;
  for (const f of list) {
    const d = inside(f, lat, lon);
    if (d < 1.25 && d < bd) {
      bd = d;
      best = f.name;
    }
  }
  if (best) return best;
  if (body === 'moon' && Math.abs(lat) > 84) return lat > 0 ? 'North Polar Highlands' : 'South Polar Highlands';
  if (body === 'mars' && lat > 80) return 'Planum Boreum';
  if (body === 'mars' && lat < -83) return 'Planum Australe';
  return null;
}

/**
 * Survey a point on a world: the site a colony founded there would occupy.
 * Gravity, radiation and hazards come from the world; sunlight and resources from the terrain.
 */
export function surveySite(body: string, lat: number, lon: number): Omit<SiteDef, 'id' | 'node'> | null {
  if (!landable(body)) return null;
  const ref = referenceSite(body);
  if (!ref) return null;
  lon = wrapLon(lon);
  lat = Math.max(-89.5, Math.min(89.5, lat));
  const t = terrainAt(body, lat, lon);
  const biome = biomeOf(body, t.biome);
  const al = Math.abs(lat);
  // Usable sunlight: day-night cycle and Sun angle by latitude, then the terrain
  let light: number;
  if (body === 'moon') light = 0.5;
  else if (body === 'mars') light = Math.max(0.4, 0.5 - 0.1 * Math.pow(al / 50, 1.5));
  else if (body === 'venus') light = 1.1 * Math.max(0.5, Math.cos(al * D2R));
  else light = ref.illumination * (0.7 + 0.3 * Math.cos(al * D2R));
  light = Math.max(0.01, Math.min(1.2, light * (biome.light ?? 1)));
  const features = new Set<string>(biome.features ?? []);
  // Hazards that apply everywhere on the world carry over from its charted site
  for (const f of ref.features) if (['machinesOnly', 'iceShell', 'biosignatureCandidate'].includes(f)) features.add(f);
  if (body === 'moon' && Math.abs(lon) > 100) features.add('radioQuiet');
  if (body === 'moon' && t.biome === 'mare' && fbm3(lat * 0.3, lon * 0.3, 1.7, 77, 2) > 0.5) features.add('lavaTubes');
  if (body === 'mars' && al < 20) features.add('equatorial');
  const place = featureNear(body, lat, lon);
  return {
    name: `${place ?? biome.name} (${coordLabel(lat, lon)})`,
    body,
    kind: body === 'venus' ? 'atmospheric' : 'surface',
    region: ref.region,
    gravity: ref.gravity,
    radiation: Math.round(ref.radiation * (biome.radiation ?? 1)),
    illumination: Math.round(light * 100) / 100,
    deposits: biome.deposits(),
    features: [...features],
    description: biome.blurb,
    lat,
    lon,
    custom: true,
  };
}

/** A short settlement name suggested for a surveyed point. */
export function suggestName(body: string, lat: number, lon: number): string {
  const place = featureNear(body, lat, lon);
  if (!place) return `${coordLabel(lat, lon)} Station`;
  const short = place.replace(/^(Mare|Oceanus|Planum|Sinus) /, '').replace(/ (Planitia|Planum|Mons|Basin|Terra|Regio|Chaos|Patera|Mare|Macula|highlands|Plateau)$/, '');
  return `${short} Base`;
}
