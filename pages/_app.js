import Head from 'next/head';
import '../styles/globals.css';
import { Analytics } from '@vercel/analytics/react';
import ErrorBoundary from '../components/ErrorBoundary';

export default function App({ Component, pageProps }) {
  return (
    <>
      <Head>
        <title>My 5 — NBA Simulation</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>
      <ErrorBoundary>
        <Component {...pageProps} />
      </ErrorBoundary>
      <Analytics />
    </>
  );
}
