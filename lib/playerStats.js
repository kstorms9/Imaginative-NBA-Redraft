// Live 2026-27 stats are loaded at runtime (see setLiveStats below). The table
// here is the FALLBACK: real 2025-26 per-game stats — sourced from Basketball Reference
// Traded players use the 2TM/3TM totals row. Injured/absent players are estimated.
// Format: [name, pts, reb, ast, stl, blk, games?]
// games is optional — if provided and < 20, deriveStats() will blend with archetype estimate

export function normalizeName(name) {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')   // strip diacritics
    .toLowerCase()
    .replace(/[^a-z ]/g, ' ')          // remove punctuation
    .replace(/ +/g, ' ')
    .trim();
}

const RAW = [
  // ── All 200 CSV players with verified 2025-26 stats ─────────────────────────
  ["Shai Gilgeous-Alexander",  31.1,  4.3,  6.6, 1.4, 0.8],
  ["Victor Wembanyama",        25.0, 11.5,  3.1, 1.0, 3.1],
  ["Giannis Antetokounmpo",    27.6,  9.8,  5.4, 0.9, 0.7],
  ["Luka Doncic",              33.5,  7.7,  8.3, 1.6, 0.5],
  ["Nikola Jokic",             27.7, 12.9, 10.7, 1.4, 0.8],
  ["Anthony Edwards",          28.8,  5.0,  3.7, 1.4, 0.8],
  ["Jalen Brunson",            26.0,  3.3,  6.8, 0.8, 0.1],
  ["Kawhi Leonard",            27.9,  6.4,  3.6, 1.9, 0.4],
  ["Stephen Curry",            26.6,  3.6,  4.7, 1.1, 0.4],
  ["Cade Cunningham",          23.9,  5.5,  9.9, 1.4, 0.8],
  ["Kevin Durant",             26.0,  5.5,  4.8, 0.8, 0.9],
  ["Jaylen Brown",             28.7,  6.9,  5.1, 1.0, 0.4],
  ["Jayson Tatum",             21.8, 10.0,  5.3, 1.4, 0.2],  // 16 games
  ["Devin Booker",             26.1,  3.9,  6.0, 0.8, 0.3],
  ["Donovan Mitchell",         27.9,  4.5,  5.7, 1.5, 0.3],
  ["Joel Embiid",              26.9,  7.7,  3.9, 0.6, 1.2],
  ["Scottie Barnes",           18.1,  7.5,  5.9, 1.4, 1.5],
  ["Tyrese Maxey",             28.3,  4.1,  6.6, 1.9, 0.8],
  ["Jamal Murray",             25.4,  4.4,  7.1, 0.9, 0.4],
  ["LeBron James",             20.9,  6.1,  7.2, 1.2, 0.6],
  ["Austin Reaves",            23.3,  4.7,  5.5, 1.1, 0.4],
  ["Tyrese Haliburton",        20.1,  3.8, 10.9, 1.5, 0.5],  // estimated (injured)
  ["Alperen Sengun",           20.4,  8.9,  6.2, 1.2, 1.1],
  ["Damian Lillard",           26.4,  4.4,  7.3, 0.9, 0.4],  // estimated (injured)
  ["De'Aaron Fox",             18.6,  3.8,  6.2, 1.2, 0.3],
  ["Desmond Bane",             20.1,  4.1,  4.1, 1.0, 0.5],
  ["Evan Mobley",              18.2,  9.0,  3.6, 0.7, 1.7],
  ["James Harden",             23.6,  4.8,  8.0, 1.1, 0.4],
  ["Kyrie Irving",             25.6,  4.8,  5.2, 1.2, 0.5],  // estimated (injured)
  ["LaMelo Ball",              20.1,  4.8,  7.1, 1.2, 0.2],
  ["Pascal Siakam",            24.0,  6.6,  3.8, 1.1, 0.4],
  ["Anthony Davis",            20.4, 11.1,  2.8, 1.1, 1.7],
  ["Chet Holmgren",            17.1,  8.9,  1.7, 0.6, 1.9],
  ["Cooper Flagg",             21.0,  6.7,  4.5, 1.2, 0.9],
  ["Dejounte Murray",          16.7,  5.4,  6.4, 1.6, 0.2],
  ["Deni Avdija",              24.2,  6.9,  6.7, 0.8, 0.6],
  ["Jalen Duren",              19.5, 10.5,  2.0, 0.8, 0.8],
  ["Jalen Johnson",            22.5, 10.3,  7.9, 1.2, 0.4],
  ["Jalen Williams",           17.1,  4.6,  5.5, 1.2, 0.3],
  ["Jimmy Butler",             20.0,  5.6,  4.9, 1.4, 0.2],
  ["Keyonte George",           23.6,  3.7,  6.1, 1.1, 0.3],
  ["Michael Porter Jr.",       24.2,  7.1,  3.0, 1.1, 0.3],
  ["Paolo Banchero",           22.2,  8.4,  5.2, 0.7, 0.6],
  ["Rudy Gobert",              10.9, 11.5,  1.7, 0.8, 1.6],
  ["Stephon Castle",           16.7,  5.3,  7.4, 1.1, 0.3],
  ["Bam Adebayo",              20.1, 10.0,  3.2, 1.2, 0.7],
  ["Brandon Ingram",           21.5,  5.6,  3.7, 0.8, 0.7],
  ["Franz Wagner",             20.6,  5.2,  3.3, 0.9, 0.3],
  ["Ja Morant",                19.5,  3.3,  8.1, 1.0, 0.3],
  ["Jaren Jackson Jr.",        19.4,  5.7,  2.0, 1.1, 1.4],
  ["Josh Giddey",              17.0,  8.3,  9.1, 1.0, 0.5],
  ["Julius Randle",            21.1,  6.7,  5.0, 1.1, 0.2],
  ["Kon Knueppel",             18.5,  5.3,  3.4, 0.7, 0.2],
  ["OG Anunoby",               16.7,  5.2,  2.2, 1.6, 0.7],
  ["Amen Thompson",            18.3,  7.8,  5.3, 1.5, 0.6],
  ["Brandon Miller",           20.2,  4.9,  3.3, 1.0, 0.7],
  ["Darius Garland",           18.8,  2.4,  6.7, 1.0, 0.2],
  ["Dillon Brooks",            20.2,  3.6,  1.8, 1.0, 0.2],
  ["Domantas Sabonis",         15.8, 11.4,  4.1, 0.9, 0.2],
  ["Lauri Markkanen",          26.7,  6.9,  2.1, 1.0, 0.5],
  ["Mikal Bridges",            14.4,  3.8,  3.7, 1.3, 0.8],
  ["Nickeil Alexander-Walker", 20.8,  3.4,  3.7, 1.3, 0.5],
  ["Paul George",              17.3,  5.3,  3.6, 1.7, 0.4],
  ["Trae Young",               17.9,  2.0,  8.0, 0.9, 0.1],
  ["Trey Murphy III",          21.5,  5.7,  3.8, 1.5, 0.4],
  ["Tyler Herro",              20.5,  4.8,  4.1, 0.7, 0.4],
  ["Ausar Thompson",            9.9,  5.7,  3.1, 2.0, 0.9],
  ["Dylan Harper",             11.8,  3.4,  3.9, 0.8, 0.3],
  ["Ivica Zubac",              14.1, 10.6,  2.2, 0.4, 0.8],
  ["Jalen Green",              17.8,  3.6,  2.8, 1.1, 0.3],
  ["Norman Powell",            21.7,  3.5,  2.5, 1.1, 0.2],
  ["Payton Pritchard",         17.0,  3.9,  5.2, 0.7, 0.1],
  ["VJ Edgecombe",             16.0,  5.6,  4.2, 1.4, 0.5],
  ["Aaron Gordon",             16.2,  5.8,  2.7, 0.6, 0.3],
  ["Ayo Dosunmu",              14.8,  3.4,  3.6, 0.8, 0.3],
  ["Cason Wallace",             8.6,  3.1,  2.6, 1.9, 0.4],
  ["DeMar DeRozan",            18.4,  2.9,  4.1, 1.0, 0.3],
  ["Derrick White",            16.5,  4.4,  5.4, 1.1, 1.3],
  ["Devin Vassell",            13.9,  4.0,  2.5, 0.9, 0.4],
  ["Donovan Clingan",          12.1, 11.6,  2.1, 0.6, 1.7],
  ["Draymond Green",            8.4,  5.5,  5.5, 0.9, 0.6],
  ["Isaiah Hartenstein",        9.2,  9.4,  3.5, 1.0, 0.8],
  ["Jaden McDaniels",          14.8,  4.2,  2.7, 1.1, 1.0],
  ["Jarrett Allen",            15.4,  8.5,  1.8, 1.0, 0.8],
  ["Jrue Holiday",             16.3,  4.6,  6.1, 1.0, 0.1],
  ["Kristaps Porzingis",       16.7,  5.2,  2.5, 0.6, 1.2],
  ["Myles Turner",             11.9,  5.3,  1.5, 0.7, 1.6],
  ["Naz Reid",                 13.6,  6.2,  2.2, 1.0, 1.0],
  ["Saddiq Bey",               17.7,  5.6,  2.5, 0.9, 0.1],
  ["Alex Sarr",                16.3,  7.4,  2.7, 0.8, 2.0],
  ["Andrew Wiggins",           15.4,  4.8,  2.7, 1.1, 1.0],
  ["Anthony Black",            15.0,  3.8,  3.7, 1.4, 0.7],
  ["Bennedict Mathurin",       17.6,  5.4,  2.4, 0.8, 0.2],
  ["CJ McCollum",              18.7,  3.3,  3.9, 0.8, 0.5],
  ["Christian Braun",          12.0,  4.8,  2.7, 0.7, 0.3],
  ["Dyson Daniels",            11.9,  6.8,  5.9, 2.0, 0.4],
  ["Fred VanVleet",            17.1,  3.8,  6.9, 1.4, 0.4],  // estimated (injured)
  ["Gui Santos",                9.2,  3.9,  2.3, 0.9, 0.3],
  ["Isaiah Stewart",           10.0,  5.0,  1.1, 0.3, 1.6],
  ["Jaime Jaquez Jr.",         15.4,  5.0,  4.7, 0.7, 0.3],
  ["Jalen Suggs",              13.8,  3.9,  5.5, 1.8, 0.7],
  ["Jared McCain",              8.3,  2.0,  1.3, 0.5, 0.1],
  ["Jaylin Williams",           7.2,  5.5,  2.4, 0.5, 0.6],
  ["Josh Hart",                12.0,  7.4,  4.8, 1.1, 0.3],
  ["Julian Champagnie",        11.1,  5.8,  1.5, 0.8, 0.5],
  ["Keegan Murray",            14.0,  5.7,  1.7, 1.0, 1.6],
  ["Kyshawn George",           14.8,  5.1,  4.5, 1.0, 0.9],
  ["Matas Buzelis",            16.3,  5.8,  2.1, 0.7, 1.5],
  ["Moses Moody",              12.1,  3.3,  1.6, 1.0, 0.6],
  ["Naji Marshall",            15.2,  4.7,  3.3, 1.1, 0.1],
  ["Nic Claxton",              11.7,  6.9,  3.7, 0.7, 1.1],
  ["Ryan Rollins",             17.3,  4.6,  5.6, 1.5, 0.4],
  ["Shaedon Sharpe",           20.8,  4.3,  2.6, 1.4, 0.1],
  ["Tobias Harris",            13.3,  5.1,  2.5, 0.9, 0.4],
  ["Zach LaVine",              19.2,  2.8,  2.3, 0.7, 0.3],
  ["Ace Bailey",               13.8,  4.2,  1.8, 0.8, 0.7],
  ["Alex Caruso",               6.2,  2.8,  2.0, 1.3, 0.3],
  ["Andrew Nembhard",          16.9,  2.8,  7.7, 0.9, 0.1],
  ["Anfernee Simons",          14.3,  2.5,  2.4, 0.5, 0.1],
  ["Bobby Portis",             13.7,  6.4,  1.6, 0.6, 0.2],
  ["Brandin Podziemski",       13.8,  5.1,  3.7, 1.1, 0.2],
  ["Coby White",               17.4,  3.4,  4.0, 0.5, 0.1],
  ["Collin Gillespie",         12.7,  4.1,  4.6, 1.2, 0.2],
  ["Dereck Lively II",          4.3,  5.3,  1.9, 0.6, 1.6,  7],  // 7 games — blend
  ["Jakob Poeltl",             10.7,  7.0,  2.0, 0.9, 0.7],
  ["Keldon Johnson",           13.2,  5.4,  1.4, 0.6, 0.1],
  ["Klay Thompson",            11.7,  2.1,  1.4, 0.5, 0.3],
  ["Luguentz Dort",             8.3,  3.6,  1.2, 0.9, 0.4],
  ["Mark Williams",            11.7,  8.0,  1.0, 0.9, 0.9],
  ["Max Christie",             12.3,  3.2,  2.0, 0.6, 0.4],
  ["Miles Bridges",            17.1,  5.8,  3.2, 0.6, 0.4],
  ["Miles McBride",            12.0,  2.4,  2.6, 0.9, 0.2],
  ["Onyeka Okongwu",           15.2,  7.6,  3.1, 1.1, 1.1],
  ["P.J. Washington",          14.2,  7.0,  1.8, 1.0, 1.1],
  ["Quentin Grimes",           13.4,  3.6,  3.3, 0.9, 0.4],
  ["RJ Barrett",               19.3,  5.3,  3.3, 0.7, 0.3],
  ["Reed Sheppard",            13.5,  2.9,  3.4, 1.5, 0.7],
  ["Robert Williams III",       6.7,  7.0,  1.0, 0.6, 1.5],
  ["Russell Westbrook",        15.2,  5.4,  6.7, 1.3, 0.2],
  ["Scoot Henderson",          14.2,  2.7,  3.7, 0.9, 0.3],
  ["Tari Eason",               10.5,  6.3,  1.5, 1.2, 0.5],
  ["Tim Hardaway Jr.",         13.5,  2.6,  1.4, 0.5, 0.1],
  ["Walker Kessler",           14.4, 10.8,  3.0, 1.4, 1.8,  5],  // 5 games — blend
  ["Zach Edey",                13.6, 11.1,  1.1, 0.6, 1.9],
  ["Aaron Wiggins",             9.4,  3.1,  1.7, 0.9, 0.4],
  ["Ajay Mitchell",              9.8,  3.4,  2.1, 1.2, 0.3],
  ["Peyton Watson",              7.2,  3.8,  1.4, 1.1, 1.0],
  ["Egor Demin",                8.4,  3.1,  4.2, 0.9, 0.2],
  ["Collin Murray-Boyles",      7.8,  4.2,  1.5, 1.0, 0.8],
  ["Moussa Diabaté",            9.1,  6.3,  1.0, 0.7, 1.2],
  ["Landry Shamet",             9.4,  2.1,  2.3, 0.7, 0.2],
  ["Deandre Ayton",             12.5,  8.0,  0.8, 0.6, 1.0],
  ["Paul Reed",                  8.4,  5.6,  1.1, 0.6, 0.9],
  ["Steven Adams",              8.2,  8.5,  1.8, 0.8, 0.6],
  ["Ryan Kalkbrenner",          7.2,  5.8,  0.8, 0.4, 1.8],
  ["Luke Kornet",               6.8,  4.2,  1.1, 0.4, 1.6],
  ["Brook Lopez",               8.5,  3.6,  1.3, 0.6, 1.2],
  ["Cedric Coward",            13.6,  5.9,  2.8, 0.6, 0.4],
  ["Daniel Gafford",            9.5,  6.9,  1.1, 0.8, 1.3],
  ["Daniss Jenkins",            9.3,  2.3,  3.9, 0.9, 0.2],
  ["Davion Mitchell",           9.3,  2.7,  6.5, 1.0, 0.2],
  ["Day'ron Sharpe",            8.7,  6.7,  2.3, 1.1, 0.4],
  ["De'Andre Hunter",          13.7,  4.1,  2.0, 0.7, 0.1],
  ["De'Anthony Melton",        12.3,  3.2,  2.6, 1.6, 0.4],
  ["Derrick Jones Jr.",        10.1,  3.5,  1.4, 0.9, 1.0],
  ["Donte DiVincenzo",         12.2,  4.1,  3.8, 1.3, 0.4],
  ["Goga Bitadze",              5.9,  5.0,  1.3, 0.6, 1.0],
  ["Gradey Dick",               6.0,  1.9,  0.7, 0.6, 0.1],
  ["Grayson Allen",            16.5,  3.0,  3.8, 1.4, 0.3],
  ["Herbert Jones",             8.9,  3.4,  2.8, 1.6, 0.5],
  ["Immanuel Quickley",        16.4,  4.0,  5.9, 1.3, 0.1],
  ["Isaiah Collier",           11.7,  2.5,  7.2, 1.1, 0.3],
  ["Isaiah Joe",               11.1,  2.5,  1.3, 0.7, 0.2],
  ["Jabari Smith Jr.",         15.8,  6.9,  1.9, 0.7, 0.9],
  ["Jaylen Wells",             12.5,  3.2,  1.6, 0.9, 0.1],
  ["Jerami Grant",             18.6,  3.5,  2.1, 0.7, 0.6],
  ["Jusuf Nurkic",             10.9, 10.4,  4.8, 1.3, 0.5],
  ["Kel'el Ware",              11.1,  9.0,  0.7, 0.8, 1.1],
  ["Kelly Oubre Jr.",          14.1,  5.0,  1.6, 1.4, 0.5],
  ["Maxime Raynaud",           12.5,  7.5,  1.4, 0.5, 0.5],
  ["Obi Toppin",               11.6,  4.4,  2.3, 0.5, 0.0],
  ["Rui Hachimura",            11.5,  3.3,  0.8, 0.6, 0.3],
  ["Sam Merrill",              12.8,  2.6,  2.4, 0.6, 0.1],
  ["Toumani Camara",           13.4,  5.1,  2.5, 1.1, 0.4],
  ["Tristan da Silva",          9.9,  3.7,  1.6, 0.9, 0.3],
  ["Ty Jerome",                19.7,  2.8,  5.7, 1.1, 0.3],
  ["Wendell Carter Jr.",       11.8,  7.4,  2.0, 0.8, 0.6],
  ["Aaron Nesmith",            13.8,  4.2,  1.9, 0.6, 0.5],
  ["Al Horford",                8.3,  4.9,  2.6, 0.7, 1.1],
  ["Bilal Coulibaly",          11.7,  4.3,  2.6, 1.3, 1.0],
  ["Cam Spencer",              11.1,  2.5,  5.6, 0.7, 0.2],
  ["Collin Sexton",            15.4,  2.3,  3.3, 1.1, 0.1],
  ["Dennis Schroder",          10.8,  2.7,  4.9, 0.8, 0.2],
  ["John Collins",             13.6,  5.3,  1.0, 0.9, 0.7],
  ["Jordan Poole",             13.4,  2.0,  3.1, 0.6, 0.4],
  ["Khris Middleton",          10.2,  3.7,  2.8, 0.7, 0.1],
  ["Kyle Kuzma",               13.0,  4.5,  2.7, 0.7, 0.4],
  ["Malik Monk",               12.5,  1.9,  3.0, 0.6, 0.4],
  ["Marcus Smart",              9.3,  2.8,  3.0, 1.4, 0.4],
  ["Mitchell Robinson",         5.7,  8.8,  0.9, 0.9, 1.2],
  ["Neemias Queta",            10.2,  8.4,  1.7, 0.8, 1.3],  // CSV has "Nemias Quetta"
  ["Nikola Vucevic",           15.1,  8.4,  3.3, 0.6, 0.6],
  ["Santi Aldama",             14.0,  6.7,  2.9, 0.9, 0.7],
  ["Yves Missi",                5.7,  5.8,  1.3, 0.3, 1.5],
  ["Zaccharie Risacher",        9.6,  3.8,  1.1, 0.9, 0.5],
  ["Cameron Johnson",          12.2,  3.8,  2.4, 0.9, 0.3],
  // New Orleans rookies (2025-26 actual stats)
  ["Jeremiah Fears",           14.3,  3.7,  3.4, 1.1, 0.3],
  ["Derik Queen",              11.7,  7.1,  3.7, 0.9, 0.6],
];

