// Live 2026-27 per-game stats for every NBA player, from ESPN's public stats feed.
//
// Vercel's CDN caches the response for a day, so ESPN is hit about once a day per
// region no matter how many people play. If ESPN fails, the client keeps the
// bundled 2025-26 lines in lib/playerStats.js.
//
// Response: { season, fetchedAt, players: { [espnName]: [pts, reb, ast, stl, blk, games] } }

const SEASON = 2027; // ESPN labels a season by the year it ends: 2027 = 2026-27
const ESPN_URL =
  'https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/statistics/byathlete' +
  `?region=us&lang=en&contentorigin=espn&isqualified=false&limit=1000&season=${SEASON}&seasontype=2` +
  '&sort=offensive.avgPoints%3Adesc';

// ESPN returns each stat category as parallel `names` / `totals` arrays.
function pick(categories, catName, statName) {
  const cat = categories.find((c) => c.name === catName);
  const i = cat ? cat.names.indexOf(statName) : -1;
  if (!cat || i < 0) return null;
  const v = parseFloat(cat.athleteValues?.[i] ?? cat.totals?.[i]);
  return Number.isFinite(v) ? v : null;
}

export default async function handler(req, res) {
  try {
    const r = await fetch(ESPN_URL, { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error(`ESPN ${r.status}`);
    const json = await r.json();
    const defs = json.categories || [];

    const players = {};
    for (const a of json.athletes || []) {
      // Attach the category definitions so pick() can find stats by name.
      const cats = (a.categories || []).map((c) => ({
        name: c.name,
        names: defs.find((d) => d.name === c.name)?.names || [],
        totals: c.totals,
      }));
      const line = [
        pick(cats, 'offensive', 'avgPoints'),
        pick(cats, 'general', 'avgRebounds'),
        pick(cats, 'offensive', 'avgAssists'),
        pick(cats, 'defensive', 'avgSteals'),
        pick(cats, 'defensive', 'avgBlocks'),
        pick(cats, 'general', 'gamesPlayed'),
      ];
      const name = a.athlete?.displayName;
      if (name && line.every((v) => v !== null) && line[5] > 0) players[name] = line;
    }
    if (Object.keys(players).length < 100) throw new Error('ESPN returned too few players');

    res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=3600');
    res.status(200).json({ season: '2026-27', fetchedAt: new Date().toISOString(), players });
  } catch (e) {
    // Short cache on failure so a blip doesn't pin the fallback for a whole day.
    res.setHeader('Cache-Control', 'public, s-maxage=300');
    res.status(502).json({ error: String(e.message || e) });
  }
}
