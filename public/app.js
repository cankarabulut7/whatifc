// public/app.js
// ----------------------------------------------------
// WhatIf FC — Fixtures scenario & custom score simulator
// (football-data.org backend adapter; client-only code)
// ----------------------------------------------------

// ---------------- State ----------------
const state = {
    teams: new Map(),       // id -> {id,name}
    rounds: [],             // string[]
    fixturesAll: [],        // tüm sezon maçları
    currentRound: '',       // seçili round (ör. "Regular Season - 12")
    overrides: new Map(),   // yalnızca SEÇİLİ haftanın maçları: fixtureId -> '1' | 'X' | '2'
    scores: new Map(),      // yalnızca SEÇİLİ haftanın maçları: fixtureId -> { hg:number, ag:number }
  };
  
  // ---------------- Elements ----------------
  const $ = s => document.querySelector(s);
  const elLeague        = $('#league');
  const elLeagueCustom  = $('#leagueCustom');
  const elSeason        = $('#season');
  const elLoad          = $('#load');
  const elStatus        = $('#status');
  const elRoundsSelect  = $('#roundsSelect');
  const elRoundPicker   = $('#roundPicker');
  const elFxTitle       = $('#fxTitle');
  const elTblTitle      = $('#tblTitle');
  const elClearWeek     = $('#clearWeek');
  
  // Events
  elLoad.addEventListener('click', onLoad);
  elRoundsSelect.addEventListener('change', onRoundChange);
  elClearWeek.addEventListener('click', () => {
    state.overrides.clear();
    state.scores.clear();
    renderWeek(state.currentRound);
  });
  
  // ---------------- Small helpers ----------------
  function setStatus(t, cls='muted'){ elStatus.className = cls; elStatus.textContent = t; }
  const debounce = (fn, ms=250) => { let t; return (...a)=>{ clearTimeout(t); t=setTimeout(()=>fn(...a), ms); }; };
  
  // ---------------- Load Flow ----------------
  async function onLoad(){
    const custom = (elLeagueCustom?.value || '').trim();
    const league = custom || elLeague.value.trim();   // özel kod/ID öncelikli
    const season = elSeason.value.trim();
    setStatus('Yükleniyor...');
  
    try{
      // 0) competition meta (aktif sezon tespiti)
      const compMeta = await safeFetchJSON(`/api/competition?league=${encodeURIComponent(league)}`);
  
      // 1) rounds listesi
      state.rounds = await fetchRounds(league, season);
      if (!state.rounds.length) throw new Error('Round listesi bulunamadı');
  
      // 2) standings (takım adları)
      await ensureTeams(league, season);
  
      // 3) sezonun tüm fikstürü (tek istek)
      const all = await fetchJSON(`/api/fixtures/all?league=${encodeURIComponent(league)}&season=${encodeURIComponent(season)}`);
      state.fixturesAll = (all?.response || []).map(f => ({
        id: f.fixture.id,
        date: f.fixture.date,
        round: f.league?.round || '',
        status: f.fixture.status?.short || '',
        homeId: f.teams.home.id,
        awayId: f.teams.away.id,
        homeName: f.teams.home.name,
        awayName: f.teams.away.name,
        gh: f.goals?.home,
        ga: f.goals?.away
      }));
  
      // 4) varsayılan hafta:
      //    aktif sezonda -> oynanmış son haftanın +1'i
      //    diğerlerinde  -> son hafta
      state.currentRound = pickDefaultRound(state.rounds, state.fixturesAll, compMeta);
  
      // 5) UI
      renderRoundSelect(state.rounds, state.currentRound);
      elRoundPicker.style.display = 'flex';
  
      // 6) çiz
      state.overrides.clear();
      state.scores.clear();
      renderWeek(state.currentRound);
  
      setStatus('Hazır', 'ok');
    }catch(e){
      console.error(e);
      setStatus('Hata: '+(e?.message || 'Bilinmeyen hata'), 'err');
    }
  }
  
  async function onRoundChange(){
    state.currentRound = elRoundsSelect.value;
    state.overrides.clear();
    state.scores.clear();
    renderWeek(state.currentRound);
  }
  
  // ---------------- API Helpers ----------------
  async function fetchJSON(url){
    const r = await fetch(url);
    if(!r.ok) throw new Error('HTTP '+r.status);
    return await r.json();
  }
  async function safeFetchJSON(url){
    try { return await fetchJSON(url); } catch { return null; }
  }
  async function fetchRounds(league, season){
    const j = await fetchJSON(`/api/rounds?league=${encodeURIComponent(league)}&season=${encodeURIComponent(season)}`);
    return j?.response || [];
  }
  async function ensureTeams(league, season){
    const j = await fetchJSON(`/api/standings?league=${encodeURIComponent(league)}&season=${encodeURIComponent(season)}`);
    const table = j?.response?.[0]?.league?.standings?.[0] || [];
    for (const row of table) {
      const id = row.team.id;
      if (!state.teams.has(id)) state.teams.set(id, { id, name: row.team.name });
    }
  }
  
  // ---------------- Default round selection ----------------
  function pickDefaultRound(rounds, fixturesAll, compMeta){
    const maxRoundNum = Math.max(...rounds.map(r => parseRoundNum(r)).filter(Number.isFinite));
    if (!Number.isFinite(maxRoundNum)) return rounds[rounds.length-1];
  
    const now = new Date();
    let active = false;
  
    if (compMeta?.currentSeason?.startDate && compMeta?.currentSeason?.endDate) {
      const start = new Date(compMeta.currentSeason.startDate + 'T00:00:00Z');
      const end   = new Date(compMeta.currentSeason.endDate   + 'T23:59:59Z');
      active = (now >= start && now <= end);
    }
  
    if (!active) return makeRoundLabel(maxRoundNum);
  
    const finished = fixturesAll
      .filter(f => f.status === 'FT')
      .map(f => parseRoundNum(f.round))
      .filter(Number.isFinite);
  
    const lastPlayed = finished.length ? Math.max(...finished) : 0;
    const next = Math.min(lastPlayed + 1, maxRoundNum);
    return makeRoundLabel(next);
  }
  
  function parseRoundNum(label){
    const m = /(\d+)$/.exec(label || '');
    return m ? Number(m[1]) : NaN;
  }
  function makeRoundLabel(n){ return `Regular Season - ${n}`; }
  
  // ---------------- Render: container ----------------
  function renderRoundSelect(rounds, selected) {
    elRoundsSelect.innerHTML = "";
    for (const r of rounds) {
      const opt = document.createElement("option");
      opt.value = r;
      opt.textContent = r;
      if (r === selected) opt.selected = true;
      elRoundsSelect.appendChild(opt);
    }
  }
  
  function renderWeek(roundStr){
    elFxTitle.textContent  = `Fikstür — ${roundStr}`;
    elTblTitle.textContent = `Puan Durumu — ${roundStr} (hafta sonu itibarıyla)`;
  
    // 1) haftanın maçları listesi
    const weekFx = state.fixturesAll.filter(f => f.round === roundStr);
    renderFixturesList(weekFx);
  
    // 2) sadece tabloyu hesapla & çiz (satırları yeniden yaratmadan)
    renderTableOnly();
  }
  
  // ---------------- Render: fixtures list (1/X/2 + inline skor) ----------------
  function renderFixturesList(list){
    const root = $('#fixtures');
    root.innerHTML = '';
    if (!list.length){
      root.innerHTML = '<div class="muted">Bu haftada maç bulunamadı.</div>';
      return;
    }
  
    const decided = new Set(['FT', 'AET', 'PEN']);
  
    for (const fx of list){
      const home = state.teams.get(fx.homeId)?.name || fx.homeId;
      const away = state.teams.get(fx.awayId)?.name || fx.awayId;
      const time = new Date(fx.date).toLocaleString('tr-TR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
  
      const isFinished  = decided.has(fx.status) && fx.gh != null && fx.ga != null;
      const actualScore = isFinished ? `${fx.gh}-${fx.ga}` : null;
  
      const ov     = state.overrides.get(fx.id);
      const custom = state.scores.get(fx.id);
      let simScore = null;
      if (validScore(custom)) simScore = `${custom.hg}-${custom.ag}`;
      else if (ov) { const {HG,AG}=outcomeToScore(ov); simScore=`${HG}-${AG}`; }
  
      const row = document.createElement('div');
      row.className = 'fx-row';
      row.innerHTML = `
        <div>
          <div class="muted">${time}${fx.status ? ` • ${fx.status}` : ''}</div>
          <div class="badges" id="b-${fx.id}"></div>
        </div>
        <div>${home} <span class="muted">vs</span> ${away}</div>
        <div class="seg">
          <button data-k="1">1</button>
          <button data-k="X">X</button>
          <button data-k="2">2</button>
          <div class="score-inline">
            <input class="score" type="number" min="0" step="1" id="hg-${fx.id}" placeholder="HG">
            <span>–</span>
            <input class="score" type="number" min="0" step="1" id="ag-${fx.id}" placeholder="AG">
          </div>
        </div>
      `;
  
      // rozetler
      const badges = row.querySelector(`#b-${fx.id}`);
      if (actualScore) {
        const span = document.createElement('span');
        span.className = 'badge badge-ft';
        span.textContent = `FT ${actualScore}`;
        badges.appendChild(span);
      }
      if (simScore) {
        const span = document.createElement('span');
        span.className = 'badge badge-sim';
        span.textContent = `Senaryo ${simScore}`;
        badges.appendChild(span);
      }
  
      // buton vurgusu
      const seg = row.querySelector('.seg');
      [...seg.querySelectorAll('button')].forEach(btn => {
        const v = btn.getAttribute('data-k');
        if (state.overrides.get(fx.id) === v && !validScore(custom)) btn.classList.add('primary');
        btn.addEventListener('click', () => {
          state.overrides.set(fx.id, v);
          // skor yoksa outcome'un default skoru geçerli
          renderTableOnly();
          updateSimBadge(fx.id);
        });
      });
  
      // skor inputları
      const inpHG = row.querySelector(`#hg-${fx.id}`);
      const inpAG = row.querySelector(`#ag-${fx.id}`);
      if (validScore(custom)) { inpHG.value = custom.hg; inpAG.value = custom.ag; }
  
      const onScoreChange = () => {
        const hg = parseInt(inpHG.value, 10);
        const ag = parseInt(inpAG.value, 10);
        const ok = Number.isFinite(hg) && Number.isFinite(ag);
        if (ok) {
          state.scores.set(fx.id, { hg, ag });
          state.overrides.set(fx.id, inferOutcomeFromScore(hg, ag)); // buton vurgusu için
        } else {
          state.scores.delete(fx.id);
          // outcome (buton seçimi) kalsın; sadece skor kalkar
        }
        renderTableOnlyDebounced(); // input sırasında sadece tabloyu güncelle
        updateSimBadge(fx.id);      // senaryo rozetini güncelle
      };
  
      // input sırasında satırı yeniden yaratmıyoruz -> focus kaybı yok
      inpHG.addEventListener('input', onScoreChange);
      inpAG.addEventListener('input', onScoreChange);
  
      root.appendChild(row);
    }
  }
  
  // Senaryo rozetini satırı yeniden yaratmadan güncelle
  function updateSimBadge(fixtureId){
    const badges = document.getElementById(`b-${fixtureId}`);
    if (!badges) return;
  
    const custom = state.scores.get(fixtureId);
    const ov     = state.overrides.get(fixtureId);
  
    let simScore = null;
    if (validScore(custom)) simScore = `${custom.hg}-${custom.ag}`;
    else if (ov) { const {HG,AG}=outcomeToScore(ov); simScore=`${HG}-${AG}`; }
  
    let sim = badges.querySelector('.badge-sim');
    if (!sim && simScore){
      sim = document.createElement('span');
      sim.className = 'badge badge-sim';
      badges.appendChild(sim);
    }
    if (sim) {
      if (simScore) sim.textContent = `Senaryo ${simScore}`;
      else sim.remove();
    }
  }
  
  // ---------------- Table compute & render ----------------
  function computeRowsForRound(roundStr){
    const decided = new Set(['FT','AET','PEN']);
    const roundsOrder = state.rounds;
    const currIndex = roundsOrder.indexOf(roundStr);
    const prevSet = new Set(roundsOrder.slice(0, Math.max(0, currIndex)));
  
    const rows = new Map();
    for (const [tid] of state.teams.entries()){
      rows.set(tid, { played:0, win:0, draw:0, loss:0, gf:0, ga:0 });
    }
  
    // önceki haftalar: her zaman GERÇEK skor
    for (const f of state.fixturesAll){
      if (!prevSet.has(f.round)) continue;
      if (!decided.has(f.status)) continue;
      applyResult(rows, f.homeId, f.awayId, Number(f.gh ?? 0), Number(f.ga ?? 0));
    }
  
    // seçili hafta
    const weekFx = state.fixturesAll.filter(f => f.round === roundStr);
    for (const f of weekFx){
      const custom = state.scores.get(f.id);
      if (validScore(custom)) {
        applyResult(rows, f.homeId, f.awayId, custom.hg, custom.ag);
        continue;
      }
      const ov = state.overrides.get(f.id);
      if (ov) {
        const {HG, AG} = outcomeToScore(ov);
        applyResult(rows, f.homeId, f.awayId, HG, AG);
        continue;
      }
      if (decided.has(f.status) && f.gh != null && f.ga != null) {
        applyResult(rows, f.homeId, f.awayId, Number(f.gh), Number(f.ga));
      }
    }
    return rows;
  }
  
  function renderTableOnly(){
    const rows = computeRowsForRound(state.currentRound);
    renderTable(rows);
  }
  const renderTableOnlyDebounced = debounce(renderTableOnly, 200);
  
  function renderTable(rows){
    const arr = [];
    for (const [id, r] of rows.entries()){
      const name = state.teams.get(id)?.name || id;
      const gd = r.gf - r.ga;
      const pts = r.win*3 + r.draw;
      arr.push({id,name,...r,gd,pts});
    }
    arr.sort((A,B)=>{
      if (B.pts !== A.pts) return B.pts - A.pts;
      if (B.gd  !== A.gd ) return B.gd  - A.gd;
      if (B.gf  !== A.gf ) return B.gf  - A.gf;
      return A.name.localeCompare(B.name);
    });
  
    const tbody = document.querySelector('#table tbody');
    tbody.innerHTML = '';
    arr.forEach((r,i)=>{
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${i+1}</td>
        <td style="text-align:left">${r.name}</td>
        <td>${r.played}</td><td>${r.win}</td><td>${r.draw}</td><td>${r.loss}</td>
        <td>${r.gf}</td><td>${r.ga}</td><td>${r.gd}</td><td><strong>${r.pts}</strong></td>`;
      tbody.appendChild(tr);
    });
  }
  
  function ensureRow(map, tid){
    if (!map.has(tid)) map.set(tid, { played:0, win:0, draw:0, loss:0, gf:0, ga:0 });
  }
  function applyResult(rows, homeId, awayId, HG, AG){
    ensureRow(rows, homeId); ensureRow(rows, awayId);
    rows.get(homeId).played++; rows.get(awayId).played++;
    rows.get(homeId).gf += HG; rows.get(homeId).ga += AG;
    rows.get(awayId).gf += AG; rows.get(awayId).ga += HG;
    if (HG > AG){ rows.get(homeId).win++; rows.get(awayId).loss++; }
    else if (HG < AG){ rows.get(awayId).win++; rows.get(homeId).loss++; }
    else { rows.get(homeId).draw++; rows.get(awayId).draw++; }
  }
  function outcomeToScore(outcome){
    if (outcome === '1') return {HG:1, AG:0};
    if (outcome === '2') return {HG:0, AG:1};
    return {HG:0, AG:0}; // X
  }
  function inferOutcomeFromScore(hg, ag){
    if (hg > ag) return '1';
    if (hg < ag) return '2';
    return 'X';
  }
  function validScore(obj){
    return obj && Number.isFinite(obj.hg) && Number.isFinite(obj.ag);
  }
  
  // ---- İlk açılışta otomatik PL (2025) yükle ----
  function autoBoot() {
    const leagueEl = document.getElementById('league');
    const seasonEl = document.getElementById('season');
    const customEl = document.getElementById('leagueCustom');
    if (!leagueEl || !seasonEl) return;
    if (!customEl || !customEl.value.trim()) {
      leagueEl.value = 'PL';
      seasonEl.value = '2025';
    }
    onLoad();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoBoot);
  } else {
    autoBoot();
  }  