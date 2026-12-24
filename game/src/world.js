// The valley of Aurelia: geography, landmarks, roads and everything that
// stands still. Hand-placed landmarks guarantee a readable route across the
// world; seeded noise fills in the wilds between them.
import { makeRng, hash2, fbm, clamp, dist, segDist } from './noise.js';

export const WORLD = { w: 3800, h: 2800, tile: 40 };

export const LANDMARKS = [
  { id: 'lumen',    name: 'Port Lumen',      x: 760,  y: 2060, kind: 'village',  icon: '⌂' },
  { id: 'grove',    name: 'Moonpetal Grove', x: 1380, y: 1500, kind: 'grove',    icon: '✿', shard: true },
  { id: 'sunspire', name: 'Sunspire Tower',  x: 1920, y: 1240, kind: 'tower',    icon: '♜' },
  { id: 'falls',    name: 'Crystal Falls',   x: 1130, y: 740,  kind: 'falls',    icon: '≈', shard: true },
  { id: 'frost',    name: 'Frostpeak Shrine',x: 600,  y: 420,  kind: 'shrine',   icon: '❄', shard: true },
  { id: 'farm',     name: 'Windmill Farm',   x: 2480, y: 920,  kind: 'farm',     icon: '✦', shard: true },
  { id: 'observ',   name: 'Star Observatory',x: 2880, y: 500,  kind: 'observ',   icon: '☾', shard: true },
  { id: 'arch',     name: 'Dragonbone Arch', x: 1760, y: 2280, kind: 'arch',     icon: '∩', shard: true },
  { id: 'ruins',    name: 'Ember Ruins',     x: 3080, y: 2060, kind: 'ruins',    icon: '♨', shard: true },
];
export const landmark = (id) => LANDMARKS.find((l) => l.id === id);

// The pilgrim road: one connected route a player can follow on foot or horseback.
export const ROADS = [
  [[760, 2060], [1050, 1880], [1380, 1500], [1650, 1360], [1920, 1240]],
  [[1920, 1240], [2200, 1080], [2480, 920], [2700, 700], [2880, 500]],
  [[1380, 1500], [1240, 1120], [1130, 740], [850, 560], [600, 420]],
  [[1920, 1240], [1860, 1750], [1760, 2280], [2400, 2320], [3080, 2060]],
  [[760, 2060], [1200, 2240], [1760, 2280]],
  [[2480, 920], [2820, 1400], [3080, 2060]],
];
const ROAD_SEGS = [];
for (const line of ROADS) for (let i = 0; i + 1 < line.length; i++) ROAD_SEGS.push([line[i], line[i + 1]]);

export function roadDist(x, y) {
  let best = 1e9;
  for (const [[ax, ay], [bx, by]] of ROAD_SEGS) {
    const d = segDist(x, y, ax, ay, bx, by);
    if (d < best) best = d;
    if (best < 30) break;
  }
  return best;
}

// Lake Lumen and the river that runs from Crystal Falls to the southern sea.
const LAKE = { x: 980, y: 1680, rx: 430, ry: 250 };
const RIVER = [[1130, 740], [1080, 1050], [1010, 1400], [980, 1680], [900, 2050], [820, 2450], [800, 2800]];

export function rawWater(x, y) {
  const ex = (x - LAKE.x) / LAKE.rx, ey = (y - LAKE.y) / LAKE.ry;
  if (ex * ex + ey * ey < 1) return 'lake';
  for (let i = 0; i + 1 < RIVER.length; i++) {
    if (segDist(x, y, RIVER[i][0], RIVER[i][1], RIVER[i + 1][0], RIVER[i + 1][1]) < 46) return 'river';
  }
  // The sea closes the valley on every side.
  const edge = Math.min(x, y, WORLD.w - x, WORLD.h - y);
  const shore = 120 + fbm(x, y, 420, 3, 77) * 130;
  if (edge < shore) return 'sea';
  return null;
}

// Where the pilgrim road crosses lake or river there is a footbridge:
// the same span is walkable (even on horseback), drawn as planks, and
// shown on the map, so road, water and collision never disagree.
export const BRIDGE_HALF = 44;
export function waterAt(x, y) {
  const kind = rawWater(x, y);
  return kind && kind !== 'sea' && roadDist(x, y) <= BRIDGE_HALF ? null : kind;
}
export const bridges = [];
for (const [[a, b], [c, d]] of ROAD_SEGS) {
  const count = Math.ceil(dist(a, b, c, d) / 13);
  for (let i = 0; i <= count; i++) {
    const x = a + (c - a) * i / count, y = b + (d - b) * i / count;
    if (rawWater(x, y)) bridges.push({ x, y, angle: Math.atan2(d - b, c - a), post: i % 6 === 0 });
  }
}

