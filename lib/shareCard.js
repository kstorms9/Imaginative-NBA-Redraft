const TEAM_NAMES = {
  ATL:'Atlanta Hawks',BOS:'Boston Celtics',BKN:'Brooklyn Nets',CHA:'Charlotte Hornets',
  CHI:'Chicago Bulls',CLE:'Cleveland Cavaliers',DAL:'Dallas Mavericks',DEN:'Denver Nuggets',
  DET:'Detroit Pistons',GSW:'Golden State Warriors',HOU:'Houston Rockets',IND:'Indiana Pacers',
  LAC:'LA Clippers',LAL:'Los Angeles Lakers',MEM:'Memphis Grizzlies',MIA:'Miami Heat',
  MIL:'Milwaukee Bucks',MIN:'Minnesota Timberwolves',NOP:'New Orleans Pelicans',
  NYK:'New York Knicks',OKC:'Oklahoma City Thunder',ORL:'Orlando Magic',PHI:'Philadelphia 76ers',
  PHX:'Phoenix Suns',POR:'Portland Trail Blazers',SAC:'Sacramento Kings',SAS:'San Antonio Spurs',
  TOR:'Toronto Raptors',UTA:'Utah Jazz',WAS:'Washington Wizards',
};
const TEAM_COLORS = {
  ATL:'#C8102E',BOS:'#007A33',BKN:'#333',CHA:'#1D1160',CHI:'#CE1141',
  CLE:'#860038',DAL:'#00538C',DEN:'#0E2240',DET:'#C8102E',GSW:'#1D428A',
  HOU:'#CE1141',IND:'#002D62',LAC:'#C8102E',LAL:'#552583',MEM:'#5D76A9',
  MIA:'#98002E',MIL:'#00471B',MIN:'#0C2340',NOP:'#0C2340',NYK:'#006BB6',
  OKC:'#007AC1',ORL:'#0077C0',PHI:'#006BB6',PHX:'#1D1160',POR:'#E03A3E',
  SAC:'#5A2D81',SAS:'#888',TOR:'#CE1141',UTA:'#002B5C',WAS:'#002B5C',
};
const LOGO_ABBR = {
  ATL:'atl',BOS:'bos',BKN:'bkn',CHA:'cha',CHI:'chi',CLE:'cle',DAL:'dal',DEN:'den',
  DET:'det',GSW:'gs',HOU:'hou',IND:'ind',LAC:'lac',LAL:'lal',MEM:'mem',MIA:'mia',
  MIL:'mil',MIN:'min',NOP:'no',NYK:'ny',OKC:'okc',ORL:'orl',PHI:'phi',PHX:'phx',
  POR:'por',SAC:'sac',SAS:'sa',TOR:'tor',UTA:'utah',WAS:'wsh',
};

function hexToRgb(hex) {
  const h = (hex||'#888').replace('#','');
  return { r:parseInt(h.slice(0,2),16)||136, g:parseInt(h.slice(2,4),16)||136, b:parseInt(h.slice(4,6),16)||136 };
}
function proxy(url) {
  if (!url) return null;
  return `/api/headshot?url=${encodeURIComponent(url)}`;
}
function loadImg(src) {
  return new Promise(res => {
    if (!src) return res(null);
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => res(null);
    img.src = src;
  });
}
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x+r,y); ctx.lineTo(x+w-r,y); ctx.quadraticCurveTo(x+w,y,x+w,y+r);
  ctx.lineTo(x+w,y+h-r); ctx.quadraticCurveTo(x+w,y+h,x+w-r,y+h);
  ctx.lineTo(x+r,y+h); ctx.quadraticCurveTo(x,y+h,x,y+h-r);
  ctx.lineTo(x,y+r); ctx.quadraticCurveTo(x,y,x+r,y);
  ctx.closePath();
}

