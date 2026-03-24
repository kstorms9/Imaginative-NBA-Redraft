import { useEffect, useState, useRef } from 'react';

import Papa from 'papaparse';

export default function Home() {
  const [players, setPlayers] = useState([]);
  const [filteredPlayers, setFilteredPlayers] = useState([]);
  const [positionFilter, setPositionFilter] = useState('All');
const [searchTerm, setSearchTerm] = useState('');
const [myTeam, setMyTeam] = useState([]);
const [draftTurn, setDraftTurn] = useState(0); // 0 = your turn
const [isDrafting, setIsDrafting] = useState(false);
// 30 slots, one per NBA team
const [aiTeams, setAiTeams] = useState(() =>
  Array.from({ length: 30 }, () => [])
);



const [userTeamIndex, setUserTeamIndex] = useState(null);
const [draftOrder, setDraftOrder] = useState([]);
const [currentPick, setCurrentPick] = useState(0);
const [userDraftPosition, setUserDraftPosition] = useState(null);

const getCurrentTeamIndex = () => {
  const totalPicksSoFar = myTeam.length + aiTeams.flat().length;
  return draftOrder[totalPicksSoFar];
};

const draftBoardRef = useRef(null);
const teamAbbreviations = [
  'ATL', 'BOS', 'BKN', 'CHA', 'CHI', 'CLE',
  'DAL', 'DEN', 'DET', 'GSW', 'HOU', 'IND',
  'LAC', 'LAL', 'MEM', 'MIA', 'MIL', 'MIN',
  'NOP', 'NYK', 'OKC', 'ORL', 'PHI', 'PHX',
  'POR', 'SAC', 'SAS', 'TOR', 'UTA', 'WAS'
];
const generateSnakeDraftOrder = () => {
  const baseOrder = [...Array(30).keys()].sort(() => Math.random() - 0.5);
  const fullOrder = [];

  for (let round = 0; round < 5; round++) {
    const order = round % 2 === 0 ? baseOrder : [...baseOrder].reverse();
    fullOrder.push(...order);
  }

  return { baseOrder, fullOrder };
};

const [baseDraftOrder, setBaseDraftOrder] = useState([]); // ← Add this useState near the top

const handleTeamSelection = (teamIndex) => {
  const { baseOrder, fullOrder } = generateSnakeDraftOrder();
  const userDraftPos = baseOrder.indexOf(teamIndex);

  setBaseDraftOrder(baseOrder);        // ← store the base order
  setDraftOrder(fullOrder);            // full 240-pick snake order
  setUserDraftPosition(userDraftPos);  // where user picks
  setUserTeamIndex(teamIndex);         // which team user picked
};





const handleDraft = (player) => {
  if (myTeam.length >= 5 || draftTurn !== 0) return;

  setMyTeam((prev) => [...prev, player]);
  setPlayers((prev) => prev.filter((p) => p.Name !== player.Name));
  setCurrentPick((prev) => prev + 1);
  setDraftTurn(1); // resume AI picks
};



  useEffect(() => {
  Papa.parse('/nba_fantasy_draft_players_1_240.csv', {
    header: true,
    download: true,
    complete: (results) => {
      // 1) Convert numeric fields from strings → numbers
      const parsed = results.data.map(p => ({
        ...p,
        Overall: parseFloat(p.Overall),               // ★ parse Overall as a Number
        "Winning DNA": p["Winning DNA"]               // ★ parse Winning DNA, if present
          ? parseFloat(p["Winning DNA"])
          : undefined
      }));

      // 2) Store the cleaned array in state
      const sorted = parsed.sort((a, b) => b.Overall - a.Overall);

setPlayers(sorted);
setFilteredPlayers(sorted);                    // now filters/sorts use real numbers
    }
  });
}, []);


    useEffect(() => {
    const filteredByPosition =
      positionFilter === 'All'
        ? players
        : players.filter((p) =>
            p.Position && p.Position.includes(positionFilter)
          );

    const filteredBySearch = filteredByPosition.filter((p) =>
      p.Name && p.Name.toLowerCase().includes(searchTerm.toLowerCase())
    );

    const sorted = filteredBySearch.sort((a, b) => b.Overall - a.Overall);
setFilteredPlayers(sorted);
  }, [positionFilter, players, searchTerm]);
const getBestFitForAi = (availablePlayers, aiRoster) => {
  const slotLabels = ['PG', 'SG', 'SF', 'PF', 'C'];

  // Build current slots (same logic as UI)
  const slots = Array(5).fill(null);

  const sortedRoster = [...aiRoster].sort((a, b) => b.Overall - a.Overall);

  sortedRoster.forEach((p) => {
    const positions = p.Position?.split('/') || [];
    for (const pos of positions) {
      const idx = slotLabels.indexOf(pos);
      if (idx !== -1 && !slots[idx]) {
        slots[idx] = p;
        break;
      }
    }
  });

  // Filter players who can ACTUALLY fit
  let candidates = availablePlayers.filter((p) => {
    if (!p.Position) return false;

    const positions = p.Position.split('/');

    return positions.some((pos) => {
      const idx = slotLabels.indexOf(pos);
      return idx !== -1 && !slots[idx];
    });
  });

  // If somehow no one fits, fallback to best available
  if (candidates.length === 0) {
    candidates = availablePlayers;
  }

  // Always take highest OVR
  candidates.sort((a, b) => b.Overall - a.Overall);

  return candidates[0];
};


useEffect(() => {
  if (!draftOrder.length || currentPick >= draftOrder.length) {
    setIsDrafting(false); // hide UI after all picks are done
    return;
  }

  const teamIndex = draftOrder[currentPick];

  // If it's the user's turn, hand control back
  if (teamIndex === userTeamIndex) {
    setDraftTurn(0);
    return;
  }

  const timer = setTimeout(() => {
    const roster = aiTeams[teamIndex] || [];
    const pick = getBestFitForAi(players, roster);

    if (!pick) {
      setCurrentPick((pc) => pc + 1);
      return;
    }

    // Update AI team roster
    const updated = [...aiTeams];
    updated[teamIndex] = [...roster, pick];
    setAiTeams(updated);

    // Remove the player from pool
    setPlayers((pl) => pl.filter((p) => p.Name !== pick.Name));

    // Advance pick
    setCurrentPick((pc) => pc + 1);
    setDraftTurn(1);
  }, 150);

  return () => clearTimeout(timer);
}, [draftTurn, currentPick, players, draftOrder, aiTeams, userTeamIndex]);
// ── Projection logic: runs once draft is over ──
const draftFinished = draftOrder.length > 0 && currentPick >= draftOrder.length;

const projections = draftFinished
  ? (() => {
      const allRosters = [
        { abbr: teamAbbreviations[userTeamIndex], roster: myTeam },
       ...aiTeams
  .filter((_, i) => i !== userTeamIndex)
  .map((rt, i) => ({

          abbr: teamAbbreviations[
  i < userTeamIndex ? i : i + 1
],

          roster: rt
        }))
      ];

      const avg = (arr, key) =>
        arr.length
          ? arr.reduce((sum, p) => sum + parseFloat(p[key] || 0), 0) / arr.length
          : 0;

      const proj = allRosters.map(({ abbr, roster }) => {
        const meanOvr = avg(roster, 'Overall');
        const meanDNA = avg(roster, 'Winning DNA');
        const dnaScaled = meanDNA * meanOvr;
        const noise = (Math.random() - 0.5) * 5;
        const score = meanOvr * 0.7 + dnaScaled * 0.3 + noise;
        return { abbr, score };
      });

      proj
        .sort((a, b) => b.score - a.score)
        .forEach((team, idx) => {
          team.finish = idx + 1;
        });

      return proj;
    })()
  : [];
// ── End projection logic ──









  const positions = ['All', 'PG', 'SG', 'SF', 'PF', 'C'];


const getPickNumber = (teamDraftPosition, pickIndex) => {
  return teamDraftPosition + pickIndex * 30 + 1;
};




  return (
  <div style={{ padding: '2rem' }}>
    {userTeamIndex === null ? (
      <>
        <h1 style={{ fontSize: '2rem', marginBottom: '1rem' }}>Select Your Team</h1>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: '1rem' }}>
        {teamAbbreviations.map((abbr, index) => (
  <div
    key={index}
    onClick={() => handleTeamSelection(index)}

    style={{
      border: '2px solid #ccc',
      borderRadius: '8px',
      padding: '1rem',
      textAlign: 'center',
      fontWeight: 'bold',
      fontSize: '1.2rem',
      cursor: 'pointer',
      backgroundColor: '#f9f9f9'
    }}
  >
    {abbr}
  </div>
))}

        </div>
      </>
    ) : (

      <>
        {/* 🟢 User's pick interface — only when it's their turn */}
     {draftTurn === 0 && (
  <>
    <h1 style={{ fontSize: '2rem', fontWeight: 'bold' }}>NBA Fantasy Draft</h1>
    <div style={{ marginBottom: '20px' }}>
      <h2 style={{ fontSize: '1.5rem', marginBottom: '10px' }}>My Team</h2>
      {myTeam.length === 0 ? (
        <p>No players drafted yet.</p>
      ) : (
        <ul>
          {myTeam.map((player, index) => (
            <li key={index}>
              {player.Name} – {player.Position} – {player.Overall} OVR
            </li>
          ))}
        </ul>
      )}
    </div>

    <input
      type="text"
      placeholder="Search by player name..."
      value={searchTerm}
      onChange={(e) => setSearchTerm(e.target.value)}
      style={{
        marginBottom: '10px',
        padding: '8px',
        width: '100%',
        maxWidth: '300px',
        fontSize: '16px'
      }}
    />

    <div style={{ margin: '1rem 0' }}>
      {positions.map((pos) => (
        <button
          key={pos}
          onClick={() => setPositionFilter(pos)}
          style={{
            marginRight: '10px',
            padding: '8px 12px',
            borderRadius: '5px',
            border: '1px solid #888',
            backgroundColor: positionFilter === pos ? '#222' : '#fff',
            color: positionFilter === pos ? '#fff' : '#000',
            cursor: 'pointer'
          }}
        >
          {pos}
        </button>
      ))}
    </div>

    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))',
        gap: '1rem'
      }}
    >
      {filteredPlayers.map((player, index) => (
        <div
          key={index}
onClick={() => {
  const slotLabels = ['PG', 'SG', 'SF', 'PF', 'C'];

  // Build current slots like your board does
  const slots = Array(5).fill(null);

  const sortedPlayers = [...myTeam].sort((a, b) => b.Overall - a.Overall);

  sortedPlayers.forEach((p) => {
    const positions = p.Position?.split('/') || [];
    for (const pos of positions) {
      const idx = slotLabels.indexOf(pos);
      if (idx !== -1 && !slots[idx]) {
        slots[idx] = p;
        break;
      }
    }
  });

  // Now check if NEW player can fit into any open slot
  const playerPositions = player.Position.split('/');

  const canFit = playerPositions.some(pos => {
    const idx = slotLabels.indexOf(pos);
    return idx !== -1 && !slots[idx];
  });

  // 🚫 If player cannot fit anywhere → block
  if (!canFit) return;

  handleDraft(player);
}}


          style={{
            border: '1px solid #ccc',
            padding: '1rem',
            borderRadius: '8px',
            cursor: 'pointer',
            backgroundColor: '#f9f9f9'
          }}
        >
          <h2>{player.Name}</h2>
          <p>
            {player.Position} | {player.Overall} OVR
          </p>
          <p>{player.Archetype}</p>
          {player['Winning DNA'] && (
            <p style={{ fontSize: '0.9rem', color: '#666' }}>
              {player['Winning DNA']} Winning DNA
            </p>
          )}
        </div>
      ))}
    </div>
  </>
)}

      </>
    )}


                {/* ✅ DRAFT BOARD STARTS HERE */}
      <div
        ref={draftBoardRef}
        style={{
          marginTop: '2rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(6, 1fr)',
          gap: '0.75rem',
          height: 'calc(100vh - 150px)',
          overflow: 'hidden',
        }}
      >
        {baseDraftOrder.map((teamIndex, pickPosition) => {
         const abbr = teamAbbreviations[teamIndex];
const isUser = teamIndex === userTeamIndex;
// For user, use myTeam; otherwise, use aiTeams[teamIndex] directly
const teamArray = isUser ? myTeam : aiTeams[teamIndex] || [];


      const slotLabels = ['PG', 'SG', 'SF', 'PF', 'C'];
const slots = Array(5).fill(null);
          if (teamArray) {
            const sortedPlayers = [...teamArray].sort((a, b) => b.Overall - a.Overall);
            sortedPlayers.forEach((player) => {
              const positions = player.Position?.split('/') || [];
              let placed = false;
              for (const pos of positions) {
                const slotIndex = slotLabels.indexOf(pos);
                if (slotIndex !== -1 && !slots[slotIndex]) {
                  slots[slotIndex] = player;
                  placed = true;
                  break;
                }
              }
            });
          }

          return (
            <div
              key={teamIndex}
              style={{
                border: '1px solid #aaa',
                borderRadius: '6px',
                padding: '0.5rem',
                fontSize: '0.75rem',
                backgroundColor: '#f4f4f4',
                display: 'flex',
                flexDirection: 'column',
                height: '100%',
                overflowY: 'auto',
              }}
            >
              <strong style={{ marginBottom: '0.25rem', fontSize: '0.8rem' }}>
                Pick {pickPosition + 1}: {abbr}
                {isUser ? ' (You)' : ''}
              </strong>

              {isUser && draftTurn === 0 && !isDrafting ? (
                <button
                  onClick={() => setIsDrafting(true)}
                  style={{
                    marginTop: '1rem',
                    padding: '0.5rem',
                    fontSize: '0.9rem',
                    cursor: 'pointer',
                  }}
                >
                  Draft Player
                </button>
              ) : (
                <ul style={{ margin: 0, paddingLeft: '1rem' }}>
                  {slots.map((player, i) => (
                    <li key={i}>
                      <strong>{slotLabels[i]}: </strong>
                      {player
                        ? `${player.Name} – ${player.Position} – ${player.Overall} OVR`
                        : '—'}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>  {/* closes the draft-board grid */}

           {/* ✅ DRAFT BOARD ENDS HERE */}

      {draftFinished && (
        <div style={{ marginTop: '2rem' }}>
          <h2>🏆 Projected Season Finish</h2>
          <ul>
            {projections.map(({ abbr, finish }) => (
              <li key={abbr}>
                <strong>
                  {finish}
                  {finish === 1
                    ? 'st'
                    : finish === 2
                    ? 'nd'
                    : finish === 3
                    ? 'rd'
                    : 'th'}
                </strong>
                : {abbr}
              </li>
            ))}
          </ul>
        </div>
      )}

    </div>
  );s
}