/** Elevation in [0,1]; flattened near landmarks and roads so routes stay walkable. */
export function heightAt(x, y) {
  let h = fbm(x, y, 620, 4, 11);
  h += Math.max(0, (520 - y) / 520) * 0.34;                    // northern highlands
  h += Math.max(0, (dist(x, y, 3080, 2060) < 520 ? (520 - dist(x, y, 3080, 2060)) / 520 : 0)) * 0.18;
  const edge = Math.min(x, y, WORLD.w - x, WORLD.h - y);
  h += clamp((340 - edge) / 340, 0, 1) * 0.3;                 // rim mountains
  for (const l of LANDMARKS) {
    const d = dist(x, y, l.x, l.y);
    if (d < 300) h = h * (d / 300) + 0.52 * (1 - d / 300);
  }
  return clamp(h, 0, 1);
}

export function moistureAt(x, y) {
  let m = fbm(x, y, 540, 4, 31);
  m += clamp((x - 2500) / 1300, 0, 1) * -0.42;                 // dry east
  m += clamp((900 - x) / 900, 0, 1) * 0.16;                    // wet west
  if (dist(x, y, LAKE.x, LAKE.y) < 640) m += 0.22;
  return clamp(m, 0, 1);
}

/** Biome name for a point; drives colour, props, speed and ambience. */
export function biomeAt(x, y) {
  const water = waterAt(x, y);
  if (water) return water;
  if (rawWater(x, y) && roadDist(x, y) <= BRIDGE_HALF) return 'road';
  if (roadDist(x, y) < 30) return 'road';
  const h = heightAt(x, y), m = moistureAt(x, y);
  if (y < 470 + fbm(x, y, 380, 3, 55) * 190 && h > 0.42) return 'snow';
  if (h > 0.8) return 'rock';
  if (m < 0.3 && x > 2350) return 'desert';
  if (dist(x, y, LAKE.x, LAKE.y) < 520 || m > 0.66) return 'forest';
  if (m > 0.52) return 'woods';
  return 'meadow';
}

const HOUSES = [
  // Port Lumen (village) — walls, roof colour, size, chimney smoke
  { x: 660, y: 1980, w: 118, h: 92, roof: '#b5542f', wall: '#f2e3c6', smoke: true },
  { x: 850, y: 1960, w: 104, h: 86, roof: '#7a4a8c', wall: '#efe0d2', smoke: true },
  { x: 640, y: 2140, w: 96,  h: 80, roof: '#3f7d6b', wall: '#f4ead2', smoke: false },
  { x: 880, y: 2140, w: 128, h: 96, roof: '#a03d3d', wall: '#f6e8cc', smoke: true },
  { x: 760, y: 1900, w: 92,  h: 76, roof: '#c98a2d', wall: '#f1e2c4', smoke: false },
  // Windmill Farm barn + cottages
  { x: 2360, y: 1010, w: 150, h: 104, roof: '#8c3b2e', wall: '#e8d3ae', smoke: false },
  { x: 2620, y: 1020, w: 100, h: 82, roof: '#4a6fa5', wall: '#f2e6d0', smoke: true },
  { x: 2560, y: 780,  w: 92,  h: 76, roof: '#b5542f', wall: '#efe3c8', smoke: false },
];

