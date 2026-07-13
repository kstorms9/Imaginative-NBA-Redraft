// Raw college stats for 2026 draft class — displayed on draft board with 🎓 badge.
// These are NOT used in simulation; deriveStats() uses the scaled archetype formula instead.
// Format: { pts, reb, ast, stl, blk, school }

const COLLEGE_STATS = {
  'AJ Dybantsa': {
    pts: 25.5, reb: 6.8, ast: 3.7, stl: 1.1, blk: 0.3,
    school: 'BYU',
  },
  'Darryn Peterson': {
    pts: 20.2, reb: 4.2, ast: 1.6, stl: 1.4, blk: 0.6,
    school: 'Kansas',
  },
  'Cameron Boozer': {
    pts: 22.5, reb: 10.2, ast: 4.1, stl: 1.4, blk: 0.6,
    school: 'Duke',
  },
  'Caleb Wilson': {
    pts: 19.8, reb: 9.4, ast: 2.7, stl: 1.5, blk: 1.4,
    school: 'North Carolina',
  },
  'Darius Acuff Jr.': {
    pts: 23.5, reb: 3.1, ast: 6.4, stl: 0.8, blk: 0.3,
    school: 'Arkansas',
  },
  'Keaton Wagler': {
    pts: 17.9, reb: 5.1, ast: 4.2, stl: 0.9, blk: 0.4,
    school: 'Illinois',
  },
  'Yaxel Lendeborg': {
    pts: 15.1, reb: 6.8, ast: 3.2, stl: 1.1, blk: 1.2,
    school: 'Michigan',
  },
  'Aday Mara': {
    pts: 12.1, reb: 6.8, ast: 2.4, stl: 0.5, blk: 2.6,
    school: 'Michigan',
  },
};

export function getCollegeStats(playerName) {
  if (!playerName) return null;
  return COLLEGE_STATS[playerName] || null;
}
