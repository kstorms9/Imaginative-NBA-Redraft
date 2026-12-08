import { useEffect, useState, useRef, useCallback } from 'react';
import Papa from 'papaparse';
import { getPlayerStats, setLiveStats, getLiveSnapshot } from '../lib/playerStats';
import { getHeadshotUrl } from '../lib/playerHeadshots';
import { db, authReady } from '../lib/firebase';
import { ref, set, get, onValue, update, remove, onDisconnect, serverTimestamp } from 'firebase/database';

// ── Constants ─────────────────────────────────────────────────────────────────

const LINEUP_LABELS = ['G', 'G', 'G/F', 'F', 'C']; // display only
const LINEUP_SLOTS = ['PG', 'SG', 'SF', 'PF', 'C']; // AI position matching

const TEAM_COLORS = {
 ATL: '#C8102E', BOS: '#007A33', BKN: '#000000', CHA: '#00788C',
 CHI: '#CE1141', CLE: '#860038', DAL: '#00538C', DEN: '#FEC524',
 DET: '#C8102E', GSW: '#FFC72C', HOU: '#CE1141', IND: '#FDBB30',
 LAC: '#C8102E', LAL: '#552583', MEM: '#5D76A9', MIA: '#98002E',
 MIL: '#00471B', MIN: '#236192', NOP: '#85714D', NYK: '#F58426',
 OKC: '#EF3B24', ORL: '#0077C0', PHI: '#ED174C', PHX: '#E56020',
 POR: '#E03A3E', SAC: '#5A2D81', SAS: '#A5ACAF', TOR: '#CE1141',
 UTA: '#002B5C', WAS: '#E31837',
};

const TEAM_NAMES = {
 ATL: 'Atlanta Hawks', BOS: 'Boston Celtics', BKN: 'Brooklyn Nets',
 CHA: 'Charlotte Hornets', CHI: 'Chicago Bulls', CLE: 'Cleveland Cavaliers',
 DAL: 'Dallas Mavericks', DEN: 'Denver Nuggets', DET: 'Detroit Pistons',
 GSW: 'Golden State Warriors', HOU: 'Houston Rockets', IND: 'Indiana Pacers',
 LAC: 'Los Angeles Clippers', LAL: 'Los Angeles Lakers', MEM: 'Memphis Grizzlies',
 MIA: 'Miami Heat', MIL: 'Milwaukee Bucks', MIN: 'Minnesota Timberwolves',
 NOP: 'New Orleans Pelicans', NYK: 'New York Knicks', OKC: 'Oklahoma City Thunder',
 ORL: 'Orlando Magic', PHI: 'Philadelphia 76ers', PHX: 'Phoenix Suns',
 POR: 'Portland Trail Blazers', SAC: 'Sacramento Kings', SAS: 'San Antonio Spurs',
 TOR: 'Toronto Raptors', UTA: 'Utah Jazz', WAS: 'Washington Wizards',
};

const TEAM_TITLES = {
  BOS: 18, LAL: 17, GSW: 7, CHI: 6, SAS: 5, PHI: 3, DET: 3, MIA: 3,
  NYK: 2, HOU: 2, MIL: 2, ATL: 1, BAL: 1, CLE: 1, DAL: 1, DEN: 1,
  POR: 1, SAC: 1, TOR: 1, WAS: 1,
};

// Self-hosted in /public/logos so nothing breaks if the NBA/ESPN CDNs change
// paths or block hotlinking. Overrides pull a specific team from a live CDN
// (e.g. HOU to get the current Rockets logo instead of the bundled one).
const LOGO_OVERRIDES = {
  HOU: 'https://a.espncdn.com/i/teamlogos/nba/500/hou.png',
};
// Several callers pass an abbreviation that isn't resolved yet — `mvpTeam?.abbr`
// before the MVP is known, `myAbbr` before a team is picked — which built
// `/logos/undefined.png` and fired a 404 on every render. Hand back a
// transparent pixel so nothing is requested at all.
const BLANK_PNG = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const teamLogo = (abbr) => (!abbr ? BLANK_PNG : LOGO_OVERRIDES[abbr] || `/logos/${abbr}.png`);

// Deliberately quiet — sits on the dark header bars as an aside, never as an alert.
const hostLeftNote = { fontSize: '0.68rem', fontWeight: '700', color: 'rgba(255,255,255,0.6)', whiteSpace: 'nowrap', letterSpacing: '0.02em', textShadow: '0 1px 4px rgba(0,0,0,0.5)' };

const TENDENCY_BOOSTS = {
 'guard-heavy': ['PG', 'SG'],
 'wing-heavy': ['SF', 'SG'],
 'big-heavy': ['PF', 'C'],
 'balanced': [],
};

// ── Stat derivation ──────────────────────────────────────────────────────────
// Maps archetype keywords → stat profile weights: [pts, reb, ast, stl, blk]
const ARCHETYPE_PROFILE = (arch = '') => {
 const a = arch.toLowerCase();
 if (a.includes('scoring machine') || a.includes('bucket getter') || a.includes('scorer'))
 return [1.25, 0.7, 0.8, 0.9, 0.6];
 if (a.includes('playmaker') || a.includes('offensive initiator') || a.includes('shot-creator'))
 return [1.0, 0.7, 1.4, 1.0, 0.5];
 if (a.includes('slasher') || a.includes('finesse finisher'))
 return [1.1, 0.85, 0.9, 1.0, 0.7];
 if (a.includes('shooter') || a.includes('sharpshoot') || a.includes('catch and shoot'))
 return [1.15, 0.6, 0.7, 0.8, 0.5];
 if (a.includes('paint protector') || a.includes('defensive anchor') || a.includes('rim protector'))
 return [0.85, 1.4, 0.5, 0.8, 1.6];
 if (a.includes('glass') || a.includes('rebounder'))
 return [0.85, 1.6, 0.6, 0.8, 1.0];
 if (a.includes('big') || a.includes('post') || a.includes('interior'))
 return [0.95, 1.3, 0.7, 0.7, 1.1];
 if (a.includes('lockdown') || a.includes('defender') || a.includes('perimeter lock'))
 return [0.95, 0.9, 0.8, 1.3, 0.9];
 if (a.includes('all-around') || a.includes('star') || a.includes('unicorn'))
 return [1.1, 1.0, 1.0, 1.0, 1.0];
 if (a.includes('playmaking') || a.includes('facilitator'))
 return [0.9, 1.0, 1.3, 0.9, 0.8];
 if (a.includes('hustle') || a.includes('glue') || a.includes('veteran'))
 return [0.85, 1.0, 0.9, 1.0, 0.7];
 return [1.0, 1.0, 1.0, 1.0, 1.0]; // default
};

// Archetype-based estimate (used as fallback and for blending small samples)
const archetypeStats = (player) => {
 const ovr = Number(player.Overall) || 75;
 const [pw, rw, aw, sw, bw] = ARCHETYPE_PROFILE(player.Archetype);
 const base = (ovr - 70) * 0.92;
 return {
 pts: Math.max(4, +(base * pw * 1.05).toFixed(1)),
 reb: Math.max(1.5, +(base * rw * 0.52).toFixed(1)),
 ast: Math.max(0.5, +(base * aw * 0.40).toFixed(1)),
 stl: Math.max(0.3, +(base * sw * 0.10).toFixed(1)),
 blk: Math.max(0.2, +(base * bw * 0.10).toFixed(1)),
 };
};

// Derive realistic per-game stats — real stats first, archetype fallback.
// Live 2026-27 lines are used as-is however few games a player has; only the
// bundled 2025-26 fallback blends small samples with the archetype estimate.
// Projected lines for the 2026 rookies. Used only until a rookie has live NBA
// stats, so a fresh clone or an ESPN outage doesn't leave them on archetype.
// These are BASE lines — _simStats still adds variance.
const _statNorm = (n) => (n || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\.?\b/g, '').replace(/[^a-z ]/g, ' ').replace(/ +/g, ' ').trim();
const STAT_OVERRIDES = {
 // Rookies
 'AJ Dybantsa':        { pts: 17.8, reb: 5.6, ast: 3.4, stl: 1.2, blk: 0.7 },
 'Darryn Peterson':    { pts: 17.2, reb: 4.1, ast: 4.6, stl: 1.4, blk: 0.4 },
 'Cameron Boozer':     { pts: 15.8, reb: 8.6, ast: 2.6, stl: 1.0, blk: 1.0 },
 'Darius Acuff Jr.':   { pts: 14.6, reb: 3.3, ast: 5.1, stl: 1.3, blk: 0.2 },
 'Caleb Wilson':       { pts: 12.8, reb: 7.2, ast: 2.3, stl: 1.0, blk: 1.3 },
 'Yaxel Lendeborg':    { pts: 11.4, reb: 7.6, ast: 2.9, stl: 1.2, blk: 1.1 },
 'Keaton Wagler':      { pts: 10.8, reb: 3.6, ast: 3.1, stl: 1.0, blk: 0.3 },
 'Aday Mara':          { pts: 9.6, reb: 7.8, ast: 1.9, stl: 0.5, blk: 1.9 },
};
const _statOverrideMap = new Map(Object.entries(STAT_OVERRIDES).map(([k, v]) => [_statNorm(k), v]));

// Stars reined in so they don't run away with the sim. Multipliers on their real
// line (they used to be fixed 2025-26 lines; these are the same proportions), so
// the cut follows their live stats instead of freezing last season's numbers.
const STAR_DAMPEN = {
 'Luka Doncic':  { pts: 0.88, reb: 1.00, ast: 1.00, stl: 0.94, blk: 1.00 },
 'Nikola Jokic': { pts: 0.92, reb: 0.89, ast: 0.84, stl: 0.93, blk: 0.88 },
};
const _starDampenMap = new Map(Object.entries(STAR_DAMPEN).map(([k, v]) => [_statNorm(k), v]));

const deriveStats = (player) => {
 if (!player) return null;
 const fetched = getPlayerStats(player.Name);
 const rp = _statOverrideMap.get(_statNorm(player.Name));
 if (rp && !fetched?.live) return rp;
 const damp = _starDampenMap.get(_statNorm(player.Name));
 const real = fetched && damp
   ? { ...fetched, ...Object.fromEntries(['pts', 'reb', 'ast', 'stl', 'blk'].map((k) => [k, +(fetched[k] * damp[k]).toFixed(1)])) }
   : fetched;
 const arch = archetypeStats(player); // OVR + archetype based expectation
 if (!real) return arch;

 const games = real.games ?? 82;
 if (games < 20 && !real.live) {
 // Small sample: weight real stats by games/20, archetype for the rest
 const w = games / 20; // 0 → all archetype, 1 → all real
 const blend = (r, a) => +((r * w + a * (1 - w)).toFixed(1));
 return {
 pts: blend(real.pts, arch.pts),
 reb: blend(real.reb, arch.reb),
 ast: blend(real.ast, arch.ast),
 stl: blend(real.stl, arch.stl),
 blk: blend(real.blk, arch.blk),
 };
 }

 // Established players: lift SCORING toward their OVR-based potential so a role
 // player buried on a loaded team (low real usage, solid rating) produces like a
 // featured fantasy player. The boost is usage-aware — big for low scorers who'd
 // get a bigger role, negligible for guys already carrying the load, so stars
 // keep their real lines. Rebounds/steals/blocks are position-intrinsic (a
 // guard's low boards are real, not suppressed), so those stay at real values.
 const liftPts = (r, a) => {
   if (a <= r) return r; // already scoring at/above potential — leave it
   const usageRoom = Math.max(0.12, Math.min(0.65, 1 - r / 26)); // low scorers get more
   return +((r + (a - r) * usageRoom).toFixed(1));
 };
 return {
 pts: liftPts(real.pts, arch.pts),
 reb: real.reb,
 ast: +((real.ast * 0.75 + arch.ast * 0.25).toFixed(1)), // some of assists is opportunity
 stl: real.stl,
 blk: real.blk,
 };
};

// Simulated season stats — display-only, doesn't affect sim logic.
// Uses a seeded hash so the same player always gets the same multipliers.
const _nameHash = (name) => name.split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) & 0xfffffff, 0);
const _srand = (seed, offset = 0) => {
 const x = Math.sin(seed + offset * 127.1) * 43758.5453;
 return x - Math.floor(x); // 0–1
};

const _simStats = (player, role = 'starter', context = 'regular', salt = 0) => {
 // role: 'star' | 'starter' | 'bench'
 // context: 'regular' | 'playoffs' | 'finals'
 // salt: per-simulation random integer so stats vary across sims
 const base = deriveStats(player);
 if (!base) return null;
 // Mix player name + context + per-sim salt so same player varies each sim
 const seed = _nameHash((player?.Name || '') + context + String(salt));

 const rand = (offset, lo, hi) => lo + _srand(seed, offset) * (hi - lo);

 // Playoffs/finals: small shift in either direction — stars are more likely to
 // elevate, but some guys quietly decline or share the ball more
 const ctxPtBoost  = context === 'finals' ? 0.05 : context === 'playoffs' ? 0.02 : 0;
 const ctxRbBoost  = context === 'finals' ? 0.03 : context === 'playoffs' ? 0.01 : 0;
 const ctxAstBoost = context === 'finals' ? 0.03 : context === 'playoffs' ? 0.01 : 0;

 // Ranges are centered just BELOW 1.0 so stats can dip — not every sim is a career year.
 // Stars range: ~88–112% of base (can have down year or up year)
 // Starters: ~80–108%, bench: ~72–102%
 const [ptLo, ptHi] = role === 'star'    ? [0.88 + ctxPtBoost,        1.12 + ctxPtBoost]
 : role === 'starter' ? [0.78 + ctxPtBoost * 0.5, 1.08 + ctxPtBoost * 0.5]
 : [0.72, 1.02];
 const [rbLo, rbHi] = role === 'star'    ? [0.86 + ctxRbBoost,        1.10 + ctxRbBoost]
 : role === 'starter' ? [0.76 + ctxRbBoost * 0.5, 1.10 + ctxRbBoost * 0.5]
 : [0.70, 1.05];
 const [astLo, astHi] = role === 'star'    ? [0.85 + ctxAstBoost,        1.10 + ctxAstBoost]
 : role === 'starter' ? [0.75 + ctxAstBoost * 0.5, 1.08 + ctxAstBoost * 0.5]
 : [0.70, 1.05];

 const pts = Math.min(38, Math.max(2.0, +(base.pts * rand(1, ptLo, ptHi)).toFixed(1)));
 const reb = Math.min(15, Math.max(0.8, +(base.reb * rand(2, rbLo, rbHi)).toFixed(1)));
 const ast = Math.min(12, Math.max(0.4, +(base.ast * rand(3, astLo, astHi)).toFixed(1)));
 return { pts, reb, ast };
};

// Team strength from real player quality (Overall) + roster fit — NOT box-score
// stats. This makes the draft about building a good, balanced team instead of
// stacking one stat: a star-weighted average of each player's Overall (your best
// player carries the most weight, like the real star-driven NBA), plus a fit
// bonus for actually covering a guard, a wing, and a big. Output is centered
// near ~100 so the season/series math downstream stays calibrated.
const teamPowerRating = (roster) => {
 const players = (roster || []).filter(Boolean);
 if (!players.length) return 0;
 const ovrs = players.map((p) => p.Overall || 75).sort((a, b) => b - a);
 // Star-weighted average: the best player matters most, depth least.
 const weights = [1.30, 1.12, 1.00, 0.86, 0.72];
 let talent = 0, wsum = 0;
 ovrs.forEach((o, i) => { const w = weights[i] ?? 0.6; talent += o * w; wsum += w; });
 talent /= wsum; // weighted-average Overall (~68–95)

 // Roster fit: a contender needs a playmaker, a wing, and a big — five of the
 // same position is punished, versatility rewarded. Rewards fit over stacking.
 const pos = players.map(playerPositions);
 const hasGuard = pos.some((ps) => ps.includes('PG') || ps.includes('SG'));
 const hasWing  = pos.some((ps) => ps.includes('SF') || ps.includes('PF'));
 const hasBig   = pos.some((ps) => ps.includes('C') || ps.includes('PF'));
 const spread   = new Set(pos.flat()).size; // distinct positions covered
 const balance =
   (hasGuard ? 2.5 : -4) +
   (hasWing  ? 1.5 : -2) +
   (hasBig   ? 2.5 : -4) +
   Math.min(3, Math.max(0, spread - 3)); // versatility bonus

 return 100 + (talent - 80) * 2.4 + balance;
};

// Convert a power rating into a per-game win probability against a league-average team
// Power ratings typically range ~60–140; league average ~100
// logistic curve: pct = 1 / (1 + e^(-(rating - avg) / scale))
const ratingToWinPct = (rating, leagueAvg, scale = 18) =>
 1 / (1 + Math.exp(-(rating - leagueAvg) / scale));

// Simulate a full 82-game season for each team.
// Each team plays ~2.73 games vs every other team (82 / 29 ≈ 2.83).
// Instead of simulating every matchup (expensive), we derive each team's
// expected win% from their rating vs the league average, then draw actual
// wins from a binomial-like distribution with realistic variance.
const simulateWins = (allRosters, salt = 0) => {
 // Seeded per-team RNG so the same rosters + salt always produce the same
 // season. This lets every multiplayer client compute identical standings.
 const rnd = (abbr, offset) => _srand(_nameHash(abbr + 'season' + String(salt)), offset);
 // Step 1: score each team (power rating + small season-long noise)
 const scored = allRosters.map(({ abbr, roster }) => ({
 abbr,
 rating: teamPowerRating(roster) + (rnd(abbr, 1) - 0.5) * 14,
 }));

 const avgRating = scored.reduce((s, t) => s + t.rating, 0) / scored.length;

 // Step 2: per-team win% from rating, then simulate 82 games with variance
 const results = scored.map(({ abbr, rating }) => {
 const winPct = ratingToWinPct(rating, avgRating);
 // Add game-to-game variance: draw from normal-ish distribution
 // Use Box-Muller to get Gaussian noise, σ ≈ 3.5 wins (realistic season variance)
 const u1 = rnd(abbr, 2), u2 = rnd(abbr, 3);
 const gauss = Math.sqrt(-2 * Math.log(u1 + 1e-10)) * Math.cos(2 * Math.PI * u2);
 const wins = Math.min(73, Math.max(15, Math.round(winPct * 82 + gauss * 3.5)));
 return { abbr, rating, wins };
 });

 // Step 3: renormalize total wins to exactly 1230 (league-wide constraint)
 // Scale proportionally so the relative ordering is preserved
 const totalWins = results.reduce((s, t) => s + t.wins, 0);
 const scale = 1230 / totalWins;
 results.forEach(t => { t.wins = Math.round(t.wins * scale); });
 // Fix rounding drift
 let drift = results.reduce((s, t) => s + t.wins, 0) - 1230;
 results.sort((a, b) => a.wins - b.wins);
 for (let i = 0; drift !== 0; i++, drift += drift > 0 ? -1 : 1) {
 results[i % results.length].wins += drift > 0 ? -1 : 1;
 }

 return results;
};

// Playoff momentum: each team gets a ±10% rating modifier when entering playoffs
// Represents hot/cold streaks, injuries, match-up advantages, etc.
const generatePlayoffMomentum = (abbrs, salt = 0) => {
 const m = {};
 abbrs.forEach(abbr => { m[abbr] = 1 + (_srand(_nameHash(abbr + 'momentum' + String(salt)), 0) - 0.5) * 0.20; });
 return m;
};

// ── Team narrative generator ──────────────────────────────────────────────────

// Player-specific flavor — things a real fan would say

// Archetype-driven flavor. Each keyword group holds short, joinable CLAUSES
// describing one facet of a player's game. A player's archetype usually hits
// multiple groups, and the blurb combines one or two clauses from different
// groups — so the number of possible blurbs is combinatorial and two players
// with the same archetype rarely read the same. Never restates the box score.
const ARCHETYPE_FLAVOR = [
 [['scoring machine','bucket getter','microwave','heat check','buckets','slippery scorer','respected bucket'], [
   'could fill it up in a hurry', 'could score at all three levels', 'got hot and buried teams',
   'was a walking bucket', 'scored in bunches', 'got a bucket whenever they needed one',
   'caught fire in a heartbeat', 'made scoring look effortless', 'was a nightmare to keep off the scoreboard',
   'could go on a personal run at any moment', 'poured it in from all over',
 ]],
 [['scorer'], [
   'carried the scoring load', 'led the team in scoring', 'was the first option', 'got his every night',
   'shouldered the offense', 'was the guy defenses keyed on', 'set the offensive tone', 'was good for a big number nightly',
 ]],
 [['sharpshoot','catch and shoot','deep-range','sharpshooting','off-ball two','catch and shoot ace'], [
   'was money from deep', 'buried the open look every time', 'was automatic from the corner', 'stroked it from way outside',
   'punished any help defense', 'shot the lights out', 'was a knockdown threat off the catch', 'made them pay for sagging off',
 ]],
 [['shooter','stretch wing'], [
   'stretched the floor', 'kept defenses honest from three', 'knocked down open threes', 'punished any sag',
   'spaced things out for the drivers', 'made teams chase him around screens', 'was a threat every time he spotted up',
 ]],
 [['mid-range','maestro'], [
   'lived in the mid-range', 'had that old-school pull-up', 'got to his spots inside the arc',
   'was deadly from the elbows', 'made the mid-post his home', 'rose up over anyone from fifteen feet',
 ]],
 [['lockdown','perimeter lock','defensive menace','3-and-d','3 and d','perimeter playmaker','perimeter'], [
   'took the toughest perimeter matchup', 'hounded ball-handlers', 'was a pest on the ball', 'erased the other team\'s best guard',
   'blanketed the opposing star', 'picked up full court', 'made scorers work for everything', 'turned stops into transition',
 ]],
 [['rim protect','shot-block','shot blocker','paint protect','defensive anchor','intimidat','anchor'], [
   'protected the rim', 'walled off the paint', 'swatted shots at the rim', 'anchored the defense',
   'changed every shot at the basket', 'made the paint a no-fly zone', 'discouraged drives all game', 'cleaned up on the back line',
 ]],
 [['defender','defensive','menace','2-way','two-way','2 way'], [
   'competed on both ends', 'made life hard on defense', 'guarded multiple positions', 'took on the tough assignment',
   'brought it defensively every night', 'was switchable across positions', 'did the dirty work', 'never gave an easy bucket',
 ]],
 [['slash','finesse finisher','downhill','mid-range slasher'], [
   'got downhill and finished', 'lived in the paint attacking closeouts', 'put constant pressure on the rim',
   'beat his man off the bounce', 'drew fouls attacking the basket', 'finished through contact', 'kept the defense on its heels',
 ]],
 [['playmak','initiator','facilitator','point forward','creator','shot-creator','post playmak','post-playmak'], [
   'ran the offense', 'found the open man', 'broke down the defense off the dribble', 'set the table for everyone',
   'controlled the tempo', 'made the right read', 'threaded passes into tight windows', 'kept everyone involved',
   'orchestrated the offense', 'created easy looks for teammates', 'made the game simple for the guys around him',
 ]],
 [['glass','rebounder','clean','glass-clean'], [
   'crashed the glass', 'owned the boards', 'turned misses into second chances', 'cleaned up on the glass',
   'chased down every rebound', 'gave the team extra possessions', 'boxed out and finished the play',
 ]],
 [['paint beast','interior','post','back-to-basket','bull-dozer','physical big','big man','athletic big','high-rising big','paint'], [
   'went to work on the block', 'overpowered smaller defenders inside', 'dominated the paint', 'finished everything at the rim',
   'bullied his way to the basket', 'scored over either shoulder in the post', 'was a load to handle inside',
 ]],
 [['unicorn','stretch four','stretch five','stretch center','stretch big','small-ball big','stretch'], [
   'stretched the floor as a big', 'pulled bigs out of the paint', 'was a matchup nightmare with that size and range',
   'shot it like a guard at his height', 'made opposing centers guard the perimeter',
 ]],
 // Vertical athletes / lob finishers — only guys who actually play above the rim
 [['lob threat','high-rising big','lob','high-flying','athletic big','high-rising wing'], [
   'played above the rim', 'finished every lob', 'was a threat rolling to the rim',
   'threw down everything at the rim', 'ran the floor and finished', 'caught lobs in traffic',
 ]],
 // Effort / motor guys — energy and hustle, not necessarily athleticism
 [['hustle','high-energy','glue guy'], [
   'brought relentless energy', 'dove on the floor for every loose ball', 'outworked everyone on the floor',
   'did all the little things', 'brought it on every possession', 'set the tone with his motor',
   'was a spark plug', 'made the hustle plays that win games', 'never took a possession off',
 ]],
 [['veteran','glue','trusted','young veteran'], [
   'steadied the group', 'did the little things', 'made winning plays', 'held the rotation together',
   'brought poise to the lineup', 'set the tone with his professionalism', 'was the connector on both ends',
 ]],
 [['electric','intimidating guard','high-rising guard','high-energy guard','electric guard'], [
   'was electric with the ball', 'had defenders on skates in transition', 'played with a live wire\'s energy',
   'brought the crowd out of their seats', 'pushed the pace every chance he got',
 ]],
 [['prospect','rising','young','rising star'], [
   'flashed real potential', 'took a leap this year', 'looked the part of a future star',
   'showed flashes of stardom', 'grew up fast this season', 'played beyond his years',
 ]],
 [['all-around','well-rounded','unicorn','star','stud','point forward'], [
   'impacted the game everywhere', 'did a little of everything', 'filled the box score', 'affected winning in every phase',
   'was a problem on both ends', 'showed up in every column', 'tilted games without needing shots',
 ]],
];

const FLAVOR_GENERAL = ['was steady all year', 'played his role', 'did his job every night', 'gave the team quality minutes', 'was a dependable piece', 'brought consistency to the group'];

// Build a qualitative blurb clause for a PLAYER from their archetype. Picks a
// primary clause, then usually a secondary — from a different facet when the
// archetype spans several, otherwise a different clause of the SAME facet — so
// even a pure playmaker like Cunningham gets varied two-clause combos. Seeded by
// name+salt (varies per player & season) and rotated by ctx (different per card).
const _flavorCtxOffset = { season: 1, mvp: 2, summary: 3, playoffs: 4 };
const getPlayerFlavor = (player, salt = 0, s = null, ctx = '') => {
 const name = typeof player === 'string' ? player : (player?.Name || '');
 const arch = (typeof player === 'string' ? '' : (player?.Archetype || '')).toLowerCase();
 let groups = ARCHETYPE_FLAVOR.filter(([keys]) => keys.some(k => arch.includes(k))).map(([, lines]) => lines);
 if (!groups.length) groups = [FLAVOR_GENERAL];
 const seed = _nameHash(name + 'flavor' + String(salt));
 const rot = _flavorCtxOffset[ctx] || 0;
 const at = (arr, o) => arr[(Math.floor(_srand(seed, o) * arr.length) + rot) % arr.length];
 // primary clause
 const g1 = groups[Math.floor(_srand(seed, 1) * groups.length)];
 const c1 = at(g1, 2);
 // secondary ~65%: prefer a different facet; fall back to another clause in g1
 if (_srand(seed, 5 + rot) < 0.65) {
   const others = groups.filter(g => g !== g1);
   const g2 = others.length ? others[Math.floor(_srand(seed, 6 + rot) * others.length)] : g1;
   const alts = g2.filter(c => c !== c1);
   if (alts.length) return `${c1} and ${at(alts, 8)}`;
 }
 return c1;
};

const generateTeamSummary = (lineup, wins, finish, teamName, confSeed = 0, simStatsFn = _simStats, salt = 0) => {
  const roster = lineup.filter(Boolean);
  if (roster.length === 0) return '';

  const sorted  = [...roster].sort((a, b) => b.Overall - a.Overall);
  const star     = sorted[0];
  const second   = sorted[1];
  const starS    = simStatsFn(star, 'star') || {};
  const secondS  = second ? simStatsFn(second, 'starter') : null;
  const losses   = 82 - wins;
  const starOvr  = star.Overall || 80;
  const hasCoStar = second && (starOvr - second.Overall) < 8;
  const inPlayoffs = confSeed > 0 && confSeed <= 8;
  const ordinal    = ['','1st','2nd','3rd','4th','5th','6th','7th','8th'][confSeed] || `${confSeed}th`;
  // The 1 seed reads badly as an ordinal — "the 1st seed", "the 1st-best record".
  // Only the confSeed <= 2 branch below can ever see seed 1.
  const seedName   = confSeed === 1 ? 'top' : ordinal;
  const recordRank = confSeed === 1 ? 'the best record' : `the ${ordinal}-best record`;

  // Include salt so text varies across sims even with the same lineup + wins
  const seed  = _nameHash(star.Name + String(wins * 17 + finish * 31 + salt * 7));
  const sp    = (arr, off = 0) => arr[Math.floor(_srand(seed, off) * arr.length)];

  const starFlavor = getPlayerFlavor(star, salt, starS, 'summary');

  const sn  = star.Name.split(' ')[1] || star.Name;
  const sn2 = second ? (second.Name.split(' ')[1] || second.Name) : null;
  const pts = starS.pts, reb = starS.reb, ast = starS.ast;

  if (inPlayoffs && confSeed <= 2) {
    const line1 = starFlavor
      ? sp([
          `${star.Name} ${starFlavor}, and the ${teamName} rode that all the way to the ${seedName} seed.`,
          `The ${teamName} had ${recordRank} in the conference. ${star.Name} ${starFlavor}.`,
          `All season, ${sn} ${starFlavor}. ${wins} wins doesn't happen by accident.`,
          `${sn} ${starFlavor}. The ${teamName} built a ${wins}-win season around that.`,
          `The ${seedName} seed. ${wins} wins. ${sn} ${starFlavor} from start to finish.`,
        ], 1)
      : sp([
          `${star.Name} averaged ${pts} points, ${reb} rebounds, and ${ast} assists. The ${teamName} won ${wins} games. Hard to argue with that.`,
          `${wins} wins and the ${seedName} seed. ${sn} was the best player on one of the best teams in the conference.`,
          `The ${teamName} finished ${wins}-${losses} with ${sn} putting up ${pts} a night. That's not a coincidence.`,
          `${sn} gave them everything — ${pts} points, ${reb} boards, ${ast} assists. ${wins}-${losses} is what that looks like.`,
          `The ${seedName} seed. ${wins} wins. ${sn} was locked in all season and didn't let up.`,
          `${pts}/${reb}/${ast} from ${sn} every night. The ${teamName} made it look easy on the way to ${wins} wins.`,
        ], 1);
    const line2 = hasCoStar && second
      ? sp([
          `${sn2} was a legitimate second option, and that kind of depth is hard to deal with in the playoffs.`,
          `With ${sn2} alongside ${sn}, this team has two guys who can take over a game. That's dangerous come playoff time.`,
          `${second.Name} averaged ${secondS?.pts} a night. Two real scorers heading into the postseason is a problem for everyone else.`,
          `The supporting cast held up all year. ${sn2} was legitimate, and the rest filled their roles.`,
          `${sn2} coming off the bench — or starting — as a secondary option makes this team hard to game-plan for.`,
        ], 2)
      : sp([
          `Home-court advantage throughout the playoffs. The bracket sets up well.`,
          `As the ${seedName} seed, they control their own destiny. This team has real championship potential.`,
          `${wins}-${losses} earns every advantage. Nobody is lining up to face them in the first round.`,
          `This is a legitimate title contender. The ${seedName} seed isn't luck — it's the result of a great season.`,
          `Home games in every round. Few teams in the playoffs are coming in better positioned.`,
          `The ${seedName} seed means they can be themselves all postseason. That matters more than people think.`,
        ], 2);
    return `${line1} ${line2}`;
  }

  if (inPlayoffs && confSeed <= 5) {
    const line1 = starFlavor
      ? sp([
          `${star.Name} ${starFlavor}, and the ${teamName} finished ${wins}-${losses} off the back of it.`,
          `The ${teamName} earned the ${ordinal} seed. ${sn} ${starFlavor}.`,
          `${sn} ${starFlavor} all year. A ${wins}-win season and a playoff spot to show for it.`,
          `The ${ordinal} seed. ${wins} wins. A lot of that came from ${sn}, who ${starFlavor}.`,
          `${wins}-${losses} and a playoff berth. ${sn} ${starFlavor}, and it showed up in the standings.`,
        ], 1)
      : sp([
          `${wins}-${losses} and the ${ordinal} seed. ${sn} averaged ${pts} points and was the engine all year.`,
          `${star.Name} put up ${pts} points, ${reb} rebounds, and ${ast} assists a night. The ${teamName} won ${wins} games. That's the formula.`,
          `${sn} was the best player on a playoff team. ${wins} wins, ${ordinal} seed — they earned it.`,
          `The ${teamName} built around ${sn} and finished ${wins}-${losses}. It worked exactly as planned.`,
          `${wins} wins. ${sn} led the team in every important category and kept them in the fight all year.`,
          `${pts}/${reb}/${ast} from ${sn} on most nights. The ${ordinal} seed feels right.`,
        ], 1);
    const line2 = sp([
      `The first round is absolutely winnable. After that, it comes down to matchups.`,
      `They're not the favorite against anyone, but they're not a pushover either.`,
      `If ${sn} is locked in, this team can beat anyone in a seven-game series.`,
      `Nobody wants to see them in the first round. There's genuine upside here.`,
      `Seven games levels the playing field. This team knows how to compete.`,
      `They have enough to make a real run. Staying healthy is the only question.`,
      `The ${ordinal} seed is a tough draw, but ${sn} makes every series interesting.`,
      `They've shown all year they can beat good teams. The playoffs won't be any different.`,
    ], 2);
    return `${line1} ${line2}`;
  }

  if (inPlayoffs) {
    const line1 = sp([
      `${wins}-${losses} and the ${ordinal} seed. They're in the playoffs — that's all that matters right now.`,
      `The ${teamName} scraped into the postseason at ${wins}-${losses}. The ${ordinal} seed isn't ideal, but it's a spot.`,
      `${wins} wins was enough to sneak in as the ${ordinal} seed. It wasn't a pretty regular season.`,
      `${ordinal} seed. ${wins}-${losses}. ${sn} kept this team afloat long enough to qualify.`,
      `They got in. ${wins} wins, ${ordinal} seed. Nobody is expecting much from them, which might be exactly the point.`,
      `${wins}-${losses} doesn't scare anyone, but they're in. The ${ordinal} seed means a tough draw, though.`,
      `The ${teamName} did just enough — ${wins} wins, ${ordinal} seed. The playoffs are a different story.`,
    ], 1);
    const line2 = starFlavor
      ? sp([
          `They'll need ${sn} to play like he has all year. He ${starFlavor}, so there's reason to believe.`,
          `If ${sn} gets hot, this team is dangerous. He ${starFlavor} all season.`,
          `Upsets happen every year. ${sn} ${starFlavor}, and that gives them a chance.`,
          `${sn} ${starFlavor}. If that carries into the playoffs, watch out.`,
        ], 2)
      : sp([
          `Stranger things have happened. They'll need ${sn} at ${pts} per game or better to make noise.`,
          `The first round draw is tough, but it's one series. Anything can happen over seven games.`,
          `Long shot to go deep, but ${sn} gives them a puncher's chance in any series.`,
          `They need to survive the first round. Whether they can do that is the only question worth asking.`,
          `${sn} averaging ${pts} a game is enough to keep any series close. Don't count them out yet.`,
        ], 2);
    return `${line1} ${line2}`;
  }

  if (wins >= 40) {
    const line1 = sp([
      `${wins}-${losses} and no playoffs. That's a frustrating way to end a season.`,
      `The ${teamName} won ${wins} games and still couldn't get in. The conference was brutal this year.`,
      `${wins} wins and sitting at home in April. It stings more than the record suggests.`,
      `They finished ${wins}-${losses} and just missed the cut. One or two more wins and this is a very different conversation.`,
      `${wins}-${losses}. They were close, but the playoffs didn't care.`,
      `The ${teamName} put together a ${wins}-win season and had nothing to show for it. That's a tough pill.`,
      `${wins} wins in any other year probably gets you in. This year, it wasn't enough.`,
    ], 1);
    const line2 = starFlavor
      ? sp([
          `${sn} ${starFlavor} all year and did everything asked of him. The team around him needs to be better.`,
          `${sn} ${starFlavor}. This core isn't far from being a real contender — something has to give.`,
          `The talent is clearly there. ${sn} ${starFlavor}. One good addition could flip this thing completely.`,
          `${sn} held up his end all season. The pieces around him just weren't good enough.`,
        ], 2)
      : sp([
          `${sn} averaged ${pts} points a night. The roster around him is the real issue.`,
          `There's a good team in here somewhere. They just couldn't find the consistency to prove it.`,
          `The talent exists. The results didn't follow. The offseason is going to matter a lot.`,
          `${sn} did his part. The supporting cast let them down when it counted.`,
          `${pts}/${reb}/${ast} from your best player and you still miss the playoffs. Something needs to change.`,
        ], 2);
    return `${line1} ${line2}`;
  }

  if (wins >= 30) {
    const line1 = sp([
      `${wins}-${losses}. Not bad enough to fully rebuild, not good enough to matter. Stuck in the middle.`,
      `The ${teamName} finished ${wins}-${losses} and missed the playoffs by a comfortable margin.`,
      `${wins} wins. They were never really in the conversation this year.`,
      `A ${wins}-win season shows exactly where this team stands. They're not there yet.`,
      `${wins}-${losses}. The gap between this roster and a playoff spot is real and getting harder to ignore.`,
      `The ${teamName} had a quietly forgettable regular season. ${wins} wins and nothing to chase.`,
      `${wins} wins is fine. It's also not good enough, and everyone in that locker room knows it.`,
    ], 1);
    const line2 = sp([
      `Something significant needs to change before this roster becomes relevant.`,
      `${sn} is good enough to be playing meaningful basketball in April. He deserves better.`,
      `The talent is here. It just doesn't add up to wins the way it's currently constructed.`,
      `The pieces don't fit together the way they need to. That's a front office problem.`,
      `It's a work in progress. The problem is the progress isn't showing up in the standings.`,
      `The front office has some real questions to answer this offseason.`,
      `${sn} averaging ${pts} a night on a team that misses the playoffs isn't sustainable.`,
    ], 2);
    return `${line1} ${line2}`;
  }

  // Bottom of the league
  const line1 = sp([
    `${wins}-${losses}. The record doesn't lie.`,
    `The ${teamName} won ${wins} games. That's a difficult number to dress up.`,
    `${wins} wins. This team wasn't competitive on most nights.`,
    `${wins}-${losses}, and it felt that way most of the season. Real changes are needed.`,
    `A ${wins}-win season is hard to spin. There's a lot of work ahead.`,
    `${wins}-${losses}. The gap between this roster and a playoff team is significant.`,
    `The ${teamName} had a rough one. ${wins} wins doesn't tell the whole story, but it tells enough.`,
  ], 1);
  const line2 = sp([
    `A high lottery pick is the most valuable asset on this roster heading into next year.`,
    `This offseason, everything should be on the table.`,
    `The rebuild is real. There's no point pretending otherwise.`,
    `${sn} could be part of something much better than this. The rest of this roster needs to change.`,
    `Draft position is the only silver lining from a season like this, and at least it's a good one.`,
    `Build around ${sn} or start over. Either way, this version of the team isn't the answer.`,
    `${sn} averaging ${pts} a night deserves a better situation. That's the real offseason question.`,
  ], 2);
  return `${line1} ${line2}`;
};

