import { SUPABASE_URL, SUPABASE_ANON_KEY, LINE_PROVIDER } from './config.js';

const DEMO = !SUPABASE_URL || !SUPABASE_ANON_KEY;
const MIN_ZOOM = DEMO ? 11 : 13;
const CATS = [
  ['', '全部', '🚽'], ['mall', '百貨商場', '🛍'], ['hotel', '飯店大廳', '🏨'],
  ['station', '車站', '🚉'], ['park', '公園景點', '🌳'], ['gas', '加油站', '⛽'], ['other', '其他', '📍'],
];
const CAT = Object.fromEntries(CATS.map(([k, n, e]) => [k, { n, e }]));
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// =================== 資料層 ===================
const api = await (DEMO ? demoApi() : supabaseApi());

async function supabaseApi() {
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
  const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
  let user = (await sb.auth.getSession()).data.session?.user ?? null;
  const listeners = [];
  sb.auth.onAuthStateChange((_e, s) => { user = s?.user ?? null; listeners.forEach(f => f(user)); });
  return {
    get user() { return user; },
    onAuth: f => listeners.push(f),
    login: provider => sb.auth.signInWithOAuth({ provider: provider === 'line' ? LINE_PROVIDER : 'google', options: { redirectTo: location.origin + location.pathname } }),
    logout: () => sb.auth.signOut(),
    inBbox: async (b, cat) => ok(await sb.rpc('toilets_in_bbox', { s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast(), cat: cat || null })),
    leaderboard: async (mode, cat) => ok(await sb.rpc('leaderboard', { mode, cat: cat || null })),
    toilet: async id => ok(await sb.from('toilet_stats').select('*').eq('id', id).single()),
    ratings: async id => ok(await sb.from('ratings').select('*').eq('toilet_id', id).order('created_at', { ascending: false }).limit(30)),
    addToilet: async t => ok(await sb.from('toilets').insert({ ...t, source: 'user', status: 'pending' }).select().single()),
    rate: async (toilet_id, r) => ok(await sb.from('ratings').upsert({ ...r, toilet_id, user_id: user.id },
      { onConflict: 'toilet_id,user_id' })),
    report: async (toilet_id, reason) => ok(await sb.from('reports').insert({ toilet_id, reason })),
    search: async q => ok(await sb.rpc('search_toilets', { q })),
    myRatings: async () => ok(await sb.from('ratings')
      .select('*, toilets(id,name,category,city,floor,address,lat,lng,status)')
      .eq('user_id', user.id).order('created_at', { ascending: false }).limit(500)),
    deleteRating: async id => ok(await sb.from('ratings').delete().eq('id', id).eq('user_id', user.id)),
    deleteToilet: async id => {
      const { data, error } = await sb.from('toilets').delete().eq('id', id).select('id');
      if (error) throw new Error(error.message);
      if (!data?.length) throw new Error('已經有其他人評過分，不能刪了，請用「回報問題」');
    },
  };
}

async function demoApi() {
  const { demoToilets, demoRatings } = await import('./demo-data.js');
  document.body.insertAdjacentHTML('beforeend', '<div class="demo">示範模式・假資料</div>');
  let user = null; const listeners = [];
  const stats = t => {
    const rs = demoRatings.filter(r => r.toilet_id === t.id);
    const n = rs.length, sum = rs.reduce((a, r) => a + r.overall, 0);
    const pct = k => { const v = rs.filter(r => r[k] != null); return v.length ? Math.round(100 * v.filter(r => r[k]).length / v.length) : null; };
    return { ...t, rating_count: n, avg_overall: n ? +(sum / n).toFixed(2) : null, score: (9 + sum) / (3 + n),
      paper_pct: pct('has_paper'), bidet_pct: pct('has_bidet'), purchase_pct: pct('needs_purchase') };
  };
  const all = () => demoToilets.filter(t => t.status !== 'hidden').map(stats);
  return {
    get user() { return user; },
    onAuth: f => listeners.push(f),
    login: async () => { user = { id: 'me', email: 'demo@example.com' }; listeners.forEach(f => f(user)); },
    logout: async () => { user = null; listeners.forEach(f => f(user)); },
    inBbox: async (b, cat) => all().filter(t => b.contains([t.lat, t.lng]) && (!cat || t.category === cat)),
    leaderboard: async (mode, cat) => all()
      .filter(t => t.status === 'active' && t.rating_count >= 3 && (!cat || t.category === cat) && (mode !== 'irony' || t.official_grade?.startsWith('特優')))
      .sort((a, b) => mode === 'best' ? b.score - a.score : a.score - b.score).slice(0, 50),
    toilet: async id => all().find(t => t.id === id),
    ratings: async id => demoRatings.filter(r => r.toilet_id === id).sort((a, b) => b.created_at.localeCompare(a.created_at)),
    addToilet: async t => { const row = { ...t, id: demoToilets.length + 1, source: 'user', status: 'pending', city: '' }; demoToilets.push(row); return row; },
    rate: async (toilet_id, r) => {
      const i = demoRatings.findIndex(x => x.toilet_id === toilet_id && x.user_id === 'me');
      const row = { ...r, id: Date.now(), toilet_id, user_id: 'me', created_at: new Date().toISOString() };
      if (i >= 0) demoRatings[i] = row; else demoRatings.push(row);
      const t = demoToilets.find(x => x.id === toilet_id);
      if (t.status === 'pending' && demoRatings.filter(x => x.toilet_id === toilet_id).length >= 3) t.status = 'active';
    },
    report: async () => {},
    myRatings: async () => demoRatings.filter(r => r.user_id === 'me')
      .map(r => ({ ...r, toilets: demoToilets.find(t => t.id === r.toilet_id) }))
      .sort((a, b) => b.created_at.localeCompare(a.created_at)),
    deleteRating: async id => { const i = demoRatings.findIndex(r => r.id === id && r.user_id === 'me'); if (i >= 0) demoRatings.splice(i, 1); },
    search: async q => all().filter(t => t.name.includes(q) || (t.address || '').includes(q)).slice(0, 20),
    deleteToilet: async id => {
      if (demoRatings.some(r => r.toilet_id === id && r.user_id !== 'me')) throw new Error('已經有其他人評過分，不能刪了');
      const t = demoToilets.find(x => x.id === id); if (t) t.status = 'hidden';
    },
  };
}

