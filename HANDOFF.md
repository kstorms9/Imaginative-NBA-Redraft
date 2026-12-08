# MY 5 — handoff

Written for a Claude session (or person) picking this up on a fresh clone with no
conversation history. Everything below was verified against the code, the live
database and the deployed site, not recalled.

**Live:** https://my5nba.vercel.app
**Repo:** `kstorms9/Imaginative-NBA-Redraft`, working branch `my5-multiplayer-and-sim-fixes`
**Firebase project:** `nba-fantasy-draft-45752`
**Vercel project:** `my5nba`

---

## 1. What it is

A browser game. You draft five NBA players — from the whole league, not one team —
against 29 AI GMs or against friends in a live lobby, then simulate an 82-game
season and the playoffs and chase a title.

### Stack

- **Next.js 16** (pages router, Turbopack) + **React 19**
- **Firebase Realtime Database** for multiplayer, accounts and saved titles
- **Firebase Anonymous Auth** — every visitor gets an invisible uid on load
- **Vercel** hosting, **@vercel/analytics** for traffic
- No CSS framework; everything is inline styles plus one `<style jsx global>` block

### Layout

```
pages/index.js          ~4,500 lines. Essentially the whole app.
pages/_app.js           <title>, viewport, Analytics
pages/_document.js      meta description, OG/Twitter tags, favicon
pages/api/headshot.js   server-side proxy for player headshots
pages/api/stats.js      live 2026-27 per-game stats from ESPN, CDN-cached 24h
lib/firebase.js         Firebase init + anonymous auth. CONFIG LIVES HERE (see §4)
lib/playerStats.js      live stats store + bundled 2025-26 fallback lines
lib/playerHeadshots.js  name -> NBA player id (or ESPN id), for headshot URLs
lib/shareCard.js        html2canvas share image (built, not wired to any button)
components/ErrorBoundary.js
database.rules.json     security rules — the real access control
firebase.json/.firebaserc  so `firebase deploy --only database` works
public/nba_fantasy_draft_players_1_240.csv   the draft pool (216 players)
public/logos/*.png      30 team logos, self-hosted
```

`pages/index.js` is one enormous component. That is deliberate so far — splitting it
is a real project, not a tidy-up, because almost everything shares state.

### How the draft works

- `generateSnakeDraftOrder()` — 5 rounds × 30 teams, snake order, 150 picks.
- A lineup is five slots: `LINEUP_LABELS = ['G','G','G/F','F','C']` for display,
  `LINEUP_SLOTS = ['PG','SG','SF','PF','C']` for position matching.
- `aiBestPick()` picks for AI teams using a per-team tendency
  (`generateTendencies()`, e.g. guard-heavy) plus `TENDENCY_BOOSTS`.
- You click a player, then click a slot. **The slot you choose is recorded with the
  pick** (`slotIndex`) and is authoritative — see the gotcha in §5.

### Live stats (added Dec 2026)

- `/api/stats` pulls every player's 2026-27 per-game line from ESPN's public
  `byathlete` feed (`season=2027`). `Cache-Control: s-maxage=86400`, so ESPN is hit
  about once a day. NBA.com's stats API does not respond to automated requests.
- The page fetches it on load and calls `setLiveStats()`. Live lines win, except
  under 5 games played (`MIN_LIVE_GAMES`), where the bundled 2025-26 line is used
  if one exists. Live lines are NOT blended with the archetype estimate.
- Multiplayer: the host writes the pool's live lines to `lobbies/<code>/liveStats`
  (a JSON string) so every client sims from identical numbers. Needs the
  `liveStats` rule in `database.rules.json` to be published.
- Luka and Jokic are scaled down by `STAR_DAMPEN` multipliers; the 2026 rookie
  projections in `STAT_OVERRIDES` apply only until a rookie has live stats.
- The draft screen shows "2026-27 stats · updated <date>".

### How the sim works

Deterministic from a per-lobby `simSalt`, so every client computes identical
results without sending them over the wire:

- `deriveStats()` — real stats from `lib/playerStats.js`, falling back to an
  archetype profile for players with little or no data.
- `_simStats()` — scales a player's line by role (star/starter) and context
  (regular/playoffs), seeded by name hash + salt.
- `teamPowerRating()` → `ratingToWinPct()` → `simulateWins()` for the 82-game season.
- Playoffs run round by round; `generatePlayoffMomentum()` adds series variance.
- `generateTeamSummary()` writes the season recap from templates (not an LLM).
- All-NBA selection weights: points ×1.0, assists ×0.75, rebounds ×0.7, steals ×1.8,
  blocks ×1.3, overall ×0.33, team wins ×0.15, plus a ±6 per-name nudge. MVP is
  guaranteed First Team and positions are enforced (2G/2F/1C).

### How multiplayer works

Firebase Realtime Database, host-authoritative:

- `createLobby()` makes a 6-character code; `joinLobby()` joins by code (max 4).
- Lobby lifecycle: `waiting` → `team_selection` → `drafting`.
- **The host's browser is the game server**: it writes AI picks on a 150ms Web
  Worker metronome (`aiTickRef`) and auto-drafts for anyone who stalls past the
  30s clock.
- Every client mirrors Firebase. `rebuildFromPicks()` reconstructs all rosters
  from the pick list on every snapshot — it is the single source of truth for
  what is on screen.
- If the host leaves, the role migrates to another player (lowest uid still
  present) and the draft continues. `hostLeft` blocks the rematch.

### Accounts

- Name + 4-digit PIN. No email, no OAuth.
- `usernames/<lowercased name>` holds `{ owner: uid, pin }`. **The write is the
  check**: the rules only accept it if the name is unclaimed or the PIN matches,
  so creating and logging in are the same operation and a wrong PIN is rejected
  server-side.
- Titles live at `users/<name>/history` — keyed by *name*, not uid, which is what
  lets them follow you to another device.
- Guests get a `Guest-####` name, claim nothing and save nothing.

---

## 2. State of play

### Working and verified

- Solo: draft → season → playoffs → title, with history saved
- Multiplayer: lobby, team select, live draft, auto-pick on timeout, host migration
- Accounts: sign up, log in from another browser, rename (carries titles), log out
- Anti-cheat: rules tie every write to an identity (see §5)
- Mobile: portrait is blocked with a rotate prompt; panels scale to fit landscape
- Deployed, Google Search Console verified, sitemap + robots live

### Half-done / known gaps

- **Player stat sweep — superseded by live stats** (see above); the note below is
  about the bundled 2025-26 fallback table only.
- **Player stat sweep — started and dropped.** `lib/playerStats.js` holds real
  2025-26 per-game lines. **40 of ~209 were verified** against live sources (top 25
  scorers + 15 role players) and all 40 matched. The rest are unverified. One error
  was found and fixed this way (Deandre Ayton was 16.3/8.1/1.8, actually
  12.5/8.0/0.8). Basketball Reference — which the file header cites — now blocks
  automated reads, so verification went through StatMuse 25 at a time. **4 lines are
  explicitly estimated** (injured players): Haliburton, Lillard, Kyrie, VanVleet.
- **Never tested end to end:** the rematch / "Run it back" flow; 3–4 player lobbies
  (only ever 2); the season/playoff sync across multiple humans.
- **`lib/shareCard.js`** is written but not wired to any UI.
- **Expired lobbies are never deleted automatically.** All 146 were purged by hand on
  2026-12-07 (backup in `~/my5nba-db-backups/` on the Mac that did it). Clients can't
  list `/lobbies`, so automatic cleanup needs a scheduled Cloud Function (Blaze
  plan) or a server job with admin credentials. Manual purge: download `/lobbies`,
  build `{code: null}` for every lobby older than 12h, then
  `firebase database:update /lobbies <file> --force`.