// ── Conference assignments ────────────────────────────────────────────────────
const EAST_TEAMS = new Set(['ATL','BOS','BKN','CHA','CHI','CLE','DET','IND','MIA','MIL','NYK','ORL','PHI','TOR','WAS']);
const WEST_TEAMS = new Set(['DAL','DEN','GSW','HOU','LAC','LAL','MEM','MIN','NOP','OKC','PHX','POR','SAC','SAS','UTA']);

const teamAbbreviations = [
 'ATL', 'BOS', 'BKN', 'CHA', 'CHI', 'CLE',
 'DAL', 'DEN', 'DET', 'GSW', 'HOU', 'IND',
 'LAC', 'LAL', 'MEM', 'MIA', 'MIL', 'MIN',
 'NOP', 'NYK', 'OKC', 'ORL', 'PHI', 'PHX',
 'POR', 'SAC', 'SAS', 'TOR', 'UTA', 'WAS',
];

// ── Playoff series simulator ──────────────────────────────────────────────────
// momentum map is optional — pass it in to apply playoff hot/cold streaks
const simulateSeries = (homeAbbr, awayAbbr, homeRating, awayRating, momentumMap = {}, salt = 0) => {
 const needed = 4;
 let hw = 0, aw = 0;

 // Apply momentum modifiers if available
 const hRating = homeRating * (momentumMap[homeAbbr] || 1);
 const aRating = awayRating * (momentumMap[awayAbbr] || 1);

 // Logistic win probability — divisor 18 gives meaningful spread without blowouts
 // Scale: a 15-point rating gap ≈ 60/40; 30-point gap ≈ 70/30
 const base = 1 / (1 + Math.exp(-(hRating - aRating) / 18));
 // Home-court +4%, hard cap 78/22 — strong teams close out series more
 // reliably, but any series can still swing.
 const homePct = Math.min(0.78, Math.max(0.22, base + 0.04));

 // Seeded per-game so every client simulates the identical series
 const sSeed = _nameHash(homeAbbr + awayAbbr + 'series' + String(salt));
 let g = 0;
 while (hw < needed && aw < needed) {
 // Each game has a tiny additional random swing (±2%) so individual games feel independent
 const gameNoise = (_srand(sSeed, g * 2 + 1) - 0.5) * 0.04;
 (_srand(sSeed, g * 2 + 2) < Math.min(0.86, Math.max(0.14, homePct + gameNoise)) ? hw++ : aw++);
 g++;
 }
 const winner = hw >= needed ? homeAbbr : awayAbbr;
 return {
 home: homeAbbr, away: awayAbbr,
 homeWins: hw, awayWins: aw,
 winner, loser: winner === homeAbbr ? awayAbbr : homeAbbr,
 series: hw >= needed ? `${hw}-${aw}` : `${aw}-${hw}`,
 games: hw + aw,
 };
};

// ── Helpers ───────────────────────────────────────────────────────────────────

const playerPositions = (player) => player.Position?.split('/') || [];

// Can this player fill this specific fine-grained slot? (AI lineup building)
const canFillSlot = (player, slot) => playerPositions(player).includes(slot);

// Which fine-grained positions each DISPLAYED slot label accepts. Used for the
// human draft UI so eligibility matches what the label promises: a "G" slot takes
// any guard, "F" any forward, "G/F" any guard or forward, "C" a center.
const SLOT_LABEL_POSITIONS = {
  'G': ['PG', 'SG'],
  'G/F': ['PG', 'SG', 'SF', 'PF'],
  'F': ['SF', 'PF'],
  'C': ['C'],
};
const canFillLabel = (player, label) =>
  playerPositions(player).some((pos) => (SLOT_LABEL_POSITIONS[label] || []).includes(pos));

// Build a PG/SG/SF/PF/C display roster for a team.
// Uses a two-pass approach:
//   Pass 1 — place each player in their best positional fit (greedy by Overall)
//   Pass 2 — any player not yet placed gets forced into the first remaining empty slot
//            so teams always display all 5 players, even in edge cases
const buildSlots = (roster) => {
  const slots = Array(5).fill(null);
  const unplaced = [];

  // Pass 1: positional fit
  [...roster].sort((a, b) => b.Overall - a.Overall).forEach((p) => {
    let placed = false;
    for (let i = 0; i < LINEUP_SLOTS.length; i++) {
      if (!slots[i] && canFillSlot(p, LINEUP_SLOTS[i])) {
        slots[i] = p;
        placed = true;
        break;
      }
    }
    if (!placed) unplaced.push(p);
  });

  // Pass 2: force remaining players into any empty slot so nothing is invisible
  for (const p of unplaced) {
    for (let i = 0; i < LINEUP_SLOTS.length; i++) {
      if (!slots[i]) { slots[i] = p; break; }
    }
  }

  return slots;
};

// 3 display categories based on primary (first) position
const broadCategory = (player) => {
 const first = playerPositions(player)[0];
 if (first === 'PG' || first === 'SG') return 'Guard';
 if (first === 'SF' || first === 'PF') return 'Forward';
 return 'Center';
};

// Which lineup slots can this player actually fill?

// Generate random tendency for each of 30 AI teams
const generateTendencies = () => {
 const types = ['guard-heavy', 'wing-heavy', 'big-heavy', 'balanced', 'balanced'];
 return Array.from({ length: 30 }, () => types[Math.floor(Math.random() * types.length)]);
};

// Generate snake draft order
const generateSnakeDraftOrder = () => {
 const baseOrder = [...Array(30).keys()].sort(() => Math.random() - 0.5);
 const fullOrder = [];
 for (let round = 0; round < 5; round++) {
 fullOrder.push(...(round % 2 === 0 ? baseOrder : [...baseOrder].reverse()));
 }
 return { baseOrder, fullOrder };
};

// AI pick logic
const aiBestPick = (availablePlayers, roster, tendency) => {
  if (roster.length >= 5) return null;
  if (!availablePlayers.length) return null;

  // Find which LINEUP_SLOTS aren't yet covered by a positional fit in the current roster.
  // Use a fresh greedy assignment (same as buildSlots pass-1) to see what's genuinely open,
  // ignoring pass-2 forced placements so we don't think all slots are filled prematurely.
  const tempSlots = Array(5).fill(false);
  [...roster].sort((a, b) => b.Overall - a.Overall).forEach((p) => {
    for (let i = 0; i < LINEUP_SLOTS.length; i++) {
      if (!tempSlots[i] && canFillSlot(p, LINEUP_SLOTS[i])) {
        tempSlots[i] = true;
        break;
      }
    }
  });
  const openSlots = LINEUP_SLOTS.filter((_, i) => !tempSlots[i]);

  // Prefer players who fill a genuinely open slot; always fall back to best available
  // so no pick is ever skipped and every team ends up with exactly 5 players.
  const pool = openSlots.length > 0
    ? availablePlayers.filter((p) => openSlots.some((s) => canFillSlot(p, s)))
    : [];
  const finalPool = pool.length > 0 ? pool : availablePlayers;

  // Positional scarcity — how steep is the drop-off at each open slot? Count the
  // "comparable" options still available at a slot (within 4 OVR of the best
  // remaining there). A thin slot (few options) gives a bigger bonus, so scarce
  // PGs/Cs get taken earlier than easily-replaced wings.
  const slotScarcity = {};
  openSlots.forEach((slot) => {
    const atSlot = availablePlayers.filter((p) => canFillSlot(p, slot));
    const best = atSlot[0]?.Overall ?? 0;
    const depth = atSlot.filter((p) => p.Overall >= best - 4).length;
    slotScarcity[slot] = depth <= 1 ? 4 : depth === 2 ? 2 : depth === 3 ? 1 : 0;
  });

  const boostPositions = TENDENCY_BOOSTS[tendency] || [];
  // Early picks chase the best available talent (build a star anchor — the team
  // rating weights your top player most); positional fit takes over for the
  // later picks that round out the roster. Keeps contenders star-driven.
  const fitWeight = roster.length < 2 ? 0.35 : 1;
  const scored = finalPool.map((p) => {
    const tendencyBonus = playerPositions(p).some((pos) => boostPositions.includes(pos)) ? 2 : 0;
    const fillable = openSlots.filter((s) => canFillSlot(p, s));
    const scarcityBonus = fillable.length ? Math.max(...fillable.map((s) => slotScarcity[s])) : 0;
    const noise = (Math.random() - 0.5) * 3;
    return { player: p, score: p.Overall + (tendencyBonus + scarcityBonus) * fitWeight + noise };
  });

  scored.sort((a, b) => b.score - a.score);
 return scored[0].player;
};

// ── Bracket sub-components (defined at module scope so React never remounts them) ──

const MatchCard = ({ homeAbbr, awayAbbr, homeSeed, awaySeed, series, scoreVisible, animDelay = 0, isFinals = false, myAbbr, myTeamColor, oppAbbrs = new Set() }) => {
 const done = scoreVisible && series;
 const hw = done ? series.homeWins : null;
 const aw = done ? series.awayWins : null;
 const P = isFinals ? '7px 11px' : '5px 8px';
 const FS = isFinals ? '0.78rem' : '0.7rem';
 const LOGO = isFinals ? 20 : 16;

 const cardHasMe = homeAbbr === myAbbr || awayAbbr === myAbbr;

 const Row = ({ abbr, seed, wins }) => {
   if (!abbr) return (
     <div style={{ display: 'flex', alignItems: 'center', gap: '4px', padding: P, height: isFinals ? '32px' : '26px' }}>
       <span style={{ fontSize: '0.52rem', color: '#ddd', minWidth: '10px' }}>—</span>
       <div style={{ width: LOGO, height: LOGO, borderRadius: '50%', background: '#f0f0f0', flexShrink: 0 }} />
       <span style={{ fontSize: FS, color: '#ccc' }}>TBD</span>
     </div>
   );
   const c = TEAM_COLORS[abbr] || '#888';
   const isMe = abbr === myAbbr;
   const isOpp = oppAbbrs.has(abbr);
   const isWinner = done && series.winner === abbr;
   const isLoser  = done && series.loser  === abbr;
   return (
     <div style={{
       display: 'flex', alignItems: 'center', gap: '4px', padding: P,
       background: isMe ? `${myTeamColor}22` : isOpp ? `${c}12` : isWinner ? `${c}12` : 'transparent',
       opacity: isLoser ? 0.3 : 1,
       transition: 'opacity 0.4s',
     }}>
       <span style={{ fontSize: '0.52rem', color: isMe ? myTeamColor : '#bbb', fontWeight: '700', minWidth: '10px', textAlign: 'right', flexShrink: 0 }}>{seed}</span>
       <img src={teamLogo(abbr)} alt={abbr} style={{ width: LOGO, height: LOGO, objectFit: 'contain', flexShrink: 0 }} />
       <span style={{ flex: 1, fontSize: FS, fontWeight: isMe || isOpp ? '900' : isWinner ? '700' : '500', color: isMe ? myTeamColor : '#111', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '3px' }}>
         {abbr}
         {isOpp && <span style={{ width: '5px', height: '5px', borderRadius: '50%', background: c, flexShrink: 0, display: 'inline-block' }} />}
       </span>
       {done && <span style={{ fontSize: FS, fontWeight: '900', color: isWinner ? c : '#ccc', flexShrink: 0, paddingLeft: '3px' }}>{wins}</span>}
     </div>
   );
 };

 return (
   <div style={{
     background: '#fff', borderRadius: '7px', overflow: 'hidden',
     width: isFinals ? '176px' : '134px',
     border: cardHasMe ? `1.5px solid ${myTeamColor}55` : '1px solid #e5e5e5',
     boxShadow: cardHasMe
       ? `0 0 0 2px ${myTeamColor}33, 0 2px 8px ${myTeamColor}22`
       : '0 1px 3px rgba(0,0,0,0.07)',
     animation: scoreVisible ? `fadeUp 0.3s ${animDelay}ms ease both` : 'none',
   }}>
     <Row abbr={homeAbbr} seed={homeSeed} wins={hw} />
     <div style={{ height: '1px', background: cardHasMe ? `${myTeamColor}33` : '#efefef' }} />
     <Row abbr={awayAbbr} seed={awaySeed} wins={aw} />
   </div>
 );
};

const BCol = ({ cards, width }) => (
 <div style={{ width, flexShrink: 0, height: 420, display: 'flex', flexDirection: 'column', justifyContent: 'space-around' }}>
   {cards.map((card, i) => <div key={i} style={{ display: 'flex', justifyContent: 'center' }}>{card}</div>)}
 </div>
);

// Rings tally in the team-selection header, opens the trophy case.
// When `celebrate` is set, the count starts on the previous number and ticks up
// with a bump. That fires on the badge's first render after a title — i.e. when
// the user lands back on team selection — because the badge isn't on the
// playoffs screen where the win actually happens.
const TitlesBadge = ({ rings, celebrate, onCelebrated, onOpen }) => {
 const [shown, setShown] = useState(celebrate ? Math.max(0, rings - 1) : rings);
 const [bump, setBump] = useState(false);
 // Held in a ref so a new inline callback each render can't restart the timers.
 const doneRef = useRef(onCelebrated);
 doneRef.current = onCelebrated;

 useEffect(() => {
   if (!celebrate) { setShown(rings); return; }
   setShown(Math.max(0, rings - 1));
   const toNew = setTimeout(() => { setShown(rings); setBump(true); }, 500);
   const clear = setTimeout(() => { setBump(false); doneRef.current?.(); }, 1400);
   return () => { clearTimeout(toNew); clearTimeout(clear); };
 }, [celebrate, rings]);

 const gold = shown > 0;
 return (
   <button onClick={onOpen} title="View your championships" style={{
     display: 'inline-flex', alignItems: 'center', gap: '6px',
     padding: '7px 12px', borderRadius: '8px', cursor: 'pointer',
     border: `1px solid ${gold ? 'rgba(200,168,75,0.6)' : 'rgba(255,255,255,0.35)'}`,
     background: gold ? 'rgba(200,168,75,0.22)' : 'rgba(0,0,0,0.18)',
     whiteSpace: 'nowrap',
     animation: bump ? 'ringBump 0.6s ease-out' : 'none',
   }}>
     <span style={{ fontSize: '0.72rem', fontWeight: '800', color: '#fff', fontVariantNumeric: 'tabular-nums', textShadow: '0 1px 4px rgba(0,0,0,0.6)' }}>{shown}</span>
     <span style={{ fontSize: '0.72rem', fontWeight: '800', color: '#fff', textShadow: '0 1px 4px rgba(0,0,0,0.6)' }}>{shown === 1 ? 'Title' : 'Titles'}</span>
   </button>
 );
};

// ── Component ─────────────────────────────────────────────────────────────────

