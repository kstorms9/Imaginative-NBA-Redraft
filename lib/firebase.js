import { initializeApp, getApps } from 'firebase/app';
import { getDatabase, goOffline, goOnline } from 'firebase/database';
import { getAuth, initializeAuth, browserSessionPersistence, signInAnonymously, onAuthStateChanged } from 'firebase/auth';

const firebaseConfig = {
  apiKey: "AIzaSyBRaRcdcAtHXhDxKOmTPlWb9ucK0mftnXc",
  authDomain: "nba-fantasy-draft-45752.firebaseapp.com",
  databaseURL: "https://nba-fantasy-draft-45752-default-rtdb.firebaseio.com",
  projectId: "nba-fantasy-draft-45752",
  storageBucket: "nba-fantasy-draft-45752.firebasestorage.app",
  messagingSenderId: "114297756891",
  appId: "1:114297756891:web:9f30bd481f120fdcb300fe",
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
export const db = getDatabase(app);
// `?newplayer` gives this tab its own identity, kept only for this tab (session
// storage, so it survives a reload, which is what rejoin testing needs), so
// several tabs in one browser can be different players. Without it every tab in
// a profile shares one anonymous uid, which makes multi-player testing on a
// single machine impossible. Never set in normal use.
const freshIdentity = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('newplayer');
let authInstance;
try {
  authInstance = freshIdentity ? initializeAuth(app, { persistence: browserSessionPersistence }) : getAuth(app);
} catch {
  authInstance = getAuth(app); // already initialised (fast refresh) — reuse it
}
export const auth = authInstance;

// Anonymous auth exists purely to give the database rules something to check.
// Without a uid the rules cannot tell one player from another, so the only
// question they can ask is "is this a valid lobby code?" — which everyone in
// the game already knows. With it, a pick can be tied to the team that owns it
// and the host-only controls can actually be host-only.
//
// No login UI: the session is created on first load and persisted by the SDK,
// so a refresh keeps the same uid. It can be upgraded to a real Google account
// later via linkWithPopup without losing anything keyed to it.
export const authReady = typeof window === 'undefined'
  ? Promise.resolve(null)
  : new Promise((resolve) => {
      onAuthStateChanged(auth, (user) => { if (user) resolve(user.uid); });
      signInAnonymously(auth).catch((err) => {
        // Most likely cause by far: Anonymous sign-in is still disabled in the
        // Firebase console. Surface it — silently failing here looks exactly
        // like multiplayer being broken for no reason.
        console.error('[my5] anonymous sign-in failed — is it enabled in Firebase Auth?', err);
      });
    });

// Dev-only switch for testing a dropped connection without reloading the page:
// window.__my5net.offline() / .online(). Never present in a production build.
if (process.env.NODE_ENV === 'development' && typeof window !== 'undefined') {
  window.__my5net = { offline: () => goOffline(db), online: () => goOnline(db) };
}