export const NPC_DEFS = [
  { id: 'mira', name: 'Elder Mira', x: 800, y: 2040, cloak: '#7a4a8c', hair: '#e8e4da', role: 'elder',
    lines: ['Pip remembers his mother’s laugh. Yesterday he knew her name. Today, none of us do.',
            'She kept the Sunspire lit through the storm. When its light broke, seven memories fell as Starshards.',
            'Find them along the pilgrim road — M opens the map. Bring all seven to the altar, and dawn will remember her.'] },
  { id: 'bram', name: 'Bram the Smith', x: 900, y: 2075, cloak: '#8c4a2d', hair: '#4a3220', role: 'smith',
    lines: ['Wisps nest in the Ember Ruins. Click or press F to swing — twice fells one.',
            'Apples mend a heart. Moonpetals? My daughter collects those. Twelve, she says.'] },
  { id: 'sella', name: 'Sella the Fisher', x: 700, y: 2200, cloak: '#2d6b8c', hair: '#20303c', role: 'fisher',
    lines: ['The footbridges are safe for Ember. Off the road, deep water is yours to swim alone.',
            'Pip’s mother promised to take him fishing. I saved a place on my boat.'] },
  { id: 'pip', name: 'Pip', x: 830, y: 2190, cloak: '#c98a2d', hair: '#6b4423', role: 'child',
    lines: ['I tied seven knots so I wouldn’t forget her. I remember the knots.',
            'The horse is called Ember. Press E by her and she will carry you. Fast!',
            'I counted the road braziers once! Five of them. Light them all, go on, I dare you.'] },
  { id: 'orin', name: 'Hermit Orin', x: 1210, y: 820, cloak: '#3f6b4f', hair: '#d8d2c4', role: 'hermit',
    lines: ['Crystal Falls sings in a key only shards can hear. Take the one behind the water.',
            'Rain comes and goes. So do I. The road, though — the road stays.'] },
  { id: 'lyra', name: 'Lyra, Astronomer', x: 2810, y: 580, cloak: '#2d3a6b', hair: '#1c1c28', role: 'astro',
    lines: ['I charted the fall: grove, falls, frost, farm, here, arch and ruins. Seven lights.',
            'Come back at night. The observatory dome turns to follow the brightest star.'] },
];

