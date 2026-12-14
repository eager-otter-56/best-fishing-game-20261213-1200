// EMBERSONAR — content data. Every count the game advertises is computed
// from these tables: 6 lakes, 36 species, 12 lures, 12 orders, 4 upgrade
// tracks x 3 tiers. Pure data, no DOM, imported by core, renderer and tests.

// Species tuple: [name, shape, layer, rarity, cmMin, cmMax, kgMax, $/kg,
//                 body, belly, accent, pattern, lakes]
// layer: 0 surface, 1 mid-water, 2 deep, 3 bottom. rarity 1..5.
// lakes: string of lake indices where the species can be caught.
const SP = [
  ['Yellow Perch',      'deep',  0, 1, 14, 38,  1.1,  14, '#e8b93c', '#f7e7b0', '#3d6b35', 'stripes', '0123'],
  ['Bluegill',          'round', 0, 1, 12, 30,  0.9,  12, '#3f7f9e', '#e8d98a', '#1d3f5e', 'speck',   '012'],
  ['Pumpkinseed',       'round', 0, 1, 12, 28,  0.7,  13, '#d97b2f', '#f2d06b', '#2f6b8f', 'spots',   '01'],
  ['Black Crappie',     'deep',  1, 1, 18, 42,  1.6,  16, '#8fa3a8', '#e6ecea', '#2c3e42', 'spots',   '0123'],
  ['Golden Shiner',     'torp',  0, 1, 10, 30,  0.5,   8, '#d9b84a', '#f7ecc0', '#8a6d1f', 'band',    '012'],
  ['Rainbow Smelt',     'torp',  1, 1, 12, 32,  0.4,   9, '#b9d6dd', '#f2f7f5', '#7fb3c8', 'band',    '1234'],
  ['Rock Bass',         'deep',  0, 1, 14, 32,  0.8,  11, '#7a6a4f', '#d8c9a3', '#4a3b26', 'spots',   '012'],
  ['Green Sunfish',     'round', 0, 1, 12, 28,  0.6,  10, '#4f7d4a', '#e3d97e', '#274a63', 'speck',   '01'],
  ['Brook Trout',       'torp',  0, 2, 20, 55,  2.2,  30, '#4a6b4f', '#e8a35c', '#c93b2e', 'spots',   '0124'],
  ['Rainbow Trout',     'torp',  1, 2, 25, 70,  4.5,  28, '#7d9b8a', '#f0e6da', '#d94f70', 'band',   '012345'],
  ['Brown Trout',       'torp',  1, 2, 25, 75,  5.0,  30, '#8a6d3b', '#e8d9ae', '#3b2c17', 'spots',   '123'],
  ['Arctic Grayling',   'deep',  0, 2, 22, 48,  1.8,  34, '#6b7f9e', '#d9e2ee', '#8a4f9e', 'spots',   '24'],
  ['Kokanee Salmon',    'torp',  1, 2, 24, 55,  2.4,  32, '#9eb3ba', '#eef3f2', '#c93b2e', 'none',    '234'],
  ['Cisco',             'torp',  1, 1, 20, 45,  1.4,  15, '#a8bfc9', '#f0f4f2', '#5e7d8a', 'band',   '12345'],
  ['Whitefish',         'torp',  2, 2, 30, 65,  3.6,  26, '#b8c4c2', '#f4f6f0', '#6b7d78', 'speck',   '2345'],
  ['Walleye',           'pike',  2, 2, 30, 80,  6.0,  38, '#8a7d3b', '#e8e0b8', '#4a421f', 'saddle', '012345'],
  ['Sauger',            'pike',  2, 2, 25, 60,  3.2,  34, '#7d6b45', '#e0d3a8', '#3d3018', 'saddle',  '123'],
  ['Northern Pike',     'pike',  1, 3, 45, 120, 12.0, 36, '#4f6b35', '#d9e2b0', '#e8e8c9', 'spots',  '012345'],
  ['Chain Pickerel',    'pike',  0, 2, 30, 70,  3.0,  24, '#5e7d3b', '#e6ecc0', '#2c4218', 'stripes', '01'],
  ['Largemouth Bass',   'deep',  1, 2, 25, 65,  5.5,  30, '#5e7d45', '#eef0d8', '#2c421f', 'band',    '012'],
  ['Smallmouth Bass',   'deep',  1, 2, 25, 60,  4.2,  32, '#8a7d4f', '#f0e6c9', '#5e4a26', 'stripes', '0123'],
  ['Arctic Char',       'torp',  2, 3, 30, 85,  7.0,  52, '#5e6b7d', '#e86b3b', '#f2d06b', 'spots',   '245'],
  ['Lake Trout',        'torp',  2, 3, 40, 110, 14.0, 48, '#5e6b5e', '#d9e2d0', '#e8e8da', 'spots',   '2345'],
  ['Splake',            'torp',  1, 3, 30, 70,  5.0,  44, '#6b7d5e', '#e8b06b', '#c93b2e', 'spots',  '345'],
  ['Tiger Trout',       'torp',  1, 4, 28, 65,  4.0,  70, '#9e7d35', '#f2e2ae', '#3d2c10', 'saddle',  '34'],
  ['Burbot',            'eel',   3, 3, 40, 110,  9.0,  40, '#6b5e3b', '#d9cba3', '#33290f', 'saddle',  '2345'],
  ['Channel Catfish',   'cat',   3, 2, 35, 95,  9.5,  22, '#6b7d8a', '#e2e8ea', '#3d4a52', 'spots',   '0123'],
  ['Yellow Bullhead',   'cat',   3, 1, 18, 42,  1.5,  14, '#8a6d2f', '#f2e29e', '#4a3a12', 'none',    '012'],
  ['Common Carp',       'deep',  3, 2, 35, 95, 14.0, 16, '#9e7d3b', '#e8d9ae', '#5e4517', 'speck',   '0123'],
  ['White Sucker',      'torp',  3, 1, 25, 60,  3.0,  10, '#9e8a6b', '#efe6d4', '#5e4a30', 'none',   '012345'],
  ['Freshwater Drum',   'deep',  2, 2, 30, 80,  8.0,  20, '#8a949e', '#eef0f2', '#4a545e', 'stripes', '123'],
  ['Bowfin',            'eel',   1, 3, 40, 85,  7.5,  34, '#5e6b3b', '#c9d69e', '#1d2c10', 'spots',   '12'],
  ['Muskellunge',      'pike',  1, 4, 60, 140, 20.0, 64, '#7d8a6b', '#e8ecd4', '#3d4a2c', 'stripes', '34'],
  ['Inconnu',           'torp',  2, 4, 50, 120, 16.0, 72, '#a8b8c4', '#f4f8fa', '#5e7d99', 'none',    '45'],
  ['Aurora Trout',      'torp',  1, 5, 35, 80,  6.5, 160, '#3b5e8a', '#7de8c9', '#e86bd9', 'spots',   '45'],
  ['Ember King',        'sturg', 3, 5, 90, 220, 55.0, 120, '#1d3a8a', '#ff7a1a', '#ffd54f', 'spots',   '5'],
];