// =================== 狀態 ===================
const state = { cat: '', tab: 'map', mode: 'best', adding: false, pickMarker: null };

// =================== 地圖 ===================
const hash = location.hash.slice(1).split(',').map(Number);
const map = L.map('map', { zoomControl: false, preferCanvas: true })
  .setView(hash.length === 3 && hash.every(Number.isFinite) ? [hash[0], hash[1]] : [23.7, 120.95], hash[2] || 8);
// 地圖底圖：OpenFreeMap（免費、不用 key、沒有用量上限）。預設 warm = Positron + 暖色調
// 網址加 ?map=positron / bright / liberty / osm 可以切換比較
const STYLES = { warm: 'positron', positron: 'positron', bright: 'bright', liberty: 'liberty' };
const q = new URLSearchParams(location.search).get('map');
const mapStyle = q === 'osm' || STYLES[q] ? q : 'warm';
document.body.dataset.map = mapStyle;
map.attributionControl.setPrefix(false);
function osmTiles() {
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
}
if (mapStyle === 'osm' || !L.maplibreGL) {
  osmTiles();
} else {
  try {
    const gl = L.maplibreGL({
      style: `https://tiles.openfreemap.org/styles/${STYLES[mapStyle]}`,
      attribution: '<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> © OpenStreetMap',
    }).addTo(map);
    // 地名改用中文
    const ml = gl.getMaplibreMap();
    ml.on('load', () => {
      for (const l of ml.getStyle().layers) {
        // 道路編號牌（有底框圖示的）保持原樣，不然會變成「中華二路」套在小框裡
        if (l.type === 'symbol' && ml.getLayoutProperty(l.id, 'text-field') != null && !ml.getLayoutProperty(l.id, 'icon-image')) {
          ml.setLayoutProperty(l.id, 'text-field',
            ['coalesce', ['get', 'name:zh-Hant'], ['get', 'name:zh'], ['get', 'name']]);
        }
      }
    });
  } catch (e) { osmTiles(); }
}
const layer = L.layerGroup().addTo(map);

function color(t) {
  if (!t.rating_count) return '#d9d0c2';
  const s = t.avg_overall;
  return s >= 4.5 ? '#24b3a3' : s >= 3.5 ? '#9bd34a' : s >= 2.5 ? '#ffd23f' : '#ff5c5c';
}

let loadSeq = 0;
async function loadMarkers() {
  const z = map.getZoom();
  $('#zoomHint').hidden = z >= MIN_ZOOM || state.adding;
  layer.clearLayers();
  if (z < MIN_ZOOM) return;
  const seq = ++loadSeq;
  try {
    const rows = await api.inBbox(map.getBounds(), state.cat);
    if (seq !== loadSeq) return;
    for (const t of rows) {
      const pending = t.status === 'pending';
      L.circleMarker([t.lat, t.lng], {
        radius: t.rating_count ? 10 + Math.min(t.rating_count, 10) * 0.5 : 8,
        color: '#2b2118', weight: 2.5, dashArray: pending ? '3 3' : null,
        fillColor: pending ? '#fff' : color(t), fillOpacity: 1,
      }).on('click', () => openToilet(t.id)).addTo(layer);
    }
  } catch (e) { toast('載入失敗：' + e.message); }
}
map.on('moveend', loadMarkers);

map.on('click', e => {
  if (!state.adding) return;
  state.adding = false;
  $('#addHint').hidden = true;
  openAddForm(e.latlng);
});

$('#locateBtn').onclick = () => {
  if (!navigator.geolocation) return toast('這台裝置不能定位');
  navigator.geolocation.getCurrentPosition(
    p => map.setView([p.coords.latitude, p.coords.longitude], 16),
    () => toast('定位失敗，請確認有開位置權限'), { enableHighAccuracy: true, timeout: 8000 });
};
$('#addBtn').onclick = () => {
  if (!api.user) return needLogin('新增廁所');
  if (map.getZoom() < 15) map.setZoom(16);
  closeSheet();
  state.adding = true;
  $('#addHint').hidden = false;
  $('#zoomHint').hidden = true;
};
$('#cancelAdd').onclick = () => { state.adding = false; $('#addHint').hidden = true; loadMarkers(); };

