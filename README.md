# HELIOS: Dawn of a New Era

A browser-based hard-science-fiction grand strategy and civilization simulator. You lead
the United Nations of Earth from the 2048 Earth Compact, through the first lunar bases,
Mars and the asteroid belt, to a Dyson swarm around the Sun.

The UNE is an institution, not a ruler. Member states, corporations and colonies act on
their own. You set common policy: laws and constitutional reform, the federal budget, UNE
settlements and fleets, research, and the Helios collector program. Physics decides what
is possible, engineering decides what is practical, economics decides what gets built and
politics decides who decides.

- [Development plan](docs/DEVELOPMENT_PLAN.md): architecture, simulation models, phased
  roadmap and risks.

## Running it

Requires Node.js 20 or later.

```sh
npm install
npm run dev        # development server at http://localhost:5173
npm run build      # typecheck and production build into dist/
npm run preview    # serve the production build
npm test           # Vitest: determinism, invariants, physics, ship templates, ship
                   # models, the design advisor, worlds, colonies, robotic outposts,
                   # geopolitics and save migration
npm run headless -- --years=150 --seed=helios --every=10 --verbose
```

`npm run headless` plays a campaign with the Secretariat in charge of every domain and
prints a summary every few years, the milestones reached, the union's final shape, the
runtime and the save size.

### Controls

- **Space** pauses and resumes. **1–5** set the speed (day, week, month, quarter, year
  per second).
- Underlined numbers open an explanation of how they were computed.
- Drag to pan and scroll to zoom on the map. Double-click a planet for its local system.
- Select a world and choose **View surface** to open its globe. Drag to turn it, scroll to
  zoom, and click the ground to survey that point for a colony.
- In **Engineering → Ship designer**, drag the ship to turn it, scroll to zoom, and click
  a part to select it. The buttons above the ship give fixed views and switch the engines
  on. Click a fix in the design review to apply it.
- On **Member States**, click a country on the world map to select it. The buttons above
  the map change what the colours show.
- The game autosaves every in-game year. **Game / Saves** holds save slots, export and
  import of `.helios` files, audio settings and a colour-blind palette.

## What is in the game

- **Orbital mechanics.** Kepler orbits for the planets and major moons, a patched-conic
  delta-v graph with launch windows, aerocapture and light delay.
- **Ship design.** 80 components across propulsion, tanks, power, thermal, habitation,
  shielding, cargo, navigation, communication, docking, aero, weapons and sensors. Every
  design is checked against the rocket equation, thrust-to-weight on each surface, power
  and waste heat, crew endurance and reliability. Routes are planned leg by leg with
  refuelling points.
- **Ships in 2.5D.** Each design is built into a low-poly 3D model from its own parts list:
  engine bells, aerospikes and ion grids, tank stacks or clusters, container racks, spin
  rings, gardens, radiator and solar wings, heat shields, landing legs, turrets and sails.
  Ships are drawn as flat facets on the same chunky pixel grid as the globes. Change a
  component and the ship changes with it. In the designer you can turn the ship, zoom,
  switch the engines on, and click any part to select it. Hull paint, markings and tank
  layout are yours to choose and are saved with the design.
- **Pixel faces.** Every leader, executive and governor has a face of their own, shown
  as a small grid of square pixels. Age, name, home culture and office decide who you see.
