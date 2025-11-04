import express from 'express';
import path from 'path';
import dotenv from 'dotenv';
import cors from 'cors';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

/**
 * PROVIDER seçimi:
 * - FOOTBALL_PROVIDER=fd          -> football-data.org (ÖNERİLEN)
 * - FOOTBALL_PROVIDER=apisports   -> api-football (eski)
 */
const PROVIDER = (process.env.FOOTBALL_PROVIDER || 'fd').toLowerCase();

/* ---------------- rate-gate ---------------- */
const CALLS = [];
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
async function rateGate(maxPerMin = 9) {
  const now = Date.now();
  while (CALLS.length && now - CALLS[0] > 60_000) CALLS.shift();
  if (CALLS.length >= maxPerMin) {
    const wait = 60_000 - (now - CALLS[0]) + 50;
    await sleep(wait);
  }
  CALLS.push(Date.now());
}

/* ---------------- football-data.org ---------------- */
const FD = {
  base: 'https://api.football-data.org/v4',
  key: process.env.FOOTBALL_DATA_KEY,
  headers() { return { 'X-Auth-Token': this.key, accept: 'application/json' }; },
  async fetchJson(endpoint, params = '') {
    const url = `${this.base}${endpoint}${params ? `?${params}` : ''}`;
    await rateGate(9);
    const r = await fetch(url, { headers: this.headers() });
    if (!r.ok) throw new Error(`FD API error ${r.status}: ${await r.text()}`);
    return r.json();
  },
  toApiFootballShape(match) {
    let short = match.status || '';
    if (short === 'FINISHED') short = 'FT';
    return {
      fixture: { id: match.id, date: match.utcDate, status: { short } },
      league:  { round: `Regular Season - ${match.matchday ?? ''}` },
      teams:   {
        home: { id: match.homeTeam?.id, name: match.homeTeam?.name },
        away: { id: match.awayTeam?.id, name: match.awayTeam?.name }
      },
      goals:   { home: match.score?.fullTime?.home, away: match.score?.fullTime?.away }
    };
  },
  toApiFootballStandings(fdStandings) {
    const first = (fdStandings || [])[0];
    const table = (first?.table || []).map(row => ({
      team: { id: row.team?.id, name: row.team?.name }
    }));
    return { response: [{ league: { standings: [ table ] } }] };
  }
};

/* ---------------- api-football (opsiyonel) ---------------- */
const AF = {
  base: (process.env.APIFOOTBALL_MODE === 'rapidapi')
    ? 'https://api-football-v1.p.rapidapi.com/v3'
    : 'https://v3.football.api-sports.io',
  headers() {
    if (process.env.APIFOOTBALL_MODE === 'rapidapi') {
      return {
        'x-rapidapi-key': process.env.APIFOOTBALL_KEY,
        'x-rapidapi-host': 'api-football-v1.p.rapidapi.com',
        accept: 'application/json'
      };
    }
    return { 'x-apisports-key': process.env.APIFOOTBALL_KEY, accept: 'application/json' };
  },
  async fetchJson(endpoint, paramsObj = {}) {
    const url = new URL(this.base + endpoint);
    Object.entries(paramsObj).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    });
    await rateGate(9);
    const r = await fetch(url, { headers: this.headers() });
    if (!r.ok) throw new Error(`AF API error ${r.status}: ${await r.text()}`);
    return r.json();
  }
};

/* ---------------- cache ---------------- */
const cache = new Map(); // key -> {ts, json}
const TTL = 5 * 60 * 1000;
const ck = (...p) => p.join('|');
function getCache(key) {
  const hit = cache.get(key);
  if (hit && (Date.now() - hit.ts) < TTL) return hit.json;
  cache.delete(key);
  return null;
}
function setCache(key, json) { cache.set(key, { ts: Date.now(), json }); }