export async function generateShareCard({
  userAbbr, userWins, userLosses, userWon, confLabel,
  champion, mvpName, mvpPts, mvpReb, mvpAst, mvpHeadshotUrl, finalsResult,
  logoUrl, // passed from index.js via teamLogo()
}) {
  const S = 2;
  const W = 400;
  const H = 440;
  const P = 28;

  const canvas = document.createElement('canvas');
  canvas.width = W*S; canvas.height = H*S;
  const ctx = canvas.getContext('2d');
  ctx.scale(S, S);

  const cardAbbr = champion || userAbbr;
  const col = TEAM_COLORS[cardAbbr] || '#555';
  const { r, g, b } = hexToRgb(col);

  // ── Background — exact match to champ modal ──
  ctx.fillStyle = '#131313';
  ctx.fillRect(0,0,W,H);
  const bg = ctx.createLinearGradient(0,0,W*0.8,H*0.6);
  bg.addColorStop(0,   `rgba(${r},${g},${b},0.55)`);
  bg.addColorStop(0.45,`rgba(${r},${g},${b},0.33)`);
  bg.addColorStop(1,   'rgba(0,0,0,0)');
  ctx.fillStyle = bg; ctx.fillRect(0,0,W,H);

  // Card border
  rr(ctx,1,1,W-2,H-2,18);
  ctx.strokeStyle=`rgba(${r},${g},${b},0.33)`; ctx.lineWidth=1.5; ctx.stroke();

  // ── Top label ──
  ctx.fillStyle='rgba(255,255,255,0.4)';
  ctx.font='bold 8px system-ui'; ctx.textAlign='center';
  ctx.letterSpacing='2.5px';
  ctx.fillText(userWon ? '2026–27 NBA CHAMPIONS' : '2026–27 NBA SEASON', W/2, 26);
  ctx.letterSpacing='0px';

  // ── Team logo (via proxy) ──
  const rawLogoUrl = logoUrl || `https://a.espncdn.com/i/teamlogos/nba/500/${LOGO_ABBR[cardAbbr]||'nba'}.png`;
  const logoImg = await loadImg(proxy(rawLogoUrl));
  const logoSz = 100;
  const logoY = 34;
  if (logoImg) {
    ctx.drawImage(logoImg, W/2-logoSz/2, logoY, logoSz, logoSz);
  }

  // ── Team name ──
  const name = TEAM_NAMES[cardAbbr] || cardAbbr;
  const nameY = logoY + logoSz + 24;
  ctx.fillStyle='#fff'; ctx.textAlign='center';
  ctx.font=`bold ${name.length>22?20:26}px system-ui`;
  ctx.fillText(name, W/2, nameY);

  // ── Subtitle ──
  const sub = finalsResult
    ? `Finals ${finalsResult}`
    : (confLabel ? `${userWins}–${userLosses}  ·  ${confLabel}` : `${userWins}–${userLosses}`);
  ctx.fillStyle='rgba(255,255,255,0.45)'; ctx.font='13px system-ui';
  ctx.fillText(sub, W/2, nameY+22);

  // ── MVP pill — exact match to modal ──
  const pillY = nameY + 50;
  const pillH = 92;
  rr(ctx, P, pillY, W-P*2, pillH, 14);
  ctx.fillStyle='rgba(0,0,0,0.35)'; ctx.fill();

  // Headshot box (same 60x60 rounded square as modal)
  const hsBoxW = 72, hsBoxH = pillH;
  const hsX = P, hsY = pillY;
  const hsGrad = ctx.createLinearGradient(hsX, hsY, hsX+hsBoxW, hsY+hsBoxH);
  hsGrad.addColorStop(0, `rgba(${r},${g},${b},0.5)`);
  hsGrad.addColorStop(1, '#111');
  rr(ctx, hsX, hsY, hsBoxW, hsBoxH, 14);
  ctx.fillStyle = hsGrad; ctx.fill();

  const hsImg = await loadImg(proxy(mvpHeadshotUrl));
  if (hsImg) {
    ctx.save();
    rr(ctx, hsX, hsY, hsBoxW, hsBoxH, 14);
    ctx.clip();
    const aspect = hsImg.naturalWidth / hsImg.naturalHeight;
    const dh = hsBoxH / 0.5;
    const dw = dh * aspect;
    ctx.drawImage(hsImg, hsX+(hsBoxW-dw)/2, hsY+hsBoxH-dh*0.62, dw, dh);
    ctx.restore();
  }

  // MVP label
  const textX = P + hsBoxW + 14;
  const midY = pillY + pillH/2;

  // Small logo next to "FINALS MVP"
  const smallLogo = logoImg;
  if (smallLogo) ctx.drawImage(smallLogo, textX, midY-32, 14, 14);
  ctx.fillStyle=`rgb(${r},${g},${b})`;
  ctx.font='bold 8px system-ui'; ctx.textAlign='left';
  ctx.letterSpacing='1px';
  ctx.fillText('FINALS MVP', textX+18, midY-21);
  ctx.letterSpacing='0px';

  // MVP name — two lines like modal
  ctx.fillStyle='#fff';
  ctx.font='bold 17px system-ui';
  const nameParts = (mvpName||'').split(' ');
  if (nameParts.length >= 2) {
    ctx.fillText(nameParts[0], textX, midY-3);
    ctx.fillText(nameParts.slice(1).join(' '), textX, midY+16);
  } else {
    ctx.fillText(mvpName||'', textX, midY+8);
  }

  // Stats — three columns matching modal exactly
  const stats = [['PTS',mvpPts],['REB',mvpReb],['AST',mvpAst]];
  const statBlockW = 38;
  const statsStartX = W - P - statBlockW * 3 + 4;
  stats.forEach(([lbl,val],i) => {
    const sx = statsStartX + i*statBlockW + statBlockW/2;
    ctx.fillStyle='#fff'; ctx.font='bold 18px system-ui'; ctx.textAlign='center';
    ctx.fillText(val??'—', sx, midY+4);
    ctx.fillStyle='rgba(255,255,255,0.35)'; ctx.font='7px system-ui';
    ctx.fillText(lbl, sx, midY+16);
  });

  // ── Footer ──
  const fY = pillY + pillH + 20;
  ctx.fillStyle='rgba(0,0,0,0.2)'; ctx.fillRect(0,fY,W,H-fY);
  ctx.fillStyle='rgba(255,255,255,0.18)'; ctx.font='8px system-ui'; ctx.textAlign='center';
  ctx.fillText('MY 5 — NBA Simulation', W/2, fY+(H-fY)/2+3);

  return canvas;
}

export async function downloadShareCard(params) {
  const canvas = await generateShareCard(params);
  const a = document.createElement('a');
  a.download='my5-season.png'; a.href=canvas.toDataURL('image/png'); a.click();
}
export async function copyShareCard(params) {
  const canvas = await generateShareCard(params);
  canvas.toBlob(async blob => {
    try { await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]); }
    catch { const a=document.createElement('a'); a.download='my5-season.png'; a.href=canvas.toDataURL('image/png'); a.click(); }
  },'image/png');
}