- **A designer that explains itself.** A status strip shows which basic systems are in
  order. The design review lists what is wrong, why it matters and one-click fixes, each
  tried against the engineering model before it is offered ("Short of power by 2 MW: add
  4 solar wings and a radiator panel"). "Fix all problems" turns any pile of parts into a
  flightworthy ship, and Undo takes a change back. The route analysis does the same for a
  trip: more tanks, a heat shield to aerobrake, a different drive or less cargo. A "where
  it can go" table shows reach from lunar orbit to Saturn at a glance.
- **Industry and logistics.** 32 goods and 64 facility types, with mining from finite
  deposits, recipes, maintenance, power, labour and construction that waits for its
  materials. Routes carry freight and passengers under launch capacity, spaceport and
  propellant limits. Transfer hubs forward goods and travellers to surface bases, and
  regional markets price goods between import parity and export netback.
- **Worlds.** Every body has a globe you can turn: a lit sphere with relief, craters,
  maria, canyons, ice caps and cloud decks, generated from the same terrain model the
  simulation uses. Earth's night side shows city lights where people live: dense across
  Europe, India, eastern China and the eastern United States, a thread along the Nile and
  the Trans-Siberian, and dark over the Sahara, Siberia, Tibet and the Amazon. Named features are labelled and every site and
  settlement stands on the surface as a marker.
- **Colonies anywhere.** Besides the 8 new charted sites on the Moon and Mars, you can
  click any point on a solid world to survey it. The terrain under the point decides its
  deposits, sunlight and hazards (polar cold traps hold ice, maria hold titanium, Tharsis
  has lava tubes). Sites must stand at least 5° apart and are saved with the campaign.
- **Robotic outposts.** Once Industrial AI is researched, a site can be worked by machines
  with no crew. An outpost needs no air, food or housing, only power and spare parts. It
  works at 62% of a human crew's efficiency at first and improves with later robotics
  research. Machines can also work places people cannot, such as Io, and a crew can be
  sent later to turn an outpost into an ordinary settlement.
- **Population.** Age bands, births, deaths, migration, radiation, low-gravity health,
  education, wellbeing and local identity for every settlement.
- **Politics.** The Assembly of Humanity and the Chamber of Nations with whipped votes on
  58 laws and amendments, 15 factions, 28 delegations, elections, legitimacy and
  federalism. Colonies move from outpost to territory, self-government, commonwealth,
  full membership or independence.
- **Actors.** Nations, 7 corporations and colonial governments plan, invest, found
  settlements and run their own fleets. The UNE Secretariat can take over any domain the
  player delegates.
- **Research.** 97 technologies in tiers, funded by the UNE, member states, corporations,
  settlement laboratories and, late on, swarm computing.
- **Geopolitics.** A world map of the 28 delegations with map modes for politics,
  conflict, government, UNE support, stability and relations. Twenty-two are single
  states (the United States, China, India, Japan, Russia, Brazil, Indonesia, Korea, the
  United Kingdom, Canada, Australia, Türkiye, Ukraine, Kazakhstan, Mexico, Argentina,
  Saudi Arabia, Iran, Egypt, Nigeria, South Africa and Pakistan). The European Union
  and five regional blocs (the African Union, the Middle East Council, the Latin
  American and Caribbean Community, the Asia-Pacific Group and Other Member States) sit
  for everyone else. Each state has a
  government (democracy, union, one-party state, autocracy, monarchy, junta, populist,
  technocracy or transitional) that can fall to coups, revolutions, populist waves and
  reform. Relations drift with ideology, alliances and grievances. Quarrels become
  disputes, crises and wars, and defence pacts pull allies in.
- **War and diplomacy.** A war closes the spaceports of the states fighting it, cuts their
  assessments, strands the colonies they sponsor, displaces people, can spill into orbit
  as anti-satellite strikes, and raises the risk of a nuclear exchange that ends the game.
  You can pay state visits, give aid, sign space partnerships, share technology, press for
  payment, impose or lift sanctions, broker defence pacts, mediate disputes, ask the Earth
  Compact Court to rule, lead peace talks, send peacekeepers and relief, demand an orbital
  sanctuary, or take a side. Each action costs political capital or money. The Secretariat
  can be told to handle routine diplomacy, which shortens wars but does not prevent them.
- **Security.** Asteroid threats and deflection, orbital debris and the Kessler risk,
  piracy, patrol fleets and AI risk.
- **The Helios swarm.** A collector designer (radius, area, cells, structure, radiators,
  station-keeping, transmission and computing), cohort ageing and failure, power beamed
  to Earth and colonies, the Solar Energy Trust and self-replicating industry.
- **History.** About 55 authored and systemic events with choices, 22 milestones, a
  chronicle of the campaign by era, and a long-term statistics archive.

## Architecture

```
src/sim       Pure TypeScript simulation: no DOM, no rendering, runs in Node or a worker
  core        RNG streams, calendar, breakdowns (explanations), formatting
  content     Data: goods, facilities, components, templates, techs, laws, events, actors,
              planetary terrain and the world map
  physics     Orbits, delta-v graph, ship engineering, the design advisor, collector
              physics
  systems     Settlements, logistics, markets, politics, geopolitics, legislature, research,
              security, Dyson swarm, events, milestones, statistics
  ai          Planner, actions and the actors (nations, corporations, colonial
              governments, the UNE Secretariat)
src/worker    The simulation worker: time control and state snapshots
src/client    Worker client and IndexedDB save storage (gzip)
src/render    Canvas 2D rendering: solar map, surface globes, world map, planets and
              colonies, pixel portraits, plus a small software 3D renderer for ships
              (mesh builder, z-buffered rasteriser, flat-faceted lighting, part picking)
src/ui        React panels
tests         Vitest suites
tools         Headless campaign runner
```

The simulation advances one day at a time, and settlement, logistics, market and
political systems run monthly, quarterly or yearly. All randomness comes from named sfc32
streams seeded from the world seed. Iteration order is always stable, so the same seed
and the same commands give the same history, and a loaded save continues exactly as the
original would have. The tests check both.

Saves carry a version number and are migrated on load. Version 2 added governments,
disputes, pacts, the richer war model and player-surveyed sites; version 1 saves still
load.

### Where the build differs from the development plan

The plan's technology choices were a starting point. The build uses lighter equivalents:

| Plan | Build | Why |
|---|---|---|
| PixiJS v8 | Canvas 2D with integer-scaled pixel buffers | The pixel style needs no GPU batching at current scene sizes, and it removes a dependency |
| Zustand | A small external store read through React's `useSyncExternalStore` | The UI only reads worker snapshots |
| Comlink | A typed `postMessage` protocol | Only a handful of message types |
| `idb` and `fflate` | IndexedDB directly and the browser's `CompressionStream` (gzip) | Built into modern browsers |
| `zod` content schemas | TypeScript-typed content modules | No mod loading yet, so compile-time checking is enough |
| uPlot charts | Small SVG charts | Yearly and monthly series are short |
| ESLint boundary rules | Not set up | The simulation imports nothing from `render` or `ui`, which is checked by review only |

The whole game ships in this one build, not as the plan's separate phased releases.

## Balance status

Results from the headless autoplayer (every domain delegated, seed `helios`, 140 years):

| Milestone | Year | Plan target |
|---|---|---|
| UNE Lunar Base | 2048 | |
| Cislunar Propellant Economy | 2054 | |
| Permanent Lunar Civilization | 2060 | 2058–2070 |
| Humans on Mars | 2100 | 2080–2110 |
| First Asteroid Mine | 2102 | |
| First Light (first Helios collector) | 2145 | |
| One Million Beyond Earth | 2145 | |
| Autonomous Industrial Civilization | 2158 | |
| Million Dyson Collectors | 2185 | |

- The off-world population reaches about 68,000 by 2087, 304,000 by 2107 and 3.6 million
  by 2187. Of 30 settlements in 2187, 7 are empty and 4 have poor wellbeing. The UNE ends
  the run solvent on this seed and on seed `b`.
- A player who keeps the default delegation and founds bases on the Moon, at L1, in Mars
  orbit and on Mars in the first few years sees all of them survive and grow for 50 years
  (re-run after the geopolitics update, with every decision left to its default).
- Geopolitics over 100 years on four seeds. Left unmanaged, the world fights 1 to 8 wars
  that last 3 to 7 years and kill up to 1.3 million people each; launch capacity lost to
  war peaks between 13% and 46%, and on one seed the nuclear risk passes the 60% line.
  With diplomacy delegated to the Secretariat there are 0 to 6 wars, most ending within
  3 years with far fewer dead, and the nuclear risk stays below 45%.

Known weaknesses:

- The autoplayer does not use robotic outposts except at sites only machines can work,
  and it never surveys new sites of its own. Both are tools for the player.
- Wars are fought only between the states and blocs of Earth. Colonies feel them through
  their sponsors, launch capacity and funding, but are not attacked.
- Ceres and other belt sites can be founded one-way but cannot be kept supplied with the
  early ships (round trips take over six years), so a base there still dies out.
- Most people end up in cislunar space, and the swarm captures only a tiny share of the
  Sun's output by 2300.
- The figures in this section come from 140-year runs. The 250- and 500-year runs have
  not been repeated since the colony survival fixes.