// =================== 搜尋（廁所名稱 + 地點） ===================
const searchBox = $('#searchBox'), searchRes = $('#searchRes');
let searchTimer, searchSeq = 0, pinMarker = null;
async function searchPlaces(q) {
  // Photon（OpenStreetMap 的免費地點搜尋），限定台灣範圍
  const u = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=5&lat=23.7&lon=120.96&bbox=118.1,21.8,122.1,26.5`;
  const res = await fetch(u); if (!res.ok) return [];
  const j = await res.json();
  return j.features.map(f => {
    const p = f.properties, [lng, lat] = f.geometry.coordinates;
    const sub = [p.state || p.city, p.district || p.county, p.street].filter(Boolean).join(' ');
    return { name: p.name || p.street || q, sub, lat, lng };
  }).filter(x => x.lat > 21 && x.lat < 27);
}
async function doSearch() {
  const q = searchBox.value.trim();
  if (q.length < 2) { searchRes.hidden = true; return; }
  const seq = ++searchSeq;
  searchRes.hidden = false;
  searchRes.innerHTML = '<div class="sr-empty">搜尋中…</div>';
  const [toilets, places] = await Promise.all([
    api.search(q).catch(() => []), searchPlaces(q).catch(() => []),
  ]);
  if (seq !== searchSeq) return;
  const html = [
    toilets.length ? `<div class="sr-h">🚽 廁所</div>` + toilets.map(t => `
      <button class="sr-item" data-tid="${t.id}" data-lat="${t.lat}" data-lng="${t.lng}">
        <b>${CAT[t.category]?.e ?? ''} ${esc(t.name)}</b>
        <small>${t.rating_count ? (+t.avg_overall).toFixed(1) + ' ★・' + t.rating_count + ' 人評・' : ''}${esc(t.address || t.city || '')}</small>
      </button>`).join('') : '',
    places.length ? `<div class="sr-h">📍 地點（跳過去找附近的廁所）</div>` + places.map(p => `
      <button class="sr-item" data-lat="${p.lat}" data-lng="${p.lng}" data-name="${esc(p.name)}">
        <b>${esc(p.name)}</b><small>${esc(p.sub)}</small>
      </button>`).join('') : '',
  ].join('');
  searchRes.innerHTML = html || '<div class="sr-empty">找不到 😢 換個關鍵字，或在地圖上按 ＋ 自己新增</div>';
}
searchBox.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(doSearch, 400); });
searchBox.addEventListener('keydown', e => { if (e.key === 'Enter') { clearTimeout(searchTimer); doSearch(); searchBox.blur(); } });
$('#searchClear').onclick = () => { searchBox.value = ''; searchRes.hidden = true; if (pinMarker) { map.removeLayer(pinMarker); pinMarker = null; } };
searchRes.onclick = e => {
  const b = e.target.closest('.sr-item'); if (!b) return;
  searchRes.hidden = true; searchBox.blur();
  if (state.tab !== 'map') document.querySelector('[data-tab=map]').click();
  const ll = [+b.dataset.lat, +b.dataset.lng];
  if (pinMarker) { map.removeLayer(pinMarker); pinMarker = null; }
  if (b.dataset.tid) { map.setView(ll, 18); openToilet(+b.dataset.tid); }
  else { map.setView(ll, 17); pinMarker = L.marker(ll).addTo(map).bindTooltip(b.dataset.name, { permanent: true, direction: 'top', offset: [-15, -12] }); }
};
document.addEventListener('click', e => { if (!e.target.closest('.search')) searchRes.hidden = true; });

// =================== 分類 / 分頁 ===================
$('#chips').innerHTML = CATS.map(([k, n, e]) => `<button class="chip${k === '' ? ' on' : ''}" data-cat="${k}">${e} ${n}</button>`).join('');
$('#chips').onclick = e => {
  const b = e.target.closest('[data-cat]'); if (!b) return;
  state.cat = b.dataset.cat;
  document.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c === b));
  refresh();
};
document.querySelector('.tabs').onclick = e => {
  const b = e.target.closest('[data-tab]'); if (!b) return;
  state.tab = b.dataset.tab;
  document.querySelectorAll('.tabs button').forEach(c => c.classList.toggle('on', c === b));
  $('#mapView').classList.toggle('on', state.tab === 'map');
  $('#rankView').classList.toggle('on', state.tab === 'rank');
  $('#mineView').classList.toggle('on', state.tab === 'mine');
  $('#chips').style.display = state.tab === 'mine' ? 'none' : '';
  if (state.tab === 'map') map.invalidateSize();
  refresh();
};
document.querySelector('.rankmodes').onclick = e => {
  const b = e.target.closest('[data-mode]'); if (!b) return;
  state.mode = b.dataset.mode;
  document.querySelectorAll('.rankmodes button').forEach(c => c.classList.toggle('on', c === b));
  loadRank();
};
const refresh = () => state.tab === 'map' ? loadMarkers() : state.tab === 'rank' ? loadRank() : loadMine();

// =================== 我的評分 ===================
const TITLES = [[100, '👑 出恭宗師'], [50, '🏅 廁所米其林評審'], [20, '🧐 馬桶評論家'], [5, '🔍 廁所巡察員'], [1, '🌱 出恭新手'], [0, '🥚 還沒出過恭']];
const titleOf = n => TITLES.find(([k]) => n >= k)[1];
async function loadMine() {
  const box = $('#mineBody');
  if (!api.user) {
    box.innerHTML = `<div class="mine-empty"><div class="big">🧻</div><b>登入後就能看到你評過的廁所</b>
      <p>每一間你評過的都會記在這裡，隨時可以修改或刪除。</p>
      <button class="btn" id="mineLogin">登入</button></div>`;
    $('#mineLogin').onclick = () => needLogin('看自己的評分');
    return;
  }
  box.innerHTML = '<div class="empty">載入中…</div>';
  try {
    const rows = (await api.myRatings()).filter(r => r.toilets);
    const n = rows.length;
    const avg = n ? (rows.reduce((a, r) => a + r.overall, 0) / n).toFixed(1) : '—';
    const best = rows.filter(r => r.overall === 5).length;
    const head = `<div class="mine-card">
      <div class="mine-title">${titleOf(n)}</div>
      <div class="mine-stats">
        <div><b>${n}</b><small>評過幾間</small></div>
        <div><b>${avg}</b><small>平均給分</small></div>
        <div><b>${best}</b><small>給滿分</small></div>
      </div>
      ${n < 5 ? `<div class="mine-next">再評 ${[1, 5, 20, 50, 100].find(k => k > n) - n} 間升級 ⬆</div>` : ''}
    </div>`;
    if (!n) {
      box.innerHTML = head + `<div class="mine-empty"><div class="big">🚽</div><b>你還沒評過任何廁所</b>
        <p>回地圖找一間剛用過的，給它打個分數吧！</p>
        <button class="btn" id="goMap">去地圖找廁所</button></div>`;
      $('#goMap').onclick = () => document.querySelector('[data-tab=map]').click();
      return;
    }
    box.innerHTML = head + `<ul class="ranklist mine-list">${rows.map(r => {
      const t = r.toilets;
      return `<li data-tid="${t.id}" data-lat="${t.lat}" data-lng="${t.lng}">
        <div class="info"><b>${CAT[t.category]?.e ?? ''} ${esc(t.name)}</b>
          <div class="score-line">${starBar(r.overall)}<span class="cnt">${ago(r.created_at)}</span></div>
          ${r.comment ? `<div class="mine-cm">「${esc(r.comment)}」</div>` : ''}
          <small>${esc(t.city || '')}${t.floor ? '・' + esc(t.floor) : ''}${t.status === 'pending' ? '・待確認' : ''}</small></div>
        <div class="mine-act">
          <button class="mini" data-act="edit">✏️</button>
          <button class="mini" data-act="del" data-rid="${r.id}">🗑</button>
        </div>
      </li>`;
    }).join('')}</ul>`;
  } catch (e) { box.innerHTML = `<div class="empty">載入失敗：${esc(e.message)}</div>`; }
}
$('#mineBody').onclick = async e => {
  const li = e.target.closest('li[data-tid]'); if (!li) return;
  const act = e.target.closest('[data-act]')?.dataset.act;
  const tid = +li.dataset.tid;
  if (act === 'del') {
    if (!confirm('刪除這則評分？')) return;
    try { await api.deleteRating(+e.target.closest('[data-rid]').dataset.rid); toast('刪掉了'); loadMine(); }
    catch (err) { toast('刪除失敗：' + err.message); }
    return;
  }
  if (act === 'edit') {
    const [t, rs] = await Promise.all([api.toilet(tid), api.ratings(tid)]);
    openRateForm(t, rs.find(r => r.user_id === api.user?.id));
    return;
  }
  document.querySelector('[data-tab=map]').click();
  map.setView([+li.dataset.lat, +li.dataset.lng], 18);
  openToilet(tid);
};

// =================== 排行榜 ===================
async function loadRank() {
  const list = $('#rankList');
  list.innerHTML = '<div class="empty">載入中…</div>';
  try {
    const rows = await api.leaderboard(state.mode, state.cat);
    if (!rows.length) {
      list.innerHTML = `<div class="empty">還沒有廁所上榜 🧻<br><small>至少要有 3 個人評分才會上榜，快去評一間！</small></div>`;
      return;
    }
    const medal = i => ['🥇', '🥈', '🥉'][i] ?? i + 1;
    list.innerHTML = '<div class="rank-note">排名有考慮評分人數，只有 1、2 人給滿分不會直接衝第一</div>' + rows.map((t, i) => `
      <li data-id="${t.id}">
        <div class="no">${state.mode === 'best' ? medal(i) : i + 1}</div>
        <div class="info"><b>${CAT[t.category]?.e ?? ''} ${esc(t.name)}</b>
          <div class="score-line">${starBar(t.avg_overall)}<span class="sn">${(+t.avg_overall).toFixed(1)}</span><span class="cnt">（${t.rating_count} 人評）</span></div>
          <small>${esc(t.city || '')}${t.floor ? '・' + esc(t.floor) : ''}${t.official_grade ? '・官方 ' + esc(t.official_grade) : ''}</small></div>
      </li>`).join('');
  } catch (e) { list.innerHTML = `<div class="empty">載入失敗：${esc(e.message)}</div>`; }
}
$('#rankList').onclick = e => { const li = e.target.closest('[data-id]'); if (li) openToilet(+li.dataset.id); };

// =================== 抽屜 ===================
function openSheet(html) { $('#sheetBody').innerHTML = html; $('#sheet').hidden = false; $('#sheet').scrollTop = 0; }
function closeSheet() {
  $('#sheet').hidden = true;
  if (state.pickMarker) { map.removeLayer(state.pickMarker); state.pickMarker = null; }
}
$('#sheet').addEventListener('click', e => { if (e.target.closest('[data-close]')) closeSheet(); });

const stars = n => '★'.repeat(n) + '☆'.repeat(5 - n);
// 可顯示小數的星星條：4.3 分 = 4 顆滿 + 第 5 顆填 30%
function starBar(avg, big = false) {
  const pct = Math.max(0, Math.min(100, (+avg || 0) / 5 * 100));
  return `<span class="sbar${big ? ' big' : ''}" aria-label="${(+avg || 0).toFixed(1)} 顆星"><span class="sbar-bg">★★★★★</span><span class="sbar-fg" style="width:${pct}%">★★★★★</span></span>`;
}
const ago = d => {
  const days = Math.floor((Date.now() - new Date(d)) / 86400000);
  return days < 1 ? '今天' : days < 30 ? `${days} 天前` : new Date(d).toLocaleDateString('zh-TW');
};

async function openToilet(id) {
  openSheet('<div class="empty">載入中…</div>');
  try {
    const [t, rs] = await Promise.all([api.toilet(id), api.ratings(id)]);
    const facts = [
      t.paper_pct != null && `🧻 有衛生紙 ${t.paper_pct}%`,
      t.bidet_pct != null && `💺 免治/溫座 ${t.bidet_pct}%`,
      (t.purchase_pct ?? (t.needs_purchase ? 100 : null)) != null &&
        ((t.purchase_pct ?? 100) >= 50 ? '💳 可能要消費' : '🚪 不用消費'),
    ].filter(Boolean);
    const mine = rs.find(r => r.user_id === api.user?.id);
    openSheet(`
      <h2>${esc(t.name)}</h2>
      <div class="sub">
        <span class="tag">${CAT[t.category]?.e} ${CAT[t.category]?.n}</span>
        ${t.status === 'pending' ? '<span class="tag pend">待確認（網民新增，再 ' + Math.max(0, 3 - t.rating_count) + ' 人評分就轉正）</span>' : ''}
        ${t.floor ? '<span class="tag">' + esc(t.floor) + '</span>' : ''}
        <div style="margin-top:6px">${esc(t.address || '')}</div>
      </div>
      <div class="vs">
        <div><div class="k">官方評級</div><div class="v">${esc(t.official_grade?.replace('級', '') || '—')}</div></div>
        <div class="mid">VS</div>
        <div><div class="k">網民評分</div>${t.rating_count
            ? `<div class="v">${(+t.avg_overall).toFixed(1)}</div>${starBar(t.avg_overall, true)}<div class="k">${t.rating_count} 人評過</div>`
            : '<div class="v">—</div><div class="k">還沒人評</div>'}</div>
      </div>
      ${facts.length ? `<div class="facts">${facts.map(f => `<span class="fact">${f}</span>`).join('')}</div>` : ''}
      <button class="btn" id="rateBtn">${mine ? '✏️ 修改我的評分' : '🧻 我要評分'}</button>
      <a class="btn sec" style="text-align:center;text-decoration:none" target="_blank" rel="noopener"
         href="https://www.google.com/maps/dir/?api=1&destination=${t.lat},${t.lng}">🧭 帶我去（急！）</a>
      <div class="reviews">
        ${rs.length ? rs.map(r => `
          <div class="rv"><span class="st">${stars(r.overall)}</span> <small>${esc(r.nickname || '匿名網友')}・${ago(r.created_at)}</small>
            ${r.comment ? `<div>${esc(r.comment)}</div>` : ''}
</div>`).join('')
          : '<div class="empty" style="padding:16px">還沒人評過，你來當第一個勇者 💪</div>'}
      </div>
      ${t.source === 'user' && api.user && t.created_by === api.user.id
        ? '<button class="btn danger" id="delBtn">🗑 刪除這間（我新增的）</button>' : ''}
      <button class="report" id="reportBtn">回報問題（不存在／位置錯／不當內容）</button>`);
    $('#delBtn') && ($('#delBtn').onclick = async () => {
      if (!confirm(`確定刪除「${t.name}」？你自己的評分也會一起刪掉。`)) return;
      try { await api.deleteToilet(t.id); closeSheet(); loadMarkers(); toast('刪掉了 🧹'); }
      catch (e) { toast('刪除失敗：' + e.message); }
    });
    $('#rateBtn').onclick = () => api.user ? openRateForm(t, mine) : needLogin('評分');
    $('#reportBtn').onclick = async () => {
      if (!api.user) return needLogin('回報');
      const reason = prompt('哪裡有問題？（例如：這間不存在、位置錯了、評論不當）');
      if (!reason) return;
      await api.report(t.id, reason.slice(0, 200));
      toast('收到，謝謝回報 🙏');
    };
  } catch (e) { openSheet(`<div class="empty">載入失敗：${esc(e.message)}</div>`); }
}

// ---- 評分表單 ----
function starInput(name, val = 0, small = false) {
  return `<div class="stars${small ? ' sm' : ''}" data-name="${name}" data-val="${val}">
    ${[1, 2, 3, 4, 5].map(i => `<button type="button" data-v="${i}" class="${i <= val ? 'on' : ''}">${small ? '⭐' : '🧻'}</button>`).join('')}</div>`;
}
function ynInput(name, val = null) {
  return `<div class="yn" data-name="${name}" data-val="${val ?? ''}">
    <button type="button" data-v="1" class="${val === true ? 'on' : ''}">有</button>
    <button type="button" data-v="0" class="${val === false ? 'on' : ''}">沒有</button></div>`;
}
function bindInputs(root) {
  root.querySelectorAll('.stars').forEach(g => g.onclick = e => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    g.dataset.val = b.dataset.v;
    g.querySelectorAll('button').forEach(x => x.classList.toggle('on', +x.dataset.v <= +b.dataset.v));
  });
  root.querySelectorAll('.yn').forEach(g => g.onclick = e => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    const same = g.dataset.val === b.dataset.v;
    g.dataset.val = same ? '' : b.dataset.v;
    g.querySelectorAll('button').forEach(x => x.classList.toggle('on', !same && x === b));
  });
}
const readVal = (root, name) => {
  const g = root.querySelector(`[data-name="${name}"]`); const v = g?.dataset.val;
  if (g?.classList.contains('yn')) return v === '' ? null : v === '1';
  return v && +v ? +v : null;
};

function openRateForm(t, mine = {}) {
  mine ||= {};
  openSheet(`
    <h2>評分：${esc(t.name)}</h2>
    <div class="field"><label>整體舒適度</label>${starInput('overall', mine.overall)}</div>
    <div class="field"><label>細項（可略過）</label>
      <div class="row"><span>乾淨</span>${starInput('clean', mine.clean, true)}</div>
      <div class="row"><span>氣味</span>${starInput('smell', mine.smell, true)}</div>
      <div class="row"><span>隱私／隔音</span>${starInput('privacy', mine.privacy, true)}</div>
    </div>
    <div class="field">
      <div class="row"><span>🧻 有衛生紙？</span>${ynInput('has_paper', mine.has_paper)}</div>
      <div class="row"><span>💺 有免治／溫座？</span>${ynInput('has_bidet', mine.has_bidet)}</div>
      <div class="row"><span>💳 要消費才能用？</span>${ynInput('needs_purchase', mine.needs_purchase)}</div>
    </div>
    <div class="field"><label>一句話心得</label><textarea id="cm" maxlength="300" placeholder="例：免治馬桶還會唱歌，我坐了 20 分鐘">${esc(mine.comment || '')}</textarea></div>
    <div class="field"><label>暱稱</label><input type="text" id="nick" maxlength="20" placeholder="匿名網友" value="${esc(mine.nickname || localStorage.getItem('nick') || '')}"></div>
    <button class="btn" id="submitRate">送出評分</button>
    <button class="btn sec" data-close>取消</button>`);
  const root = $('#sheetBody');
  bindInputs(root);
  $('#submitRate').onclick = async () => {
    const overall = readVal(root, 'overall');
    if (!overall) return toast('先給個整體分數 🧻');
    const nickname = $('#nick').value.trim().slice(0, 20) || null;
    try { nickname && localStorage.setItem('nick', nickname); } catch {}
    $('#submitRate').disabled = true;
    try {
      await api.rate(t.id, {
        overall, clean: readVal(root, 'clean'), smell: readVal(root, 'smell'), privacy: readVal(root, 'privacy'),
        has_paper: readVal(root, 'has_paper'), has_bidet: readVal(root, 'has_bidet'), needs_purchase: readVal(root, 'needs_purchase'),
        comment: $('#cm').value.trim().slice(0, 300) || null, nickname,
      });
      toast('評分完成，功德 +1 🙏');
      if (state.tab === 'mine') loadMine();
      openToilet(t.id); loadMarkers();
    } catch (e) { toast('送出失敗：' + e.message); $('#submitRate').disabled = false; }
  };
}

// ---- 新增廁所 ----
function openAddForm(latlng) {
  state.pickMarker = L.marker(latlng).addTo(map);
  map.panTo(latlng);
  let cat = state.cat || 'mall';
  openSheet(`
    <h2>新增廁所</h2>
    <div class="sub">位置已標在地圖上。新增後會先顯示「待確認」，累積 3 人評分就正式上榜。</div>
    <div class="field"><label>名稱</label><input type="text" id="nm" maxlength="60" placeholder="例：漢神巨蛋 B1 女廁"></div>
    <div class="field"><label>類型</label><div class="cats">
      ${CATS.slice(1).map(([k, n, e]) => `<button type="button" class="chip${k === cat ? ' on' : ''}" data-c="${k}">${e} ${n}</button>`).join('')}</div></div>
    <div class="field"><label>樓層／位置說明</label><input type="text" id="fl" maxlength="20" placeholder="例：B1 美食街旁、大廳左轉"></div>
    <div class="field"><div class="row"><span>💳 要消費才能用？</span>${ynInput('needs_purchase')}</div></div>
    <button class="btn" id="submitAdd">新增並評分</button>
    <button class="btn sec" data-close>取消</button>`);
  const root = $('#sheetBody');
  bindInputs(root);
  root.querySelector('.cats').onclick = e => {
    const b = e.target.closest('[data-c]'); if (!b) return;
    cat = b.dataset.c;
    root.querySelectorAll('.cats .chip').forEach(x => x.classList.toggle('on', x === b));
  };
  $('#submitAdd').onclick = async () => {
    const name = $('#nm').value.trim();
    if (name.length < 2) return toast('取個名字吧，例如「XX百貨 3F」');
    $('#submitAdd').disabled = true;
    try {
      const row = await api.addToilet({
        name, category: cat, floor: $('#fl').value.trim() || null,
        needs_purchase: readVal(root, 'needs_purchase'),
        lat: +latlng.lat.toFixed(6), lng: +latlng.lng.toFixed(6),
      });
      if (state.pickMarker) { map.removeLayer(state.pickMarker); state.pickMarker = null; }
      loadMarkers();
      openRateForm({ ...row, rating_count: 0 });
    } catch (e) { toast('新增失敗：' + e.message); $('#submitAdd').disabled = false; }
  };
}

// =================== 登入 ===================
function needLogin(what) {
  openSheet(`<h2>先登入才能${what}</h2>
    <div class="sub">登入是為了擋洗版：每人每間只能評一次。我們不會公開你的帳號，評論只顯示你自己取的暱稱。</div>
    <button class="btn line" data-login="line">LINE 登入</button>
    <button class="btn google" data-login="google">Google 登入</button>
    <button class="btn sec" data-close>先看看就好</button>`);
  document.querySelectorAll('[data-login]').forEach(b => b.onclick = async () => {
    try { await api.login(b.dataset.login); closeSheet(); } catch (e) { toast('登入失敗：' + e.message); }
  });
}
function renderLogin(u) {
  $('#loginBtn').textContent = u ? '登出' : '登入';
  $('#loginBtn').onclick = () => u ? api.logout() : needLogin('評分');
}
api.onAuth(u => { renderLogin(u); if (state.tab === 'mine') loadMine(); });
renderLogin(api.user);

// =================== 為什麼叫出恭 ===================
function openAbout() {
  openSheet(`<div class="about">
    <h2>為什麼叫「出恭」？🚽</h2>
    <div class="pai-wrap">
      <div class="pai"><div class="pai-in"><span class="pai-txt">入敬</span></div></div>
      <div class="pai"><div class="pai-in"><span class="pai-txt">出恭</span></div></div>
    </div>
    <div class="pai-cap">（示意）明清考場的「出恭入敬」牌</div>
    <p>「出恭」就是<b>上廁所</b>的文雅講法，典故來自明清的科舉考試。</p>
    <p>相傳考生一進考場就不能隨便走動，想上廁所要先跟監考官領「<b>出恭入敬</b>」牌，拿著牌子才能離座。意思是：出去時恭恭敬敬，回來也要規規矩矩。</p>
    <p>久而久之，「出恭」就變成上廁所的代稱：上小號叫「出小恭」，上大號叫「出大恭」。</p>
    <p>所以「出恭指南」，就是<b>全台灣上廁所的米其林指南</b>——只是評審是你。</p>
    <button class="btn" data-close>懂了，帶我去找廁所</button>
    <button class="btn sec" onclick="openInstall()">📲 加到手機主畫面</button>
    <p style="text-align:center;font-size:12px;margin-top:14px"><a href="privacy.html">隱私權政策</a>　・　<a href="terms.html">服務條款</a></p>
  </div>`);
}
$('#aboutBtn').onclick = openAbout;
// 第一次來的人自動跳一次
try { if (!localStorage.getItem('seenAbout')) { localStorage.setItem('seenAbout', '1'); setTimeout(openAbout, 600); } } catch {}

// =================== 加到主畫面 ===================
const UA = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(UA);
const isLINE = /\bLine\//i.test(UA);
const inApp = isLINE || /FBAN|FBAV|Instagram|Messenger|MicroMessenger|Threads|Barcelona/i.test(UA);
const isStandalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let installEvt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; });

const SHARE_SVG = '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="M7.5 7.5 12 3l4.5 4.5"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
const ADD_SVG = '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M12 8v8M8 12h8"/></svg>';
const DOTS_SVG = '<svg class="ico" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>';

function homeMock() {
  const apps = ['#8ecae6', '#ffb4a2', '#b5e48c', '#cdb4db', '#ffd6a5', '#a0c4ff', '#bde0fe', '#f4a261', '#90be6d', '#e9c46a', '#c8b6ff'];
  const cells = apps.map(c => `<i style="background:${c}"></i>`);
  cells.splice(6, 0, '<b class="me"><img src="icon.svg" alt=""><span>出恭指南</span><em>👆</em></b>');
  return `<div class="phone"><div class="notch"></div><div class="grid">${cells.join('')}</div>
    <div class="dock"><i style="background:#06c755"></i><i style="background:#4cc9f0"></i><i style="background:#f72585"></i><i style="background:#fb8500"></i></div></div>`;
}

function openInstall() {
  let steps;
  if (inApp) {
    steps = `
      <div class="istep"><span class="n">1</span><div>現在是在 ${isLINE ? 'LINE' : 'App'} 裡面開的，要先<b>用瀏覽器打開</b>：
        ${isLINE ? '<button class="btn" id="openExt">用瀏覽器打開 ↗</button>'
                 : `點右上角 <span class="pill">${DOTS_SVG} ⋯</span> →「在瀏覽器中開啟」`}</div></div>
      <div class="istep"><span class="n">2</span><div>到瀏覽器後，再點一次畫面下方的 <b>📲 加到主畫面</b> 照著做</div></div>`;
  } else if (isIOS) {
    steps = `
      <div class="istep"><span class="n">1</span><div>點 Safari 下方（或網址列旁）的 <span class="pill">${SHARE_SVG} 分享</span></div></div>
      <div class="arrow">⬇</div>
      <div class="istep"><span class="n">2</span><div>往下滑，點 <span class="pill">${ADD_SVG} 加入主畫面</span></div></div>
      <div class="arrow">⬇</div>
      <div class="istep"><span class="n">3</span><div>右上角按 <span class="pill">加入</span>，完成！</div></div>`;
  } else if (installEvt) {
    steps = `<button class="btn" id="doInstall">📲 一鍵加到主畫面</button>`;
  } else {
    steps = `
      <div class="istep"><span class="n">1</span><div>點瀏覽器右上角 <span class="pill">${DOTS_SVG} 選單</span></div></div>
      <div class="arrow">⬇</div>
      <div class="istep"><span class="n">2</span><div>點 <span class="pill">${ADD_SVG} 加到主畫面</span>（或「安裝應用程式」）</div></div>
      <div class="arrow">⬇</div>
      <div class="istep"><span class="n">3</span><div>按 <span class="pill">新增</span>，完成！</div></div>`;
  }
  openSheet(`<div class="install">
    <h2>不想內急時找不到廁所？🚽💨</h2>
    <div class="sub">把出恭指南加到手機主畫面，像 App 一樣一點就開，最近的廁所馬上找到。</div>
    ${homeMock()}
    <div class="isteps">${steps}</div>
    <button class="btn sec" data-close>下次再說</button>
  </div>`);
  $('#openExt') && ($('#openExt').onclick = () => {
    const u = new URL(location.href); u.searchParams.set('openExternalBrowser', '1'); location.href = u.toString();
  });
  $('#doInstall') && ($('#doInstall').onclick = async () => {
    installEvt.prompt(); const r = await installEvt.userChoice; installEvt = null;
    if (r.outcome === 'accepted') { closeSheet(); toast('加好了！內急時一點就開 🚽'); }
  });
}
window.openInstall = openInstall;

// 手機、還沒加到主畫面的人：第 2 次以後來訪，或停留 20 秒，才顯示提示條（不要一進來就煩人）
(function installNudge() {
  if (isStandalone || !(isIOS || isAndroid)) return;
  let visits = 0, snooze = 0;
  try { visits = +localStorage.getItem('visits') + 1; localStorage.setItem('visits', visits); snooze = +localStorage.getItem('installSnooze') || 0; } catch {}
  if (Date.now() < snooze) return;
  const show = () => {
    if (document.querySelector('.ibar')) return;
    document.body.insertAdjacentHTML('beforeend',
      '<div class="ibar"><button class="ibar-go">📲 <b>加到主畫面</b>，內急不用找</button><button class="ibar-x" aria-label="關閉">✕</button></div>');
    document.querySelector('.ibar-go').onclick = () => { document.querySelector('.ibar')?.remove(); openInstall(); };
    document.querySelector('.ibar-x').onclick = () => {
      document.querySelector('.ibar')?.remove();
      try { localStorage.setItem('installSnooze', Date.now() + 7 * 864e5); } catch {}
    };
  };
  setTimeout(show, visits >= 2 ? 2500 : 20000);
})();

// =================== 其他 ===================
let toastTimer;
function toast(msg) {
  const el = $('#toast'); el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.hidden = true, 2600);
}
if ('serviceWorker' in navigator && !DEMO) navigator.serviceWorker.register('sw.js').catch(() => {});

loadMarkers();
// 第一次來：先問位置，直接跳到附近
if (!location.hash && navigator.geolocation) {
  navigator.geolocation.getCurrentPosition(p => map.setView([p.coords.latitude, p.coords.longitude], 16), () => {}, { timeout: 6000 });
}
window.__app = { map, openToilet, openRateForm, openAddForm, api };