/* ---------------- helpers ---------------- */
function fdBuildRoundListFromMatches(matches) {
  const days = [...new Set(matches.map(m => m.matchday).filter(v => v != null))]
    .sort((a, b) => a - b)
    .map(d => `Regular Season - ${d}`);
  return { response: days };
}

/* ---------------- endpoints ---------------- */

// competition meta (aktif sezon tespiti için)
app.get('/api/competition', async (req, res) => {
  try {
    const { league } = req.query;
    const key = ck('competition', PROVIDER, league);
    const hit = getCache(key); if (hit) return res.json(hit);

    if (PROVIDER === 'fd') {
      const j = await FD.fetchJson(`/competitions/${league}`);
      // İstemcinin işine yarayacak alanları seçip inceltiyoruz:
      const out = {
        code: j.code,
        id: j.id,
        name: j.name,
        area: j.area?.name,
        currentSeason: j.currentSeason || null // {startDate,endDate,currentMatchday?}
      };
      setCache(key, out);
      return res.json(out);
    } else {
      // api-football tarafında net muadil yok; boş dön
      return res.json({});
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// rounds
app.get('/api/rounds', async (req, res) => {
  try {
    const { league, season, current } = req.query;
    const key = ck('rounds', PROVIDER, league, season, current || '');
    const hit = getCache(key); if (hit) return res.json(hit);

    if (PROVIDER === 'fd') {
      const q = new URLSearchParams({ season });
      const j = await FD.fetchJson(`/competitions/${league}/matches`, q.toString());
      const out = fdBuildRoundListFromMatches(j.matches || []);
      setCache(key, out);
      return res.json(out);
    } else {
      const j = await AF.fetchJson('/fixtures/rounds', { league, season, current });
      setCache(key, j);
      return res.json(j);
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// standings (takım isimleri için yeterli)
app.get('/api/standings', async (req, res) => {
  try {
    const { league, season } = req.query;
    const key = ck('standings', PROVIDER, league, season);
    const hit = getCache(key); if (hit) return res.json(hit);

    if (PROVIDER === 'fd') {
      const j = await FD.fetchJson(`/competitions/${league}/standings`);
      const out = FD.toApiFootballStandings(j.standings || []);
      setCache(key, out);
      return res.json(out);
    } else {
      const j = await AF.fetchJson('/standings', { league, season });
      setCache(key, j);
      return res.json(j);
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// fixtures (tek hafta)
app.get('/api/fixtures', async (req, res) => {
  try {
    const { league, season, round } = req.query;
    const key = ck('fixtures', PROVIDER, league, season, round || '');
    const hit = getCache(key); if (hit) return res.json(hit);

    if (PROVIDER === 'fd') {
      const md = (round || '').split(' - ').pop();
      const q = new URLSearchParams({ season, matchday: md });
      const j = await FD.fetchJson(`/competitions/${league}/matches`, q.toString());
      const arr = (j.matches || []).map(m => FD.toApiFootballShape(m));
      const out = { response: arr };
      setCache(key, out);
      return res.json(out);
    } else {
      const j = await AF.fetchJson('/fixtures', { league, season, round });
      setCache(key, j);
      return res.json(j);
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// fixtures/all (tüm sezon)
app.get('/api/fixtures/all', async (req, res) => {
  try {
    const { league, season } = req.query;
    const key = ck('fixtures_all', PROVIDER, league, season);
    const hit = getCache(key); if (hit) return res.json(hit);

    if (PROVIDER === 'fd') {
      const q = new URLSearchParams({ season });
      const j = await FD.fetchJson(`/competitions/${league}/matches`, q.toString());
      const arr = (j.matches || []).map(m => FD.toApiFootballShape(m));
      const out = { response: arr };
      setCache(key, out);
      return res.json(out);
    } else {
      const j = await AF.fetchJson('/fixtures', { league, season });
      setCache(key, j);
      return res.json(j);
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running: http://localhost:${PORT} (provider=${PROVIDER})`));