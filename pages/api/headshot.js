// Proxy external images (NBA CDN + ESPN logos) for canvas use
export default async function handler(req, res) {
  // ?url=a&url=b makes req.query.url an array — reject rather than crash on it.
  const url = req.query.url;
  const allowed = [
    'https://cdn.nba.com/',
    'https://a.espncdn.com/',
  ];
  if (typeof url !== 'string' || !allowed.some(p => url.startsWith(p))) {
    return res.status(400).end('bad url');
  }
  try {
    // Without a timeout a hung upstream holds the function open to its limit.
    const r = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return res.status(404).end('not found');
    const buf = await r.arrayBuffer();
    res.setHeader('Content-Type', r.headers.get('content-type') || 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(buf));
  } catch {
    res.status(500).end('error');
  }
}
