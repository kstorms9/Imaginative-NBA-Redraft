// Proxy external images (NBA CDN + ESPN logos) for canvas use
export default async function handler(req, res) {
  const { url } = req.query;
  const allowed = [
    'https://cdn.nba.com/',
    'https://a.espncdn.com/',
  ];
  if (!url || !allowed.some(p => url.startsWith(p))) {
    return res.status(400).end('bad url');
  }
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!r.ok) return res.status(404).end('not found');
    const buf = await r.arrayBuffer();
    res.setHeader('Content-Type', r.headers.get('content-type') || 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(buf));
  } catch {
    res.status(500).end('error');
  }
}