export const SPECIES = SP.map((s, i) => ({
  id: i, name: s[0], shape: s[1], layer: s[2], rarity: s[3],
  cmMin: s[4], cmMax: s[5], kgMax: s[6], ppk: s[7],
  body: s[8], belly: s[9], accent: s[10], pattern: s[11],
  lakes: s[12].split('').map(Number),
}));

export const LAYERS = ['SURFACE', 'MID-WATER', 'DEEP', 'BOTTOM'];
export const RARITY_NAMES = ['', 'COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY'];
export const RARITY_COLORS = ['', '#b8cdd9', '#7de89e', '#4fc3f7', '#c98af7', '#ffd54f'];

// 6 dusk lakes: deeper and richer pools as you travel. `ice` is the cast
// distance the spot demands (kept as the drill/cast difficulty stat).
export const LAKES = [
  { name: 'MIRROR LAKE',        depth: 8,  temp: 18.4, ice: 42, travel: 0,   sky: '#ffb37a', note: 'Shallow panfish water. Learn the sonar here.' },
  { name: 'PINE HOLLOW',        depth: 12, temp: 17.1, ice: 55, travel: 40,  sky: '#ff9e6b', note: 'Trout and pickerel under the pines.' },
  { name: 'EMBER BAY',          depth: 16, temp: 16.2, ice: 68, travel: 90,  sky: '#ff8c5e', note: 'The bay burns orange at 18:00. Walleye run deep.' },
  { name: 'WOLF CREEK',         depth: 20, temp: 15.0, ice: 80, travel: 160, sky: '#f97e63', note: 'Reservoir predators. Bring a stronger line.' },
  { name: 'VELVET DEEP',        depth: 26, temp: 13.8, ice: 95, travel: 260, sky: '#e86a7a', note: 'Char, inconnu — and a trout that glows.' },
  { name: 'GOLDFALL HEART',     depth: 34, temp: 12.5, ice: 120, travel: 420, sky: '#d95f8e', note: 'The Ember King sleeps on the bottom.' },
];