/** Build every static prop and pickup for a seed. Pure data; rendering lives elsewhere. */
export function buildWorld(seed) {
  const rng = makeRng(seed);
  const props = [];       // trees, rocks, cacti, lamps, fences, flowers...
  const colliders = [];   // {x,y,r}
  const pickups = [];     // coins, petals, apples, shards
  const braziers = [];

  const clearOf = (x, y, r) => {
    if (waterAt(x, y) || roadDist(x, y) < 52) return false;
    for (const l of LANDMARKS) if (dist(x, y, l.x, l.y) < r) return false;
    for (const h of HOUSES) if (dist(x, y, h.x, h.y) < 118) return false;
    return true;
  };

  // Forests and scatter, density by biome.
  for (let i = 0; i < 2600; i++) {
    const x = 140 + rng() * (WORLD.w - 280), y = 140 + rng() * (WORLD.h - 280);
    const b = biomeAt(x, y);
    const roll = rng();
    if ((b === 'forest' && roll < 0.86) || (b === 'woods' && roll < 0.55) || (b === 'meadow' && roll < 0.13)) {
      if (!clearOf(x, y, 178)) continue;
      const pine = b === 'forest' || y < 900;
      props.push({ kind: pine ? 'pine' : 'oak', x, y, s: 0.8 + rng() * 0.65, hue: rng(), apple: !pine && rng() < 0.14 });
      colliders.push({ x, y: y + 6, r: 13 });
    } else if (b === 'snow' && roll < 0.5) {
      if (!clearOf(x, y, 160)) continue;
      props.push({ kind: 'snowpine', x, y, s: 0.8 + rng() * 0.6, hue: rng() });
      colliders.push({ x, y: y + 6, r: 13 });
    } else if (b === 'desert' && roll < 0.3) {
      if (!clearOf(x, y, 110)) continue;
      props.push({ kind: rng() < 0.6 ? 'cactus' : 'bones', x, y, s: 0.8 + rng() * 0.5, hue: rng() });
      colliders.push({ x, y, r: 11 });
    } else if ((b === 'rock' || b === 'snow') && roll < 0.55) {
      if (!clearOf(x, y, 90)) continue;
      props.push({ kind: 'rock', x, y, s: 0.7 + rng() * 1.1, hue: rng() });
      colliders.push({ x, y, r: 17 });
    }
  }
  // Flower drifts and grass tufts (pure decoration, no collision).
  for (let i = 0; i < 1500; i++) {
    const x = 120 + rng() * (WORLD.w - 240), y = 120 + rng() * (WORLD.h - 240);
    const b = biomeAt(x, y);
    if (b === 'meadow' || b === 'woods' || b === 'forest') {
      props.push({ kind: rng() < 0.42 ? 'flowers' : 'tuft', x, y, s: 0.7 + rng() * 0.8, hue: rng() });
    }
  }
  // Reeds around the lake, lily pads on it.
  for (let i = 0; i < 240; i++) {
    const a = rng() * Math.PI * 2, rr = 0.92 + rng() * 0.16;
    const x = LAKE.x + Math.cos(a) * LAKE.rx * rr, y = LAKE.y + Math.sin(a) * LAKE.ry * rr;
    props.push({ kind: 'reeds', x, y, s: 0.8 + rng() * 0.6, hue: rng() });
  }
  for (let i = 0; i < 70; i++) {
    const a = rng() * Math.PI * 2, rr = Math.sqrt(rng()) * 0.85;
    props.push({ kind: 'lily', x: LAKE.x + Math.cos(a) * LAKE.rx * rr, y: LAKE.y + Math.sin(a) * LAKE.ry * rr, s: 0.7 + rng() * 0.7, hue: rng() });
  }
  // Road lamps and signposts at junctions.
  for (const line of ROADS) {
    for (let i = 0; i + 1 < line.length; i++) {
      const [ax, ay] = line[i], [bx, by] = line[i + 1];
      const len = dist(ax, ay, bx, by), steps = Math.floor(len / 330);
      for (let sIdx = 1; sIdx <= steps; sIdx++) {
        const t = sIdx / (steps + 1);
        const x = ax + (bx - ax) * t + 44, y = ay + (by - ay) * t + 10;
        if (!waterAt(x, y)) { props.push({ kind: 'lamp', x, y, s: 1, hue: rng() }); colliders.push({ x, y, r: 8 }); }
      }
    }
  }
  for (const l of LANDMARKS) {
    props.push({ kind: 'sign', x: l.x + 96, y: l.y + 74, s: 1, hue: 0, label: l.name });
    colliders.push({ x: l.x + 96, y: l.y + 74, r: 9 });
  }
  // Houses and their colliders.
  for (const h of HOUSES) {
    props.push({ kind: 'house', ...h, s: 1, hue: rng() });
    colliders.push({ x: h.x, y: h.y + 8, r: Math.max(h.w, h.h) * 0.42 });
  }
  // Landmark structures are props too, drawn by kind in the renderer.
  for (const l of LANDMARKS) {
    if (l.kind === 'village') continue;
    props.push({ kind: l.kind, x: l.x, y: l.y, s: 1, hue: rng(), id: l.id });
    if (l.kind !== 'grove' && l.kind !== 'arch') colliders.push({ x: l.x, y: l.y + 10, r: 54 });
  }
  // Five braziers on the road (side quest: light them all).
  for (const [x, y] of [[1120, 1760], [1560, 1410], [2280, 1040], [1900, 1960], [2620, 2200]]) {
    braziers.push({ x, y, lit: false });
    colliders.push({ x, y, r: 14 });
  }
  // Starshards, one per marked landmark, slightly off the structure so they read clearly.
  for (const l of LANDMARKS) {
    if (l.shard) pickups.push({ kind: 'shard', id: l.id, x: l.x + 86, y: l.y + 52, taken: false });
  }
  // Coins along roads, moonpetals in wild places, apples under orchard oaks.
  for (let i = 0; i < 90; i++) {
    const line = ROADS[Math.floor(rng() * ROADS.length)];
    const seg = Math.floor(rng() * (line.length - 1));
    const t = rng();
    const x = line[seg][0] + (line[seg + 1][0] - line[seg][0]) * t + (rng() - 0.5) * 90;
    const y = line[seg][1] + (line[seg + 1][1] - line[seg][1]) * t + (rng() - 0.5) * 90;
    if (!waterAt(x, y)) pickups.push({ kind: 'coin', x, y, taken: false });
  }
  let petals = 0;
  while (petals < 16) {
    const x = 200 + rng() * (WORLD.w - 400), y = 200 + rng() * (WORLD.h - 400);
    const b = biomeAt(x, y);
    if (b === 'forest' || b === 'woods' || b === 'meadow') { pickups.push({ kind: 'petal', x, y, taken: false }); petals++; }
  }
  for (const p of props) if (p.kind === 'oak' && p.apple) pickups.push({ kind: 'apple', x: p.x + 26, y: p.y + 30, taken: false });

  props.sort((a, b) => a.y - b.y);
  return { props, colliders, pickups, braziers, houses: HOUSES };
}

/** Tile colour for the minimap / full map, sampled from the same biome logic. */
export function mapColor(x, y) {
  switch (biomeAt(x, y)) {
    case 'sea': case 'lake': case 'river': return '#3d7ea6';
    case 'snow': return '#eef2f4';
    case 'rock': return '#8d8578';
    case 'desert': return '#e3c184';
    case 'forest': return '#2f6b3e';
    case 'woods': return '#4a8a4e';
    case 'road': return '#c9a86a';
    default: return '#7fb45e';
  }
}

export { hash2 };