- **A few unused locals remain** in `pages/index.js` (`lobbyScreen`, `summary`,
  `starUrl`, `starS`, `isHost`, `starUrlOf`, `totalRating`). Harmless. Note that a
  bare ESLint config will also flag `MatchCard`, `Row`, `BCol` and `TitlesBadge` —
  those are false positives, they are used in JSX.

### Known bugs / open to-dos

- **Duplicate names cleaned up 2026-12-07**: `dgg`, `e`, `shaiiiiiiiiii` and the
  old-format `shaiiiiiiiii` were deleted (none held titles).
- **Rejoining after a disconnect (added 2026-12-07).** A dropped connection is no
  longer final. The `onDisconnect` handler removes the player but also writes
  `playerLeft/<uid> = {name, teamIndex, at}`; an explicit Leave writes nothing with a
  team, so it stays final. Two ways back:
  1. *Connection blip, page still open* — the lobby listener sees itself missing
     from `players` and writes itself back (`rejoinLobby`): into its recorded team
     mid-draft, or with no team in the waiting room or at team pick.
  2. *Page reloaded / phone app killed* — the active lobby code is kept in
     localStorage (`my5_active_lobby`); the mode picker shows a "Rejoin your draft"
     button while that draft is still running (`resumeLobby`). It takes a second or
     two to appear, because it reads the lobby first.
  The rules let a player be added mid-draft only for the team index recorded in
  their own `playerLeft` entry, which also closes the old gap where anyone holding
  the code could walk into a running draft. A player who rejoins gets their AI
  auto-picks from while they were gone. Tested 2026-12-07 with 3–4 tabs: mid-draft
  drop and return, reload and Rejoin, manual pick after rejoining, rematch, and drop
  at team pick; the season, MVP, bracket and champion matched on every client.
- **The host can still cheat.** The host writes AI picks, so the rules must let it
  write any pick. Closing that needs a Cloud Function doing the drafting.
- **4-player cap is client-side only** — the rules language cannot count children
  (see §5).

---

## 3. Running and deploying

### Local

```bash
npm install
npm run dev          # http://localhost:3000
```

**Testing multiplayer on one machine:** open a second tab at
`http://localhost:3000/?newplayer`. That gives the tab its own identity, kept in
session storage (it survives a reload of that tab, which rejoin testing needs, but
not a new tab), so it counts as a different player. Without it, every tab in a
browser profile shares one anonymous uid and is the same person. A `?newplayer` tab
also always asks for a fresh username.

In development only, `window.__my5net.offline()` / `.online()` drops and restores the
tab's database connection, to test a disconnect without reloading. Editing
`lib/firebase.js` while test tabs are open makes hot reload leave them with stale
listeners; reload the tabs afterwards.

### Deploy the app

```bash
npx vercel login                     # only if the saved login has expired
npx vercel --yes --prod              # builds and deploys
```

`my5nba.vercel.app` was added as a project domain on 2026-12-07, so production deploys
should now move it on their own; before that a manual `vercel alias set` was needed
every time. If it ever lags, run `npx vercel alias set <deployment-url> my5nba.vercel.app`.
**Always verify
the live bundle rather than trusting the deploy output:**

```bash
curl -s https://my5nba.vercel.app -o /tmp/l.html
for s in $(grep -oE '/_next/static/[^"]+\.js' /tmp/l.html | sort -u); do
  curl -s "https://my5nba.vercel.app$s"; done > /tmp/b.js
grep -c "some string you just added" /tmp/b.js
```

Search for the *minified* form. Source formatting (`width: '84%'`) will not be in
the bundle; the value (`84%`) will be.

### Deploy the database rules

```bash
npx firebase-tools@latest login      # only if expired
npx firebase-tools@latest deploy --only database
```

**Rules are not part of the Vercel deploy.** Publishing them hits local *and* live
instantly, with no build step. This is the one change that can affect real users the
moment it is made.

### Read live data (admin, bypasses rules)

```bash
npx firebase-tools@latest database:get /usernames
npx firebase-tools@latest database:get /users
npx firebase-tools@latest database:get /lobbies --shallow
```

