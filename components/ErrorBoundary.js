import { Component } from 'react';

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    console.error('App error:', error, info);
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div style={{
        minHeight: '100vh', display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center',
        background: '#111', color: '#fff', fontFamily: 'system-ui, sans-serif',
        padding: '2rem', textAlign: 'center', gap: '1.5rem',
      }}>
        <div style={{ fontSize: '3rem' }}>🏀</div>
        <div style={{ fontSize: '1.4rem', fontWeight: '800' }}>Something went wrong</div>
        <div style={{ fontSize: '0.9rem', color: '#aaa', maxWidth: '420px', lineHeight: 1.6 }}>
          The app hit an unexpected error. Refresh to start over — your draft data isn&apos;t saved server-side so it&apos;ll reset cleanly.
        </div>
        {this.state.error && (
          <div style={{
            fontSize: '0.72rem', color: '#666', background: '#1a1a1a',
            borderRadius: '8px', padding: '0.75rem 1rem', maxWidth: '500px',
            fontFamily: 'monospace', textAlign: 'left', wordBreak: 'break-word',
          }}>
            {this.state.error.message}
          </div>
        )}
        <button
          onClick={() => window.location.reload()}
          style={{
            fontSize: '0.9rem', fontWeight: '800', padding: '0.65rem 1.8rem',
            borderRadius: '8px', border: 'none', background: '#E85D20',
            color: '#fff', cursor: 'pointer', letterSpacing: '0.04em',
          }}
        >
          Reload App
        </button>
      </div>
    );
  }
}
