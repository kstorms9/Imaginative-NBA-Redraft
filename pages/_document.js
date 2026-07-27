import { Html, Head, Main, NextScript } from 'next/document';

export default function Document() {
  return (
    <Html lang="en">
      <Head>
        {/* Pin to a light theme regardless of the viewer's OS setting */}
        <meta name="color-scheme" content="light" />

        {/* ── Favicon ── */}
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />

        {/* Title lives in _app.js (next/head) — a <title> here triggers a Next warning */}

        {/* ── SEO ── */}
        <meta name="description" content="Pick your 5, build your team, simulate the season. Anyone can win. Free to play, no email needed." />
        <meta name="theme-color" content="#555555" />

        {/* ── Open Graph (link previews) ── */}
        <meta property="og:type" content="website" />
        <meta property="og:title" content="MY 5 — NBA Simulation" />
        <meta property="og:description" content="Pick your 5, simulate the season, chase a title. 30 teams, snake draft, full playoff bracket." />
        <meta property="og:image" content="https://my5nba.vercel.app/og-image.png" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta property="og:url" content="https://my5nba.vercel.app" />

        {/* ── Twitter Card ── */}
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content="MY 5 — NBA Simulation" />
        <meta name="twitter:description" content="Pick your 5, simulate the season, chase a ring." />
        <meta name="twitter:image" content="https://my5nba.vercel.app/og-image.png" />
      </Head>
      <body>
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