This is the fastest way to debug a live multiplayer problem — a reported bug was
diagnosed in one shot by reading the actual pick data instead of guessing.

---

## 4. Environment variables

**There are none. The app reads zero environment variables.**

- `grep -rn "process.env" pages lib` returns nothing.
- The Firebase config — apiKey, authDomain, databaseURL, projectId, storageBucket,
  messagingSenderId, appId — is **hardcoded in `lib/firebase.js`**, which is
  committed. A fresh clone has everything it needs.
- `.env.local` exists but contains only `VERCEL_OIDC_TOKEN`, which the Vercel CLI
  generates for itself and the app never reads. It is gitignored and **does not need
  copying to a new machine.**

That is deliberate, not an oversight: Firebase web config is public by design — it
ships in the client bundle of every Firebase web app regardless of how it is
injected. `database.rules.json` is the actual security boundary.

**What a new machine does need:** `npx vercel login` and
`npx firebase-tools@latest login`. Both are interactive browser approvals.

---

## 5. Decisions and gotchas

**`git push` fails with HTTP 400.** The first push of this branch died with
`RPC failed; HTTP 400` and `send-pack: unexpected disconnect`. Retry with:

```bash
git -c http.postBuffer=524288000 -c http.version=HTTP/1.1 push -u origin <branch>
```

That worked immediately. The repo is only 11MB, so it is the HTTP/2 transfer, not size.

**There is a second, unrelated repo.** `kstorms9/NBA-Fantasy-Draft` exists but is
*not* this project — one "Initial commit" from 2025-05-08 with zero shared history.
This project lives in `kstorms9/Imaginative-NBA-Redraft`. Do not confuse them.

**Vercel is probably not git-connected.** Every deploy so far has been `vercel --prod`
from the local directory. Pushing to GitHub does not deploy anything.

**Rules reject unlisted keys silently.** The lobby node uses `"$other": false`, so
writing a field that is not on the allowlist fails with *no error* — it looks like a
stalled draft. Three separate features were debugged for far too long because of
this. **Add the key to `database.rules.json` and publish before writing it.**

**The rules language has no `numChildren()`.** Firebase rejects it at deploy. There
is no way to count children, so caps like "max 4 players" can only live in the client.

**Three places build a lineup, and they must agree.** Your own board, other teams on
the draft board, and the roster popup in the standings. All three now honour each
player's recorded `slotIndex`; only AI teams get the positional `buildSlots()`
layout. This was fixed three times in three sittings because each screen was found
separately — **if lineups look wrong again, check all three.**

**Occupancy comes from the on-screen lineup, not from the server's picks.** The
server copy lags a rearrangement made a moment ago, which caused picks to land in
the wrong slot right after reorganising.

**One anonymous identity per browser profile.** Two normal tabs are the same player.
Use `?newplayer` or a separate profile.

**Local and live share one database.** Testing on localhost uses the same accounts,
usernames and lobbies as real users. Names claimed while testing are claimed for real.

**Breakpoints are width-based, but a landscape phone is wide and short** (844×390).
There is a separate `@media (max-height: 560px)` block for that. Also note:
`.fs-overlay` is a *column* flex (so vertical = `justify-content`) while
`.modal-scroll` is a *row* (vertical = `align-items`). Using the wrong one shoves a
panel sideways.

**Panels scale to fit** via `fitZoom(designWidth)` rather than reflowing, because
several are built at a fixed width (bracket 1016px, draft board 1240px, team grid
1080px). The playoff header is pinned to 1072px so it spans the bracket exactly.

**Anonymous auth must stay enabled** in the Firebase console, and the deployed domain
must be in **Authentication → Settings → Authorized domains**. If sign-in breaks
everywhere at once with "Still connecting", that list is the first thing to check.

**Live data as of this writing:** 13 accounts / 11 distinct people, 3 with titles,
~146 lobbies all time (purged 2026-12-07).

---

## Verify before you trust

This file was accurate when written. If something here contradicts the code, the
code wins — check it and fix this file.