export default function Home() {
 const [simSalt, setSimSalt] = useState(() => Math.floor(Math.random() * 1_000_000));
 // Bumped whenever a live stats snapshot is applied, so stat-derived callbacks
 // and cards recompute. Holds the snapshot's fetchedAt (null = bundled 2025-26).
 const [statsVersion, setStatsVersion] = useState(null);
 const applyLiveStats = useCallback((snapshot) => {
   if (!snapshot?.players) return;
   setLiveStats(snapshot);
   setStatsVersion(snapshot.fetchedAt || 'live');
 }, []);
 // A multiplayer lobby's snapshot outranks our own fetch, so every client sims
 // from identical numbers. Set when we join/load a lobby that carries one.
 const lobbyStatsRef = useRef(null);
 useEffect(() => {
   let cancelled = false;
   fetch('/api/stats')
     .then((r) => (r.ok ? r.json() : null))
     .then((snap) => { if (!cancelled && snap && !lobbyStatsRef.current) applyLiveStats(snap); })
     .catch(() => {}); // keep the bundled 2025-26 lines
   return () => { cancelled = true; };
 }, [applyLiveStats]);
 // Component-level wrapper that closes over the current salt
 // eslint-disable-next-line react-hooks/exhaustive-deps
 const simStats = useCallback(
 (player, role = 'starter', context = 'regular') => _simStats(player, role, context, simSalt),
 [simSalt, statsVersion]
 );
 // Usage-aware team stats: there's only one ball. Compute each player's raw
 // simmed line, then if the 5-man core would out-score a realistic team total,
 // shave points off proportionally to each guy's usage share — so a roster of
 // five 25-PPG scorers settles into a believable split instead of all eating.
 const teamSimStats = useCallback((roster, roleFn, context = 'regular') => {
   const clean = (roster || []).filter(Boolean);
   const map = new Map();
   if (!clean.length) return map;
   const stats = clean.map((p) => ({ p, s: _simStats(p, roleFn ? roleFn(p) : 'starter', context, simSalt) }));
   const TEAM_PTS_CAP = 112; // realistic combined scoring for a starting five
   const total = stats.reduce((t, x) => t + (x.s?.pts || 0), 0);
   stats.forEach(({ p, s }) => {
     if (!s) return;
     let pts = s.pts;
     if (total > TEAM_PTS_CAP) {
       const share = s.pts / total;                 // this player's slice of the load
       const cut = (total - TEAM_PTS_CAP) * share;   // heavier scorers give up more
       pts = Math.max(s.pts * 0.62, s.pts - cut);    // floor so nobody collapses
     }
     map.set(p.Name, { ...s, pts: +pts.toFixed(1) });
   });
   return map;
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [simSalt, statsVersion]);
 const [players, setPlayers] = useState([]);
 // The live stats for the draft pool only (not all ~490 players), as a string
 // for the lobby's `liveStats` field. null when we have no live stats.
 const lobbyStatsPayload = () => {
   const snap = getLiveSnapshot();
   if (!snap) return null;
   const out = {};
   for (const p of players) {
     const s = getPlayerStats(p.Name);
     if (s?.live) out[p.Name] = [s.pts, s.reb, s.ast, s.stl, s.blk, s.games];
   }
   return JSON.stringify({ season: snap.season, fetchedAt: snap.fetchedAt, players: out });
 };
 const [filteredPlayers, setFilteredPlayers] = useState([]);
 const [categoryFilter, setCategoryFilter] = useState('All');
 const [searchTerm, setSearchTerm] = useState('');

 // User lineup: index = slot (PG/SG/SF/PF/C), value = player or null
 const [myLineup, setMyLineup] = useState(Array(5).fill(null));
 const [pendingPlayer, setPendingPlayer] = useState(null); // selected from pool
 const [movingSlot, setMovingSlot] = useState(null); // slot being rearranged

 const [draftTurn, setDraftTurn] = useState(1);
 const [pickingPhase, setPickingPhase] = useState(false); // true = pick screen, false = draft board
 // Out-of-position placement confirm: { label, playerName, onConfirm } or null
 const [posConfirm, setPosConfirm] = useState(null);
 const [gameMode, setGameMode] = useState(null); // null | 'solo' | 'multiplayer'
 const [lobbyScreen, setLobbyScreen] = useState(null); // null | 'home' | 'waiting'
 const [lobbyCode, setLobbyCode] = useState(null);
 const [lobbyData, setLobbyData] = useState(null);
 // Adopt the lobby's stats snapshot when it arrives (or changes), over our own fetch.
 useEffect(() => {
   const raw = gameMode === 'multiplayer' ? lobbyData?.liveStats : null;
   if (!raw || lobbyStatsRef.current === raw) return;
   try {
     const snap = JSON.parse(raw);
     lobbyStatsRef.current = raw;
     applyLiveStats(snap);
   } catch { /* malformed: keep our own stats */ }
 }, [gameMode, lobbyData?.liveStats, applyLiveStats]);
 // Your player id IS your auth uid — that identity is what the rules check, so
 // the two must never diverge.
 const [lobbyPlayerId, setLobbyPlayerId] = useState(null);
 const [authUid, setAuthUid] = useState(null);
 const [lobbyJoinInput, setLobbyJoinInput] = useState('');
 const [lobbyError, setLobbyError] = useState('');
 const [lobbyCopied, setLobbyCopied] = useState(false);
 const [username, setUsername] = useState('');
 // The lobby listener subscribes once per lobby, so it reads these through refs.
 const lobbyPlayerIdRef = useRef(null);
 lobbyPlayerIdRef.current = lobbyPlayerId;
 const usernameRef = useRef('');
 usernameRef.current = username;
 const [showNameModal, setShowNameModal] = useState(false);
 // True only when a name was already saved at load — someone who just picked
 // one this session is not being welcomed *back*.
 const [returningUser, setReturningUser] = useState(false);
 // Whether the saved name has been read yet. Nothing renders before it has, or
 // the mode picker paints for a frame and is then covered by the sign-in modal.
 const [booted, setBooted] = useState(false);
 const [nameInput, setNameInput] = useState('');
 const [nameError, setNameError] = useState('');
 const [nameChecking, setNameChecking] = useState(false);
 const [pinInput, setPinInput] = useState('');
 const [nameMode, setNameMode] = useState('create'); // 'create' | 'login'
 // Playing without an account. Nothing is claimed, nothing is saved, and no
 // titles are kept — closing the tab ends it.
 const [isGuest, setIsGuest] = useState(false);
 const [showStandings, setShowStandings] = useState(false);
 const [showSummary, setShowSummary] = useState(false);
 const [projections, setProjections] = useState([]);
 const [showPlayoffs, setShowPlayoffs] = useState(false);
 const [playoffData, setPlayoffData] = useState(null);
 const [playoffPhase, setPlayoffPhase] = useState(0); // 0=seeded 1=R1 2=R2 3=CF 4=Finals 5=done
 const [playoffAnimating, setPlayoffAnimating] = useState(false);
 const [elimToastDismissed, setElimToastDismissed] = useState(false);
 const [titleConfetti, setTitleConfetti] = useState(false);
 const [titleConfettiFired, setTitleConfettiFired] = useState(false);
 const [seasonHistory, setSeasonHistory] = useState([]);
 // A title was just won and the rings badge hasn't played its tick-up yet.
 // Deliberately NOT cleared by clearDraftAndSeason — it has to survive Play
 // Again, since the badge only exists on the team-selection screen.
 const [newRingPending, setNewRingPending] = useState(false);
 const [showTitlesModal, setShowTitlesModal] = useState(false);
 const [historySaved, setHistorySaved] = useState(false);
 // Viewport flag so the playoff bracket can swap to a vertical mobile layout
 // instead of a horizontally-scrolling fan. Matches the 700px CSS breakpoint.
 const [isMobile, setIsMobile] = useState(false);
 const [viewportW, setViewportW] = useState(1200);
 // Scale a panel down until it fits, instead of leaving a narrow screen parked
 // in the top-left corner of something wider than the viewport. Each panel
 // passes the width it was designed at. Floored so nothing becomes unreadable.
 const fitZoom = (design) => (!isMobile && viewportW < design ? Math.max(0.55, viewportW / design) : 1);
 // Loaded from localStorage after mount, not in the initializer — this page is
 // statically prerendered, so reading storage during render makes the server's
 // HTML ({}) disagree with the client's and trips a hydration mismatch.
 const [customHeadshots, setCustomHeadshots] = useState({});

 const saveCustomHeadshot = (playerName, dataUrl) => {
   setCustomHeadshots(prev => {
     const next = { ...prev, [playerName]: dataUrl };
     try { localStorage.setItem('my5_custom_headshots', JSON.stringify(next)); } catch {}
     return next;
   });
 };

 const handleHeadshotDrop = (e, playerName) => {
   e.preventDefault();
   e.stopPropagation();
   const file = e.dataTransfer.files[0];
   if (!file || !file.type.startsWith('image/')) return;
   const reader = new FileReader();
   reader.onload = (ev) => saveCustomHeadshot(playerName, ev.target.result);
   reader.readAsDataURL(file);
 };

 const getHeadshot = (playerName) => customHeadshots[playerName] || getHeadshotUrl(playerName);
 const [expandedTeam, setExpandedTeam] = useState(null);
 // Slot-accurate lineups for the other human teams, keyed by team index. The
 // AI has no arrangement of its own, so it keeps being laid out positionally.
 const [humanLineups, setHumanLineups] = useState({});
 const [aiTeams, setAiTeams] = useState(() => Array.from({ length: 30 }, () => []));
 const [aiTendencies, setAiTendencies] = useState([]);
 const [userTeamIndex, setUserTeamIndex] = useState(null);
 const [draftReady, setDraftReady] = useState(false);
 const [sessionDraftOrder, setSessionDraftOrder] = useState(() => generateSnakeDraftOrder());
 const [draftOrder, setDraftOrder] = useState([]);
 const [currentPick, setCurrentPick] = useState(0);
 const [baseDraftOrder, setBaseDraftOrder] = useState([]);
 const [timerEnabled, setTimerEnabled] = useState(false);
 const [timeLeft, setTimeLeft] = useState(30);
 const TIMER_SECONDS = 30;
 const [draftCountdown, setDraftCountdown] = useState(null); // 5s pre-draft countdown (multiplayer)
 const [draftPaused, setDraftPaused] = useState(false); // solo: pause the AI draft loop

 const draftBoardRef = useRef(null);
 const userCardRef = useRef(null);
 const allPlayersRef = useRef([]); // original full player list, for rebuilding the pool on a new draft
 const prevLobbyStatusRef = useRef(null); // detect lobby status transitions in the listener
 const aiTickRef = useRef(null);     // latest "write next AI pick" action, driven by a worker metronome
 const lastAiPickRef = useRef(-1);   // highest pick index the host has written (dedupe vs Firebase lag)
 const writtenNamesRef = useRef(new Set()); // player names the host wrote but Firebase may not reflect yet (dedupe by player)

 // ── Draft/season state reset ──────────────────────────────────────────────────
 // Single source of truth for "throw away the current draft and everything
 // downstream of it". Every path that leaves or restarts a draft calls this —
 // leaveLobby, the lobby status transitions, resetGame, solo team selection, and
 // the multiplayer draft init. Keeping one list is the point: previously each
 // site maintained its own subset, so state nobody remembered to clear (AI
 // rosters, draftTurn) leaked into the next draft.
 //
 // Deliberately NOT reset here, because it varies by caller:
 //   userTeamIndex / draftOrder / baseDraftOrder / sessionDraftOrder — who you
 //   are and the pick order; simSalt — shared across a multiplayer lobby;
 //   gameMode / lobby* — navigation. Callers handle those themselves.
 // Never reset: seasonHistory, customHeadshots, username — these persist.
 const clearDraftAndSeason = () => {
   // Draft + roster
   setAiTeams(Array.from({ length: 30 }, () => []));
   setHumanLineups({});
   setAiTendencies([]);
   setMyLineup(Array(5).fill(null));
   setPlayers(allPlayersRef.current.length ? [...allPlayersRef.current] : []);
   setCurrentPick(0);
   setDraftTurn(1);
   setDraftReady(false);
   setDraftCountdown(null);
   setDraftPaused(false);
   setTimerEnabled(false);
   setTimeLeft(30);
   setPickingPhase(false);
   setPendingPlayer(null);
   setMovingSlot(null);
   setPosConfirm(null);
   setExpandedTeam(null);
   setCategoryFilter('All');
   setSearchTerm('');
   // Season + results
   setProjections([]);
   setShowStandings(false);
   setShowSummary(false);
   setShowPlayoffs(false);
   setPlayoffData(null);
   setPlayoffPhase(0);
   setPlayoffAnimating(false);
   setElimToastDismissed(false);
   setTitleConfetti(false);
   setTitleConfettiFired(false);
   setHistorySaved(false);
 };

 // ── Username helpers ─────────────────────────────────────────────────────────
// Names are compared case-insensitively, so "Kelly" and "kelly" are the same
// claim. Spaces become underscores purely to make a legal database key, and the
// input forbids underscores so "a b" and "a_b" can never collide.
const USERNAME_OK = /^[A-Za-z0-9 -]{1,20}$/;
const usernameKey = (name) => name.trim().toLowerCase().replace(/\s+/g, '_');

// ── Lobby helpers ─────────────────────────────────────────────────────────────
 // Always exactly 6 chars — the database rules require /^[A-Z0-9]{6}$/, and
 // Math.random().toString(36) is occasionally too short to slice 6 out of.
 // Alphabet omits O/0 and I/1, which get misread when reading a code aloud.
 const genLobbyCode = () => {
   const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
   let code = '';
   for (let i = 0; i < 6; i++) code += alphabet[Math.floor(Math.random() * alphabet.length)];
   return code;
 };

 // A dropped connection removes the player the moment the socket dies, exactly
 // like walking out, so there is still no half-present state: the host's AI
 // loop drafts for the ownerless team meanwhile. The difference from a real
 // exit is that the record keeps the team, which is what lets the same browser
 // take that team back when it reconnects (see rejoinLobby). An explicit Leave
 // writes no teamIndex, so it can never be undone by a reconnect.
 // Re-registered whenever the player's team changes; cancel() first so the
 // queued writes never pile up with stale teams.
 const registerDisconnectExit = (code, playerId, name, teamIndex = -1) => {
   const od = onDisconnect(ref(db, `lobbies/${code}`));
   od.cancel()
     .then(() => od.update({
       [`players/${playerId}`]: null,
       [`playerLeft/${playerId}`]: { name, teamIndex, at: serverTimestamp() },
     }))
     .catch(() => {});
 };

 // Put a dropped player back in their lobby. During a draft they reclaim the
 // team their disconnect recorded (the rules check it matches); before one,
 // they come back without a team, as if they had just joined.
 const rejoiningRef = useRef(false);
 const leavingRef = useRef(false);
 const rejoinLobby = (code, playerId, name, teamIndex) => {
   if (rejoiningRef.current) return;
   rejoiningRef.current = true;
   registerDisconnectExit(code, playerId, name, teamIndex);
   update(ref(db, `lobbies/${code}`), {
     [`players/${playerId}`]: { name, teamIndex, ready: false },
     [`playerLeft/${playerId}`]: null,
   })
     .catch(() => {})
     .finally(() => { rejoiningRef.current = false; });
 };

 // The lobby this browser is in, kept across reloads so a closed tab or a
 // phone that dropped the page can find its way back to a draft in progress.
 const ACTIVE_LOBBY_KEY = 'my5_active_lobby';
 const rememberLobby = (code) => { try { localStorage.setItem(ACTIVE_LOBBY_KEY, code); } catch {} };
 const forgetLobby = () => { try { localStorage.removeItem(ACTIVE_LOBBY_KEY); } catch {} };

 // Claims a name for this browser's identity. Resolves to true when the name is
 // now yours, false when someone else already holds it — the database decides,
 // not a lookup beforehand, so simultaneous submissions can't both succeed.
 // Shared by the button and the Enter key. Nothing is saved locally until the
 // name is actually held, so what is on this browser always matches the registry.
 const playAsGuest = () => {
   // A number keeps two guests in the same lobby apart on the draft board.
   // Deliberately not claimed in the registry, so it costs nobody a name.
   setUsername(`Guest-${1000 + Math.floor(Math.random() * 9000)}`);
   setIsGuest(true);
   setReturningUser(false);
   setNameError('');
   setPinInput('');
   setShowNameModal(false);
 };

 const logOut = () => {
   // Only this browser forgets. The account keeps its name and titles, which is
   // what the PIN is for — nothing here releases the claim.
   localStorage.removeItem('my5_username');
   localStorage.removeItem('my5_season_history');
   setUsername('');
   setIsGuest(false);
   setReturningUser(false);
   setSeasonHistory([]);
   setNameInput('');
   setPinInput('');
   setNameError('');
   setNameMode('create');
   setShowNameModal(true);
 };

 const submitUsername = async () => {
   const name = nameInput.trim();
   if (!USERNAME_OK.test(name)) { setNameError('Letters, numbers, spaces and hyphens only.'); return; }
   if (!authUid) { setNameError('Still connecting — try again in a second.'); return; }
   // Renaming keeps the PIN you already set. You own the old entry, so it can be
   // read back and carried across — no reason to make you type it again.
   let pin = pinInput.trim();
   if (nameMode === 'edit') {
     if (usernameKey(name) === usernameKey(username)) { setShowNameModal(false); return; } // unchanged
     try {
       const snap = await get(ref(db, `usernames/${usernameKey(username)}/pin`));
       pin = snap.val() || '';
     } catch { pin = ''; }
     if (!pin) { setNameError('Could not confirm your account. Log out and back in.'); return; }
   } else if (!/^[0-9]{4}$/.test(pin)) {
     setNameError('Your PIN has to be 4 digits.'); return;
   }
   setNameChecking(true);
   // The write alone cannot tell the two apart: claiming a free name succeeds
   // whether you meant to sign up or to log in, which would quietly create an
   // account for a name you thought you already had. So check first.
   let exists = false;
   try {
     const snap = await get(ref(db, `usernames/${usernameKey(name)}/owner`));
     exists = snap.exists();
   } catch { /* treated as not existing; the write below still decides */ }
   if (nameMode === 'login' && !exists) {
     setNameChecking(false);
     setNameError('No account with that name.');
     return;
   }
   if (nameMode !== 'login' && exists) {
     setNameChecking(false);
     setNameError('That name is taken. If it is yours, log in instead.');
     return;
   }
   const ok = await claimUsername(name, pin);
   setNameChecking(false);
   if (!ok) { setNameError(nameMode === 'login' ? 'Wrong PIN.' : 'That name is taken.'); return; }
   if (nameMode === 'edit') { setNameError(''); setShowNameModal(false); }
   // Carry the titles across before letting go of the old name. They live under
   // the name, so a rename used to strand them: the new name started empty and
   // the old one -- still holding every title -- went back on the shelf for
   // anyone to claim. Done while both names are still owned here.
   if (username && !isGuest && usernameKey(username) !== usernameKey(name)) {
     const oldKey = usernameKey(username);
     const newKey = usernameKey(name);
     try {
       const snap = await get(ref(db, `users/${oldKey}`));
       if (snap.exists()) {
         await set(ref(db, `users/${newKey}`), snap.val());
         await remove(ref(db, `users/${oldKey}`));
       }
     } catch { /* keep the old name rather than lose the history */ }
   }
   if (username && !isGuest && usernameKey(username) !== usernameKey(name)) releaseUsername(username);
   setIsGuest(false);
   setUsername(name);
   localStorage.setItem('my5_username', name);
   await syncHistoryFor(name);
   setNameError('');
   setPinInput('');
   setShowNameModal(false);
 };

 // Creating and logging in are the same write. It succeeds when the name is
 // free (a new account) or when the PIN matches the stored one (returning on a
 // different browser), and fails otherwise — the rules decide, so a wrong PIN
 // cannot be talked past from the client.
 const claimUsername = async (name, pin) => {
   if (!authUid) return false;
   try {
     await set(ref(db, `usernames/${usernameKey(name)}`), { owner: authUid, pin });
     return true;
   } catch {
     return false;
   }
 };

 // Titles are stored under the name, so signing in on a new browser brings them
 // along. Anything won before signing in is pushed up once, then the server copy
 // is what counts.
 const syncHistoryFor = async (name) => {
   const path = `users/${usernameKey(name)}/history`;
   try {
     const snap = await get(ref(db, path));
     // The account's own record replaces whatever this browser was holding.
     // Anything won before signing in stays out: those rings were not this
     // account's, and a brand new account has to start empty.
     const remote = snap.exists() ? Object.values(snap.val()) : [];
     const sorted = remote.sort((a, b) => (b.id || 0) - (a.id || 0)).slice(0, 20);
     localStorage.setItem('my5_season_history', JSON.stringify(sorted));
     setSeasonHistory(sorted);
     return sorted;
   } catch {
     return [];
   }
 };

 // Give up the previous name so it becomes available to everyone else again.
 const releaseUsername = async (name) => {
   if (!name || !authUid) return;
   try { await remove(ref(db, `usernames/${usernameKey(name)}`)); } catch {}
 };

 const createLobby = async () => {
   const playerId = authUid;
   if (!playerId) { setLobbyError('Still connecting — try again in a second'); return; }
   const name = username || 'Player';
   const code = genLobbyCode();
   const order = generateSnakeDraftOrder();
   const salt = Math.floor(Math.random() * 1_000_000);
   const lobby = {
     host: playerId,
     status: 'waiting',
     // Server-stamped, not Date.now(): the rules pin this against server time to
     // stop a skewed clock minting a lobby that never expires, and a user whose
     // clock is off by minutes would otherwise be unable to create one at all.
     createdAt: serverTimestamp(),
     draftOrder: order.baseOrder,
     fullOrder: order.fullOrder,
     currentPick: 0,
     picks: {},
     simSalt: salt,
     players: { [playerId]: { name, teamIndex: -1, ready: false } },
   };
   // Seed local lobby data first so the waiting room renders the roster
   // immediately instead of flashing "Connecting…" until set() resolves.
   setLobbyData(lobby);
   setLobbyCode(code);
   setLobbyPlayerId(playerId);
   setLobbyScreen('waiting');
   if (name && !username) setUsername(name);
   // The host does NOT disband the lobby on disconnect — a refresh, a dropped
   // wifi frame or a backgrounded mobile tab would kill everyone's game. It just
   // goes offline like anyone else, and the host-migration effect hands the role
   // to another player so the draft keeps advancing.
   registerDisconnectExit(code, playerId, name);
   rememberLobby(code);
   leavingRef.current = false;
   await set(ref(db, `lobbies/${code}`), lobby);
   // Share our stats snapshot so every client sims from the same numbers, even
   // if their own /api/stats came from a different day's cache. Written on its
   // own: the rules reject unlisted keys, and a separate write can only fail
   // itself, never the lobby (clients then fall back to their own fetch).
   const shared = lobbyStatsPayload();
   if (shared) update(ref(db, `lobbies/${code}`), { liveStats: shared }).catch(() => {});
 };

 const joinLobby = async () => {
   const code = lobbyJoinInput.trim().toUpperCase();
   const name = username || 'Player';
   if (!code) { setLobbyError('Enter a code'); return; }
   if (!authUid) { setLobbyError('Still connecting — try again in a second'); return; }
   const snap = await get(ref(db, `lobbies/${code}`));
   if (!snap.exists()) { setLobbyError('Lobby not found'); return; }
   const data = snap.val();
   if (data.status !== 'waiting') { setLobbyError('Game already started'); return; }
   if (Object.keys(data.players || {}).length >= 4) { setLobbyError('Lobby is full (4 max)'); return; }
   const playerId = authUid;
   registerDisconnectExit(code, playerId, name);
   rememberLobby(code);
   leavingRef.current = false;
   await update(ref(db, `lobbies/${code}/players`), { [playerId]: { name, teamIndex: -1, ready: false } });
   // Seed local lobby data so the waiting room shows the roster immediately —
   // otherwise it flashes "Connecting…" for a frame until the listener's first snapshot.
   setLobbyData({ ...data, players: { ...(data.players || {}), [playerId]: { name, teamIndex: -1, ready: false } } });
   setLobbyCode(code);
   setLobbyPlayerId(playerId);
   setLobbyScreen('waiting');
   if (name && !username) setUsername(name);
 };

 const startLobbyDraft = async () => {
   await update(ref(db, `lobbies/${lobbyCode}`), { status: 'team_selection', currentPick: 0 });
 };

 // Host begins the draft once everyone has picked a team.
 const beginDraftFromSelection = () => {
   const lobbyPlayers = Object.values(lobbyData?.players || {});
   if (!lobbyPlayers.length || !lobbyPlayers.every(p => p.teamIndex >= 0)) return;
   const humanTeams = lobbyPlayers.map(p => p.teamIndex);
   update(ref(db, `lobbies/${lobbyCode}`), {
     status: 'drafting', humanTeams, currentPick: 0, picks: null,
     aiTendencies: generateTendencies(),
     draftStarted: null, paused: null, hostLeft: null, playerLeft: null, // host starts the draft from the board
     playoffPhase: null, showPlayoffs: null, showStandings: null, showSummary: null,
   });
 };

 // Rematch ("run it back") — each player readies up; host resets when all ready.
 const myRematchReady = !!lobbyData?.rematch?.[lobbyPlayerId];
 const rematchReadyCount = Object.values(lobbyData?.rematch || {}).filter(Boolean).length;
 const lobbyPlayerCount = Object.keys(lobbyData?.players || {}).length;
 // The lobby listener is subscribed once per lobbyCode, so anything it reads
 // from state would be frozen at subscribe time. Kept fresh every render.
 // Derived, not stored, and deliberately not time-boxed. Every attempt to show
 // this only "for a few seconds" failed for a different reason each time — a
 // missed moment, a state update that vanished, a clock that disagreed with the
 // server's. Who left is a fact about this draft, so it simply stays on screen
 // until the next draft clears playerLeft. Older clients wrote a bare name
 // string rather than {name, at}; both are read so one stale page cannot make
 // the departure invisible to everyone else.
 const departedNames = Object.entries(lobbyData?.playerLeft || {})
   .filter(([id]) => id !== lobbyPlayerId)
   .map(([, e]) => (typeof e === 'string' ? e : e && e.name))
   .filter(Boolean);
 const lobbyNote = departedNames.length ? `${departedNames.join(' and ')} left the lobby` : '';
 const toggleRematchReady = () => {
   if (!lobbyCode || !lobbyPlayerId) return;
   set(ref(db, `lobbies/${lobbyCode}/rematch/${lobbyPlayerId}`), !myRematchReady);
 };

 const leaveLobby = () => {
   const code = lobbyCode;
   const pid = lobbyPlayerId;
   const isHost = lobbyData?.host === pid;
   const myName = lobbyData?.players?.[pid]?.name || 'A player';
   leavingRef.current = true; // the listener may still fire once; never rejoin from it
   forgetLobby();
   setLobbyCode(null); setLobbyPlayerId(null); setLobbyData(null);
   setLobbyScreen(null); setLobbyError('');
   // Reset all in-game state so the user returns to a clean home screen
   clearDraftAndSeason();
   setUserTeamIndex(null); setDraftOrder([]); setBaseDraftOrder([]);
   setGameMode(null);
   if (code && pid) {
     // Once the draft is running, nobody can end it for everyone else — not even
     // the host. They just drop out like any other player: the host-migration
     // effect hands the role to whoever is left, and because their entry is gone
     // from `players` the AI tick sees an ownerless team and drafts it out (same
     // path a disconnected player takes). Before the draft, the host leaving
     // still disbands — there is no game to protect yet.
     if (isHost && lobbyData?.status !== 'drafting') {
       update(ref(db, `lobbies/${code}`), { status: 'disbanded' });
     } else {
       // Records who walked out. `hostLeft` additionally gates the rematch —
       // there is nobody left to run it back with. Their `players` entry is
       // about to disappear, so this is the only surviving record of the name.
       update(ref(db, `lobbies/${code}`), isHost
         ? { hostLeft: myName, [`playerLeft/${pid}`]: { name: myName, at: serverTimestamp() } }
         : { [`playerLeft/${pid}`]: { name: myName, at: serverTimestamp() } });
       // Cancel the queued disconnect exit — it would otherwise re-run this
       // same cleanup later and re-announce a departure already handled.
       onDisconnect(ref(db, `lobbies/${code}`)).cancel();
       remove(ref(db, `lobbies/${code}/players/${pid}`));
     }
   }
 };

 // Listen to lobby changes
 useEffect(() => {
   if (!lobbyCode) return;
   const lobbyRef = ref(db, `lobbies/${lobbyCode}`);
   const unsub = onValue(lobbyRef, (snap) => {
     if (snap.exists()) {
       const data = snap.val();
       // Lobby disbanded (host left, or host clicked Back) — return everyone to
       // the Solo/Multiplayer mode picker, not solo team selection.
       if (data.status === 'disbanded') {
         forgetLobby();
         setLobbyCode(null); setLobbyPlayerId(null); setLobbyData(null);
         setLobbyScreen(null); setLobbyError('');
         clearDraftAndSeason();
         setUserTeamIndex(null); setDraftOrder([]); setBaseDraftOrder([]);
         setGameMode(null);
         return;
       }
       setLobbyData(data);
       // Dropped out (a blip, a locked phone) but this page is still here: the
       // connection is back, so take our place again. Only a disconnect records
       // a teamIndex, so an explicit Leave never comes back through here.
       const me = lobbyPlayerIdRef.current;
       const gone = data.playerLeft?.[me];
       if (me && !data.players?.[me] && !leavingRef.current) {
         if (data.status === 'drafting' && gone && typeof gone === 'object' && gone.teamIndex >= 0) {
           rejoinLobby(lobbyCode, me, gone.name, gone.teamIndex);
         } else if (data.status === 'waiting' || data.status === 'team_selection') {
           rejoinLobby(lobbyCode, me, (gone && gone.name) || usernameRef.current || 'Player', -1);
         }
       }
       // Detect the transition INTO team selection (fresh draft or rematch) and
       // reset local game state once, so the player drops cleanly into the picker
       // without reverting an in-progress optimistic team pick.
       const prevStatus = prevLobbyStatusRef.current;
       prevLobbyStatusRef.current = data.status;
       if (data.status === 'team_selection' && prevStatus !== 'team_selection') {
         clearDraftAndSeason();
         setUserTeamIndex(null);
       }
       // Screen navigation is independent per user — no phase/panel syncing.
       // Results stay identical across clients via the shared simSalt.
       // When everyone readies up for a rematch, reset the lobby to team select.
       // `!data.hostLeft`: readies banked before the host walked out must not fire
       // a rematch afterwards — the button is gone, so nobody could take it back.
       if (data.status === 'drafting' && data.rematch && !data.hostLeft) {
         const readyIds = Object.keys(data.rematch).filter(id => data.rematch[id]);
         const playerIds = Object.keys(data.players || {});
         if (playerIds.length > 0 && playerIds.every(id => readyIds.includes(id)) && data.host === lobbyPlayerId) {
           // Host resets the lobby straight into team selection for a fresh draft
           const resetPlayers = {};
           Object.entries(data.players || {}).forEach(([id, p]) => { resetPlayers[id] = { ...p, teamIndex: -1 }; });
           const order = generateSnakeDraftOrder();
           update(ref(db, `lobbies/${lobbyCode}`), {
             status: 'team_selection', players: resetPlayers,
             draftOrder: order.baseOrder, fullOrder: order.fullOrder,
             currentPick: 0, picks: null, humanTeams: null, rematch: null,
             aiTendencies: null, simSalt: Math.floor(Math.random() * 1_000_000),
             playoffPhase: null, draftStarted: null, paused: null, hostLeft: null, playerLeft: null,
           });
         }
       }
       // Lobby is in the waiting room → make sure no stale game state lingers so
       // the next "Start Draft" drops everyone cleanly into team selection.
       // Reset unconditionally: setState to the same value is a no-op in React,
       // and reading userTeamIndex/draftReady here would be a stale closure.
       if (data.status === 'waiting') {
         clearDraftAndSeason();
         setUserTeamIndex(null);
         setLobbyScreen('waiting');
       }
     }
   });
   return () => unsub();
 }, [lobbyCode]);

 // Host migration. Only the host writes AI picks, runs the stall-guard and
 // resets the lobby for a rematch, so a dropped host would hang the draft for
 // everyone. When the host is marked offline, the lowest-keyed player who is
 // in the lobby claims the role. Every client evaluates the same ordering, so
 // exactly one of them writes — and if the original host reconnects, they
 // simply carry on as a normal player.
 useEffect(() => {
   if (gameMode !== 'multiplayer' || !lobbyCode || !lobbyPlayerId || !lobbyData) return;
   if (lobbyData.status === 'disbanded') return;
   const players = lobbyData.players || {};
   const host = lobbyData.host;
   if (host && players[host]) return; // host still in the lobby — nothing to do
   const successor = Object.keys(players)
     .sort()[0];
   if (!successor || successor !== lobbyPlayerId || successor === host) return;
   // Migration only ever happens because the host is gone, and every way of
   // going is final. Their entry is already deleted by then, so the name comes
   // from whatever their exit recorded.
   const goneName = lobbyData.hostLeft || lobbyData.playerLeft?.[host]?.name || 'The host';
   update(ref(db, `lobbies/${lobbyCode}`), { host: lobbyPlayerId, hostLeft: goneName });
 }, [lobbyData, lobbyCode, lobbyPlayerId, gameMode]);



 // Keep the queued disconnect record pointing at our current team, so a drop
 // mid-draft remembers which team to hand back.
 const myLobbyEntry = lobbyData?.players?.[lobbyPlayerId];
 const myLobbyTeam = myLobbyEntry?.teamIndex;
 const myLobbyName = myLobbyEntry?.name;
 useEffect(() => {
   if (gameMode !== 'multiplayer' || !lobbyCode || !lobbyPlayerId || myLobbyTeam == null || !myLobbyName) return;
   registerDisconnectExit(lobbyCode, lobbyPlayerId, myLobbyName, myLobbyTeam);
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [gameMode, lobbyCode, lobbyPlayerId, myLobbyTeam, myLobbyName]);

 // After a reload or a reopened tab: if this browser was in a draft that is
 // still running, offer to go straight back to it.
 const [rejoinOffer, setRejoinOffer] = useState(null); // { code, teamIndex }
 useEffect(() => {
   if (!authUid || gameMode !== null || lobbyCode) return;
   let code = null;
   try { code = localStorage.getItem(ACTIVE_LOBBY_KEY); } catch {}
   if (!code) { setRejoinOffer(null); return; }
   let cancelled = false;
   get(ref(db, `lobbies/${code}`)).then((snap) => {
     if (cancelled) return;
     const data = snap.exists() ? snap.val() : null;
     const here = data?.players?.[authUid];
     const gone = data?.playerLeft?.[authUid];
     const teamIndex = here ? here.teamIndex : (gone && typeof gone === 'object' ? gone.teamIndex : -1);
     if (data?.status === 'drafting' && teamIndex >= 0) setRejoinOffer({ code, teamIndex });
     else { forgetLobby(); setRejoinOffer(null); }
   }).catch(() => {});
   return () => { cancelled = true; };
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [authUid, gameMode, lobbyCode]);

 const resumeLobby = async () => {
   const offer = rejoinOffer;
   if (!offer || !authUid) return;
   setRejoinOffer(null);
   const snap = await get(ref(db, `lobbies/${offer.code}`)).catch(() => null);
   const data = snap && snap.exists() ? snap.val() : null;
   if (!data || data.status !== 'drafting') { forgetLobby(); return; }
   leavingRef.current = false;
   prevLobbyStatusRef.current = data.status;
   setGameMode('multiplayer');
   setUserTeamIndex(offer.teamIndex);
   setHistorySaved(false);
   setLobbyPlayerId(authUid);
   setLobbyData(data);
   setLobbyCode(offer.code);
   // Still listed (the old page's disconnect hasn't landed yet): just re-arm
   // the exit. Otherwise the lobby listener sees us missing and rejoins.
   if (data.players?.[authUid]) {
     registerDisconnectExit(offer.code, authUid, data.players[authUid].name, offer.teamIndex);
   }
 };

 // "Play Again" — a fresh draft with a new pick order and new sim results.
 const resetGame = () => {
 clearDraftAndSeason();
 setUserTeamIndex(null);
 setDraftOrder([]);
 setBaseDraftOrder([]);
 setSessionDraftOrder(generateSnakeDraftOrder());
 setSimSalt(Math.floor(Math.random() * 1_000_000));
 loadPlayers();
 };

 // Load (or reload) the full player pool from CSV
 const loadPlayers = (attempt = 0) => {
 Papa.parse('/nba_fantasy_draft_players_1_240.csv', {
 header: true,
 download: true,
 delimiter: '\t',
 complete: (results) => {
 const parsed = results.data
 .map((p) => ({ ...p, Overall: parseFloat(p.Overall) }))
 .filter((p) => p.Name && !isNaN(p.Overall))
 .sort((a, b) => b.Overall - a.Overall);
 // If the fetch returned nothing (network blip / bad response), retry a couple
 // times rather than silently leaving the app with an empty player pool.
 if (parsed.length === 0 && attempt < 2) { setTimeout(() => loadPlayers(attempt + 1), 800); return; }
 allPlayersRef.current = parsed;
 setPlayers(parsed);
 setFilteredPlayers(parsed);
 },
 error: () => { if (attempt < 2) setTimeout(() => loadPlayers(attempt + 1), 800); },
 });
 };

 // Load CSV on mount
 useEffect(() => { loadPlayers(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

 // Track viewport width for the responsive playoff bracket
 useEffect(() => {
   const mq = window.matchMedia('(max-width: 700px)');
   const update = () => { setIsMobile(mq.matches); setViewportW(window.innerWidth); };
   update();
   window.addEventListener('resize', update);
   mq.addEventListener('change', update);
   return () => { mq.removeEventListener('change', update); window.removeEventListener('resize', update); };
 }, []);

 // Filter player pool
 useEffect(() => {
 const byCategory =
 categoryFilter === 'All'
 ? players
 : players.filter((p) => broadCategory(p) === categoryFilter);
 const q = searchTerm.trim().toLowerCase();
 // Match on word starts, not mid-word substrings, so "dy" finds Dylan/Dyson but not Moody
 const bySearch = q
 ? byCategory.filter(
 (p) => p.Name && p.Name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q))
 )
 : byCategory;
 setFilteredPlayers([...bySearch].sort((a, b) => b.Overall - a.Overall));
 }, [categoryFilter, players, searchTerm]);

 const handleTeamSelection = (teamIndex) => {
 // Drop anything left over from a previous draft. Without this, returning here
 // (MY 5 pill, or "back to team selection") leaves the old AI picks on the
 // board and those players missing from the pool.
 clearDraftAndSeason();
 // Always use the session-fixed draft order — only changes on refresh or Play Again
 setBaseDraftOrder(sessionDraftOrder.baseOrder);
 setDraftOrder(sessionDraftOrder.fullOrder);
 setUserTeamIndex(teamIndex);
 setAiTendencies(generateTendencies());
 };

 // AI draft loop (solo only)
 useEffect(() => {
 if (gameMode === 'multiplayer') return;
 if (draftCountdown !== null) return; // hold until the pre-draft countdown finishes
 if (draftPaused) return; // held while the user has the draft paused
 if (!draftReady || !draftOrder.length || currentPick >= draftOrder.length) return;

 const teamIndex = draftOrder[currentPick];

 if (teamIndex === userTeamIndex) {
 setDraftTurn(0);
 return;
 }

 const timer = setTimeout(() => {
 const roster = aiTeams[teamIndex] || [];
 const pick = aiBestPick(players, roster, aiTendencies[teamIndex]);

 if (!pick) {
 setCurrentPick((pc) => pc + 1);
 return;
 }

 const updated = [...aiTeams];
 updated[teamIndex] = [...roster, pick];
 setAiTeams(updated);
 setPlayers((pl) => pl.filter((p) => p.Name !== pick.Name));
 setCurrentPick((pc) => pc + 1);
 setPendingPlayer(null);
 setMovingSlot(null);
 setDraftTurn(1);
 }, 150);

 return () => clearTimeout(timer);
 }, [draftReady, draftTurn, currentPick, players, draftOrder, aiTeams, userTeamIndex, aiTendencies, draftCountdown, draftPaused]);

 // Load season history + username + custom headshots from localStorage after
 // mount (SSR safe)
 useEffect(() => {
   try { setSeasonHistory(JSON.parse(localStorage.getItem('my5_season_history') || '[]')); } catch {}
   try { setCustomHeadshots(JSON.parse(localStorage.getItem('my5_custom_headshots') || '{}')); } catch {}
   authReady.then(uid => {
     setAuthUid(uid);
     // Names saved before the registry existed, or claimed by someone else in
     // the meantime, are settled here: the claim either confirms the name is
     // still yours or bounces you back to the picker to choose a new one.
     const saved = localStorage.getItem('my5_username');
     const fresh = new URLSearchParams(window.location.search).has('newplayer');
     if (!uid || !saved || fresh) return;
     // The PIN is never kept on the device, so a returning browser cannot
     // re-claim the name — it proves itself by still being the owner. Reading
     // the registry entry only succeeds for the owner, so a failure means the
     // name was logged into somewhere else and this browser has been signed out.
     get(ref(db, `usernames/${usernameKey(saved)}`))
       .then(snap => {
         if (!snap.exists()) return; // never registered — claimed on next save
         syncHistoryFor(saved);
       })
       .catch(() => {
         localStorage.removeItem('my5_username');
         setUsername('');
         setNameInput('');
         setNameError('This name is signed in on another browser. Log in again to move it here.');
         setNameMode('login');
         setShowNameModal(true);
       });
   });
   const savedName = localStorage.getItem('my5_username');
   // Trim on the way in too — a name saved before the input was capped would
   // otherwise keep failing every lobby write it is used for.
   // ?newplayer is a fresh identity for testing, so it must also ask for a fresh
   // name — the saved one belongs to the browser, not to this throwaway player.
   const wantsNewPlayer = new URLSearchParams(window.location.search).has('newplayer');
   if (savedName && !wantsNewPlayer) { setUsername(savedName.slice(0, 20)); setReturningUser(true); } else { setShowNameModal(true); }
   setBooted(true);
 }, []);

 // When the user comes on the clock, only scroll if their card is actually
 // off-screen — otherwise the board visibly jumps every time it's their pick.
 useEffect(() => {
 if (draftTurn === 0 && !pickingPhase && userCardRef.current) {
   const r = userCardRef.current.getBoundingClientRect();
   const fullyVisible = r.top >= 0 && r.bottom <= (window.innerHeight || document.documentElement.clientHeight);
   if (!fullyVisible) userCardRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
 }
 }, [draftTurn, pickingPhase]);

 const myRoster = myLineup.filter(Boolean);
 const draftFinished = draftOrder.length > 0 && currentPick >= draftOrder.length;
 // The draft is actually running — picks can be made, teams can be "on the clock".
 // Solo: gated by the local Start Draft (draftCountdown sentinel) and pause.
 // Multiplayer: gated by the host-controlled, Firebase-synced draftStarted/paused
 // so every client agrees on when the draft is live.
 const draftPausedEffective = gameMode === 'multiplayer' ? !!lobbyData?.paused : draftPaused;
 const draftStartedEffective = gameMode === 'multiplayer' ? !!lobbyData?.draftStarted : (draftCountdown === null);
 const draftLive = draftReady && draftStartedEffective && !draftPausedEffective;

 // Sim Draft — auto-completes entire remaining draft instantly
 const simEntireDraft = () => {
   let availPlayers = [...players];
   let lineup = [...myLineup];
   let aiRosters = aiTeams.map(r => [...r]);
   let pick = gameMode === 'multiplayer' ? (lobbyData?.currentPick ?? currentPick) : currentPick;
   const order = draftOrder;
   const newPicks = {};

   while (pick < order.length) {
     const teamIdx = order[pick];
     if (teamIdx === userTeamIndex) {
       const openSlotIdx = lineup.findIndex(s => s === null);
       if (openSlotIdx !== -1) {
         const slotPos = LINEUP_SLOTS[openSlotIdx];
         const eligible = availPlayers.filter(p => canFillSlot(p, slotPos));
         const pool = eligible.length > 0 ? eligible : availPlayers;
         const best = pool[0];
         if (best) {
           lineup[openSlotIdx] = best;
           availPlayers = availPlayers.filter(p => p.Name !== best.Name);
           newPicks[pick] = { teamIndex: teamIdx, playerName: best.Name, slotIndex: openSlotIdx };
         }
       }
     } else {
       const roster = aiRosters[teamIdx] || [];
       const best = aiBestPick(availPlayers, roster, aiTendencies[teamIdx]);
       if (best) {
         aiRosters[teamIdx] = [...roster, best];
         availPlayers = availPlayers.filter(p => p.Name !== best.Name);
         newPicks[pick] = { teamIndex: teamIdx, playerName: best.Name, slotIndex: roster.length };
       }
     }
     pick++;
   }

   if (gameMode === 'multiplayer' && lobbyCode) {
     const updates = { currentPick: order.length };
     Object.entries(newPicks).forEach(([i, p]) => { updates[`picks/${i}`] = p; });
     update(ref(db, `lobbies/${lobbyCode}`), updates);
   } else {
     setMyLineup(lineup);
     setAiTeams(aiRosters);
     setPlayers(availPlayers);
     setCurrentPick(order.length);
     setDraftTurn(1);
     setPickingPhase(false);
   }
 };

 // Draft timer — one interval per turn. Resets to a full TIMER_SECONDS when the
 // user's turn begins and auto-picks once at zero. Using a local counter (not the
 // timeLeft state) avoids the stale-state race that made the next turn auto-pick
 // instantly after a timeout. Every turn always gets the full clock.
 useEffect(() => {
 if (!timerEnabled || draftTurn !== 0 || draftFinished || !draftLive) return;
 setTimeLeft(TIMER_SECONDS);
 let remaining = TIMER_SECONDS;
 const id = setInterval(() => {
 remaining -= 1;
 setTimeLeft(remaining);
 if (remaining > 0) return;
 clearInterval(id);
 // Auto-pick: best available player into the first open slot it fits
 const openSlot = myLineup.findIndex(s => s === null);
 if (openSlot === -1) return;
 const slotPos = LINEUP_SLOTS[openSlot];
 const eligible = players.filter(p => canFillSlot(p, slotPos));
 const autoPick = (eligible.length > 0 ? eligible : players)[0];
 if (!autoPick) return;
 if (gameMode === 'multiplayer' && lobbyCode) {
 const fbPick = lobbyData?.currentPick ?? 0;
 setPendingPlayer(null); setDraftTurn(1); setPickingPhase(false);
 update(ref(db, `lobbies/${lobbyCode}`), {
 currentPick: fbPick + 1,
 [`picks/${fbPick}`]: { teamIndex: userTeamIndex, playerName: autoPick.Name, slotIndex: openSlot },
 });
 } else {
 const newLineup = [...myLineup];
 newLineup[openSlot] = autoPick;
 setMyLineup(newLineup);
 setPlayers(prev => prev.filter(p => p.Name !== autoPick.Name));
 setCurrentPick(pc => pc + 1);
 setDraftTurn(1);
 setPickingPhase(false);
 setPendingPlayer(null);
 }
 }, 1000);
 return () => clearInterval(id);
 }, [draftTurn, timerEnabled, draftFinished, draftLive]); // eslint-disable-line react-hooks/exhaustive-deps

 // My team context — derived once per render, shared across all post-draft panels
 const myAbbr = userTeamIndex !== null ? teamAbbreviations[userTeamIndex] : null;
 const myTeamColor = myAbbr ? (TEAM_COLORS[myAbbr] || '#222') : '#222';
 // Human opponents (multiplayer) — used to subtly acknowledge their teams
 // throughout the standings and playoff bracket. Anyone whose entry still
 // exists counts: someone who left the lobby had theirs removed and vanishes,
 // while someone who merely dropped stays listed with a grey presence dot.
 // Whether they are *connected* is shown, not inferred by hiding them.
 // Everyone listed is present: leaving and dropping both delete the entry, so
 // a team with no owner here has no owner at all. It stops being labelled and
 // highlighted as a human's, because the AI is drafting and playing it now.
 const lobbyPlayerEntries = Object.entries(lobbyData?.players || {});
 const ownerOfTeam = (teamIndex) => lobbyPlayerEntries.find(([, p]) => p.teamIndex === teamIndex)?.[1];
 const opponentInfo = gameMode === 'multiplayer'
   ? lobbyPlayerEntries.map(([, p]) => p)
       .filter(p => p.teamIndex >= 0 && p.teamIndex !== userTeamIndex)
       .map(p => ({ abbr: teamAbbreviations[p.teamIndex], name: p.name }))
   : [];
 const opponentAbbrSet = new Set(opponentInfo.map(o => o.abbr));
 const opponentNameOf = (abbr) => opponentInfo.find(o => o.abbr === abbr)?.name;
 const myProj = myAbbr ? projections.find(t => t.abbr === myAbbr) : null;
 const myWins = myProj?.wins ?? '—';
 const myLosses = myProj ? 82 - myProj.wins : '—';
 const myFinish = myProj?.finish ?? '—';
 const myInEast = myAbbr ? EAST_TEAMS.has(myAbbr) : false;
 const myConfTeams = myAbbr
 ? projections.filter(t => (myInEast ? EAST_TEAMS : WEST_TEAMS).has(t.abbr)).sort((a, b) => b.wins - a.wins)
 : [];
 const myConfSeed = myAbbr ? myConfTeams.findIndex(t => t.abbr === myAbbr) + 1 : 0;
 const mySeedSfx = myConfSeed === 1 ? 'st' : myConfSeed === 2 ? 'nd' : myConfSeed === 3 ? 'rd' : 'th';
 const myConfLabel = myConfSeed > 0 ? `${myConfSeed}${mySeedSfx} seed in the ${myInEast ? 'East' : 'West'}` : '';

 // Compute projections exactly once when draft finishes (stable across re-renders)
 useEffect(() => {
 if (!draftFinished || projections.length > 0) return;
 const allRosters = [
 { abbr: teamAbbreviations[userTeamIndex], roster: myLineup.filter(Boolean) },
 ...aiTeams
 .filter((_, i) => i !== userTeamIndex)
 .map((rt, i) => ({
 abbr: teamAbbreviations[i < userTeamIndex ? i : i + 1],
 roster: rt,
 })),
 ];
 // In multiplayer, simSalt is the shared lobby salt (synced via Firebase) so
 // every client simulates the identical season. Solo generates its own.
 const salt = gameMode === 'multiplayer' ? (lobbyData?.simSalt ?? simSalt) : Math.floor(Math.random() * 1_000_000);
 const withWins = simulateWins(allRosters, salt);
 withWins.sort((a, b) => b.wins - a.wins);
 withWins.forEach((t, i) => { t.finish = i + 1; });
 setProjections(withWins);
 setSimSalt(salt);
 }, [draftFinished]); // eslint-disable-line react-hooks/exhaustive-deps

 // Build the full playoff bracket — deterministic given projections + simSalt,
 // so every client produces the identical bracket. Returns the playoffData object.
 const buildPlayoffs = () => {
   if (!projections.length) return null;
   const rMap = {};
   projections.forEach(t => { rMap[t.abbr] = t.rating; });
   const getRoster = (abbr) => {
     if (abbr === teamAbbreviations[userTeamIndex]) return myRoster;
     return aiTeams[teamAbbreviations.indexOf(abbr)] || [];
   };
   const seedFn = (conf) => projections.filter(t => conf.has(t.abbr)).sort((a,b) => b.wins - a.wins).slice(0,8);
   const eSeeds = seedFn(EAST_TEAMS);
   const wSeeds = seedFn(WEST_TEAMS);
   const allPlayoffAbbrs = [...eSeeds, ...wSeeds].map(t => t.abbr);
   const momentum = generatePlayoffMomentum(allPlayoffAbbrs, simSalt);
   const sim = (h, a) => simulateSeries(h, a, rMap[h], rMap[a], momentum, simSalt);
   const r1 = (seeds) => [
     sim(seeds[0].abbr, seeds[7].abbr),
     sim(seeds[1].abbr, seeds[6].abbr),
     sim(seeds[2].abbr, seeds[5].abbr),
     sim(seeds[3].abbr, seeds[4].abbr),
   ];
   const eR1 = r1(eSeeds), wR1 = r1(wSeeds);
   const r2 = (r1res) => [
     sim(r1res[0].winner, r1res[3].winner),
     sim(r1res[1].winner, r1res[2].winner),
   ];
   const eR2 = r2(eR1), wR2 = r2(wR1);
   const eCF = sim(eR2[0].winner, eR2[1].winner);
   const wCF = sim(wR2[0].winner, wR2[1].winner);
   const finals = sim(eCF.winner, wCF.winner);
   const champRoster = getRoster(finals.winner);
   const mvpPlayer = champRoster.filter(Boolean).map(p => {
     const s = deriveStats(p) || {};
     return { p, score: (s.pts||0)*1.1 + (s.ast||0)*0.6 + (s.reb||0)*0.4 + (_srand(_nameHash(p.Name + 'finalsmvp' + String(simSalt)), 0) - 0.2) * 6 };
   }).sort((a,b) => b.score - a.score)[0]?.p || null;
   return { eSeeds, wSeeds, eR1, wR1, eR2, wR2, eCF, wCF, finals, mvp: mvpPlayer, champion: finals.winner };
 };

 // When a client enters the playoffs (e.g. pulled in by the synced showPlayoffs
 // flag) without a bracket, build it locally — deterministic, so it matches.
 useEffect(() => {
   if (!showPlayoffs || playoffData || !projections.length) return;
   const pd = buildPlayoffs();
   if (pd) { setPlayoffData(pd); setPlayoffPhase(0); }
 }, [showPlayoffs, projections.length]); // eslint-disable-line react-hooks/exhaustive-deps

 // Save to history ONLY when the user's own team wins the title. Nothing else
 // is stored — every saved run is a championship, with its Finals MVP.
 useEffect(() => {
   if (!playoffData || playoffPhase < 4 || !playoffData.finals?.winner || historySaved) return;
   const abbr = teamAbbreviations[userTeamIndex];
   if (playoffData.champion !== abbr) { setHistorySaved(true); return; }
   const myEntry = projections.find(p => p.abbr === abbr);
   if (!myEntry) return;
   if (isGuest) { setHistorySaved(true); setNewRingPending(true); return; } // nothing kept
   const run = {
     username,
     id: Date.now(),
     date: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
     teamAbbr: abbr,
     teamName: TEAM_NAMES[abbr],
     wins: myEntry.wins,
     losses: 82 - myEntry.wins,
     mvpName: playoffData.mvp?.Name || '',
     userWon: true,
   };
   setSeasonHistory(prev => {
     const next = [run, ...prev].slice(0, 20);
     try { localStorage.setItem('my5_season_history', JSON.stringify(next)); } catch {}
     return next;
   });
   // Mirror to the server so the ring is attached to the name rather than to
   // this browser. Fire-and-forget: a failure here must never cost the title
   // locally, and the next sync will carry it up.
   if (username) {
     set(ref(db, `users/${usernameKey(username)}/history/${run.id}`), run).catch(() => {});
   }
   setHistorySaved(true);
   setNewRingPending(true);
 }, [playoffPhase, playoffData, historySaved]); // eslint-disable-line react-hooks/exhaustive-deps

 // Confetti when your own team wins the title. It clears itself after the last
 // piece falls — nothing to dismiss — and titleConfettiFired keeps it to once
 // per championship, so browsing back to the playoffs panel doesn't replay it.
 useEffect(() => {
   if (!playoffData || playoffPhase < 4 || playoffAnimating || titleConfettiFired) return;
   if (playoffData.champion !== teamAbbreviations[userTeamIndex]) return;
   setTitleConfetti(true);
   setTitleConfettiFired(true);
   // Longest piece: 3s stagger + 5s fall.
   const done = setTimeout(() => setTitleConfetti(false), 8500);
   return () => clearTimeout(done);
 }, [playoffPhase, playoffData, playoffAnimating, titleConfettiFired, userTeamIndex]);

 // Multiplayer: initialize draft when status becomes 'drafting'
 useEffect(() => {
   if (gameMode !== 'multiplayer' || lobbyData?.status !== 'drafting') return;
   if (draftReady) return; // already initialized
   // Reset any stale roster + season/playoff state from a previous game
   clearDraftAndSeason();
   setDraftOrder(lobbyData.fullOrder || []);
   setBaseDraftOrder(lobbyData.draftOrder || []);
   setAiTendencies(lobbyData.aiTendencies || generateTendencies());
   if (lobbyData.simSalt) setSimSalt(lobbyData.simSalt);
   setTimerEnabled(true);       // 30s pick clock in multiplayer
   // No pre-draft countdown — the host starts/pauses/sims from the board header.
   lastAiPickRef.current = -1;  // reset host AI-pick dedupe for the new draft
   writtenNamesRef.current = new Set();
   setDraftReady(true);
 }, [lobbyData?.status, gameMode]); // eslint-disable-line react-hooks/exhaustive-deps

 // Pre-draft countdown — multiplayer only (synced 5s start). Solo starts
 // manually via the "Start Draft" button in the board header, so it doesn't
 // auto-tick; draftCountdown just stays non-null until the user clicks it.
 useEffect(() => {
   if (gameMode !== 'multiplayer') return;
   if (draftCountdown === null) return;
   if (draftCountdown <= 0) { setDraftCountdown(null); return; }
   const id = setTimeout(() => setDraftCountdown(c => c - 1), 1000);
   return () => clearTimeout(id);
 }, [draftCountdown, gameMode]);

 // Shared helper: rebuild all state from Firebase picks up to fbPick
 const rebuildFromPicks = (fbPick, picks, fullOrder, all) => {
   const newAiTeams = Array.from({ length: 30 }, () => []);
   const myRosterArr = [];
   const pickedNames = new Set();
   for (let i = 0; i < fbPick; i++) {
     const pick = picks[i];
     if (!pick) continue;
     // Defensive: never place the same player on two teams. If a race ever wrote
     // a duplicate pick, drop the later one instead of showing the player twice.
     if (pickedNames.has(pick.playerName)) continue;
     const player = all.find(p => p.Name === pick.playerName);
     if (!player) continue;
     pickedNames.add(pick.playerName);
     if (pick.teamIndex === userTeamIndex) {
       myRosterArr.push({ player, slotIndex: pick.slotIndex });
     } else {
       newAiTeams[pick.teamIndex].push(player);
     }
   }
   // Put each player back in the slot they were actually placed in. This used to
   // rebuild the lineup positionally on every snapshot, which quietly undid the
   // arrangement you chose — you would drop someone at G/F and watch them move.
   // Only picks with no usable slot (auto-drafted while you were away) get
   // arranged for you, and only into whatever is still free.
   // Other humans arranged their rosters too — show everyone the same board.
   const humanSet = new Set(lobbyData?.humanTeams || []);
   const newHumanLineups = {};
   for (let i = 0; i < fbPick; i++) {
     const pick = picks[i];
     if (!pick || pick.teamIndex === userTeamIndex || !humanSet.has(pick.teamIndex)) continue;
     const player = all.find(p => p.Name === pick.playerName);
     if (!player) continue;
     const line = newHumanLineups[pick.teamIndex] || (newHumanLineups[pick.teamIndex] = Array(5).fill(null));
     const sl = pick.slotIndex;
     if (Number.isInteger(sl) && sl >= 0 && sl < 5 && !line[sl]) line[sl] = player;
     else {
       let idx = LINEUP_SLOTS.findIndex((slot, k) => !line[k] && canFillSlot(player, slot));
       if (idx === -1) idx = line.findIndex(x => !x);
       if (idx !== -1) line[idx] = player;
     }
   }
   setHumanLineups(newHumanLineups);

   const newMyLineup = Array(5).fill(null);
   const unplaced = [];
   for (const { player, slotIndex } of myRosterArr) {
     if (Number.isInteger(slotIndex) && slotIndex >= 0 && slotIndex < 5 && !newMyLineup[slotIndex]) {
       newMyLineup[slotIndex] = player;
     } else {
       unplaced.push(player);
     }
   }
   for (const player of unplaced) {
     let idx = LINEUP_SLOTS.findIndex((slot, i) => !newMyLineup[i] && canFillSlot(player, slot));
     if (idx === -1) idx = newMyLineup.findIndex(x => !x);
     if (idx !== -1) newMyLineup[idx] = player;
   }
   const available = all.filter(p => !pickedNames.has(p.Name));
   const isMyTurn = fullOrder[fbPick] === userTeamIndex;
   setAiTeams(newAiTeams);
   setMyLineup(newMyLineup);
   setPlayers(available);
   setCurrentPick(fbPick);
   setDraftTurn(isMyTurn ? 0 : 1);
   setPendingPlayer(null);
   if (isMyTurn) setPickingPhase(false);
 };

 // Multiplayer: mirror Firebase instantly on every client. No local timers, so
 // no background-tab throttling and no host/guest speed mismatch. The draft's
 // visible pace is set entirely by how fast the host writes picks to Firebase
 // (150ms per AI pick when live; all-at-once for sim → instant on both screens).
 useEffect(() => {
   if (gameMode !== 'multiplayer' || !draftReady || !lobbyData) return;
   if (lobbyData.status !== 'drafting') return;
   const all = allPlayersRef.current;
   if (!all.length) return;
   rebuildFromPicks(lobbyData.currentPick || 0, lobbyData.picks || {}, lobbyData.fullOrder || [], all);
 }, [lobbyData?.currentPick, lobbyData?.status, draftReady, userTeamIndex]); // eslint-disable-line react-hooks/exhaustive-deps

 // Multiplayer: host drives AI picks at a steady 150ms. The metronome is a Web
 // Worker (below) whose timer isn't throttled when the host tab is backgrounded,
 // so the pace stays smooth even if the guest goes fullscreen over it. On each
 // tick this writes exactly ONE AI pick, deduped against Firebase lag via
 // lastAiPickRef so a tick that fires before Firebase reflects the last write
 // doesn't double-write. Assigned every render so it always sees fresh state.
 aiTickRef.current = () => {
   if (gameMode !== 'multiplayer' || !draftReady) return;
   if (!lobbyData?.draftStarted || lobbyData?.paused) return; // host started & not paused
   if (lobbyPlayerId !== lobbyData?.host || lobbyData?.status !== 'drafting') return;
   const fullOrder = lobbyData.fullOrder || [];
   const fbPick = lobbyData.currentPick || 0;
   if (fbPick >= fullOrder.length) return;
   if (fbPick <= lastAiPickRef.current) return; // already wrote this pick; wait for sync
   const teamIdx = fullOrder[fbPick];
   // If it's a human's turn: wait for them UNLESS they've disconnected, in which
   // case the host auto-drafts for them so the draft never stalls on a dropped
   // player. (A present but idle player is covered by the stall-guard below.)
   if (new Set(lobbyData.humanTeams || []).has(teamIdx)) {
     const owner = Object.values(lobbyData.players || {}).find(p => p.teamIndex === teamIdx);
     // Only an owner who is actually there is worth waiting for. Offline (dropped
     // connection) or gone entirely (left the lobby) both fall through to the AI.
     if (owner) return; // a human still in the lobby — wait for their pick
   }
   const all = allPlayersRef.current;
   if (!all.length) return;
   const tendencies = lobbyData.aiTendencies;
   if (!tendencies || tendencies.length < 30) return;
   const picks = lobbyData.picks || {};
   const pickedNames = new Set(Object.values(picks).map(p => p.playerName));
   // Drop any locally-tracked names Firebase has now confirmed, so the set only
   // holds writes still in flight.
   for (const n of writtenNamesRef.current) if (pickedNames.has(n)) writtenNamesRef.current.delete(n);
   // Exclude both confirmed picks AND names we just wrote but haven't seen echoed
   // back yet — otherwise a tick firing before Firebase syncs can pick the same
   // player for two teams.
   const available = all.filter(p => !pickedNames.has(p.Name) && !writtenNamesRef.current.has(p.Name));
   const roster = Object.values(picks)
     .filter(p => p.teamIndex === teamIdx)
     .map(p => all.find(pl => pl.Name === p.playerName))
     .filter(Boolean);
   const best = aiBestPick(available, roster, tendencies[teamIdx]);
   if (!best) return;
   lastAiPickRef.current = fbPick;
   writtenNamesRef.current.add(best.Name);
   update(ref(db, `lobbies/${lobbyCode}`), {
     currentPick: fbPick + 1,
     [`picks/${fbPick}`]: { teamIndex: teamIdx, playerName: best.Name, slotIndex: roster.length },
   });
 };

 // Worker metronome — ticks every 150ms even when the tab is backgrounded.
 useEffect(() => {
   if (typeof Worker === 'undefined') return;
   const code = `let id=null;onmessage=(e)=>{if(e.data==='start'){if(!id)id=setInterval(()=>postMessage(0),150);}else{clearInterval(id);id=null;}};`;
   const url = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
   const worker = new Worker(url);
   worker.onmessage = () => { if (aiTickRef.current) aiTickRef.current(); };
   worker.postMessage('start');
   return () => { worker.postMessage('stop'); worker.terminate(); URL.revokeObjectURL(url); };
 }, []);

 // Host stall-guard: if it's a human's turn and the pick hasn't advanced within
 // the pick clock + a buffer (their tab froze, lost connection without firing
 // onDisconnect, etc.), the host auto-drafts for them so the draft can't hang.
 useEffect(() => {
   if (gameMode !== 'multiplayer' || !draftReady) return;
   if (!lobbyData?.draftStarted || lobbyData?.paused) return; // host started & not paused
   if (lobbyPlayerId !== lobbyData?.host || lobbyData?.status !== 'drafting') return;
   const fullOrder = lobbyData.fullOrder || [];
   const fbPick = lobbyData.currentPick || 0;
   if (fbPick >= fullOrder.length) return;
   const teamIdx = fullOrder[fbPick];
   if (!new Set(lobbyData.humanTeams || []).has(teamIdx)) return; // AI turn → aiTick handles it

   const timer = setTimeout(async () => {
     const snap = await get(ref(db, `lobbies/${lobbyCode}`));
     if (!snap.exists()) return;
     const latest = snap.val();
     if (latest.status !== 'drafting' || (latest.currentPick || 0) !== fbPick) return; // they picked
     const all = allPlayersRef.current;
     const pickedNames = new Set(Object.values(latest.picks || {}).map(p => p.playerName));
     const available = all.filter(p => !pickedNames.has(p.Name));
     const roster = Object.values(latest.picks || {})
       .filter(p => p.teamIndex === teamIdx)
       .map(p => all.find(pl => pl.Name === p.playerName))
       .filter(Boolean);
     const best = aiBestPick(available, roster, (latest.aiTendencies || [])[teamIdx]);
     if (best) {
       update(ref(db, `lobbies/${lobbyCode}`), {
         currentPick: fbPick + 1,
         [`picks/${fbPick}`]: { teamIndex: teamIdx, playerName: best.Name, slotIndex: roster.length, auto: true },
       });
     }
   }, TIMER_SECONDS * 1000 + 6000); // pick clock + 6s grace
   return () => clearTimeout(timer);
 }, [lobbyData?.currentPick, lobbyData?.status, draftReady, lobbyData?.draftStarted, lobbyData?.paused]); // eslint-disable-line react-hooks/exhaustive-deps

 // Every pick starts from a clean pool. Carrying the last pick's position
 // filter into the next one silently hides most of the board — you come back on
 // the clock still narrowed to Centers without having chosen that this time.
 useEffect(() => {
   if (!pickingPhase) return;
   setCategoryFilter('All');
   setSearchTerm('');
 }, [pickingPhase]);

 // Click player in pool
 const handlePoolClick = (player) => {
 if (!draftLive) return; // draft hasn't started yet
 if (draftTurn !== 0 || myRoster.length >= 5) return;
 setMovingSlot(null);
 setPendingPlayer((prev) => (prev?.Name === player.Name ? null : player));
 };

 // Click a lineup slot
 // Moving a player between slots only ever changed local state, so the next
 // snapshot from anyone's pick rebuilt the lineup and undid it. Write the new
 // slots back so the arrangement is part of the draft, not a local guess.
 const persistLineupSlots = (lineup) => {
   if (gameMode !== 'multiplayer' || !lobbyCode || !lobbyData?.picks) return;
   const updates = {};
   Object.entries(lobbyData.picks).forEach(([i, p]) => {
     if (!p || p.teamIndex !== userTeamIndex) return;
     const slot = lineup.findIndex(x => x && x.Name === p.playerName);
     if (slot !== -1 && slot !== p.slotIndex) updates[`picks/${i}/slotIndex`] = slot;
   });
   if (Object.keys(updates).length) update(ref(db, `lobbies/${lobbyCode}`), updates);
 };

 const handleSlotClick = (slotIndex) => {
 if (!draftLive) return; // draft hasn't started yet
 if (draftTurn !== 0) return;

 // Place pending player from pool — only into empty slots
 if (pendingPlayer) {
 if (myLineup[slotIndex]) return; // slot occupied, can't replace a drafted player
 const player = pendingPlayer;
 const doPlace = () => {
   // Multiplayer: only write to Firebase — rebuild effect handles local state
   if (gameMode === 'multiplayer' && lobbyCode) {
     const fbPick = lobbyData?.currentPick ?? 0;
     // Occupancy comes from the lineup on screen, which already reflects both
     // the server's picks and any rearranging just done locally. Reading the
     // server's copy instead meant a slot freed a moment ago still looked
     // taken, and the pick got moved somewhere the player never chose.
     const taken = new Set(myLineup.map((pl, idx) => (pl ? idx : -1)).filter(idx => idx !== -1));
     let slot = slotIndex;
     if (taken.has(slot)) {
       const legal = LINEUP_SLOTS.findIndex((sl, idx) => !taken.has(idx) && canFillSlot(player, sl));
       const anyFree = [0, 1, 2, 3, 4].find(idx => !taken.has(idx));
       slot = legal !== -1 ? legal : anyFree;
       if (slot === undefined) return; // roster already full
     }
     setPendingPlayer(null);
     setDraftTurn(1);
     setPickingPhase(false);
     update(ref(db, `lobbies/${lobbyCode}`), {
       currentPick: fbPick + 1,
       [`picks/${fbPick}`]: { teamIndex: userTeamIndex, playerName: player.Name, slotIndex: slot }
     });
     return;
   }
   // Solo: update local state
   const newLineup = [...myLineup];
   newLineup[slotIndex] = player;
   setMyLineup(newLineup);
   setPlayers((prev) => prev.filter((p) => p.Name !== player.Name));
   setPendingPlayer(null);
   setCurrentPick((pc) => pc + 1);
   setDraftTurn(1);
   setPickingPhase(false);
 };
 // Off-position placements are allowed — just confirm first
 if (!canFillLabel(player, LINEUP_LABELS[slotIndex])) {
   setPosConfirm({ label: LINEUP_LABELS[slotIndex], playerName: player.Name, onConfirm: doPlace });
   return;
 }
 doPlace();
 return;
 }

 // Pick up an existing player to move
 if (myLineup[slotIndex]) {
 setMovingSlot((prev) => (prev === slotIndex ? null : slotIndex));
 return;
 }

 // Drop moving player into empty slot
 if (movingSlot !== null) {
 const from = movingSlot;
 const doMove = () => {
   const newLineup = [...myLineup];
   newLineup[slotIndex] = newLineup[from];
   newLineup[from] = null;
   setMyLineup(newLineup);
   persistLineupSlots(newLineup);
   setMovingSlot(null);
 };
 if (!canFillLabel(myLineup[from], LINEUP_LABELS[slotIndex])) {
   setPosConfirm({ label: LINEUP_LABELS[slotIndex], playerName: myLineup[from].Name, onConfirm: doMove });
   return;
 }
 doMove();
 }
 };

 // Swap two filled slots
 const handleSlotSwap = (slotIndex) => {
 if (movingSlot === null || movingSlot === slotIndex) return;
 const from = movingSlot;
 const doSwap = () => {
   const newLineup = [...myLineup];
   [newLineup[from], newLineup[slotIndex]] = [newLineup[slotIndex], newLineup[from]];
   setMyLineup(newLineup);
   persistLineupSlots(newLineup);
   setMovingSlot(null);
 };
 // If either player would land out of position, confirm first (still allowed)
 const movedOff = !canFillLabel(myLineup[from], LINEUP_LABELS[slotIndex]);
 const otherOff = !canFillLabel(myLineup[slotIndex], LINEUP_LABELS[from]);
 if (movedOff || otherOff) {
   const offPlayer = movedOff ? myLineup[from] : myLineup[slotIndex];
   const offLabel = movedOff ? LINEUP_LABELS[slotIndex] : LINEUP_LABELS[from];
   setPosConfirm({ label: offLabel, playerName: offPlayer.Name, onConfirm: doSwap });
   return;
 }
 doSwap();
 };

 const categoryFilters = ['All', 'Guard', 'Forward', 'Center'];

 // ── Render ──────────────────────────────────────────────────────────────────

 return (
 <div style={{ padding: '1rem', fontFamily: 'sans-serif' }}>

 {/* Portrait on a phone squeezes a 30-team board into a column and nothing
     reads. Shown purely by media query, so desktop never pays for it. */}
 <div className="rotate-gate">
   <div style={{ fontSize: '2.2rem', marginBottom: '0.8rem' }}>&#x21bb;</div>
   <div style={{ fontSize: '1rem', fontWeight: '900', color: '#111', marginBottom: '0.35rem' }}>Turn your phone sideways</div>
   <div style={{ fontSize: '0.78rem', color: '#888', fontWeight: '600', lineHeight: 1.5, maxWidth: '260px', textAlign: 'center' }}>
     MY 5 needs the extra width — the draft board and bracket do not fit upright.
   </div>
 </div>

 {/* Held over everything until localStorage has been read, so the first paint
     is never the mode picker being replaced a frame later by the sign-in modal.
     Same grey as every screen underneath, so lifting it shows no seam. */}
 {!booted && <div style={{ position: 'fixed', inset: 0, zIndex: 3000, background: '#b0b0b0' }} />}

 {/* Name Modal */}
 {showNameModal && (
   /* The front door is opaque: on a first visit there is nothing behind worth
      showing, and a half-visible mode picker just reads as clutter. Renaming
      from inside a game blurs instead, so you keep your place. */
   <div onClick={() => { if (username) setShowNameModal(false); }} className="modal-scroll" style={{ position: 'fixed', inset: 0, zIndex: 2000, background: nameMode === 'edit' ? 'rgba(0,0,0,0.45)' : '#b0b0b0', backdropFilter: nameMode === 'edit' ? 'blur(2px)' : 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1.5rem' }}>
     {/* Wide enough for the headline to hold one line at the front door; editing
         a name has no headline, so it shrinks back to a normal dialog. */}
     <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: '20px', padding: nameMode === 'edit' ? '2rem 2rem 1.7rem' : '2.2rem 2.4rem', maxWidth: nameMode === 'edit' ? '330px' : '500px', width: '100%', boxShadow: '0 24px 80px rgba(0,0,0,0.35)', textAlign: 'center', position: 'relative' }}>
       {username && <button onClick={() => setShowNameModal(false)} style={{ position: 'absolute', top: '1.1rem', right: '1.2rem', fontSize: '1.2rem', lineHeight: 1, color: '#bbb', background: 'none', border: 'none', cursor: 'pointer' }}>×</button>}
       <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: '#fff', borderRadius: '20px', padding: '3px 10px', boxShadow: '0 1px 6px rgba(0,0,0,0.12)', marginBottom: '0.9rem', border: '1px solid #eee' }}>
         <span style={{ fontSize: '0.9rem', fontFamily: "'Arial Black', Impact, sans-serif", fontWeight: '900', letterSpacing: '0.06em', background: 'linear-gradient(180deg, #e8e8e8 0%, #aaa 45%, #555 100%)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', backgroundClip: 'text' }}>MY 5</span>
       </div>
       {nameMode === 'edit' && (
         <div style={{ fontSize: '1.05rem', fontWeight: '900', color: '#111', letterSpacing: '-0.01em', marginBottom: '1.1rem' }}>Edit Username</div>
       )}
       {/* The pitch is for the front door only. Someone already signed in and
           renaming themselves does not need selling to. */}
       {nameMode !== 'edit' && <>
       <div style={{ fontSize: '0.92rem', fontWeight: '900', color: '#111', letterSpacing: '-0.015em', lineHeight: 1.35, marginBottom: '0.4rem' }}>
         The NBA, Rebuilt and Reimagined Around Your Five.
       </div>
       <div style={{ fontSize: '0.74rem', color: '#999', fontWeight: '600', lineHeight: 1.5, marginBottom: '1.3rem', textWrap: 'balance' }}>
         Draft against 29 AI GMs or your friends, sim the season, chase a title.
       </div>
       </>}
       {/* Sign up and log in submit the same write, so this only changes wording. */}
       {nameMode !== 'edit' && <div style={{ display: 'flex', gap: '4px', background: '#f4f4f4', borderRadius: '9px', padding: '3px', marginBottom: '1rem' }}>
         {['create', 'login'].map(m => (
           <button key={m} onClick={() => {
             // Signing up and logging in are separate acts — carrying the typed
             // name and PIN across the toggle invites submitting one as the other.
             setNameMode(m); setNameError(''); setNameInput(''); setPinInput('');
           }} style={{
             flex: 1, padding: '6px 0', borderRadius: '7px', border: 'none', cursor: 'pointer',
             fontSize: '0.72rem', fontWeight: '800',
             background: nameMode === m ? '#fff' : 'transparent',
             color: nameMode === m ? '#111' : '#999',
             boxShadow: nameMode === m ? '0 1px 4px rgba(0,0,0,0.1)' : 'none',
           }}>{m === 'create' ? 'Sign up' : 'Log in'}</button>
         ))}
       </div>}
       <input
         autoFocus
         value={nameInput}
         // Matches the 20-char cap the database rules enforce on players/$pid/name.
         // Without it a longer name saves locally, then every lobby write is
         // silently rejected and multiplayer just never works for that person.
         maxLength={20}
         // Letters, numbers, spaces and hyphens only — anything else either
         // cannot be a database key or would make two different names collide.
         onChange={e => { setNameInput(e.target.value.replace(/[^A-Za-z0-9 -]/g, '')); setNameError(''); }}
         onKeyDown={e => { if (e.key === 'Enter') submitUsername(); }}
         placeholder="Enter a username..."
         style={{ width: '84%', display: 'block', padding: '0.7rem 1rem', borderRadius: '10px', border: `1.5px solid ${nameError ? '#e03' : '#e0e0e0'}`, fontSize: '0.9rem', fontWeight: '700', outline: 'none', boxSizing: 'border-box', margin: nameError ? '0 auto 0.4rem' : '0 auto 0.75rem', textAlign: 'center' }}
       />
       {nameMode !== 'edit' && <input
         value={pinInput}
         inputMode="numeric"
         maxLength={4}
         onChange={e => { setPinInput(e.target.value.replace(/[^0-9]/g, '')); setNameError(''); }}
         onKeyDown={e => { if (e.key === 'Enter') submitUsername(); }}
         placeholder="4-digit PIN"
         style={{ width: '84%', display: 'block', padding: '0.7rem 1rem', borderRadius: '10px', border: `1.5px solid ${nameError ? '#e03' : '#e0e0e0'}`, fontSize: '0.9rem', fontWeight: '700', outline: 'none', boxSizing: 'border-box', margin: nameError ? '0 auto 0.4rem' : '0 auto 0.75rem', textAlign: 'center' }}
       />}
       {nameError && <div style={{ fontSize: '0.7rem', color: '#e03', fontWeight: '700', marginBottom: '0.6rem' }}>{nameError}</div>}
       <button
         onClick={submitUsername}
         disabled={nameChecking}
         style={{ width: '100%', padding: '0.7rem', borderRadius: '10px', background: 'linear-gradient(135deg, #1c1c1c 0%, #555 50%, #e8e8e8 100%)', border: 'none', color: '#fff', fontSize: '0.85rem', fontWeight: '800', cursor: nameChecking ? 'wait' : 'pointer', letterSpacing: '0.04em', textShadow: '0 1px 3px rgba(0,0,0,0.4)', opacity: nameChecking ? 0.7 : 1 }}
       >
         {nameChecking ? 'Checking…' : nameMode === 'login' ? 'Log in' : nameMode === 'edit' ? 'Save' : "Let's Go"}
       </button>
       {nameMode === 'edit' && (
         <button
           onClick={logOut}
           style={{ display: 'block', margin: '0.7rem auto 0', padding: '0.45rem 1.1rem', borderRadius: '8px', background: '#8d8d96', border: 'none', color: '#fff', fontSize: '0.72rem', fontWeight: '800', cursor: 'pointer', letterSpacing: '0.01em' }}
         >
           Log Out / Switch Account
         </button>
       )}
       {nameMode !== 'edit' && <button
         onClick={playAsGuest}
         style={{ marginTop: '0.85rem', background: 'none', border: 'none', cursor: 'pointer', fontSize: '0.72rem', fontWeight: '700', color: '#aaa', textDecoration: 'underline', textUnderlineOffset: '3px' }}
       >
         Play as guest
       </button>}
       {nameMode !== 'edit' && <div style={{ fontSize: '0.62rem', color: '#c4c4c4', fontWeight: '600', marginTop: '0.35rem', lineHeight: 1.4 }}>No account — titles aren&apos;t saved.</div>}
     </div>
   </div>
 )}

 {/* Titles modal — opened from the Titles badge; mirrors the username modal */}
 {showTitlesModal && (
   <div onClick={() => setShowTitlesModal(false)} className="modal-scroll" style={{ position: 'fixed', inset: 0, zIndex: 2000, background: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(2px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1.5rem' }}>
     <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: '20px', padding: '2.2rem 2rem', maxWidth: '380px', width: '100%', maxHeight: '82vh', overflowY: 'auto', boxShadow: '0 24px 80px rgba(0,0,0,0.35)', textAlign: 'center', position: 'relative' }}>
       <button onClick={() => setShowTitlesModal(false)} style={{ position: 'absolute', top: '1.1rem', right: '1.2rem', fontSize: '1.2rem', lineHeight: 1, color: '#bbb', background: 'none', border: 'none', cursor: 'pointer' }}>×</button>
       <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: '#fff', borderRadius: '20px', padding: '3px 10px', boxShadow: '0 1px 6px rgba(0,0,0,0.12)', marginBottom: '1.4rem', border: '1px solid #eee' }}>
         <span style={{ fontSize: '0.9rem', fontFamily: "'Arial Black', Impact, sans-serif", fontWeight: '900', letterSpacing: '0.06em', background: 'linear-gradient(180deg, #e8e8e8 0%, #aaa 45%, #555 100%)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', backgroundClip: 'text' }}>MY 5</span>
       </div>
       {(() => {
         const titles = seasonHistory.filter(r => r.userWon);
         if (titles.length === 0) return (
           <div style={{ padding: '0.5rem 0.5rem 1rem', fontSize: '0.78rem', color: '#999', fontWeight: '600', lineHeight: 1.5 }}>No titles yet — win the Finals and it lands here.</div>
         );
         return (
           <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', textAlign: 'left' }}>
             {titles.map((run) => {
               const rc = TEAM_COLORS[run.teamAbbr] || '#c8a84b';
               return (
                 <div key={run.id} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', background: '#fff', border: '1px solid #efefef', borderRadius: '10px', borderLeft: `3px solid ${rc}`, padding: '0.7rem 0.85rem', boxShadow: '0 1px 4px rgba(0,0,0,0.04)' }}>
                   <img src={teamLogo(run.teamAbbr)} alt={run.teamAbbr} style={{ width: '36px', height: '36px', objectFit: 'contain', flexShrink: 0 }} />
                   <div style={{ flex: 1, minWidth: 0 }}>
                     <div style={{ fontSize: '0.8rem', fontWeight: '800', color: '#111', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{run.teamName}</div>
                     <div style={{ fontSize: '0.6rem', color: '#888', fontWeight: '600' }}>{run.wins}–{run.losses} · {run.date}</div>
                     <div style={{ fontSize: '0.62rem', color: rc, fontWeight: '800', marginTop: '3px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Finals MVP · {run.mvpName || 'Unknown'}</div>
                   </div>
                 </div>
               );
             })}
           </div>
         );
       })()}
     </div>
   </div>
 )}

 {/* Out-of-position placement confirmation — off-position is allowed, just double-check */}
 {posConfirm && (
 <div style={{
   position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 1000,
   background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center',
 }} onClick={() => setPosConfirm(null)}>
   <div onClick={e => e.stopPropagation()} style={{
     background: '#fff', borderRadius: '14px', padding: '1.8rem 2rem',
     maxWidth: '340px', width: '90%', boxShadow: '0 12px 40px rgba(0,0,0,0.22)',
     display: 'flex', flexDirection: 'column', gap: '1rem',
   }}>
     <div style={{ fontSize: '1.1rem', fontWeight: '900', color: '#111' }}>Out of position?</div>
     <div style={{ fontSize: '0.82rem', color: '#555', lineHeight: 1.6 }}>
       <strong>{posConfirm.playerName}</strong> doesn't normally play the <strong>{posConfirm.label}</strong> slot. Put them there anyway?
     </div>
     <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
       <button onClick={() => setPosConfirm(null)} style={{
         fontSize: '0.78rem', fontWeight: '700', padding: '7px 18px', borderRadius: '8px',
         border: '1px solid #ddd', background: '#f5f5f5', cursor: 'pointer', color: '#555',
       }}>Cancel</button>
       <button onClick={() => { const fn = posConfirm.onConfirm; setPosConfirm(null); fn && fn(); }} style={{
         fontSize: '0.78rem', fontWeight: '800', padding: '7px 18px', borderRadius: '8px',
         border: 'none', cursor: 'pointer',
         background: 'linear-gradient(135deg, #1c1c1c 0%, #555555 35%, #a8a8a8 65%, #e8e8e8 100%)',
         color: '#fff', boxShadow: '0 2px 8px rgba(0,0,0,0.18)',
       }}>Draft here anyway</button>
     </div>
   </div>
 </div>
 )}

 <style>{`
 @keyframes pulse {
 0%, 100% { opacity: 1; transform: scale(1); }
 50% { opacity: 0.8; transform: scale(1.04); }
 }
 @keyframes ringBump {
 0%   { transform: scale(1);    box-shadow: 0 0 0 0 rgba(200,168,75,0.55); }
 35%  { transform: scale(1.28); box-shadow: 0 0 0 7px rgba(200,168,75,0); }
 100% { transform: scale(1);    box-shadow: 0 0 0 0 rgba(200,168,75,0); }
 }
 @keyframes confettiFall {
 0% { transform: translateY(-12vh) rotate(0deg); }
 100% { transform: translateY(108vh) rotate(720deg); }
 }
 @keyframes fadeUp {
 from { opacity: 0; transform: translateY(18px); }
 to { opacity: 1; transform: translateY(0); }
 }
 @keyframes slideUp {
 from { opacity: 0; transform: translateY(100%); }
 to { opacity: 1; transform: translateY(0); }
 }
 * { box-sizing: border-box; }

 /* Subtle crossfade when switching result tabs (Your Season / Around the League /
    Playoffs). Opacity-only and starting near-visible so it reads as a gentle fade,
    not the jumpy translate-in that felt like a flash. */
 @keyframes viewFade { from { opacity: 0.5; } to { opacity: 1; } }
 .view-fade { animation: viewFade 0.16s ease-out; }

 /* Hover lift via CSS so a re-render mid-hover can never snap it back
    (dynamic colors come in through the --hc / --hsh custom properties) */
 .mode-card:hover { border-color: #aaa !important; box-shadow: 0 4px 20px rgba(0,0,0,0.12) !important; }
 /* Standings rows: light team-color outline on hover so clickability is obvious
    (inset ring via box-shadow — no layout shift) */
 .standings-row:hover { box-shadow: inset 0 0 0 1.5px var(--hc); }
 /* Lineup slots: bolder border on hover so it's clear they're clickable */
 .lineup-slot:hover { border-color: #888 !important; box-shadow: inset 0 0 0 1px #888; }
 .team-tile-mp:hover { border-color: var(--hc) !important; box-shadow: 0 4px 16px var(--hsh) !important; }
 .team-tile-solo:hover { transform: scale(1.05); box-shadow: 0 6px 20px var(--hsh) !important; }
 .start-btn:hover { transform: scale(1.04); box-shadow: 0 6px 24px var(--hsh) !important; }

 /* ── Mobile ── */
 /* A phone held landscape is wide but very short, so none of the width rules
    below apply — yet centred, fixed overlays clip off the top and bottom with
    no way to reach the rest. Anchor them to the top and let them scroll. */
 /* Landscape-only on phones. Tablets and desktops are wide enough upright. */
 .rotate-gate { display: none; }
 @media (max-width: 820px) and (orientation: portrait) {
   .rotate-gate {
     display: flex !important;
     position: fixed; inset: 0; z-index: 5000;
     background: #fff;
     flex-direction: column; align-items: center; justify-content: center;
     padding: 2rem; text-align: center;
   }
 }

 @media (max-height: 560px) {
   /* These two stack differently: .modal-scroll is a row, so its vertical axis
      is align-items; .fs-overlay is a column, so its vertical axis is
      justify-content. Using the wrong one on the column pushed the whole
      panel to the left instead of to the top. */
   .modal-scroll { align-items: flex-start !important; }
   .fs-overlay { justify-content: flex-start !important; align-items: center !important; }
   .fs-overlay, .modal-scroll {
     overflow-y: auto !important;
     -webkit-overflow-scrolling: touch;
     padding-top: 1rem !important;
     padding-bottom: 2rem !important;
   }
   /* Sized for a desktop column; far too tall for a landscape phone. */
   .confirm-wrap { min-height: 0 !important; padding: 0.5rem !important; }
   .confirm-card { max-width: 320px !important; }
   .confirm-hero { padding: 0.9rem 1rem 0.8rem !important; gap: 0.5rem !important; }
   .confirm-hero img { width: 56px !important; height: 56px !important; }
   .confirm-name { font-size: 1.15rem !important; }
 }

 @media (max-width: 700px) {
 /* Global */
 body { font-size: 14px; }
 div[style*="padding: 1rem"] { padding: 0.5rem !important; }

 /* Team selection */
 .team-grid { grid-template-columns: repeat(3, 1fr) !important; }

 /* Header: keep the title on one line and drop the subtitle so the bar
    stays compact instead of wrapping to 5+ lines on a phone */
 .sel-title { white-space: nowrap; }
 .sel-sub { display: none !important; }

 /* Results tabs: trim the wide desktop side-padding, and wrap the results
    header so the forward nav button drops to its own full-width row instead
    of overflowing off the right edge on a phone. */
 .view-fade { padding-left: 1rem !important; padding-right: 1rem !important; }
 .results-header { flex-wrap: wrap !important; }
 .results-header > button:last-child,
 .results-header > div:last-child { width: 100% !important; margin-top: 0.3rem; }

 /* Draft board */
 .draft-board { grid-template-columns: repeat(2, 1fr) !important; }

 /* Picking screen */
 .draft-layout { flex-direction: column !important; }
 .draft-pool { max-height: 260px !important; overflow-y: auto; }

 /* Your Season */
 .season-grid { grid-template-columns: 1fr !important; }
 .season-star { min-height: 240px !important; }
 .season-right { grid-template-columns: 1fr !important; }

 /* Around the League */
 .standings-grid { grid-template-columns: 1fr !important; }
 .standings-cols { display: block !important; }
 .all-nba-grid { grid-template-columns: 1fr !important; }
 .h2h-teams { flex-direction: column !important; }
 .h2h-center { width: 100% !important; border-left: none !important; border-right: none !important; border-top: 1px solid #ececec; border-bottom: 1px solid #ececec; flex-direction: row !important; justify-content: space-around; padding: 0.6rem 1rem !important; }

 /* Full-screen overlays centre their content, which clips it out of reach on a
    short viewport — a phone in landscape could not scroll to the disclaimer or
    back out of the lobby. Let them scroll and sit from the top. */
 .fs-overlay { overflow-y: auto !important; -webkit-overflow-scrolling: touch; justify-content: flex-start !important; padding: 1.25rem 1rem 2rem !important; }

 /* Team confirmation card: sized for a desktop column, too tall to see at once */
 .confirm-wrap { min-height: 0 !important; padding: 0.75rem !important; }

 /* Headers wrap on a narrow screen, so the centred title has to stop being
    pinned to the middle or it sits underneath the stacked buttons. */
 .hdr-center { position: static !important; transform: none !important; left: auto !important; width: 100% !important; justify-content: center !important; text-align: center !important; order: 3; }
 .hdr-spacer { display: none !important; }
 .results-header { flex-wrap: wrap !important; justify-content: center !important; row-gap: 0.5rem !important; }

 /* Playoffs */
 .bracket-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; padding-bottom: 0.5rem; }
 .playoff-header { flex-wrap: wrap !important; gap: 0.5rem !important; justify-content: center !important; row-gap: 0.5rem !important; }
 .matchup-card { max-width: 100% !important; margin: 0 0 0.9rem !important; }
 .finals-mvp { width: 260px !important; height: 95px !important; margin-top: -6rem !important; }

 /* Champ modal */
 .champ-card { flex-direction: column !important; }
 .champ-card > div { border-right: none !important; border-bottom: 1px solid rgba(0,0,0,0.08) !important; }
 }
 `}</style>

 {/* Mode Selection */}
 {userTeamIndex === null && gameMode === null ? (
 <div className="fs-overlay" style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 500, background: '#b0b0b0', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-start', paddingTop: '12vh' }}>
 <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1.5rem', textAlign: 'center', width: '100%', maxWidth: '560px', padding: '2rem', gap: '1.5rem', textAlign: 'center' }}>
   <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: '#fff', borderRadius: '20px', padding: '4px 12px', boxShadow: '0 1px 6px rgba(0,0,0,0.12)', marginBottom: '0.5rem', border: '1px solid #eee' }}>
     <span style={{ fontSize: '1rem', fontFamily: "'Arial Black', Impact, sans-serif", fontWeight: '900', letterSpacing: '0.06em', background: 'linear-gradient(180deg, #e8e8e8 0%, #aaa 45%, #555 100%)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', backgroundClip: 'text' }}>MY 5</span>
   </div>
   {username && <div style={{ fontSize: '0.72rem', fontWeight: '700', color: 'rgba(255,255,255,0.75)', letterSpacing: '0.05em' }}>{returningUser ? 'Welcome back, ' : 'Welcome, '}<span style={{ color: '#fff', fontWeight: '900' }}>{username}</span></div>}
   <div style={{ fontSize: '1.8rem', fontWeight: '900', color: '#fff', letterSpacing: '-0.02em', lineHeight: 1.1, textShadow: '0 1px 6px rgba(0,0,0,0.2)' }}>How do you want to play?</div>
   {rejoinOffer && (
     <button onClick={resumeLobby} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', width: '100%', maxWidth: '500px', background: '#111', color: '#fff', border: 'none', borderRadius: '14px', padding: '0.95rem 1.25rem', cursor: 'pointer', boxShadow: '0 4px 16px rgba(0,0,0,0.18)', textAlign: 'left' }}>
       <span>
         <span style={{ display: 'block', fontSize: '0.95rem', fontWeight: '900', fontFamily: "'Arial Black', Impact, sans-serif" }}>Rejoin your draft</span>
         <span style={{ display: 'block', fontSize: '0.68rem', fontWeight: '600', color: 'rgba(255,255,255,0.65)', marginTop: '2px' }}>
           Room {rejoinOffer.code} · {TEAM_NAMES[teamAbbreviations[rejoinOffer.teamIndex]] || 'your team'} · still in progress
         </span>
       </span>
       <span style={{ fontSize: '1.1rem', fontWeight: '900' }}>→</span>
     </button>
   )}
   <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', justifyContent: 'center', width: '100%', maxWidth: '500px' }}>
     {/* Solo */}
     <div className="mode-card" onClick={() => setGameMode('solo')} style={{ flex: 1, minWidth: '200px', cursor: 'pointer', background: '#fff', border: '2px solid #e8e8e8', borderRadius: '16px', padding: '1.8rem 1.5rem', textAlign: 'left', boxShadow: '0 2px 12px rgba(0,0,0,0.06)', transition: 'border-color 0.15s, box-shadow 0.15s' }}>
       <div style={{ fontSize: '1rem', fontWeight: '900', color: '#111', marginBottom: '0.3rem', fontFamily: "'Arial Black', Impact, sans-serif" }}>Solo</div>
       <div style={{ fontSize: '0.68rem', color: '#888', fontWeight: '600', lineHeight: 1.5 }}>Draft your team against 29 AI GMs. Sim the full season and chase a ring.</div>
       <div style={{ marginTop: '1rem', display: 'inline-block', fontSize: '0.65rem', fontWeight: '800', color: '#555', background: '#f5f5f5', padding: '3px 10px', borderRadius: '20px' }}>1 player</div>
     </div>
     {/* Multiplayer */}
     <div className="mode-card" onClick={() => { setGameMode('multiplayer'); setLobbyScreen('home'); setLobbyJoinInput(''); setLobbyError(''); }} style={{ flex: 1, minWidth: '200px', cursor: 'pointer', background: '#fff', border: '2px solid #e8e8e8', borderRadius: '16px', padding: '1.8rem 1.5rem', textAlign: 'left', boxShadow: '0 2px 12px rgba(0,0,0,0.06)', transition: 'border-color 0.15s, box-shadow 0.15s', position: 'relative' }}>
       <div style={{ fontSize: '1rem', fontWeight: '900', color: '#111', marginBottom: '0.3rem', fontFamily: "'Arial Black', Impact, sans-serif" }}>Multiplayer</div>
       <div style={{ fontSize: '0.68rem', color: '#888', fontWeight: '600', lineHeight: 1.5 }}>Create a room, share a code, draft live against your friends. 30-sec clock included.</div>
       <div style={{ marginTop: '1rem', display: 'inline-block', fontSize: '0.65rem', fontWeight: '800', color: '#555', background: '#f5f5f5', padding: '3px 10px', borderRadius: '20px' }}>2–4 players</div>
     </div>
   </div>
   <div style={{ fontSize: '0.56rem', color: 'rgba(0,0,0,0.42)', fontWeight: '600', letterSpacing: '0.01em', lineHeight: 1.55, maxWidth: '430px', marginTop: '0.25rem' }}>
     Not affiliated with or endorsed by the NBA, its teams, or players. Team names, logos, and player likenesses are the property of their respective owners. For entertainment only.
   </div>
 </div>
 </div>
 ) : null}

 {/* Multiplayer Lobby */}
 {gameMode === 'multiplayer' && lobbyCode === null && (
   <div className="fs-overlay" style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 500, background: '#b0b0b0', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
     <div style={{ background: '#fff', borderRadius: '20px', padding: '2rem', width: '100%', maxWidth: '420px', boxShadow: '0 8px 40px rgba(0,0,0,0.15)' }}>
       <button onClick={() => { setGameMode(null); setLobbyScreen(null); setLobbyError(''); }} style={{ fontSize: '0.65rem', fontWeight: '700', color: '#aaa', background: 'none', border: 'none', cursor: 'pointer', padding: 0, marginBottom: '1.25rem' }}>← Back</button>
       <div style={{ fontSize: '1.4rem', fontWeight: '900', color: '#111', marginBottom: '0.25rem' }}>Multiplayer</div>
       <div style={{ fontSize: '0.7rem', color: '#999', fontWeight: '600', marginBottom: '1.5rem' }}>Draft live against your friends</div>
       <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
         {/* Create */}
         <div style={{ border: '1.5px solid #e8e8e8', borderRadius: '12px', padding: '1rem 1.1rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem' }}>
           <div>
             <div style={{ fontSize: '0.82rem', fontWeight: '900', color: '#111', marginBottom: '2px' }}>Create a Lobby</div>
             <div style={{ fontSize: '0.65rem', color: '#bbb', fontWeight: '600' }}>You host — share the code with friends</div>
           </div>
           <button onClick={createLobby} style={{ padding: '0.5rem 1rem', borderRadius: '8px', background: '#111', color: '#fff', fontWeight: '800', fontSize: '0.75rem', border: 'none', cursor: 'pointer', flexShrink: 0 }}>Create →</button>
         </div>
         {/* Join */}
         <div style={{ border: '1.5px solid #e8e8e8', borderRadius: '12px', padding: '1rem 1.1rem' }}>
           <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', marginBottom: '0.6rem' }}>
             <div>
               <div style={{ fontSize: '0.82rem', fontWeight: '900', color: '#111', marginBottom: '2px' }}>Join a Friend's Lobby</div>
               <div style={{ fontSize: '0.65rem', color: '#bbb', fontWeight: '600' }}>Enter the code they sent you</div>
             </div>
           </div>
           <div style={{ display: 'flex', gap: '0.5rem' }}>
             <input value={lobbyJoinInput} onChange={e => { setLobbyJoinInput(e.target.value); setLobbyError(''); }} placeholder="" maxLength={6} style={{ flex: 1, padding: '0.5rem 0.75rem', borderRadius: '8px', border: '1.5px solid #e0e0e0', fontSize: '0.85rem', fontWeight: '700', outline: 'none', textTransform: 'uppercase', letterSpacing: '0.1em' }} />
             <button onClick={joinLobby} style={{ padding: '0.5rem 1rem', borderRadius: '8px', background: '#111', color: '#fff', fontWeight: '800', fontSize: '0.75rem', border: 'none', cursor: 'pointer' }}>Join →</button>
           </div>
           {lobbyError && <div style={{ marginTop: '0.5rem', fontSize: '0.7rem', color: '#e03', fontWeight: '700' }}>{lobbyError}</div>}
         </div>
       </div>
     </div>
   </div>
 )}

 {/* Lobby Waiting Room */}
 {gameMode === 'multiplayer' && lobbyCode !== null && (!lobbyData || lobbyData.status === 'waiting') && (
   <div className="fs-overlay" style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 500, background: '#b0b0b0', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
     <div style={{ background: '#fff', borderRadius: '20px', padding: '2rem', width: '100%', maxWidth: '420px', boxShadow: '0 8px 40px rgba(0,0,0,0.15)', minHeight: '300px' }}>
       <button onClick={leaveLobby} style={{ fontSize: '0.65rem', fontWeight: '700', color: '#aaa', background: 'none', border: 'none', cursor: 'pointer', padding: 0, marginBottom: '1.25rem' }}>← Back</button>
       {!lobbyData ? (
         <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '200px', fontSize: '0.75rem', color: '#ccc', fontWeight: '700' }}>Connecting...</div>
       ) : (
         <>
         <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.5rem' }}>
           <div>
             <div style={{ fontSize: '0.6rem', fontWeight: '800', color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: '4px' }}>Lobby Code</div>
             <div style={{ fontSize: '2rem', fontWeight: '900', color: '#111', letterSpacing: '0.15em', lineHeight: 1 }}>{lobbyCode}</div>
             <div style={{ fontSize: '0.65rem', color: '#bbb', fontWeight: '600', marginTop: '4px' }}>Share this with your friends</div>
           </div>
           <button onClick={() => { navigator.clipboard.writeText(lobbyCode); setLobbyCopied(true); setTimeout(() => setLobbyCopied(false), 1500); }} style={{ fontSize: '0.65rem', fontWeight: '800', background: lobbyCopied ? '#111' : '#f5f5f5', border: 'none', borderRadius: '8px', padding: '6px 12px', cursor: 'pointer', color: lobbyCopied ? '#fff' : '#555', transition: 'all 0.2s' }}>{lobbyCopied ? 'Copied!' : 'Copy'}</button>
         </div>
         <div style={{ fontSize: '0.6rem', fontWeight: '800', color: '#555', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: '8px' }}>Players ({Object.keys(lobbyData.players || {}).length})</div>
         <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '1.5rem' }}>
           {Object.entries(lobbyData.players || {}).map(([pid, p]) => (
             <div key={pid} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '0.6rem 0.75rem', background: '#f9f9f9', borderRadius: '8px' }}>
               {/* Was hardcoded green for everyone, which showed someone who had
                   refreshed or closed the tab as still sitting there. */}
               <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#3c3', flexShrink: 0 }} />
               <span style={{ fontSize: '0.85rem', fontWeight: '800', color: '#111' }}>{p.name}</span>
               {pid === lobbyData.host && <span style={{ fontSize: '0.55rem', fontWeight: '800', color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.08em', marginLeft: 'auto' }}>HOST</span>}
               {pid === lobbyPlayerId && pid !== lobbyData.host && <span style={{ fontSize: '0.55rem', fontWeight: '800', color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.08em', marginLeft: 'auto' }}>YOU</span>}
             </div>
           ))}
         </div>
         {lobbyNote && <div style={{ fontSize: '0.68rem', fontWeight: '700', color: '#999', marginTop: '-1rem', marginBottom: '1.25rem' }}>{lobbyNote}</div>}
         {lobbyPlayerId === lobbyData.host ? (
           <button onClick={startLobbyDraft} disabled={Object.keys(lobbyData.players || {}).length < 2} style={{ width: '100%', padding: '0.75rem', borderRadius: '10px', background: Object.keys(lobbyData.players || {}).length < 2 ? '#ddd' : '#111', color: Object.keys(lobbyData.players || {}).length < 2 ? '#aaa' : '#fff', fontWeight: '900', fontSize: '0.85rem', border: 'none', cursor: Object.keys(lobbyData.players || {}).length < 2 ? 'not-allowed' : 'pointer' }}>
             {Object.keys(lobbyData.players || {}).length < 2 ? 'Waiting for players...' : 'Start Draft →'}
           </button>
         ) : (
           <div style={{ textAlign: 'center', fontSize: '0.75rem', fontWeight: '700', color: '#aaa', padding: '0.75rem' }}>Waiting for host to start...</div>
         )}
         </>
       )}
     </div>
   </div>
 )}

 {/* Multiplayer Team Selection */}
 {gameMode === 'multiplayer' && lobbyData?.status === 'team_selection' && userTeamIndex === null && (
   <>
     <div className="results-header" style={{
       // Same cap as the team grid below, so the bar lines up with the tiles
       // instead of running out past them.
       marginBottom: '1.5rem', background: 'linear-gradient(135deg, #1c1c1c 0%, #555555 35%, #a8a8a8 65%, #e8e8e8 100%)',
       borderRadius: '14px', padding: '1.1rem 1.4rem', display: 'flex', alignItems: 'center', gap: '1rem',
       position: 'relative', overflow: 'hidden', boxShadow: '0 4px 24px rgba(0,0,0,0.22)', minHeight: '68px',
       maxWidth: '1080px', margin: '0 auto 1.5rem', zoom: fitZoom(1120),
     }}>
       <div style={{ position: 'absolute', top: '-40px', right: '60px', width: '200px', height: '200px', borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,200,50,0.07) 0%, transparent 70%)', pointerEvents: 'none' }} />
   <button onClick={leaveLobby} title="Back to game modes" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: '#fff', borderRadius: '20px', padding: '3px 11px', boxShadow: '0 1px 6px rgba(0,0,0,0.15)', flexShrink: 0, border: 'none', cursor: 'pointer' }}><span style={{ fontSize: '0.8rem', fontFamily: "'Arial Black', Impact, sans-serif", fontWeight: '900', letterSpacing: '0.06em', lineHeight: 1, background: 'linear-gradient(180deg, #e8e8e8 0%, #aaa 45%, #555 100%)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', backgroundClip: 'text' }}>MY 5</span></button>
   <div style={{ flex: 1, minWidth: 0 }}>
     <div className="sel-sub" style={{ fontSize: '0.48rem', fontWeight: '800', letterSpacing: '0.2em', color: 'rgba(255,255,255,0.75)', textTransform: 'uppercase', marginBottom: '3px', textShadow: '0 1px 4px rgba(0,0,0,0.5)' }}>Multiplayer · Snake Draft</div>
     <div className="sel-title" style={{ fontSize: '1.4rem', fontWeight: '900', color: '#fff', letterSpacing: '-0.02em', lineHeight: 1, textShadow: '0 1px 6px rgba(0,0,0,0.55)' }}>Pick Your Team</div>
   </div>
       <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexShrink: 0 }}>
         <TitlesBadge
           rings={seasonHistory.filter(r => r.userWon).length}
           celebrate={newRingPending}
           onCelebrated={() => setNewRingPending(false)}
           onOpen={() => setShowTitlesModal(true)}
         />
         {username && (
           <button onClick={() => { setNameMode(isGuest ? 'create' : 'edit'); setNameInput(isGuest ? '' : username); setPinInput(''); setNameError(''); setShowNameModal(true); }} style={{ fontSize: '0.72rem', fontWeight: '800', color: '#fff', padding: '7px 14px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.35)', background: 'rgba(0,0,0,0.18)', cursor: 'pointer', textShadow: '0 1px 4px rgba(0,0,0,0.6)', whiteSpace: 'nowrap' }}>{username}</button>
         )}
       </div>
     </div>
     {/* Who's picked what */}
     {/* Sits with the grid below rather than at the page edge — the header
         and tiles are both capped and centred, so this has to be too. */}
     <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', maxWidth: '1080px', margin: '0 auto 1rem', zoom: fitZoom(1120) }}>
       {Object.values(lobbyData.players || {}).map((p, i) => (
         <div key={i} style={{ fontSize: '0.66rem', fontWeight: '800', color: p.teamIndex >= 0 ? '#333' : '#aaa', background: p.teamIndex >= 0 ? '#f0f0f0' : '#fafafa', border: '1px solid #e5e5e5', borderRadius: '20px', padding: '4px 10px', display: 'flex', alignItems: 'center', gap: '5px' }}>
           <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: p.teamIndex >= 0 ? '#3ba55c' : '#ccc', flexShrink: 0, display: 'inline-block' }} />
           {p.name}{p.teamIndex >= 0 ? ' ✓' : ''}
         </div>
       ))}
     </div>
     {(() => {
       const takenIndexes = new Set(Object.entries(lobbyData.players || {}).filter(([pid, p]) => p.teamIndex >= 0 && pid !== lobbyPlayerId).map(([, p]) => p.teamIndex));
       const myPick = lobbyData.players?.[lobbyPlayerId]?.teamIndex;
       return (
         <div className="team-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: '0.75rem', maxWidth: '1080px', margin: '0 auto', zoom: fitZoom(1120) }}>
           {teamAbbreviations.map((abbr, index) => {
             const color = TEAM_COLORS[abbr] || '#888';
             const taken = takenIndexes.has(index);
             const mine = myPick === index;
             const takenByName = taken ? Object.values(lobbyData.players || {}).find(p => p.teamIndex === index)?.name : null;
             return (
               <div key={index}
                 className={(!taken && !mine) ? 'team-tile-solo' : undefined}
                 onClick={() => {
                   if (taken || mine) return;
                   update(ref(db, `lobbies/${lobbyCode}/players/${lobbyPlayerId}`), { teamIndex: index });
                   setUserTeamIndex(index);
                   setAiTendencies(generateTendencies());
                   setHistorySaved(false);
                 }}
                 style={{
                   background: mine ? `${color}22` : taken ? '#f5f5f5' : `linear-gradient(160deg, ${color}18 0%, #fff 60%)`,
                   border: mine ? `2px solid ${color}` : taken ? '1px solid #eee' : `1px solid ${color}33`,
                   borderRadius: '10px', padding: '1.15rem 0.5rem 0.95rem', textAlign: 'center',
                   cursor: taken ? 'not-allowed' : 'pointer', opacity: taken ? 0.45 : 1, position: 'relative',
                   transition: 'transform 0.15s, box-shadow 0.15s',
                   boxShadow: taken ? 'none' : `0 2px 8px ${color}18`,
                   '--hsh': `${color}44`,
                 }}>
                 {taken && <div style={{ position: 'absolute', top: '6px', right: '6px', fontSize: '0.48rem', fontWeight: '800', color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.06em' }}>{takenByName}</div>}
                 {mine && <div style={{ position: 'absolute', top: '6px', right: '6px', fontSize: '0.48rem', fontWeight: '800', color, textTransform: 'uppercase', letterSpacing: '0.06em' }}>YOU</div>}
                 <img src={teamLogo(abbr)} alt={abbr} style={{ width: '52px', height: '52px', objectFit: 'contain', marginBottom: '0.4rem', filter: taken ? 'grayscale(1)' : 'none' }} />
                 <div style={{ fontSize: '0.62rem', fontWeight: '700', color: taken ? '#bbb' : '#111', letterSpacing: '0.04em', textTransform: 'uppercase' }}>{TEAM_NAMES[abbr]}</div>
               </div>
             );
           })}
         </div>
       );
     })()}
   </>
 )}

 {/* Multiplayer: after you picked a team, wait for others + host starts draft.
     Also covers the brief team_selection→drafting handoff (status is 'drafting'
     but draftReady hasn't flipped yet) so no blank frame flashes. */}
 {gameMode === 'multiplayer' && lobbyCode !== null && userTeamIndex !== null &&
   (lobbyData?.status === 'team_selection' || (lobbyData?.status === 'drafting' && !draftReady)) && (() => {
   const starting = lobbyData?.status === 'drafting';
   const allPicked = starting || Object.values(lobbyData?.players || {}).every(p => p.teamIndex >= 0);
   const isHost = lobbyPlayerId === lobbyData?.host;
   const myAbbr = teamAbbreviations[userTeamIndex];
   const myColor = TEAM_COLORS[myAbbr] || '#888';
   return (
     <div style={{ position: 'fixed', inset: 0, background: '#f5f5f5', zIndex: 50, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '1.5rem' }}>
       <div style={{ fontSize: '0.6rem', fontWeight: '900', letterSpacing: '0.15em', color: '#bbb', textTransform: 'uppercase' }}>You Selected</div>
       <img src={teamLogo(myAbbr)} alt={myAbbr} style={{ width: '96px', height: '96px', objectFit: 'contain' }} />
       <div style={{ fontSize: '1.6rem', fontWeight: '900', color: '#111', textAlign: 'center' }}>{TEAM_NAMES[myAbbr]}</div>
       {/* Player pick status — fixed-width pills so they don't resize/shift
           when a player's status changes from "picking" to their team */}
       <div style={{ display: 'flex', gap: '12px', marginTop: '0.5rem', flexWrap: 'wrap', justifyContent: 'center', maxWidth: '640px' }}>
         {Object.values(lobbyData?.players || {}).map((p, i) => (
           <div key={i} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '7px', padding: '6px 12px', minWidth: '118px', boxSizing: 'border-box', background: '#fff', borderRadius: '20px', border: '1.5px solid #e8e8e8', fontSize: '0.75rem', fontWeight: '800', color: p.teamIndex >= 0 ? '#111' : '#bbb', transition: 'color 0.2s' }}>
             <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: p.teamIndex >= 0 ? '#3c3' : '#ddd', display: 'inline-block', flexShrink: 0, transition: 'background 0.2s' }} />
             {p.name}{p.teamIndex >= 0 ? ` · ${teamAbbreviations[p.teamIndex]}` : ' · picking…'}
           </div>
         ))}
       </div>
       {/* Fixed-height action area so swapping message ↔ button never shifts the layout */}
       <div style={{ height: '52px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.75rem' }}>
       {starting ? (
         <div style={{ fontSize: '0.75rem', fontWeight: '700', color: myColor }}>Starting draft…</div>
       ) : (
         <>
           {/* Back to the multiplayer team picker — clears our pick locally and in
               the lobby so screen 1966 (gated on userTeamIndex === null) re-renders.
               Must NOT call leaveLobby/setGameMode(null), which drops to the mode picker. */}
           <button
             onClick={() => {
               setUserTeamIndex(null);
               update(ref(db, `lobbies/${lobbyCode}/players/${lobbyPlayerId}`), { teamIndex: -1 });
             }}
             style={{ fontSize: '0.8rem', fontWeight: '700', padding: '0.55rem 1.2rem', borderRadius: '8px', border: '1px solid #ddd', background: '#fff', color: '#666', cursor: 'pointer' }}
           >
             ← Change Team
           </button>
           {allPicked && isHost ? (
             <button
               onClick={beginDraftFromSelection}
               style={{ padding: '0.75rem 2rem', fontSize: '0.9rem', fontWeight: '900', borderRadius: '10px', border: 'none', cursor: 'pointer', background: myColor, color: '#fff', boxShadow: `0 3px 14px ${myColor}55` }}
             >
               Start Draft →
             </button>
           ) : (
             <div style={{ fontSize: '0.75rem', fontWeight: '700', color: allPicked ? myColor : '#bbb' }}>
               {allPicked ? 'Waiting for host to start the draft…' : 'Waiting for others to pick…'}
             </div>
           )}
         </>
       )}
       </div>
     </div>
   );
 })()}


 {/* Team Selection */}
 {userTeamIndex === null && gameMode !== null && gameMode !== 'multiplayer' ? (
 <>
 <div className="results-header" style={{
   // Same cap as the team grid below, so the bar lines up with the tiles.
   marginBottom: '1.5rem', background: 'linear-gradient(135deg, #1c1c1c 0%, #555555 35%, #a8a8a8 65%, #e8e8e8 100%)',
   borderRadius: '14px', padding: '1.1rem 1.4rem', display: 'flex', alignItems: 'center', gap: '1rem',
   position: 'relative', overflow: 'hidden', boxShadow: '0 4px 24px rgba(0,0,0,0.22)', minHeight: '68px',
   maxWidth: '1080px', margin: '0 auto 1.5rem', zoom: fitZoom(1120),
 }}>
   <div style={{ position: 'absolute', top: '-40px', right: '60px', width: '200px', height: '200px', borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,200,50,0.07) 0%, transparent 70%)', pointerEvents: 'none' }} />
   <button onClick={() => { setGameMode(null); setLobbyScreen(null); setLobbyError(''); }} title="Back to game modes" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: '#fff', borderRadius: '20px', padding: '3px 11px', boxShadow: '0 1px 6px rgba(0,0,0,0.15)', flexShrink: 0, border: 'none', cursor: 'pointer' }}><span style={{ fontSize: '0.8rem', fontFamily: "'Arial Black', Impact, sans-serif", fontWeight: '900', letterSpacing: '0.06em', lineHeight: 1, background: 'linear-gradient(180deg, #e8e8e8 0%, #aaa 45%, #555 100%)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', backgroundClip: 'text' }}>MY 5</span></button>
   <div style={{ flex: 1, minWidth: 0 }}>
     <div className="sel-sub" style={{ fontSize: '0.48rem', fontWeight: '800', letterSpacing: '0.2em', color: 'rgba(255,255,255,0.75)', textTransform: 'uppercase', marginBottom: '3px', textShadow: '0 1px 4px rgba(0,0,0,0.5)' }}>Snake Draft · Full Season</div>
     <div className="sel-title" style={{ fontSize: '1.4rem', fontWeight: '900', color: '#fff', letterSpacing: '-0.02em', lineHeight: 1, textShadow: '0 1px 6px rgba(0,0,0,0.55)' }}>Pick Your Team</div>
   </div>
   {/* Right: rings tally + username */}
   <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexShrink: 0 }}>
     <TitlesBadge
       rings={seasonHistory.filter(r => r.userWon).length}
       celebrate={newRingPending}
       onCelebrated={() => setNewRingPending(false)}
       onOpen={() => setShowTitlesModal(true)}
     />
     {username && (
       <button onClick={() => { setNameMode(isGuest ? 'create' : 'edit'); setNameInput(isGuest ? '' : username); setPinInput(''); setNameError(''); setShowNameModal(true); }} style={{ fontSize: '0.72rem', fontWeight: '800', color: '#fff', padding: '7px 14px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.35)', background: 'rgba(0,0,0,0.18)', cursor: 'pointer', textShadow: '0 1px 4px rgba(0,0,0,0.6)', whiteSpace: 'nowrap' }}>{username}</button>
     )}
   </div>
 </div>
 <div className="team-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: '0.75rem', maxWidth: '1080px', margin: '0 auto', zoom: fitZoom(1120) }}>
 {teamAbbreviations.map((abbr, index) => {
 const color = TEAM_COLORS[abbr] || '#888';
 return (
 <div
 key={index}
 className="team-tile-solo"
 onClick={() => handleTeamSelection(index)}
 style={{
 background: `linear-gradient(160deg, ${color}18 0%, #fff 60%)`,
 border: `1px solid ${color}33`,
 borderRadius: '10px',
 padding: '1.15rem 0.5rem 0.95rem',
 textAlign: 'center',
 cursor: 'pointer',
 transition: 'transform 0.15s, box-shadow 0.15s',
 boxShadow: `0 2px 8px ${color}18`,
 '--hsh': `${color}44`,
 }}
 >
 <img
 src={teamLogo(abbr)}
 alt={abbr}
 style={{ width: '52px', height: '52px', objectFit: 'contain', marginBottom: '0.4rem' }}
 />
 <div style={{ color: '#111', fontSize: '0.62rem', fontWeight: '700', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
 {TEAM_NAMES[abbr]}
 </div>
 </div>
 );
 })}
 </div>

 </>
 ) : !draftReady ? (
 /* ── Start Draft confirmation ── */
 (() => {
 // Solo-only screen. In multiplayer the lobby overlays own this phase, so
 // render nothing here — otherwise this stale "You Selected" panel can flash
 // under/between the overlays during status transitions.
 if (gameMode === 'multiplayer') return null;
 const abbr = teamAbbreviations[userTeamIndex];
 const color = TEAM_COLORS[abbr] || '#222';
 const draftSlot = (baseDraftOrder || []).indexOf(userTeamIndex) + 1;
 return (
 <div className="confirm-wrap" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '84vh', padding: '1.25rem', zoom: fitZoom(560) }}>
 <div className="confirm-card" style={{ width: '100%', maxWidth: '400px', background: '#fff', borderRadius: '20px', border: '1px solid #ececec', boxShadow: '0 14px 44px rgba(0,0,0,0.12)', overflow: 'hidden' }}>
 {/* Team-tinted header */}
 <div className="confirm-hero" style={{ background: `linear-gradient(160deg, ${color}1f 0%, ${color}0a 55%, transparent 100%)`, padding: '1.6rem 1.5rem 1.3rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.95rem', borderBottom: '1px solid #f0f0f0' }}>
 <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: '#fff', borderRadius: '20px', padding: '3px 12px', boxShadow: '0 1px 6px rgba(0,0,0,0.15)' }}><span style={{ fontSize: '0.9rem', fontFamily: "'Arial Black', Impact, sans-serif", fontWeight: '900', letterSpacing: '0.06em', lineHeight: 1, background: 'linear-gradient(180deg, #e8e8e8 0%, #aaa 45%, #555 100%)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', backgroundClip: 'text' }}>MY 5</span></div>
 <img src={teamLogo(abbr)} alt={abbr} style={{ width: '92px', height: '92px', objectFit: 'contain', filter: `drop-shadow(0 4px 12px ${color}44)` }} />
 <div style={{ textAlign: 'center' }}>
 <div style={{ fontSize: '0.6rem', fontWeight: '800', letterSpacing: '0.2em', textTransform: 'uppercase', color: color, marginBottom: '0.5rem' }}>You selected</div>
 {/* Matches the letter-spacing every other big heading uses, and sits evenly
     between the label above it and the divider below rather than crowding one. */}
 <div className="confirm-name" style={{ fontSize: '1.7rem', fontWeight: '900', color: '#111', lineHeight: 1.15, letterSpacing: '-0.02em' }}>{TEAM_NAMES[abbr]}</div>
 </div>
 </div>
 {/* Body */}
 <div style={{ padding: '1.35rem 1.5rem 1.6rem', display: 'flex', flexDirection: 'column', gap: '1.3rem' }}>
 {/* Draft slot / rounds / teams */}
 <div style={{ display: 'flex', alignItems: 'center' }}>
 <div style={{ flex: 1, textAlign: 'center' }}>
 <div style={{ fontSize: '1.35rem', fontWeight: '900', color: color }}>{draftSlot || '—'}</div>
 <div style={{ fontSize: '0.52rem', fontWeight: '700', letterSpacing: '0.1em', textTransform: 'uppercase', color: '#999', marginTop: '2px' }}>Draft Pick</div>
 </div>
 <div style={{ width: '1px', alignSelf: 'stretch', background: '#eee' }} />
 <div style={{ flex: 1, textAlign: 'center' }}>
 <div style={{ fontSize: '1.35rem', fontWeight: '900', color: '#111' }}>5</div>
 <div style={{ fontSize: '0.52rem', fontWeight: '700', letterSpacing: '0.1em', textTransform: 'uppercase', color: '#999', marginTop: '2px' }}>Rounds</div>
 </div>
 <div style={{ width: '1px', alignSelf: 'stretch', background: '#eee' }} />
 <div style={{ flex: 1, textAlign: 'center' }}>
 <div style={{ fontSize: '1.35rem', fontWeight: '900', color: '#111' }}>30</div>
 <div style={{ fontSize: '0.52rem', fontWeight: '700', letterSpacing: '0.1em', textTransform: 'uppercase', color: '#999', marginTop: '2px' }}>Teams</div>
 </div>
 </div>
 {/* Buttons */}
 <div style={{ display: 'flex', gap: '0.6rem' }}>
 <button
 onClick={() => { clearDraftAndSeason(); setUserTeamIndex(null); setDraftOrder([]); setBaseDraftOrder([]); }}
 style={{ fontSize: '0.8rem', fontWeight: '700', padding: '0.7rem 1rem', borderRadius: '10px', border: '1px solid #e2e2e2', background: '#fff', color: '#666', cursor: 'pointer', flexShrink: 0 }}
 >
 ← Change
 </button>
 <button
 className="start-btn"
 onClick={() => { setDraftReady(true); setDraftCountdown(5); }}
 style={{ flex: 1, fontSize: '1rem', fontWeight: '900', padding: '0.7rem 1rem', borderRadius: '10px', border: 'none', background: color, color: '#fff', cursor: 'pointer', letterSpacing: '0.04em', boxShadow: `0 4px 18px ${color}55`, transition: 'transform 0.1s, box-shadow 0.1s', '--hsh': `${color}77` }}
 >
 Start Draft →
 </button>
 </div>
 </div>
 </div>
 </div>
 );
 })()
 ) : (
 <>
 {/* Pick Screen */}
 {draftTurn === 0 && pickingPhase && (
 <>
 <div className="results-header" style={{
 background: 'linear-gradient(135deg, #1c1c1c 0%, #555555 35%, #a8a8a8 65%, #e8e8e8 100%)',
 borderRadius: '14px', padding: '1.1rem 1.4rem',
 display: 'flex', alignItems: 'center', gap: '1rem', position: 'relative', overflow: 'hidden',
 boxShadow: '0 4px 24px rgba(0,0,0,0.22)', minHeight: '68px',
 // Matches the board below so the two line up on a wide screen.
 maxWidth: '1240px', margin: '0 auto 1.5rem', zoom: fitZoom(1280),
 }}>
 <div style={{ position: 'absolute', top: '-40px', right: '60px', width: '200px', height: '200px', borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,200,50,0.07) 0%, transparent 70%)', pointerEvents: 'none' }} />
 <button
 onClick={() => { setPickingPhase(false); setPendingPlayer(null); setMovingSlot(null); }}
 style={{ padding: '8px 20px', fontSize: '0.82rem', fontWeight: '800', borderRadius: '8px', border: 'none', cursor: 'pointer', background: 'rgba(255,255,255,0.95)', color: '#111', whiteSpace: 'nowrap', flexShrink: 0 }}
 >
 ← Back to Board
 </button>
 {/* MY 5 and the title travel together, pinned to the centre of the bar so
     they hold position regardless of how wide the buttons either side are. */}
   {/* Season line and title centred on the bar, independent of the
       buttons either side. */}
   <div className="hdr-center" style={{ position: 'absolute', left: '50%', transform: 'translateX(-50%)', textAlign: 'center' }}>
     <div style={{ fontSize: '0.48rem', fontWeight: '800', letterSpacing: '0.2em', color: 'rgba(255,255,255,0.75)', textTransform: 'uppercase', marginBottom: '3px', textShadow: '0 1px 4px rgba(0,0,0,0.5)' }}>{`Round ${Math.floor(currentPick / 30) + 1} · On the Clock`}</div>
     <div style={{ fontSize: '1.4rem', fontWeight: '900', color: '#fff', letterSpacing: '-0.02em', lineHeight: 1, textShadow: '0 1px 6px rgba(0,0,0,0.55)' }}>Make Your Pick</div>
   </div>
   <div className="hdr-spacer" style={{ flex: 1 }} />
 {timerEnabled && (
 <span style={{
 fontSize: '0.9rem', fontWeight: '900', fontVariantNumeric: 'tabular-nums',
 letterSpacing: '0.04em', color: '#fff', flexShrink: 0,
 background: timeLeft <= 5 ? '#d00' : timeLeft <= 10 ? '#E85D20' : 'rgba(0,0,0,0.3)',
 padding: '7px 13px', borderRadius: '8px', minWidth: '3rem', textAlign: 'center',
 border: '1px solid rgba(255,255,255,0.25)',
 animation: timeLeft <= 5 ? 'pulse 0.5s infinite' : 'none',
 }}>
 {timeLeft}s
 </span>
 )}
 </div>
 {/* Same cap as the header above, so the lineup and pool sit under it rather
     than running wider than it on a big screen. */}
 <div className="draft-layout" style={{ display: 'flex', gap: '2rem', marginBottom: '2rem', maxWidth: '1240px', margin: '0 auto 2rem', zoom: fitZoom(1280) }}>

 {/* My Lineup */}
 <div style={{ minWidth: '280px' }}>
 <h2 style={{ marginBottom: '0.4rem', marginTop: 0, color: '#111' }}>My Lineup</h2>
 <p style={{ fontSize: '0.85rem', color: '#888', marginBottom: '0.75rem', marginTop: 0, minHeight: '1.2em' }}>
 {pendingPlayer
 ? `Place ${pendingPlayer.Name} — click a slot`
 : movingSlot !== null
 ? `Moving ${myLineup[movingSlot]?.Name} — click a slot`
 : 'Pick a player, then click a slot to place them'}
 </p>
 {LINEUP_LABELS.map((label, i) => {
 const player = myLineup[i];
 const isMoving = movingSlot === i;
 // Every empty slot is a drop target — off-position placement is allowed
 // (with a confirm), so slots don't hint fit/no-fit; they all look the same.
 return (
 <div
 key={i}
 className="lineup-slot"
 onClick={() => {
 if (player && movingSlot !== null && movingSlot !== i) {
 handleSlotSwap(i);
 } else {
 handleSlotClick(i);
 }
 }}
 style={{
 border: isMoving ? '2px solid #444' : '1px solid #ccc',
 borderRadius: '8px', padding: '0.6rem 1rem', marginBottom: '0.5rem',
 cursor: 'pointer',
 backgroundColor: isMoving ? '#efefef' : '#fafafa',
 display: 'flex', alignItems: 'center', gap: '0.75rem',
 transition: 'border-color 0.12s, box-shadow 0.12s',
 }}
 >
 <span style={{
 fontWeight: 'bold', fontSize: '0.75rem', background: '#222', color: '#fff',
 padding: '2px 6px', borderRadius: '4px', minWidth: '28px', textAlign: 'center',
 }}>
 {label}
 </span>
 {player ? (
 <span>
 <strong>{player.Name}</strong>{' '}
 <span style={{ fontSize: '0.8rem', color: '#555' }}>
 {player.Overall}
 </span>
 </span>
 ) : (
 <span style={{ color: '#aaa', fontSize: '0.85rem' }}>Empty</span>
 )}
 </div>
 );
 })}
 </div>

 {/* Player Pool */}
 <div style={{ flex: 1 }}>
 <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '0.4rem' }}>
   <h2 style={{ margin: 0, color: '#111' }}>Available Players</h2>
   <span style={{ fontSize: '0.72rem', fontWeight: 600, color: '#666', background: '#f1f1f1', border: '1px solid #e2e2e2', borderRadius: '999px', padding: '2px 9px', whiteSpace: 'nowrap' }}>
     {(() => {
       const d = statsVersion ? new Date(statsVersion) : null;
       return d && !isNaN(d)
         ? `2026-27 stats · updated ${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
         : '2025-26 stats';
     })()}
   </span>
 </div>
 <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
 <input
 type="text"
 placeholder="Search..."
 value={searchTerm}
 onChange={(e) => setSearchTerm(e.target.value)}
 style={{ padding: '6px 10px', fontSize: '14px', borderRadius: '5px', border: '1px solid #ccc' }}
 />
 {categoryFilters.map((cat) => (
 <button
 key={cat}
 onClick={() => setCategoryFilter(cat)}
 style={{
 padding: '6px 12px', borderRadius: '5px', border: '1px solid #888',
 backgroundColor: categoryFilter === cat ? '#222' : '#fff',
 color: categoryFilter === cat ? '#fff' : '#000',
 cursor: 'pointer', fontSize: '13px',
 }}
 >
 {cat}
 </button>
 ))}
 </div>
 <div style={{
 display: 'grid',
 gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))',
 gap: '0.65rem',
 maxHeight: '60vh',
 overflowY: 'auto',
 }}>
 {filteredPlayers.map((player, i) => {
 const isPending = pendingPlayer?.Name === player.Name;
 const full = myRoster.length >= 5;
 const cat = broadCategory(player);
 const catColor = {
 'Guard': '#1a73e8',
 'Forward': '#e8710a',
 'Center': '#2e7d32',
 }[cat] || '#555';
 const hsUrl = getHeadshot(player.Name);
 return (
 <div
 key={i}
 onClick={() => !full && handlePoolClick(player)}
 style={{
 border: isPending ? '2px solid #007bff' : '1px solid #ddd',
 padding: '0.7rem', borderRadius: '8px',
 cursor: full ? 'default' : 'pointer',
 backgroundColor: isPending ? '#e8f0fe' : '#fafafa',
 opacity: full ? 0.4 : 1,
 position: 'relative',
 }}
 >
 {/* Headshot + drop zone */}
 <div
   style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', marginBottom: '4px' }}
   onDragOver={(e) => { e.preventDefault(); }}
   onDrop={(e) => { handleHeadshotDrop(e, player.Name); }}
 >
   <div className="hs-drop" style={{
     width: '44px', height: '44px', borderRadius: '50%', flexShrink: 0,
     overflow: 'hidden', background: `${catColor}18`,
     border: isPending ? `2px solid ${catColor}` : '2px solid #eee',
     display: 'flex', alignItems: 'center', justifyContent: 'center',
   }}>
     {hsUrl ? (
       <img src={hsUrl} alt={player.Name}
         style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top center', transform: 'scale(1.15) translateY(4px)' }}
         onError={e => { e.currentTarget.style.display = 'none'; }}
       />
     ) : (
       <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
         <span style={{ fontSize: '0.75rem', color: catColor, fontWeight: '800' }}>{player.Name?.[0] || '?'}</span>
       </div>
     )}
   </div>
   <div style={{ flex: 1, minWidth: 0 }}>
 <div style={{ fontWeight: 'bold', fontSize: '0.9rem', marginBottom: '2px' }}>{player.Name}</div>
 <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '2px' }}>
 <span style={{
 fontSize: '0.7rem', fontWeight: 'bold', color: '#fff',
 background: catColor, padding: '1px 6px', borderRadius: '3px',
 }}>
 {cat}
 </span>
 <span style={{ fontSize: '0.8rem', color: '#555' }}>{player.Overall}</span>
 </div>
 <div style={{ fontSize: '0.7rem', color: '#888', marginBottom: '4px' }}>{player.Archetype}</div>
 {(() => {
 const s = deriveStats(player);
 return s ? (
 <>
 <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
   <div style={{ display: 'flex', gap: '6px' }}>
     {[['PTS', s.pts], ['REB', s.reb], ['AST', s.ast]].map(([lbl, val]) => (
       <div key={lbl} style={{ textAlign: 'center', minWidth: '28px' }}>
         <div style={{ fontSize: '0.65rem', color: '#aaa', lineHeight: 1 }}>{lbl}</div>
         <div style={{ fontSize: '0.78rem', fontWeight: '700', color: '#333' }}>{val}</div>
       </div>
     ))}
   </div>
   <div style={{ display: 'flex', gap: '6px' }}>
     {[['STL', s.stl], ['BLK', s.blk]].map(([lbl, val]) => (
       <div key={lbl} style={{ textAlign: 'center', minWidth: '28px' }}>
         <div style={{ fontSize: '0.65rem', color: '#aaa', lineHeight: 1 }}>{lbl}</div>
         <div style={{ fontSize: '0.78rem', fontWeight: '700', color: '#333' }}>{val}</div>
       </div>
     ))}
   </div>
 </div>
 </>
 ) : null;
 })()}
   </div>{/* content col end */}
   </div>{/* flex row end */}
 </div>
 );
 })}
 </div>{/* grid end */}
 </div>{/* player pool panel end */}
 </div>{/* flex wrapper end */}
 </>
 )}

 {/* Draft Board — hidden during pick phase or after draft ends */}
 {!pickingPhase && !showSummary && !showStandings && !showPlayoffs && (() => {
 const totalPicks = draftOrder.length;
 const onClock = draftLive && draftTurn === 0 && !draftFinished;
 return (
 <>
 {/* Round / pick counter */}
 {totalPicks > 0 && (
 <div className="results-header" style={{
 background: 'linear-gradient(135deg, #1c1c1c 0%, #555555 35%, #a8a8a8 65%, #e8e8e8 100%)',
 borderRadius: '14px', padding: '1.1rem 1.4rem',
 display: 'flex', alignItems: 'center', gap: '1rem', position: 'relative', overflow: 'hidden',
 boxShadow: '0 4px 24px rgba(0,0,0,0.22)', minHeight: '68px',
 // Matches the board below so the two line up on a wide screen.
 maxWidth: '1240px', margin: '0 auto 1.5rem', zoom: fitZoom(1280),
 }}>
 <div style={{ position: 'absolute', top: '-40px', right: '60px', width: '200px', height: '200px', borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,200,50,0.07) 0%, transparent 70%)', pointerEvents: 'none' }} />
   <button onClick={leaveLobby} title="Back to game modes" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: '#fff', borderRadius: '20px', padding: '3px 11px', boxShadow: '0 1px 6px rgba(0,0,0,0.15)', flexShrink: 0, border: 'none', cursor: 'pointer' }}><span style={{ fontSize: '0.8rem', fontFamily: "'Arial Black', Impact, sans-serif", fontWeight: '900', letterSpacing: '0.06em', lineHeight: 1, background: 'linear-gradient(180deg, #e8e8e8 0%, #aaa 45%, #555 100%)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', backgroundClip: 'text' }}>MY 5</span></button>
   <div style={{ flex: 1, minWidth: 0 }}>
     <div style={{ fontSize: '0.48rem', fontWeight: '800', letterSpacing: '0.2em', color: 'rgba(255,255,255,0.75)', textTransform: 'uppercase', marginBottom: '3px', textShadow: '0 1px 4px rgba(0,0,0,0.5)' }}>{draftFinished ? 'Draft Complete' : `Round ${Math.floor(currentPick / 30) + 1} of 5 · Pick ${(currentPick % 30) + 1}`}</div>
     <div style={{ fontSize: '1.4rem', fontWeight: '900', color: '#fff', letterSpacing: '-0.02em', lineHeight: 1, textShadow: '0 1px 6px rgba(0,0,0,0.55)' }}>The Draft</div>
     {gameMode === 'multiplayer' && lobbyNote && <div style={{ ...hostLeftNote, marginTop: '4px' }}>{lobbyNote}</div>}
   </div>
 {!draftFinished && <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexShrink: 0 }}>
 {onClock && timerEnabled && (
 <span style={{
 fontSize: '0.9rem', fontWeight: '900', fontVariantNumeric: 'tabular-nums', letterSpacing: '0.04em', color: '#fff',
 background: timeLeft <= 5 ? '#d00' : timeLeft <= 10 ? '#E85D20' : 'rgba(0,0,0,0.3)',
 padding: '7px 13px', borderRadius: '8px', minWidth: '3rem', textAlign: 'center', border: '1px solid rgba(255,255,255,0.25)',
 animation: timeLeft <= 5 ? 'pulse 0.5s infinite' : 'none',
 }}>{timeLeft}s</span>
 )}
 {(() => {
   const pillBtn = { padding: '8px 18px', fontSize: '0.82rem', fontWeight: '800', borderRadius: '8px', border: 'none', cursor: 'pointer', background: 'rgba(255,255,255,0.95)', color: '#111', whiteSpace: 'nowrap' };
   const darkBtn = { padding: '8px 16px', fontSize: '0.82rem', fontWeight: '800', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.35)', background: 'rgba(0,0,0,0.18)', color: '#fff', cursor: 'pointer', whiteSpace: 'nowrap', textShadow: '0 1px 4px rgba(0,0,0,0.6)' };
   const waiting = { fontSize: '0.78rem', fontWeight: '700', color: 'rgba(255,255,255,0.85)', whiteSpace: 'nowrap', textShadow: '0 1px 4px rgba(0,0,0,0.5)' };
   if (gameMode === 'multiplayer') {
     const isHost = lobbyPlayerId === lobbyData?.host;
     if (isHost) {
       return !lobbyData?.draftStarted ? (
         <button style={pillBtn} onClick={() => update(ref(db, `lobbies/${lobbyCode}`), { draftStarted: true })}>Start Draft</button>
       ) : (
         <>
           <button style={darkBtn} onClick={() => update(ref(db, `lobbies/${lobbyCode}`), { paused: !lobbyData?.paused })}>{lobbyData?.paused ? 'Resume Draft' : 'Pause Draft'}</button>
           <button style={pillBtn} onClick={simEntireDraft}>Sim Draft</button>
         </>
       );
     }
     // guest — mirrors the host's control state
     if (!lobbyData?.draftStarted) return <span style={waiting}>Waiting for host to start the draft…</span>;
     if (lobbyData?.paused) return <span style={waiting}>Paused by host</span>;
     return null;
   }
   // solo
   return draftCountdown !== null ? (
     <button style={pillBtn} onClick={() => setDraftCountdown(null)}>Start Draft</button>
   ) : (
     <>
       <button style={darkBtn} onClick={() => setDraftPaused(p => !p)}>{draftPaused ? 'Resume Draft' : 'Pause Draft'}</button>
       <button style={pillBtn} onClick={simEntireDraft}>Sim Draft</button>
     </>
   );
 })()}
 </div>}
 </div>
 )}
 </>
 );
 })()}
 {(!pickingPhase && (draftFinished ? (!showSummary && !showStandings) : true)) && <div
 ref={draftBoardRef}
 style={{
 display: 'grid',
 gridTemplateColumns: 'repeat(6, 1fr)',
 gap: '0.35rem',
 paddingBottom: draftFinished ? '80px' : 0,
 // Pulled in slightly so the board does not run the full width of a big
 // monitor; the header above is capped to match.
 maxWidth: '1240px',
 margin: '0 auto',
 zoom: fitZoom(1280),
 }} className="draft-board"
 >
 {baseDraftOrder.map((teamIndex, pickPosition) => {
 const abbr = teamAbbreviations[teamIndex];
 const isUser = teamIndex === userTeamIndex;
 // Live player entries, not the frozen humanTeams list — a team whose owner left
 // the lobby loses its badge and highlight and reads as AI, which it now is.
 // Someone who only dropped keeps theirs, dimmed, with a grey presence dot.
 const humanTeamIndexes = gameMode === 'multiplayer' ? new Set(lobbyPlayerEntries.map(([, p]) => p.teamIndex)) : new Set([userTeamIndex]);
 const isOtherHuman = !isUser && humanTeamIndexes.has(teamIndex);
 const slots = isUser ? myLineup : (humanLineups[teamIndex] || buildSlots(aiTeams[teamIndex] || []));
 const teamColor = TEAM_COLORS[abbr] || '#888';

 return (
 <div
 key={teamIndex}
 ref={isUser ? userCardRef : null}
 style={{
 // Your team reads loudest, other humans sit between you and the AI teams.
 border: isUser ? `2px solid ${teamColor}` : isOtherHuman ? `1px solid ${teamColor}66` : `1px solid ${teamColor}44`,
 borderLeft: isUser ? `4px solid ${teamColor}` : `3px solid ${teamColor}`,
 borderRadius: '6px',
 padding: '0.25rem 0.4rem',
 backgroundColor: isUser ? `${teamColor}2e` : isOtherHuman ? `${teamColor}0e` : `${teamColor}08`,
 boxShadow: isUser
   ? (draftLive && draftTurn === 0 && !pickingPhase ? `0 0 0 2px ${teamColor}, 0 4px 18px ${teamColor}66` : `0 2px 12px ${teamColor}44`)
   : 'none',
 height: '108px',
 overflow: 'hidden',
 boxSizing: 'border-box',
 display: 'flex',
 flexDirection: 'column',
 }}
 >
 <div style={{
 display: 'flex', alignItems: 'center', gap: '4px',
 marginBottom: '0.15rem',
 }}>
 <span style={{ color: '#aaa', fontSize: '0.52rem', fontWeight: '500', flexShrink: 0 }}>
 {pickPosition + 1}.
 </span>
 <img
 src={teamLogo(abbr)}
 alt={abbr}
 style={{ width: '14px', height: '14px', objectFit: 'contain', flexShrink: 0 }}
 />
 <span style={{ fontWeight: isUser ? '900' : '800', fontSize: isUser ? '0.66rem' : '0.62rem', color: isUser ? teamColor : '#555' }}>
 {abbr}
 </span>
 {isUser && <span style={{ fontSize: '0.48rem', fontWeight: '900', color: '#fff', background: teamColor, borderRadius: '3px', padding: '1px 5px', letterSpacing: '0.05em' }}>YOU</span>}
 {isOtherHuman && <span style={{ fontSize: '0.48rem', fontWeight: '800', color: teamColor, background: `${teamColor}22`, borderRadius: '3px', padding: '1px 4px', letterSpacing: '0.04em' }}>{ownerOfTeam(teamIndex)?.name || 'Player'}</span>}
 {isUser && draftLive && draftTurn === 0 && !pickingPhase && (
 <button
 onClick={() => setPickingPhase(true)}
 style={{
 fontSize: '0.58rem', fontWeight: '800',
 padding: '2px 7px', borderRadius: '4px',
 background: teamColor, color: '#fff', border: 'none',
 cursor: 'pointer', textTransform: 'uppercase', letterSpacing: '0.04em',
 whiteSpace: 'nowrap',
 }}
 >
 Make Pick
 </button>
 )}
 </div>
 {LINEUP_LABELS.map((label, i) => (
 <div key={i} style={{
 display: 'flex', justifyContent: 'space-between',
 alignItems: 'center', fontSize: '0.58rem',
 flex: 1, borderBottom: i < 4 ? '1px solid #f0f0f0' : 'none',
 gap: '3px', minHeight: 0,
 }}>
 <span style={{ color: '#aaa', minWidth: '18px', fontWeight: '700', fontSize: '0.5rem' }}>{label}</span>
 <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '0.58rem' }}>
 {slots[i] ? slots[i].Name : <span style={{ color: '#e0e0e0' }}>—</span>}
 </span>
 {slots[i] && (
 <span style={{ color: '#bbb', fontSize: '0.52rem', flexShrink: 0 }}>
 {slots[i].Overall}
 </span>
 )}
 </div>
 ))}
 </div>
 );
 })}
 </div>}

 {/* ── Draft Complete banner (slides up over the board) ── */}
 {/* Wait for projections so the win-loss record is ready — otherwise the banner
    flashes an empty "— – —" for a frame before the season sim fills it in. */}
 {draftFinished && projections.length > 0 && !showSummary && !showStandings && (() => {
 return (
 <div style={{
 position: 'fixed', bottom: 0, left: 0, right: 0,
 background: '#fff',
 borderTop: `3px solid ${myTeamColor}`,
 boxShadow: '0 -4px 24px rgba(0,0,0,0.12)',
 padding: '0.9rem 2rem',
 display: 'flex', alignItems: 'center', gap: '1.25rem',
 animation: 'none',
 zIndex: 100,
 }}>
 <img src={teamLogo(myAbbr)} alt={myAbbr} style={{ width: '40px', height: '40px', objectFit: 'contain', flexShrink: 0 }} />
 <div style={{ flex: 1 }}>
 <div style={{ fontSize: '1rem', fontWeight: '900', color: myTeamColor, lineHeight: 1.1 }}>{TEAM_NAMES[myAbbr]}</div>
 <div style={{ fontSize: '0.6rem', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.14em', color: '#aaa', lineHeight: 1, marginTop: '3px' }}>Draft Complete</div>
 </div>
 <button
 onClick={() => setShowSummary(true)}
 style={{
 padding: '0.65rem 1.75rem', fontSize: '0.88rem', fontWeight: '800',
 borderRadius: '8px', border: 'none', cursor: 'pointer',
 background: myTeamColor, color: '#fff',
 boxShadow: `0 3px 14px ${myTeamColor}55`,
 whiteSpace: 'nowrap', flexShrink: 0,
 }}
 >
 See Results →
 </button>
 </div>
 );
 })()}


 {/* ── Phase 2: Your team spotlight ── */}
 {draftFinished && showSummary && !showStandings && (() => {
 const summary = generateTeamSummary(myLineup, myWins, myFinish, TEAM_NAMES[myAbbr], myConfSeed, simStats, simSalt);
 const star = [...myLineup].filter(Boolean).sort((a, b) => b.Overall - a.Overall)[0];
 const starUrl = star ? getHeadshotUrl(star.Name) : null;
 // Usage-scaled so the star card matches the roster list below it
 const starS = star ? (teamSimStats(myLineup, (pl) => pl === star ? 'star' : 'starter').get(star.Name) || simStats(star, 'star')) : null;

 return (
 <div className="view-fade" style={{ padding: '1.5rem 2rem 2.5rem', maxWidth: '860px', margin: '0 auto', zoom: fitZoom(900) }}>

 {/* Header — dark hero */}
 <div className="results-header" style={{
   background: 'linear-gradient(135deg, #1c1c1c 0%, #555555 35%, #a8a8a8 65%, #e8e8e8 100%)',
   borderRadius: '14px',
   padding: '1.1rem 1.4rem',
   marginBottom: '1.5rem',
   display: 'flex',
   alignItems: 'center',
   gap: '1rem',
   position: 'relative',
   overflow: 'hidden',
   boxShadow: '0 4px 24px rgba(0,0,0,0.22)',
 }}>
   <div style={{ position: 'absolute', top: '-40px', right: '60px', width: '200px', height: '200px', borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,200,50,0.07) 0%, transparent 70%)', pointerEvents: 'none' }} />
   <button onClick={() => setShowSummary(false)} style={{ padding: '8px 20px', fontSize: '0.82rem', fontWeight: '800', borderRadius: '8px', border: 'none', cursor: 'pointer', background: 'rgba(255,255,255,0.95)', color: '#111', whiteSpace: 'nowrap', flexShrink: 0 }}>
     ← Draft Board
   </button>
   {/* Season line and title centred on the bar, independent of the
       buttons either side. */}
   <div className="hdr-center" style={{ position: 'absolute', left: '50%', transform: 'translateX(-50%)', textAlign: 'center' }}>
     <div style={{ fontSize: '0.48rem', fontWeight: '800', letterSpacing: '0.2em', color: 'rgba(255,255,255,0.75)', textTransform: 'uppercase', marginBottom: '3px', textShadow: '0 1px 4px rgba(0,0,0,0.5)' }}>October – April</div>
     <div style={{ fontSize: '1.4rem', fontWeight: '900', color: '#fff', letterSpacing: '-0.02em', lineHeight: 1, textShadow: '0 1px 6px rgba(0,0,0,0.55)' }}>Your Season</div>
   </div>
   <div className="hdr-spacer" style={{ flex: 1 }} />
   <button onClick={() => setShowStandings(true)} style={{ padding: '8px 20px', fontSize: '0.82rem', fontWeight: '800', borderRadius: '8px', border: 'none', cursor: 'pointer', background: 'rgba(255,255,255,0.95)', color: '#111', whiteSpace: 'nowrap', flexShrink: 0 }}>
     Around the League →
   </button>
 </div>

 {/* Team name + record — secondary title strip */}
 <div style={{
   display: 'flex', alignItems: 'center', gap: '0.75rem',
   padding: '0.6rem 1rem',
   borderRadius: '9px',
   background: '#f0f0f0',
   border: '1px solid #ddd',
   marginBottom: '1rem',
 }}>
   <img src={teamLogo(myAbbr)} alt={myAbbr} style={{ width: '26px', height: '26px', objectFit: 'contain', flexShrink: 0 }} />
   <span style={{ fontSize: '0.95rem', fontWeight: '900', color: '#111', letterSpacing: '-0.01em' }}>{TEAM_NAMES[myAbbr]}</span>
   <span style={{ fontSize: '0.7rem', color: '#bbb', fontWeight: '500' }}>·</span>
   <span style={{ fontSize: '0.75rem', color: '#555', fontWeight: '700' }}>{myWins}–{myLosses}</span>
   <span style={{ fontSize: '0.7rem', color: '#bbb', fontWeight: '500' }}>·</span>
   <span style={{ fontSize: '0.72rem', color: '#555', fontWeight: '700' }}>{myConfLabel}</span>
   {/* The season does not end here — say plainly whether there is a postseason
       to play, so the panel points forward instead of reading as the finish. */}
   {myConfSeed > 0 && (
     <span style={{
       marginLeft: 'auto', flexShrink: 0,
       fontSize: '0.6rem', fontWeight: '900', textTransform: 'uppercase', letterSpacing: '0.09em',
       padding: '4px 10px', borderRadius: '20px',
       color: myConfSeed <= 8 ? '#1a7f37' : '#a33',
       background: myConfSeed <= 8 ? '#e9f7ee' : '#fdeeee',
       border: `1px solid ${myConfSeed <= 8 ? '#bfe5cc' : '#f5cdcd'}`,
       whiteSpace: 'nowrap',
     }}>
       {myConfSeed <= 8 ? 'Playoff Berth Clinched' : 'Missed the Playoffs'}
     </span>
   )}
 </div>

 {/* Main: star card left, roster+outlook right — mirrors Around the League layout */}
 <div className="season-grid" style={{ display: 'grid', gridTemplateColumns: '260px 1fr', gap: '1.25rem', alignItems: 'start' }}>

 {/* Left: star player hero card */}
 <div style={{ display: 'flex', flexDirection: 'column' }}>
 <div style={{ fontSize: '0.52rem', fontWeight: '900', textTransform: 'uppercase', letterSpacing: '0.12em', color: '#555', background: '#f0f0f0', border: '1px solid #ddd', padding: '0.45rem 0.75rem', marginBottom: '6px', borderRadius: '7px 7px 0 0' }}>Star Player</div>
 <div style={{
 borderRadius: '0 0 12px 12px', overflow: 'hidden', height: '300px',
 background: '#fff',
 position: 'relative', display: 'flex', flexDirection: 'column',
 border: '1px solid #ddd',
 boxShadow: `0 8px 28px ${myTeamColor}44`,
 }}>
 <div style={{ flex: 1, position: 'relative', minHeight: 0 }}>
 {starUrl ? (
 <img src={starUrl} alt={star?.Name}
 style={{ position: 'absolute', bottom: 0, width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top center', filter: 'contrast(1.1) saturate(1.4) brightness(1.1) drop-shadow(0 8px 16px rgba(0,0,0,0.5))' }}
 onError={e => { e.currentTarget.onerror = null; e.currentTarget.src = teamLogo(myAbbr); e.currentTarget.style.objectFit = 'contain'; e.currentTarget.style.opacity = '1'; e.currentTarget.style.padding = '3rem'; e.currentTarget.style.filter = 'none'; }} />
 ) : (
 <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }}>
 <img src={teamLogo(myAbbr)} alt="" style={{ width: '120px', objectFit: 'contain' }} />
 </div>
 )}
 </div>
 <div style={{ height: '1px', background: '#ddd' }} />
 {/* Name + stats, sized up to fill the card now that the bio is gone */}
 <div style={{ padding: '1rem 1.1rem 1.15rem', background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(10px)', position: 'relative' }}>
 <div style={{ fontSize: '1.05rem', fontWeight: '900', color: '#fff', lineHeight: 1.15, marginBottom: '9px' }}>{star?.Name}</div>
 {starS && (
 <div style={{ display: 'flex', gap: '1.1rem' }}>
 {[['PTS', starS.pts], ['REB', starS.reb], ['AST', starS.ast]].map(([lbl, val]) => (
 <div key={lbl}>
 <div style={{ fontSize: '1.05rem', fontWeight: '900', color: '#fff', lineHeight: 1 }}>{val}</div>
 <div style={{ fontSize: '0.5rem', color: 'rgba(255,255,255,0.6)', fontWeight: '700', letterSpacing: '0.06em', marginTop: '3px' }}>{lbl}</div>
 </div>
 ))}
 </div>
 )}
 </div>
 </div>
 </div>

 {/* Right: roster with headshots + season outlook */}
 <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>

 {/* Roster */}
 <div>
 <div style={{ fontSize: '0.52rem', fontWeight: '900', textTransform: 'uppercase', letterSpacing: '0.12em', color: '#555', background: '#f0f0f0', border: '1px solid #ddd', padding: '0.45rem 0.75rem', marginBottom: '6px', borderRadius: '7px 7px 0 0' }}>Starting Five</div>
 <div style={{ borderRadius: '0 0 10px 10px', overflow: 'hidden', border: '1px solid #ddd', borderTop: 'none' }}>
 {(() => { const _ts = teamSimStats(myLineup, (pl) => pl === star ? 'star' : 'starter'); return myLineup.map((p, i) => {
 const s = p ? _ts.get(p.Name) : null;
 const isStar = p && p === star;
 const hsUrl = p ? getHeadshotUrl(p.Name) : null;
 return (
 <div key={i} style={{
 display: 'flex', alignItems: 'center', gap: '0.6rem',
 padding: '0.4rem 0.9rem',
 background: isStar ? `${myTeamColor}12` : i % 2 === 0 ? '#fafafa' : '#fff',
 borderBottom: i < 4 ? '1px solid #f0f0f0' : 'none',
 borderLeft: `3px solid ${myTeamColor}`,
 }}>
 {/* Headshot */}
 <div style={{ width: '34px', height: '34px', borderRadius: '50%', overflow: 'hidden', flexShrink: 0, background: `${myTeamColor}18`, border: isStar ? `2px solid ${myTeamColor}` : '2px solid #eee' }}>
 {hsUrl ? (
 <img src={hsUrl} alt={p?.Name} style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top center', transform: 'scale(1.15) translateY(4px)' }}
 onError={e => { e.currentTarget.style.display = 'none'; }} />
 ) : (
 <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
 <span style={{ fontSize: '0.6rem', color: myTeamColor, fontWeight: '800' }}>{p?.Name?.[0] || '?'}</span>
 </div>
 )}
 </div>
 <span style={{
 fontSize: '0.52rem', fontWeight: '800', minWidth: '26px', textAlign: 'center',
 padding: '2px 4px', borderRadius: '3px',
 color: isStar ? '#fff' : myTeamColor,
 background: isStar ? myTeamColor : `${myTeamColor}18`,
 flexShrink: 0,
 }}>{LINEUP_LABELS[i]}</span>
 {p ? (
 <>
 <span style={{ flex: 1, fontSize: '0.85rem', fontWeight: isStar ? '800' : '500', color: '#111' }}>{p.Name}</span>
 {isStar && <span style={{ fontSize: '0.52rem', background: myTeamColor, color: '#fff', padding: '1px 6px', borderRadius: '3px', fontWeight: '800', flexShrink: 0 }}>STAR</span>}
 {s && (
   <div style={{ display: 'flex', gap: '6px', flexShrink: 0, marginLeft: '6px' }}>
     {[['PTS', s.pts], ['REB', s.reb], ['AST', s.ast]].map(([lbl, val]) => (
       <div key={lbl} style={{ textAlign: 'center', minWidth: '28px' }}>
         <div style={{ fontSize: isStar ? '0.82rem' : '0.75rem', fontWeight: '800', color: isStar ? myTeamColor : '#333', lineHeight: 1 }}>{val}</div>
         <div style={{ fontSize: '0.48rem', color: '#bbb', fontWeight: '700', letterSpacing: '0.04em' }}>{lbl}</div>
       </div>
     ))}
   </div>
 )}
 </>
 ) : <span style={{ color: '#ddd' }}>—</span>}
 </div>
 );
 }); })()}
 </div>
 </div>

 {/* Season outlook */}
 <div style={{ flex: 1, border: '1px solid #ddd', borderRadius: '8px', overflow: 'hidden' }}>
 <div style={{ fontSize: '0.52rem', fontWeight: '900', textTransform: 'uppercase', letterSpacing: '0.12em', color: '#555', background: '#f0f0f0', borderBottom: '1px solid #ddd', padding: '0.45rem 0.75rem' }}>Season Outlook</div>
 <p style={{ fontSize: '0.83rem', lineHeight: 1.7, color: '#333', margin: 0, padding: '0.5rem 0.75rem' }}>{summary}</p>
 </div>
 </div>

 </div>{/* end season-grid */}
 </div>
 );
 })()}

 {/* ── Phase 3: Standings + your team card ── */}
 {draftFinished && showSummary && showStandings && !showPlayoffs && (() => {
 const summary = generateTeamSummary(myLineup, myWins, myFinish, TEAM_NAMES[myAbbr], myConfSeed, simStats, simSalt);
 const star = [...myLineup].filter(Boolean).sort((a, b) => b.Overall - a.Overall)[0];
 const starUrl = star ? getHeadshotUrl(star.Name) : null;
 // Usage-scaled so the star card matches the roster list
 const starS = star ? (teamSimStats(myLineup, (pl) => pl === star ? 'star' : 'starter').get(star.Name) || simStats(star, 'star')) : null;

 // League MVP: best individual performer across all teams (weighted sim stats + wins bonus)
 // Must be on a top-10 seed to be eligible (like real MVP voting)
 const top10Abbrs = new Set(projections.filter(t => t.finish <= 10).map(t => t.abbr));
 const getRosterForAbbr = (abbr) =>
 abbr === teamAbbreviations[userTeamIndex]
 ? myLineup.filter(Boolean)
 : (aiTeams[teamAbbreviations.indexOf(abbr)] || []);
 const mvpCandidates = projections
 .filter(t => top10Abbrs.has(t.abbr))
 .flatMap(t => getRosterForAbbr(t.abbr).map(p => ({ p, team: t })));
 const scoredMvp = mvpCandidates.map(({ p, team }) => {
 const s = simStats(p, 'star');
 // Performance score: stats-driven + small OVR nudge + large sim-varied random so winner changes each run
 const perf = (s?.pts || 0) * 1.5 + (s?.reb || 0) * 0.6 + (s?.ast || 0) * 1.0
 + p.Overall * 0.1 + (team.wins / 82) * 6
 + _srand(_nameHash(p.Name + 'mvp' + String(simSalt)), 0) * 14;
 return { p, team, perf };
 }).sort((a, b) => b.perf - a.perf);
 const mvpEntry = scoredMvp[0];
 const leagueMvp = mvpEntry?.p || null;
 const mvpTeam = mvpEntry?.team || projections.find(t => t.finish === 1);
 // Usage-scaled over the MVP's own roster so his card matches his standings row
 const mvpRoster = mvpTeam ? getRosterForAbbr(mvpTeam.abbr) : [];
 const mvpRosterStar = [...mvpRoster].sort((a, b) => b.Overall - a.Overall)[0];
 const mvpS = leagueMvp
   ? (teamSimStats(mvpRoster, (pl) => pl === mvpRosterStar ? 'star' : 'starter').get(leagueMvp.Name) || simStats(leagueMvp, 'star'))
   : null;
 const mvpUrl = leagueMvp ? getHeadshotUrl(leagueMvp.Name) : null;
 const mvpColor = mvpTeam ? (TEAM_COLORS[mvpTeam.abbr] || '#c9a227') : '#c9a227';


 const top15 = projections.filter(t => t.finish <= 15);
 const bot15 = projections.filter(t => t.finish > 15);
 const rankIcon = (f) => f === 1 ? '' : f === 2 ? '' : f === 3 ? '' : null;

 const StandingsRow = ({ abbr, finish, wins }) => {
 const isMe = abbr === myAbbr;
 const isOpp = opponentAbbrSet.has(abbr);
 const oppName = isOpp ? opponentNameOf(abbr) : null;
 const color = TEAM_COLORS[abbr] || '#888';
 const icon = rankIcon(finish);
 const isSelected = expandedTeam === abbr;

 return (
   <div
     className="standings-row"
     onClick={() => setExpandedTeam(abbr)}
     style={{
       boxSizing: 'border-box', height: '20px',
       display: 'grid', gridTemplateColumns: '20px 16px 18px 1fr 44px 12px',
       alignItems: 'center', gap: '5px', padding: '0 6px', lineHeight: 1,
       background: isSelected ? `${color}20` : isMe ? `${color}18` : isOpp ? `${color}0d` : finish % 2 === 0 ? '#f9f9f9' : '#fff',
       borderLeft: `3px solid ${color}`,
       cursor: 'pointer',
       userSelect: 'none',
       '--hc': `${color}99`,
       transition: 'box-shadow 0.12s',
     }}>
     <span style={{ fontSize: '0.62rem', color: '#bbb', fontWeight: '700', textAlign: 'right' }}>{finish}</span>
     <span style={{ fontSize: '0.72rem', textAlign: 'center', lineHeight: 1 }}>{icon || ''}</span>
     <img src={teamLogo(abbr)} alt={abbr} style={{ width: '14px', height: '14px', objectFit: 'contain' }} />
     <span style={{ fontSize: '0.72rem', fontWeight: isMe || isOpp ? '800' : '500', color: '#111', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', display: 'flex', alignItems: 'center', gap: '5px' }}>
       {TEAM_NAMES[abbr]}
       {isMe && <span style={{ fontSize: '0.42rem', fontWeight: '900', color, background: `${color}22`, borderRadius: '3px', padding: '1px 4px', letterSpacing: '0.04em', textTransform: 'uppercase', flexShrink: 0 }}>You</span>}
       {isOpp && <span style={{ fontSize: '0.42rem', fontWeight: '900', color, background: `${color}22`, borderRadius: '3px', padding: '1px 4px', letterSpacing: '0.04em', flexShrink: 0 }}>{oppName}</span>}
     </span>
     <span style={{ fontSize: '0.68rem', fontWeight: '700', textAlign: 'right', color: '#999' }}>
       {wins}–{82 - wins}
     </span>
     <span style={{ fontSize: '0.5rem', color: '#ccc', textAlign: 'center' }}>›</span>
   </div>
 );
 };

 // ── All-NBA Teams ──
 // Gather every player from all 30 rosters with their team abbr.
 // User's roster is added first so their players always win dedup.
 const _myRosterPlayers = myLineup.filter(Boolean).map(p => ({ ...p, teamAbbr: myAbbr }));
 const _myPlayerNames = new Set(_myRosterPlayers.map(p => p.Name));
 const _aiPlayers = teamAbbreviations.flatMap((abbr, idx) => {
   if (abbr === myAbbr) return [];
   return (aiTeams[idx] || [])
     .filter(p => !_myPlayerNames.has(p.Name)) // deduplicate: skip any player already on user's team
     .map(p => ({ ...p, teamAbbr: abbr }));
 });
 const allPlayers = [..._myRosterPlayers, ..._aiPlayers];

 // League-wide usage-scaled stats (per team) so All-League numbers match the
 // rosters shown everywhere else.
 const leagueTs = new Map();
 teamAbbreviations.forEach((abbr) => {
   const r = getRosterForAbbr(abbr).filter(Boolean);
   if (!r.length) return;
   const st = [...r].sort((a, b) => b.Overall - a.Overall)[0];
   teamSimStats(r, (pl) => pl === st ? 'star' : 'starter').forEach((v, k) => { if (!leagueTs.has(k)) leagueTs.set(k, v); });
 });

 // Score each player for All-NBA consideration.
 // Use real derived stats (not simStats) so defensive/playmaking value shows up.
 // A 18pt/10reb/3ast player or 15pt/4reb/10ast player should be in the mix.
 // Winning counts for something, the way it does in the real voting — a great
 // season on a 60-win team reads better than the same numbers on a lottery
 // team. Kept small so it tilts the borderline cases rather than deciding them.
 const winsByTeam = new Map(projections.map(t => [t.abbr, t.wins]));
 const scoredAll = allPlayers.map(p => {
 const s = leagueTs.get(p.Name) || simStats(p, 'star');
 const d = deriveStats(p) || {};
 // Scoring is weighted but not dominant — playmaking and defense count
 const base = (s?.pts || 0) * 1.0
 + (s?.reb || 0) * 0.7    // rebounders matter (Gobert, Jokic)
 + (s?.ast || 0) * 0.75   // playmakers matter (CP3-type)
 + (d.stl || 0) * 1.8     // steals boost (two-way wings)
 + (d.blk || 0) * 1.3     // blocks boost (rim protectors)
 + p.Overall * 0.33
 + (winsByTeam.get(p.teamAbbr) ?? 41) * 0.15; // 41 = .500, so an unknown team is neutral
 const nudge = (_srand(_nameHash(p.Name + 'allnba'), 0) - 0.5) * 12;
 return { ...p, s, score: base + nudge };
 }).sort((a, b) => b.score - a.score);

 // MVP is guaranteed a First Team spot
 const usedPlayers = new Set();
 const mvpSeedPlayer = leagueMvp ? (scoredAll.find(p => p.Name === leagueMvp.Name) || { ...leagueMvp, s: leagueTs.get(leagueMvp.Name) || simStats(leagueMvp, 'star'), score: 999 }) : null;
 if (mvpSeedPlayer) usedPlayers.add(mvpSeedPlayer.Name);

 const fillTeam = (startingRoster = []) => {
 const slots = ['G','G','F','F','C'];
 const team = [...startingRoster];
 const remainingSlots = [...slots];
 for (const seeded of startingRoster) {
 const pos = (seeded.Position || '').toUpperCase();
 const matchIdx = remainingSlots.findIndex(slot =>
 (slot === 'G' && (pos.includes('PG') || pos.includes('SG') || pos.startsWith('G'))) ||
 (slot === 'F' && (pos.includes('SF') || pos.includes('PF') || pos.startsWith('F'))) ||
 (slot === 'C' && pos.includes('C'))
 );
 if (matchIdx !== -1) remainingSlots.splice(matchIdx, 1);
 else remainingSlots.pop();
 }
 for (const slot of remainingSlots) {
 const pick = scoredAll.find(p => {
 if (usedPlayers.has(p.Name)) return false;
 const pos = (p.Position || '').toUpperCase();
 if (slot === 'G') return pos.includes('PG') || pos.includes('SG') || pos.startsWith('G');
 if (slot === 'F') return pos.includes('SF') || pos.includes('PF') || pos.startsWith('F');
 if (slot === 'C') return pos.includes('C');
 return false;
 });
 if (pick) { usedPlayers.add(pick.Name); team.push(pick); }
 }
 while (team.length < 5) {
 const fill = scoredAll.find(p => !usedPlayers.has(p.Name));
 if (!fill) break;
 usedPlayers.add(fill.Name);
 team.push(fill);
 }
 return team;
 };

 const allNBATeams = [
 fillTeam(mvpSeedPlayer ? [mvpSeedPlayer] : []),
 fillTeam(),
 fillTeam(),
 ];
 const allNBALabels = ['All-NBA First Team', 'All-NBA Second Team', 'All-NBA Third Team'];

 return (
 <div className="view-fade" style={{ padding: '1rem 1.5rem 2rem', maxWidth: '1000px', margin: '0 auto', zoom: fitZoom(1040) }}>

 {/* Header — full-width dark hero, same format as playoffs page */}
 <div className="results-header" style={{
   background: 'linear-gradient(135deg, #1c1c1c 0%, #555555 35%, #a8a8a8 65%, #e8e8e8 100%)',
   borderRadius: '14px',
   padding: '1.1rem 1.4rem',
   marginBottom: '1rem',
   display: 'flex',
   alignItems: 'center',
   gap: '1rem',
   position: 'relative',
   overflow: 'hidden',
   boxShadow: '0 4px 24px rgba(0,0,0,0.22)',
 }}>
   <div style={{ position: 'absolute', top: '-40px', right: '60px', width: '200px', height: '200px', borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,200,50,0.07) 0%, transparent 70%)', pointerEvents: 'none' }} />
   <button onClick={() => setShowStandings(false)} style={{ padding: '8px 20px', fontSize: '0.82rem', fontWeight: '800', borderRadius: '8px', border: 'none', cursor: 'pointer', background: 'rgba(255,255,255,0.95)', color: '#111', whiteSpace: 'nowrap', flexShrink: 0 }}>
     ← Your Season
   </button>
   {/* Season line and title centred on the bar, independent of the
       buttons either side. */}
   <div className="hdr-center" style={{ position: 'absolute', left: '50%', transform: 'translateX(-50%)', textAlign: 'center' }}>
     <div style={{ fontSize: '0.48rem', fontWeight: '800', letterSpacing: '0.2em', color: 'rgba(255,255,255,0.75)', textTransform: 'uppercase', marginBottom: '3px', textShadow: '0 1px 4px rgba(0,0,0,0.5)' }}>82 Game Recap</div>
     <div style={{ fontSize: '1.4rem', fontWeight: '900', color: '#fff', letterSpacing: '-0.02em', lineHeight: 1, textShadow: '0 1px 6px rgba(0,0,0,0.55)' }}>Around the League</div>
   </div>
   <div className="hdr-spacer" style={{ flex: 1 }} />
   <button
   onClick={() => {
   if (!playoffData) {
     const pd = buildPlayoffs();
     if (pd) { setPlayoffData(pd); setPlayoffPhase(0); }
   }
   setShowPlayoffs(true);
   setExpandedTeam(null);
   }}
   style={{ padding: '8px 20px', fontSize: '0.82rem', fontWeight: '800', borderRadius: '8px', border: 'none', cursor: 'pointer', background: 'rgba(255,255,255,0.95)', color: '#111', whiteSpace: 'nowrap', flexShrink: 0 }}
   >
   NBA Playoffs →
   </button>
 </div>

 {/* MVP + Standings side by side */}
 <div className="standings-grid" style={{ display: 'grid', gridTemplateColumns: '260px 1fr 1fr', gap: '1rem', alignItems: 'start' }}>

 {/* MVP column */}
 {leagueMvp && (
 <div style={{ display: 'flex', flexDirection: 'column' }}>
 <div style={{ fontSize: '0.52rem', fontWeight: '900', textTransform: 'uppercase', letterSpacing: '0.12em', color: '#555', background: '#f0f0f0', border: '1px solid #ddd', padding: '0.45rem 0.75rem', marginBottom: '6px', borderRadius: '7px 7px 0 0' }}>League MVP</div>
 <div style={{
 borderRadius: '0 0 12px 12px', overflow: 'hidden', height: '300px',
 background: '#fff',
 position: 'relative', display: 'flex', flexDirection: 'column',
 border: '1px solid #ddd',
 boxShadow: `0 8px 28px ${mvpColor}44`,
 }}>
 {/* Photo */}
 <div style={{ flex: 1, position: 'relative', minHeight: 0 }}>
 {mvpUrl ? (
 <img src={mvpUrl} alt={leagueMvp.Name}
 style={{ position: 'absolute', bottom: 0, width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top center', filter: 'contrast(1.1) saturate(1.4) brightness(1.1) drop-shadow(0 8px 16px rgba(0,0,0,0.5))' }}
 onError={e => { e.currentTarget.onerror = null; e.currentTarget.src = teamLogo(mvpTeam?.abbr); e.currentTarget.style.objectFit = 'contain'; e.currentTarget.style.opacity = '1'; e.currentTarget.style.padding = '3rem'; e.currentTarget.style.filter = 'none'; }} />
 ) : (
 <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }}>
 <img src={teamLogo(mvpTeam?.abbr)} alt="" style={{ width: '120px', objectFit: 'contain' }} />
 </div>
 )}
 {/* team logo in the photo's top-right corner (never collides with the name) */}
 <img src={teamLogo(mvpTeam?.abbr)} alt="" style={{ position: 'absolute', top: '8px', right: '8px', width: '30px', height: '30px', objectFit: 'contain', filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.5))' }} />
 </div>

 <div style={{ height: '1px', background: '#ddd' }} />
 {/* Name plate */}
 {/* Name + stats, sized up to fill the card now that the bio is gone */}
 <div style={{ padding: '1rem 1.1rem 1.15rem', background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(10px)', position: 'relative' }}>
 <div style={{ fontSize: '1.05rem', fontWeight: '900', color: '#fff', lineHeight: 1.15, marginBottom: '9px' }}>{leagueMvp.Name}</div>
 {mvpS && (
 <div style={{ display: 'flex', gap: '1.1rem' }}>
 {[['PTS', mvpS.pts], ['REB', mvpS.reb], ['AST', mvpS.ast]].map(([lbl, val]) => (
 <div key={lbl}>
 <div style={{ fontSize: '1.05rem', fontWeight: '900', color: '#fff', lineHeight: 1 }}>{val}</div>
 <div style={{ fontSize: '0.5rem', color: 'rgba(255,255,255,0.6)', fontWeight: '700', letterSpacing: '0.06em', marginTop: '3px' }}>{lbl}</div>
 </div>
 ))}
 </div>
 )}
 </div>
 </div>
 </div>
 )}

 {/* Standings two cols */}
 <div style={{ gridColumn: 'span 2', display: 'flex', flexDirection: 'column' }}>
   <div style={{ fontSize: '0.52rem', fontWeight: '900', textTransform: 'uppercase', letterSpacing: '0.12em', color: '#555', background: '#f0f0f0', border: '1px solid #ddd', padding: '0.45rem 0.75rem', marginBottom: '6px', borderRadius: '7px 7px 0 0' }}>Regular Season Standings</div>
   <div className="standings-cols" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0' }}>
     <div>{top15.map(t => <StandingsRow key={t.abbr} {...t} />)}</div>
     <div>{bot15.map(t => <StandingsRow key={t.abbr} {...t} />)}</div>
   </div>
 </div>
 </div>

 {/* Team roster modal — opened from a standings row (no inline expand, no layout shift) */}
 {expandedTeam && (() => {
   const abbr = expandedTeam;
   const color = TEAM_COLORS[abbr] || '#888';
   const proj = projections.find(t => t.abbr === abbr);
   const teamIdx = teamAbbreviations.indexOf(abbr);
   const roster = abbr === myAbbr ? myLineup.filter(Boolean) : (aiTeams[teamIdx] || []);
   // Honour how a human arranged their own roster. Only the AI teams, which
   // never chose an arrangement, get laid out positionally here.
   const slots = abbr === myAbbr ? myLineup
     : (humanLineups[teamIdx] || buildSlots(roster));
   const bestIdx = slots.reduce((bi, p, i) => p && (!slots[bi] || p.Overall > slots[bi].Overall) ? i : bi, 0);
   const ts = teamSimStats(slots, (pl) => pl === slots[bestIdx] ? 'star' : 'starter');
   return (
     <div onClick={() => setExpandedTeam(null)} className="modal-scroll" style={{ position: 'fixed', inset: 0, zIndex: 2000, background: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(2px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1.5rem' }}>
       <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: '20px', width: '100%', maxWidth: '380px', maxHeight: '82vh', overflowY: 'auto', boxShadow: '0 24px 80px rgba(0,0,0,0.35)', position: 'relative' }}>
         <button onClick={() => setExpandedTeam(null)} style={{ position: 'absolute', top: '0.9rem', right: '1.1rem', fontSize: '1.2rem', lineHeight: 1, color: '#bbb', background: 'none', border: 'none', cursor: 'pointer', zIndex: 1 }}>×</button>
         <div style={{ background: `linear-gradient(160deg, ${color}22 0%, ${color}0a 60%, transparent 100%)`, padding: '0.95rem 1.3rem 0.8rem', display: 'flex', alignItems: 'center', gap: '0.8rem', borderBottom: '1px solid #f0f0f0' }}>
           <img src={teamLogo(abbr)} alt={abbr} style={{ width: '42px', height: '42px', objectFit: 'contain', flexShrink: 0 }} />
           <div style={{ minWidth: 0 }}>
             <div style={{ fontSize: '1.05rem', fontWeight: '900', color: '#111', lineHeight: 1.15 }}>{TEAM_NAMES[abbr]}</div>
             {proj && <div style={{ fontSize: '0.66rem', color: '#888', fontWeight: '700', marginTop: '2px' }}>{proj.wins}–{82 - proj.wins} · #{proj.finish} overall</div>}
           </div>
         </div>
         <div style={{ padding: '0.7rem 1.2rem 1rem', display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
           {slots.map((p, i) => {
             const s = p ? ts.get(p.Name) : null;
             const url = p ? getHeadshotUrl(p.Name) : null;
             return (
               <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                 <span style={{ fontSize: '0.58rem', fontWeight: '800', color, width: '24px', textAlign: 'right', flexShrink: 0 }}>{LINEUP_SLOTS[i]}</span>
                 <div style={{ width: '34px', height: '34px', borderRadius: '50%', overflow: 'hidden', flexShrink: 0, background: `${color}18`, border: '2px solid #eee' }}>
                   {url ? <img src={url} alt={p?.Name} style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top center', transform: 'translateY(2px)' }} onError={e => { e.currentTarget.style.display = 'none'; }} />
                   : <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><span style={{ fontSize: '0.62rem', color, fontWeight: '800' }}>{p?.Name?.[0] || '?'}</span></div>}
                 </div>
                 <span style={{ flex: 1, fontSize: '0.84rem', fontWeight: '700', color: '#111', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{p ? p.Name : <span style={{ color: '#ccc' }}>—</span>}</span>
                 {s && <span style={{ fontSize: '0.68rem', color: '#888', whiteSpace: 'nowrap', flexShrink: 0 }}>{s.pts} · {s.reb} · {s.ast}</span>}
               </div>
             );
           })}
         </div>
       </div>
     </div>
   );
 })()}

 {/* All-NBA Teams */}
 <div style={{ marginTop: '1.5rem' }}>
 <div className="all-nba-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.75rem' }}>
 {allNBATeams.map((team, ti) => (
 <div key={ti} style={{
 borderRadius: '10px', overflow: 'hidden',
 border: '1px solid #efefef',
 boxShadow: '0 1px 6px rgba(0,0,0,0.05)',
 }}>
 <div style={{
 padding: '0.45rem 0.75rem',
 background: '#f0f0f0', border: '1px solid #ddd',
 }}>
 <div style={{ fontSize: '0.52rem', fontWeight: '900', textTransform: 'uppercase', letterSpacing: '0.12em', color: '#555' }}>{allNBALabels[ti]}</div>
 </div>
 {team.map((p, pi) => {
 const isMyPlayer = p.teamAbbr === myAbbr;
 const color = TEAM_COLORS[p.teamAbbr] || '#888';
 const hsUrl = getHeadshotUrl(p.Name);
 return (
 <div key={pi} style={{
 display: 'flex', alignItems: 'center', gap: '0.5rem',
 padding: '0.35rem 0.75rem',
 background: isMyPlayer ? `${myTeamColor}10` : pi % 2 === 0 ? '#fafafa' : '#fff',
 borderTop: '1px solid #f5f5f5',
 borderLeft: `3px solid ${color}`,
 }}>
 <img src={teamLogo(p.teamAbbr)} alt={p.teamAbbr} style={{ width: '16px', height: '16px', objectFit: 'contain', flexShrink: 0, opacity: 0.8 }} />
 <div style={{ width: '26px', height: '26px', borderRadius: '50%', overflow: 'hidden', flexShrink: 0, background: '#eee', border: '2px solid #eee' }}>
   {hsUrl ? (
     <img src={hsUrl} alt={p.Name} style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top center', transform: 'scale(1.0) translateY(2px)' }}
       onError={e => { e.currentTarget.style.display = 'none'; }} />
   ) : (
     <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
       <span style={{ fontSize: '0.55rem', color, fontWeight: '800' }}>{p.Name?.[0] || '?'}</span>
     </div>
   )}
 </div>
 <span style={{ flex: 1, fontSize: '0.74rem', fontWeight: isMyPlayer ? '800' : '500', color: '#111', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
 {p.Name}
 </span>
 {p.s && <span style={{ fontSize: '0.62rem', color: '#bbb', flexShrink: 0 }}>{p.s.pts}/{p.s.reb}/{p.s.ast}</span>}
 </div>
 );
 })}
 </div>
 ))}
 </div>
 </div>

 </div>
 );
 })()}
 {/* ── Playoffs ── */}
 {draftFinished && showPlayoffs && playoffData && (() => {
 const myAbbr = teamAbbreviations[userTeamIndex];
 const { eSeeds, wSeeds, eR1, wR1, eR2, wR2, eCF, wCF, finals, mvp, champion } = playoffData;
 const champColor = TEAM_COLORS[champion] || '#c9a227';
 const userWon = champion === myAbbr;
 // In multiplayer only the host advances the shared playoff rounds; guests
 // browse freely and follow the host's phase via Firebase.
 const isHost = gameMode !== 'multiplayer' || lobbyPlayerId === lobbyData?.host;

 // Figure out if/when user was eliminated
 const userInPlayoffs = [...eSeeds, ...wSeeds].some(t => t.abbr === myAbbr);
 const allSeries = [
 { round: 1, phase: 1, seriesList: [...eR1, ...wR1] },
 { round: 2, phase: 2, seriesList: [...eR2, ...wR2] },
 { round: 3, phase: 3, seriesList: [eCF, wCF] },
 { round: 4, phase: 4, seriesList: [finals] },
 ];
 let userElimRound = null, userElimPhase = null, userElimSeries = null;
 for (const { round, phase, seriesList } of allSeries) {
 const s = seriesList.find(s => s.loser === myAbbr);
 if (s) { userElimRound = round; userElimPhase = phase; userElimSeries = s; break; }
 }
 const roundNames = ['', 'First Round', 'Conference Semifinals', 'Conference Finals', 'NBA Finals'];
 // Show a season-over message when a playoff team is eliminated (any round,
 // including the Finals). Teams that missed the playoffs get no toast.
 const elimVisible = !userWon && userInPlayoffs && userElimPhase !== null && playoffPhase >= userElimPhase;

 const advancePhase = () => {
 setPlayoffAnimating(true);
 setTimeout(() => {
   setPlayoffPhase(p => p + 1);
   setPlayoffAnimating(false);
 }, 600);
 };
 const roundLabels = ['First Round', 'Conference Semifinals', 'Conference Finals', 'NBA Finals'];
 // While your team is alive the button advances a single round, so it says so.
 // Once you are out (or never made it) one press runs the rest of the bracket.
 const btnLabels = roundLabels.map(() => 'Simulate Round');

 // Star player headshot per team for bracket
 const starUrlOf = (abbr) => {
   const idx = teamAbbreviations.indexOf(abbr);
   const roster = abbr === myAbbr ? myLineup.filter(Boolean) : (aiTeams[idx] || []);
   const star = roster.filter(Boolean).sort((a, b) => b.Overall - a.Overall)[0];
   return star ? getHeadshotUrl(star.Name) : null;
 };

 // ── Head-to-head preview ──
 // Find the user's matchup in the NEXT round to be simulated
 const upcomingSeriesLists = [
 [...eR1, ...wR1],   // phase 0 → about to sim R1
 [...eR2, ...wR2],   // phase 1 → about to sim R2
 [eCF, wCF],         // phase 2 → about to sim CF
 [finals],           // phase 3 → about to sim Finals
 ];
 // Look in current phase first, then scan all phases for user's next/current matchup
 let upcomingSeries = (upcomingSeriesLists[playoffPhase] || []).find(s => s.home === myAbbr || s.away === myAbbr);
 if (!upcomingSeries) {
   for (const list of upcomingSeriesLists) {
     const found = list.find(s => s.home === myAbbr || s.away === myAbbr);
     if (found) { upcomingSeries = found; break; }
   }
 }

 const h2hOpponent = upcomingSeries
 ? (upcomingSeries.home === myAbbr ? upcomingSeries.away : upcomingSeries.home)
 : null;

 const getRoster = (abbr) => {
 if (abbr === myAbbr) return myLineup.filter(Boolean);
 return aiTeams[teamAbbreviations.indexOf(abbr)] || [];
 };

 const getTop3 = (abbr) =>
 getRoster(abbr).sort((a, b) => b.Overall - a.Overall).slice(0, 3);

 const myRating = projections.find(t => t.abbr === myAbbr)?.rating || 50;
 const oppRating = h2hOpponent ? (projections.find(t => t.abbr === h2hOpponent)?.rating || 50) : 50;
 const totalRating = myRating + oppRating;

 // seed number lookups
 const eSeedOf = Object.fromEntries(eSeeds.map((t, i) => [t.abbr, i + 1]));
 const wSeedOf = Object.fromEntries(wSeeds.map((t, i) => [t.abbr, i + 1]));
 const seedOf = (abbr) => eSeedOf[abbr] || wSeedOf[abbr] || '';

 // show abbr only if prior round is done
 const show = (abbr, minPhase) => playoffPhase >= minPhase ? abbr : null;

 // R1 display order: 1v8 top, 4v5 next, 3v6 then, 2v7 bottom
 // eR1[0]=1v8, eR1[1]=2v7, eR1[2]=3v6, eR1[3]=4v5
 const eR1d = [eR1[0], eR1[3], eR1[2], eR1[1]];
 const wR1d = [wR1[0], wR1[3], wR1[2], wR1[1]];
 // eR2[0] = top semi (1/8 winner v 4/5 winner), eR2[1] = bot semi

 // Champion + Finals-MVP card, computed once so both the desktop (fan) and
 // mobile (vertical) bracket layouts can place it without duplicating markup.
 const championCard = (playoffPhase >= 4 && mvp) ? (() => {
   const mvpUrl = getHeadshotUrl(mvp.Name);
   const champR = getRoster(champion).filter(Boolean);
   const champStar = [...champR].sort((a, b) => b.Overall - a.Overall)[0];
   const mvpS = teamSimStats(champR, (pl) => pl === champStar ? 'star' : 'starter', 'finals').get(mvp.Name) || simStats(mvp, 'star', 'finals');
   const prevTitles = TEAM_TITLES[champion] || 0;
   const total = prevTitles + 1;
   const suffix = total === 1 ? 'st' : total === 2 ? 'nd' : total === 3 ? 'rd' : 'th';
   return (
     <div style={{ width: '240px', borderRadius: '12px', overflow: 'hidden', background: '#fff', border: `1px solid ${champColor}33`, borderTop: `3px solid ${champColor}`, boxShadow: `0 6px 20px ${champColor}44`, display: 'flex', flexDirection: 'column', animation: 'none' }}>
       {/* Top: team */}
       <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: '6px', padding: '0.75rem 1rem' }}>
         <img src={teamLogo(champion)} style={{ width: '40px', height: '40px', objectFit: 'contain' }} />
         <div>
           <div style={{ fontSize: '0.42rem', fontWeight: '900', textTransform: 'uppercase', letterSpacing: '0.14em', color: champColor, marginBottom: '2px' }}>2026-27 NBA Champions</div>
           <div style={{ fontSize: '0.9rem', fontWeight: '900', color: '#111', lineHeight: 1.1 }}>{TEAM_NAMES[champion]}</div>
           <div style={{ fontSize: '0.42rem', fontWeight: '700', color: '#999', textTransform: 'uppercase', letterSpacing: '0.06em', marginTop: '3px' }}>{total}{suffix} NBA Title</div>
         </div>
       </div>
       {/* Divider */}
       <div style={{ height: '1px', background: `${champColor}22` }} />
       {/* Bottom: FMVP with headshot */}
       <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: '6px', padding: '0.75rem 1rem' }}>
         <img src={mvpUrl} onError={e => { e.currentTarget.onerror = null; e.currentTarget.src = teamLogo(champion); e.currentTarget.style.objectFit = 'contain'; e.currentTarget.style.padding = '7px'; e.currentTarget.style.background = '#f5f5f5'; }} style={{ width: '48px', height: '48px', objectFit: 'cover', objectPosition: 'top center', borderRadius: '50%', border: `2px solid ${champColor}44` }} />
         <div>
           <div style={{ fontSize: '0.42rem', fontWeight: '900', textTransform: 'uppercase', letterSpacing: '0.14em', color: champColor, marginBottom: '2px' }}>Finals MVP</div>
           <div style={{ fontSize: '0.88rem', fontWeight: '900', color: '#111', lineHeight: 1.1 }}>{mvp.Name}</div>
           {mvpS && <div style={{ display: 'flex', gap: '0.6rem', marginTop: '4px', justifyContent: 'center' }}>
             {[['PTS', mvpS.pts], ['REB', mvpS.reb], ['AST', mvpS.ast]].map(([lbl, val]) => (
               <div key={lbl} style={{ textAlign: 'center' }}>
                 <div style={{ fontSize: '0.75rem', fontWeight: '900', color: champColor, lineHeight: 1 }}>{val}</div>
                 <div style={{ fontSize: '0.36rem', color: '#bbb', fontWeight: '700', letterSpacing: '0.04em' }}>{lbl}</div>
               </div>
             ))}
           </div>}
         </div>
       </div>
     </div>
   );
 })() : null;

 // Head-to-head preview for the user's upcoming series. On mobile it sits at
 // the top of the view; on desktop it's tucked into the bracket's empty
 // center-top space (mirroring where the champion card later appears below the
 // Finals), so you don't have to scroll between the Sim button and the bracket.
 const showMatchup = userInPlayoffs && playoffPhase < 4 && h2hOpponent && !(userElimPhase !== null && playoffPhase >= userElimPhase);
 const matchupCardEl = showMatchup ? (() => {
 const oppColor = TEAM_COLORS[h2hOpponent] || '#888';
 const myTop3 = getTop3(myAbbr);
 const oppTop3 = getTop3(h2hOpponent);
 // Usage-scaled over each FULL roster so these numbers match every other panel
 const myStar = getRoster(myAbbr).sort((a, b) => b.Overall - a.Overall)[0];
 const oppStar = getRoster(h2hOpponent).sort((a, b) => b.Overall - a.Overall)[0];
 const myTs = teamSimStats(getRoster(myAbbr), (pl) => pl === myStar ? 'star' : 'starter');
 const oppTs = teamSimStats(getRoster(h2hOpponent), (pl) => pl === oppStar ? 'star' : 'starter');
 const roundLabel = roundNames[playoffPhase + 1];
 return (
 <div className="matchup-card" style={{
 maxWidth: '560px', margin: '0 auto 0.9rem',
 borderRadius: '12px', overflow: 'hidden',
 border: `1px solid ${myTeamColor}33`,
 background: '#fff',
 boxShadow: '0 2px 12px rgba(0,0,0,0.07)',
 animation: 'none',
 }}>
 {/* Header */}
 <div style={{
 display: 'flex', alignItems: 'center', justifyContent: 'center',
 gap: '0.5rem', padding: '0.5rem 1rem',
 background: myInEast
   ? `linear-gradient(90deg, ${oppColor}18, ${myTeamColor}18)`
   : `linear-gradient(90deg, ${myTeamColor}18, ${oppColor}18)`,
 borderBottom: '1px solid #f0f0f0',
 }}>
 <span style={{ fontSize: '0.52rem', fontWeight: '900', textTransform: 'uppercase', letterSpacing: '0.13em', color: '#888' }}>Your {roundLabel} Matchup</span>
 </div>
 {/* Teams */}
 {/* Your team sits on the side of the card that matches where your conference
     sits in the bracket below — West on the left, East on the right — so the
     matchup reads the same way round as the bracket it belongs to. On mobile
     the CSS stacks these into a column and the side no longer applies. */}
 <div className="h2h-teams" style={{ display: 'flex', flexDirection: myInEast ? 'row-reverse' : 'row' }}>
 {/* My team */}
 <div style={{ flex: 1, padding: '0.85rem 1.05rem' }}>
 <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.7rem' }}>
 <img src={teamLogo(myAbbr)} alt={myAbbr} style={{ width: '28px', height: '28px', objectFit: 'contain' }} />
 <div>
 <div style={{ fontSize: '0.76rem', fontWeight: '900', color: myTeamColor }}>{TEAM_NAMES[myAbbr]}</div>
 <div style={{ fontSize: '0.58rem', color: '#aaa' }}>{myWins}–{myLosses}</div>
 </div>
 </div>
 {myTop3.map((p, i) => {
 const s = myTs.get(p.Name) || simStats(p, i === 0 ? 'star' : 'starter');
 const hsUrl = getHeadshotUrl(p.Name);
 return (
 <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '4px 0', borderTop: '1px solid #f2f2f2' }}>
   <div style={{ width: '26px', height: '26px', borderRadius: '50%', overflow: 'hidden', flexShrink: 0, background: `${myTeamColor}18`, border: `2px solid ${i === 0 ? myTeamColor : '#eee'}` }}>
     {hsUrl ? <img src={hsUrl} alt={p.Name} style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top center', transform: 'scale(1.0) translateY(2px)' }} onError={e => { e.currentTarget.style.display='none'; }} />
     : <div style={{ width:'100%',height:'100%',display:'flex',alignItems:'center',justifyContent:'center' }}><span style={{ fontSize:'0.55rem',color:myTeamColor,fontWeight:'800' }}>{p.Name?.[0]}</span></div>}
   </div>
   <span style={{ flex: 1, fontSize: '0.72rem', fontWeight: i === 0 ? '800' : '500', color: '#111' }}>{p.Name}</span>
   <span style={{ fontSize: '0.64rem', color: '#999' }}>{s?.pts}/{s?.reb}/{s?.ast}</span>
 </div>
 );
 })}
 </div>
 {/* Divider between the two teams */}
 <div style={{ width: '1px', flexShrink: 0, background: '#ececec' }} />
 {/* Opponent */}
 <div style={{ flex: 1, padding: '0.85rem 1.05rem' }}>
 <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.7rem', flexDirection: 'row-reverse' }}>
 <img src={teamLogo(h2hOpponent)} alt={h2hOpponent} style={{ width: '28px', height: '28px', objectFit: 'contain' }} />
 <div style={{ textAlign: 'right' }}>
 <div style={{ fontSize: '0.76rem', fontWeight: '900', color: oppColor }}>{TEAM_NAMES[h2hOpponent]}</div>
 <div style={{ fontSize: '0.58rem', color: '#aaa' }}>{projections.find(t=>t.abbr===h2hOpponent)?.wins}–{82-(projections.find(t=>t.abbr===h2hOpponent)?.wins||0)}</div>
 </div>
 </div>
 {oppTop3.map((p, i) => {
 const s = oppTs.get(p.Name) || simStats(p, i === 0 ? 'star' : 'starter');
 const hsUrl = getHeadshotUrl(p.Name);
 return (
 <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '4px 0', borderTop: '1px solid #f2f2f2', flexDirection: 'row-reverse' }}>
   <div style={{ width: '26px', height: '26px', borderRadius: '50%', overflow: 'hidden', flexShrink: 0, background: `${oppColor}18`, border: `2px solid ${i === 0 ? oppColor : '#eee'}` }}>
     {hsUrl ? <img src={hsUrl} alt={p.Name} style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top center', transform: 'scale(1.0) translateY(2px)' }} onError={e => { e.currentTarget.style.display='none'; }} />
     : <div style={{ width:'100%',height:'100%',display:'flex',alignItems:'center',justifyContent:'center' }}><span style={{ fontSize:'0.55rem',color:oppColor,fontWeight:'800' }}>{p.Name?.[0]}</span></div>}
   </div>
   <span style={{ flex: 1, fontSize: '0.72rem', fontWeight: i === 0 ? '800' : '500', color: '#111', textAlign: 'right' }}>{p.Name}</span>
   <span style={{ fontSize: '0.64rem', color: '#999' }}>{s?.pts}/{s?.reb}/{s?.ast}</span>
 </div>
 );
 })}
 </div>
 </div>
 </div>
 );
 })() : null;

 return (
 <div className="view-fade" style={{
   padding: '1rem 1.5rem 2rem',
   // The bracket is a fixed 1016px. Rather than dropping a narrow screen into
   // the top-left corner of something wider than it, scale the whole panel to
   // fit so the full picture is there the moment you arrive.
   maxWidth: '1072px', margin: '0 auto', minHeight: '100vh',
   zoom: !isMobile && viewportW < 1072 ? Math.max(0.5, viewportW / 1072) : 1,
 }}>

 {/* Header — dark playoff hero */}
 <div className="playoff-header" style={{
   background: 'linear-gradient(135deg, #1c1c1c 0%, #555555 35%, #a8a8a8 65%, #e8e8e8 100%)',
   borderRadius: '14px',
   // The desktop bracket is a fixed 1016px and scrolls sideways when the
   // viewport is narrower — a phone held landscape, say. Without matching that
   // width the header stops short of the bracket it belongs to.
   minWidth: isMobile ? undefined : '1016px',
   padding: '1.1rem 1.4rem',
   marginBottom: '1rem',
   display: 'flex',
   alignItems: 'center',
   gap: '1rem',
   position: 'relative',
   overflow: 'hidden',
   boxShadow: '0 4px 24px rgba(0,0,0,0.22)',
 }}>
   {/* Subtle radial glow */}
   <div style={{ position: 'absolute', top: '-40px', right: '60px', width: '200px', height: '200px', borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,200,50,0.07) 0%, transparent 70%)', pointerEvents: 'none' }} />
 <button onClick={() => setShowPlayoffs(false)} style={{ padding: '8px 20px', fontSize: '0.82rem', fontWeight: '800', borderRadius: '8px', border: 'none', cursor: 'pointer', background: 'rgba(255,255,255,0.95)', color: '#111', whiteSpace: 'nowrap', flexShrink: 0 }}>
 ← Around the League
 </button>
   {/* Season line and title centred on the bar, independent of the
       buttons either side. */}
   <div className="hdr-center" style={{ position: 'absolute', left: '50%', transform: 'translateX(-50%)', textAlign: 'center' }}>
     <div style={{ fontSize: '0.48rem', fontWeight: '800', letterSpacing: '0.2em', color: 'rgba(255,255,255,0.75)', textTransform: 'uppercase', marginBottom: '3px', textShadow: '0 1px 4px rgba(0,0,0,0.5)' }}>Postseason</div>
     <div style={{ fontSize: '1.4rem', fontWeight: '900', color: '#fff', letterSpacing: '-0.02em', lineHeight: 1, textShadow: '0 1px 6px rgba(0,0,0,0.55)' }}>NBA Playoffs</div>
   </div>
   <div className="hdr-spacer" style={{ flex: 1 }} />
 {playoffPhase < 4 ? (
 <button
 onClick={() => {
   const nextPhase = playoffPhase + 1;
   // Chain-run remaining rounds if: user not in playoffs, OR user eliminated this round
   const shouldChain = !userInPlayoffs || (userElimPhase !== null && nextPhase > userElimPhase);
   if (shouldChain) {
     setPlayoffAnimating(true);
     const runFrom = (phase) => {
       setTimeout(() => {
         const next = phase + 1;
         setPlayoffPhase(next);
         if (next >= 4) {
           setPlayoffAnimating(false);
         } else {
           setTimeout(() => runFrom(next), 900);
         }
       }, 600);
     };
     runFrom(playoffPhase);
   } else {
     advancePhase();
   }
 }}
 disabled={playoffAnimating}
 style={{
 padding: '8px 20px', fontSize: '0.82rem', fontWeight: '800', borderRadius: '8px',
 border: 'none', cursor: playoffAnimating ? 'default' : 'pointer',
 background: playoffAnimating ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.95)', color: '#111',
 transition: 'background 0.2s', whiteSpace: 'nowrap',
 }}
 >
 {playoffAnimating ? 'Simulating...' : (userInPlayoffs && userElimPhase === null && !userWon ? btnLabels[playoffPhase] : 'Simulate Playoffs')}
 </button>
 ) : gameMode === 'multiplayer' ? (
 <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
 {/* Host walked out — there is no lobby to run it back with, so Leave is the
     only way out. Promoted to the solid button since it's now the primary action. */}
 <button
 onClick={leaveLobby}
 style={lobbyData?.hostLeft ? {
 padding: '8px 20px', fontSize: '0.82rem', fontWeight: '800', borderRadius: '8px',
 border: 'none', cursor: 'pointer', whiteSpace: 'nowrap',
 background: 'rgba(255,255,255,0.95)', color: '#111',
 } : {
 padding: '8px 16px', fontSize: '0.78rem', fontWeight: '800', borderRadius: '8px',
 border: '1px solid rgba(255,255,255,0.35)', cursor: 'pointer', whiteSpace: 'nowrap',
 background: 'rgba(0,0,0,0.18)', color: '#fff', textShadow: '0 1px 4px rgba(0,0,0,0.6)',
 }}
 >
 Leave
 </button>
 {!lobbyData?.hostLeft && (
 <button
 onClick={toggleRematchReady}
 style={{
 padding: '8px 20px', fontSize: '0.82rem', fontWeight: '800', borderRadius: '8px',
 border: 'none', cursor: 'pointer', whiteSpace: 'nowrap',
 background: myRematchReady ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.95)',
 color: myRematchReady ? '#fff' : '#111', textShadow: myRematchReady ? '0 1px 4px rgba(0,0,0,0.4)' : 'none',
 }}
 >
 {myRematchReady ? `Ready · ${rematchReadyCount}/${lobbyPlayerCount}` : 'Run it back →'}
 </button>
 )}
 </div>
 ) : (
 <button
 onClick={resetGame}
 style={{
 padding: '8px 20px', fontSize: '0.82rem', fontWeight: '800', borderRadius: '8px',
 border: 'none', cursor: 'pointer', whiteSpace: 'nowrap',
 background: 'rgba(255,255,255,0.95)', color: '#111',
 }}
 >
 Play Again
 </button>
 )}
 </div>{/* end dark header */}

 {/* Head-to-head matchup preview — top of view on mobile only.
     Desktop tucks it into the bracket's empty center (see below). */}
 {isMobile && matchupCardEl}

 {/* Conference + round labels (desktop fan only) */}
 {!isMobile && (() => {
 const colW = 134, finW = 176, gap = 6;
 const sideW = colW * 3 + gap * 2;
 const totalW = sideW * 2 + finW + gap * 2;
 return (
   <div style={{ width: totalW, margin: '0 auto' }}>
     {/* Round labels */}
     <div style={{ display: 'flex', gap: `${gap}px`, marginBottom: '8px' }}>
       {['First Round','Conf Semis','Conf Finals','NBA Finals','Conf Finals','Conf Semis','First Round'].map((lbl, i) => (
         <div key={i} style={{
           width: i === 3 ? finW : colW,
           fontSize: '0.46rem', fontWeight: '900', textTransform: 'uppercase', letterSpacing: '0.12em',
           textAlign: 'center', padding: '0.4rem 0.5rem',
           background: '#f0f0f0', border: '1px solid #ddd', borderRadius: '6px',
           color: i === 3 ? '#b8860b' : '#555',
         }}>{lbl}</div>
       ))}
     </div>
   </div>
 );
 })()}

 {/* Full desktop fan bracket — horizontal, scores reveal per phase */}
 {!isMobile && (
 <div className="bracket-scroll"><div style={{ minWidth: 'max-content', margin: '0 auto', position: 'relative' }}>
 {/* Matchup preview, shrunk into the bracket's empty center-top space —
     mirrors where the champion card lands below the Finals. */}
 {matchupCardEl && (
 <div style={{ position: 'absolute', top: '4px', left: '50%', transform: 'translateX(-50%) scale(0.74)', transformOrigin: 'top center', width: '470px', zIndex: 3 }}>{matchupCardEl}</div>
 )}
 <div style={{ display: 'flex', gap: '6px', alignItems: 'flex-start', justifyContent: 'center' }}>

 {/* West R1 */}
 <BCol width={134} cards={wR1d.map((s, i) => (
 <MatchCard key={i}
 homeAbbr={s.home} awayAbbr={s.away}
 homeSeed={wSeedOf[s.home]} awaySeed={wSeedOf[s.away]}
 series={s} scoreVisible={playoffPhase >= 1} animDelay={i * 70}
 myAbbr={myAbbr} myTeamColor={myTeamColor} oppAbbrs={opponentAbbrSet}
 />
 ))} />

 {/* West Semis */}
 <BCol width={134} cards={[wR2[0], wR2[1]].map((s, i) => (
 <MatchCard key={i}
 homeAbbr={show(s.home, 1)} awayAbbr={show(s.away, 1)}
 homeSeed={wSeedOf[s.home]} awaySeed={wSeedOf[s.away]}
 series={s} scoreVisible={playoffPhase >= 2} animDelay={i * 90}
 myAbbr={myAbbr} myTeamColor={myTeamColor} oppAbbrs={opponentAbbrSet}
 />
 ))} />

 {/* West CF */}
 <BCol width={134} cards={[
 <MatchCard
 homeAbbr={show(wCF.home, 2)} awayAbbr={show(wCF.away, 2)}
 homeSeed={wSeedOf[wCF.home]} awaySeed={wSeedOf[wCF.away]}
 series={wCF} scoreVisible={playoffPhase >= 3}
 myAbbr={myAbbr} myTeamColor={myTeamColor} oppAbbrs={opponentAbbrSet}
 />
 ]} />

 {/* NBA Finals (center) */}
 <BCol width={176} cards={[
 <MatchCard
 homeAbbr={show(finals.home, 3)} awayAbbr={show(finals.away, 3)}
 homeSeed={seedOf(finals.home)} awaySeed={seedOf(finals.away)}
 series={finals} scoreVisible={playoffPhase >= 4}
 isFinals myAbbr={myAbbr} myTeamColor={myTeamColor} oppAbbrs={opponentAbbrSet}
 />
 ]} />

 {/* East CF */}
 <BCol width={134} cards={[
 <MatchCard
 homeAbbr={show(eCF.home, 2)} awayAbbr={show(eCF.away, 2)}
 homeSeed={eSeedOf[eCF.home]} awaySeed={eSeedOf[eCF.away]}
 series={eCF} scoreVisible={playoffPhase >= 3}
 myAbbr={myAbbr} myTeamColor={myTeamColor} oppAbbrs={opponentAbbrSet}
 />
 ]} />

 {/* East Semis */}
 <BCol width={134} cards={[eR2[0], eR2[1]].map((s, i) => (
 <MatchCard key={i}
 homeAbbr={show(s.home, 1)} awayAbbr={show(s.away, 1)}
 homeSeed={eSeedOf[s.home]} awaySeed={eSeedOf[s.away]}
 series={s} scoreVisible={playoffPhase >= 2} animDelay={i * 90}
 myAbbr={myAbbr} myTeamColor={myTeamColor} oppAbbrs={opponentAbbrSet}
 />
 ))} />

 {/* East R1 */}
 <BCol width={134} cards={eR1d.map((s, i) => (
 <MatchCard key={i}
 homeAbbr={s.home} awayAbbr={s.away}
 homeSeed={eSeedOf[s.home]} awaySeed={eSeedOf[s.away]}
 series={s} scoreVisible={playoffPhase >= 1} animDelay={i * 70}
 myAbbr={myAbbr} myTeamColor={myTeamColor} oppAbbrs={opponentAbbrSet}
 />
 ))} />
 </div>

 {/* Champion + FMVP — pulled up into the finals column's empty space */}
 {championCard && (
   <div style={{ display: 'flex', justifyContent: 'center', marginTop: '-8rem' }}>{championCard}</div>
 )}
 </div></div>
 )}

 {/* Vertical mobile bracket — hourglass: the West funnels down into the
     Finals, the East funnels back up. Cards wrap two-per-row instead of
     forcing a wide horizontal scroll. */}
 {isMobile && (() => {
   const confHeader = (name) => (
     <div style={{ fontSize: '0.62rem', fontWeight: '900', textTransform: 'uppercase', letterSpacing: '0.14em', color: '#555', textAlign: 'center', margin: '0.4rem 0 0.5rem' }}>{name}</div>
   );
   const RoundGroup = ({ label, gold, children }) => (
     <div style={{ marginBottom: '0.7rem' }}>
       <div style={{ fontSize: '0.5rem', fontWeight: '900', textTransform: 'uppercase', letterSpacing: '0.12em', color: gold ? '#b8860b' : '#999', textAlign: 'center', marginBottom: '6px' }}>{label}</div>
       <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 8px', justifyContent: 'center' }}>{children}</div>
     </div>
   );
   // s=series, seedMap for that conference, revealPhase gates the abbr (null=always),
   // scorePhase gates the win totals. Mirrors the desktop reveal cadence.
   const mc = (key, s, seedMap, revealPhase, scorePhase, finals = false) => (
     <MatchCard key={key}
       homeAbbr={revealPhase != null ? show(s.home, revealPhase) : s.home}
       awayAbbr={revealPhase != null ? show(s.away, revealPhase) : s.away}
       homeSeed={finals ? seedOf(s.home) : seedMap[s.home]}
       awaySeed={finals ? seedOf(s.away) : seedMap[s.away]}
       series={s} scoreVisible={playoffPhase >= scorePhase} isFinals={finals}
       myAbbr={myAbbr} myTeamColor={myTeamColor} oppAbbrs={opponentAbbrSet}
     />
   );
   return (
     <div style={{ maxWidth: '340px', margin: '0 auto' }}>
       {confHeader('Western Conference')}
       <RoundGroup label="First Round">{wR1d.map((s, i) => mc(i, s, wSeedOf, null, 1))}</RoundGroup>
       <RoundGroup label="Conf Semis">{[wR2[0], wR2[1]].map((s, i) => mc(i, s, wSeedOf, 1, 2))}</RoundGroup>
       <RoundGroup label="Conf Finals">{mc('wcf', wCF, wSeedOf, 2, 3)}</RoundGroup>

       {/* Centerpiece: Finals + champion */}
       <div style={{ background: '#fbfbfd', border: '1px solid #ececf2', borderRadius: '10px', padding: '0.7rem 0.5rem', margin: '0.4rem 0' }}>
         <RoundGroup label="NBA Finals" gold>{mc('finals', finals, null, 3, 4, true)}</RoundGroup>
         {championCard && <div style={{ display: 'flex', justifyContent: 'center', marginTop: '0.6rem' }}>{championCard}</div>}
       </div>

       {confHeader('Eastern Conference')}
       <RoundGroup label="Conf Finals">{mc('ecf', eCF, eSeedOf, 2, 3)}</RoundGroup>
       <RoundGroup label="Conf Semis">{[eR2[0], eR2[1]].map((s, i) => mc(i, s, eSeedOf, 1, 2))}</RoundGroup>
       <RoundGroup label="First Round">{eR1d.map((s, i) => mc(i, s, eSeedOf, null, 1))}</RoundGroup>
     </div>
   );
 })()}

 {/* Elimination toast overlay — centered, dismissible */}
 {elimVisible && !elimToastDismissed && (() => {
 const opponent = userElimSeries ? userElimSeries.winner : null;
 const myColor = TEAM_COLORS[myAbbr] || '#222';
 const lostIn = userElimRound ? roundNames[userElimRound] : null;
 const gamesStr = userElimSeries ? `${userElimSeries.series} in ${userElimSeries.games} game${userElimSeries.games === 1 ? '' : 's'}` : '';
 const elimLines = opponent ? [
 `That's a wrap. Eliminated in the ${lostIn}, ${gamesStr} by the ${TEAM_NAMES[opponent]}.`,
 `Season over. The ${TEAM_NAMES[opponent]} ended your run in the ${lostIn}, ${gamesStr}.`,
 `Knocked out in the ${lostIn}. The ${TEAM_NAMES[opponent]} win the series ${gamesStr}.`,
 ] : [
 `That's a wrap. Your team missed the playoffs this season.`,
 `Season over — you finished on the outside of the playoff picture.`,
 `No playoffs this year. There's always next season.`,
 ];
 const msg = elimLines[Math.abs(myAbbr.charCodeAt(0) + myAbbr.charCodeAt(1)) % elimLines.length];
 // A Finals loss ends the season outright — there's no next round to "keep
 // watching" for, so the footer reads differently than an earlier-round exit.
 const isFinalsLoss = userElimRound === 4;
 return (
 <div style={{
 position: 'fixed', inset: 0, zIndex: 200,
 display: 'flex', alignItems: 'center', justifyContent: 'center',
 pointerEvents: 'none',
 }}>
 <div style={{
 pointerEvents: 'auto',
 background: '#fff',
 borderRadius: '16px',
 padding: '1.4rem 1.6rem',
 maxWidth: '380px',
 width: '90vw',
 boxShadow: `0 8px 40px rgba(0,0,0,0.18), 0 0 0 1.5px ${myColor}40`,
 borderTop: `4px solid ${myColor}`,
 animation: 'none',
 position: 'relative',
 }}>
 <button
 onClick={() => setElimToastDismissed(true)}
 style={{ position: 'absolute', top: '10px', right: '12px', background: 'none', border: 'none', cursor: 'pointer', fontSize: '1.1rem', color: '#bbb', lineHeight: 1 }}
 >x</button>
 {/* Stacked and centred, so it reads as a dialog rather than a banner —
     the old side-by-side row left the message hanging off to one side. */}
 <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: '0.55rem', marginBottom: '0.75rem' }}>
 <img src={teamLogo(myAbbr)} alt={myAbbr} style={{ width: '44px', height: '44px', objectFit: 'contain', opacity: 0.6, flexShrink: 0 }} />
 <div>
 <div style={{ fontSize: '0.52rem', fontWeight: '900', textTransform: 'uppercase', letterSpacing: '0.16em', color: myColor, marginBottom: '3px' }}>Your Season is Over</div>
 <div style={{ fontSize: '0.88rem', fontWeight: '700', color: '#111', lineHeight: 1.4 }}>{msg}</div>
 </div>
 </div>
 {/* Finals loss: the message above already says it all, and the x in the
     corner closes the toast — skip the redundant footer row entirely. */}
 {!isFinalsLoss && (
 <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem', borderTop: '1px solid #f0f0f0', paddingTop: '0.65rem' }}>
 {opponent && <img src={teamLogo(opponent)} alt={opponent} style={{ width: '26px', height: '26px', objectFit: 'contain' }} />}
 {opponent && <div style={{ fontSize: '0.72rem', color: '#777' }}>The {TEAM_NAMES[opponent]} advance</div>}
 <button
 onClick={() => setElimToastDismissed(true)}
 style={{ marginLeft: '0.4rem', fontSize: '0.7rem', fontWeight: '700', padding: '4px 12px', borderRadius: '6px', background: '#f5f5f5', border: '1px solid #e0e0e0', cursor: 'pointer', color: '#444' }}
 >Keep watching</button>
 </div>
 )}
 </div>
 </div>
 );
 })()}

 {/* Confetti — only when the user's own team wins the title */}
 {titleConfetti && playoffPhase >= 4 && userWon && (
 <div style={{ position: 'fixed', inset: 0, zIndex: 290, pointerEvents: 'none', overflow: 'hidden' }}>
 {Array.from({ length: 90 }).map((_, i) => {
   const palette = [champColor, '#FFD700', '#ffffff', '#FF5A5F', '#4FC3F7', '#69F0AE', '#FF9F1C'];
   const color = palette[i % palette.length];
   const left = (i * 41) % 100;               // deterministic spread (stable across renders)
   const delay = ((i * 7) % 30) / 10;          // 0–3s stagger
   const dur = 2.8 + ((i * 13) % 22) / 10;     // 2.8–5.0s fall
   const w = 6 + (i % 5) * 2;
   const round = i % 3 === 0;
   return (
   <span key={i} style={{
     position: 'absolute', top: 0, left: `${left}%`,
     width: `${w}px`, height: `${round ? w : Math.round(w * 0.5)}px`,
     background: color, borderRadius: round ? '50%' : '1px',
     opacity: 0.9,
     animation: `confettiFall ${dur}s linear ${delay}s forwards`,
   }} />
   );
 })}
 </div>
 )}


 </div>
 );
 })()}
 </>
 )}
 </div>
 );
}
