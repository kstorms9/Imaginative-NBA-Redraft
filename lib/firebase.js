import { initializeApp, getApps } from 'firebase/app';
import { getDatabase } from 'firebase/database';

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