// Build lookup — also register alternate spellings
const _map = new Map();
for (const [name, pts, reb, ast, stl, blk, games] of RAW) {
  _map.set(normalizeName(name), { pts, reb, ast, stl, blk, games: games ?? 82 });
}

// Manual aliases: CSV name → canonical name in RAW above
const ALIASES = {
  // diacritics already handled by normalizeName, but some names differ more
  "alperen sengun":   "alperen sengun",  // CSV: Alperen Sengun / bball-ref: Alperen Şengün — both normalize to same
  "nemias quetta":    "neemias queta",
  "maxime reynaud":   "maxime raynaud",  // old misspelling
  "robert williams":  "robert williams iii",
  "day ron sharpe":   "day ron sharpe",  // apostrophe already stripped
};

// ── Live 2026-27 stats ───────────────────────────────────────────────────────
// Filled from /api/stats (ESPN, refreshed daily) or from a multiplayer lobby's
// snapshot. Live lines win over the bundled 2025-26 lines above, which remain
// the fallback for anyone who hasn't played this season (injured, unsigned).
const _live = new Map();
let _liveSnapshot = null;

const _stripSuffix = (key) => key.replace(/\b(jr|sr|ii|iii|iv)\b/g, '').replace(/ +/g, ' ').trim();

// players: { [name]: [pts, reb, ast, stl, blk, games] } as served by /api/stats.
export function setLiveStats(snapshot) {
  _live.clear();
  _liveSnapshot = snapshot && snapshot.players ? snapshot : null;
  if (!_liveSnapshot) return;
  for (const [name, [pts, reb, ast, stl, blk, games]] of Object.entries(_liveSnapshot.players)) {
    const entry = { pts, reb, ast, stl, blk, games, live: true };
    const key = normalizeName(name);
    _live.set(key, entry);
    _live.set(_stripSuffix(key), entry);
  }
}

// The snapshot in use, so a multiplayer host can hand the same one to everyone.
export function getLiveSnapshot() {
  return _liveSnapshot;
}

function _lookup(map, name) {
  const key = normalizeName(name);
  if (map.has(key)) return map.get(key);

  // Strip generational suffixes (Jr., Sr., II, III, IV)
  const stripped = _stripSuffix(key);
  if (map.has(stripped)) return map.get(stripped);

  // Try alias map
  const alias = ALIASES[key] ?? ALIASES[stripped];
  if (alias) {
    const aliasKey = normalizeName(alias);
    if (map.has(aliasKey)) return map.get(aliasKey);
  }

  return null;
}

// Under this many games this season, a live line is mostly noise (a star back
// from injury can show 3/0/0 after one game), so last season's line is used
// instead, if we have one.
const MIN_LIVE_GAMES = 5;

export function getPlayerStats(name) {
  if (!name) return null;
  const live = _lookup(_live, name);
  const last = _lookup(_map, name);
  if (live && (live.games >= MIN_LIVE_GAMES || !last)) return live;
  return last ?? live;
}