// 12 lures: layer bias (-1 = any), size bias (-1 small, 0 any, 1 big),
// rarity boost shifts the species roll toward rarer fish.
export const LURES = [
  { name: 'Tin Teardrop',    color: '#c9d6dd', layer: -1, size: -1, rare: 0.00, price: 0,   glow: false },
  { name: 'Glow Jig',        color: '#7de89e', layer: 0,  size: -1, rare: 0.05, price: 25,  glow: true },
  { name: 'Copper Spoon',    color: '#d97b2f', layer: 1,  size: 0,  rare: 0.05, price: 35,  glow: false },
  { name: 'Minnow Plug',     color: '#4fc3f7', layer: 1,  size: 0,  rare: 0.08, price: 55,  glow: false },
  { name: 'Bloodworm Rig',   color: '#c93b2e', layer: 3,  size: -1, rare: 0.05, price: 45,  glow: false },
  { name: 'Perch Blade',     color: '#e8b93c', layer: 0,  size: 0,  rare: 0.10, price: 70,  glow: false },
  { name: 'UV Dart',         color: '#c98af7', layer: 2,  size: 0,  rare: 0.14, price: 95,  glow: true },
  { name: 'Herring Swimbait',color: '#8fa3a8', layer: 1,  size: 1,  rare: 0.12, price: 120, glow: false },
  { name: 'Bottom Crawler',  color: '#6b5e3b', layer: 3,  size: 1,  rare: 0.16, price: 140, glow: false },
  { name: 'Aurora Flasher',  color: '#7de8c9', layer: 2,  size: 1,  rare: 0.22, price: 190, glow: true },
  { name: 'King Spoon',     color: '#ffd54f', layer: 3,  size: 1,  rare: 0.30, price: 280, glow: false },
  { name: 'Ember Shad',      color: '#ff6b35', layer: -1, size: 1,  rare: 0.26, price: 240, glow: true },
];

// 4 upgrade tracks x 3 tiers (tier 0 is the starting kit, price 0).
export const UPGRADES = {
  rod:   { label: 'ROD',   tiers: [
    { name: 'Fiberglass Stick', stat: 1.0, price: 0 },
    { name: 'Carbon Pier Rod',  stat: 1.35, price: 150 },
    { name: 'Tournament Noodle',stat: 1.8, price: 380 } ] },
  line:  { label: 'LINE',  tiers: [
    { name: '4 kg Mono',        stat: 4,  price: 0 },
    { name: '9 kg Braid',       stat: 9,  price: 130 },
    { name: '18 kg Ember Braid',stat: 18, price: 340 } ] },
  auger: { label: 'CAST',  tiers: [
    { name: 'Short Cast',       stat: 1.0, price: 0 },
    { name: 'Long Cast',        stat: 1.9, price: 140 },
    { name: 'Tournament Cast',  stat: 3.2, price: 360 } ] },
  sonar: { label: 'SONAR', tiers: [
    { name: 'Pocket Flasher',   stat: 1.0, price: 0 },
    { name: 'Cone Sonar',       stat: 1.5, price: 170 },
    { name: 'Ember Array',      stat: 2.2, price: 430 } ] },
};
export const UPGRADE_KEYS = ['rod', 'line', 'auger', 'sonar'];

// 12 orders: kind 'species' (catch one), 'weight' (any fish >= kg),
// 'count' (catch n fish in a day), 'rarity' (catch rarity >= r).
export const ORDERS = [
  { text: 'Catch a Yellow Perch',        kind: 'species', species: 'Yellow Perch', reward: 60 },
  { text: 'Catch any fish over 3 kg',    kind: 'weight',  kg: 3,  reward: 90 },
  { text: 'Land 8 fish in one day',      kind: 'count',   n: 8,   reward: 120 },
  { text: 'Catch a Walleye',             kind: 'species', species: 'Walleye', reward: 140 },
  { text: 'Catch a Northern Pike',       kind: 'species', species: 'Northern Pike', reward: 180 },
  { text: 'Catch any fish over 8 kg',    kind: 'weight',  kg: 8,  reward: 240 },
  { text: 'Catch a RARE (3-star) fish',  kind: 'rarity',  r: 3,   reward: 200 },
  { text: 'Land 14 fish in one day',     kind: 'count',   n: 14,  reward: 300 },
  { text: 'Catch a Lake Trout',          kind: 'species', species: 'Lake Trout', reward: 320 },
  { text: 'Catch an EPIC (4-star) fish', kind: 'rarity',  r: 4,   reward: 450 },
  { text: 'Catch any fish over 15 kg',   kind: 'weight',  kg: 15, reward: 600 },
  { text: 'Catch a LEGENDARY fish',      kind: 'rarity',  r: 5,   reward: 1200 },
];

// `snow` is now drifting ember/sparkle density in the dusk air.
export const WEATHERS = [
  { name: 'CLEAR DUSK',    bite: 1.0,  snow: 0.35, wind: 0.2 },
  { name: 'GOLDEN HOUR',   bite: 1.15, snow: 0.7,  wind: 0.3 },
  { name: 'OVERCAST',      bite: 1.25, snow: 0.15, wind: 0.4 },
  { name: 'EVENING WIND',  bite: 0.85, snow: 0.4,  wind: 1.0 },
  { name: 'SUMMER STORM',  bite: 0.65, snow: 1.0,  wind: 1.0 },
  { name: 'EMBER NIGHT',   bite: 1.4,  snow: 0.9,  wind: 0.1 },
];

export const SEASON_DAYS = 7;
export const DAY_START_MIN = 6 * 60;   // 06:00
export const DAY_END_MIN = 18 * 60;    // 18:00
export const START_MONEY = 120;

export const COUNTS = {
  lakes: LAKES.length,
  species: SPECIES.length,
  lures: LURES.length,
  orders: ORDERS.length,
};
