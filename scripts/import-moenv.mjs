// 匯入環境部「全國公廁建檔資料」(FAC_P_07) 到 Supabase
//
// 用法（Mac 終端機，在 toilet-rank 資料夾裡執行，需要 Node 18+）：
//
//   先試跑（只下載、整理、印統計，不寫進資料庫）：
//     node scripts/import-moenv.mjs --dry
//
//   正式匯入：
//     SUPABASE_URL=https://xxx.supabase.co SUPABASE_SERVICE_KEY=<service_role key> node scripts/import-moenv.mjs
//
//   也可以用手動下載的檔案（JSON 或 CSV）：
//     node scripts/import-moenv.mjs ./toilets.json --dry
//
// API 金鑰：預設用 data.gov.tw 資料集頁面公開的金鑰；失效的話到
// https://data.gov.tw/dataset/30794 複製新的連結裡的 api_key，用 MOENV_API_KEY=... 指定。
//
// 官方資料把同一處的男廁、女廁、無障礙廁分開登記，這裡會合併成「一個地點」，網友評的是整個地點。

import { readFile } from 'node:fs/promises';

const args = process.argv.slice(2);
const DRY = args.includes('--dry');
const file = args.find(a => !a.startsWith('--'));
const DATASET = process.env.MOENV_DATASET || 'fac_p_07';
const API_KEY = process.env.MOENV_API_KEY || '9e565f9a-84dd-4e79-9097-d403cae1ea75';

function need(k) {
  const v = process.env[k];
  if (!v) { console.error(`\n❌ 缺少 ${k}。正式匯入要在指令前面加上 ${k}=...（試跑請加 --dry）`); process.exit(1); }
  return v;
}

// ---------- 分類 ----------
// 先看名稱（飯店、百貨、加油站最準），再看官方的「公廁類別」
const NAME_RULES = [
  ['hotel',   /飯店|旅館|酒店|旅店|大飯店|會館|hotel|inn|商旅|民宿/i],
  ['gas',     /加油站|加氣站/],
  ['mall',    /百貨|購物|商場|量販|商城|outlet|mall|賣場|三越|遠百|SOGO|崇光|漢神|夢時代|微風|家樂福|好市多|costco|大潤發|IKEA|宜家|愛買|環球購物|義大世界|大魯閣|統一時代|京站|美麗華|新光三越|誠品|Global Mall/i],
  ['station', /車站|捷運|轉運站|機場|航空站|高鐵|台鐵|臺鐵|客運站|火車站|轉乘|服務區|渡輪|碼頭/],
  ['park',    /公園|綠地|風景|森林|遊樂區|步道|海水浴場|河濱|自行車道|遊客中心|農場|國家公園|濕地|親水/],
];
const TYPE2_MAP = {
  '交通': 'station',
  '公園': 'park',
  '觀光地區及風景區': 'park',
};
function categorize(name, type2) {
  for (const [cat, re] of NAME_RULES) if (re.test(name)) return cat;
  return TYPE2_MAP[type2] || 'other';
}

// ---------- 名稱合併 ----------
// 「漢神巨蛋B1-女廁」「漢神巨蛋B1(男廁)」→「漢神巨蛋B1」
const SUFFIX = /[\s\-－_、,，:：]*[(（]?\s*(男女|男|女|無障礙|親子|性別友善|混合|哺集乳|家庭)?\s*(廁所|廁|化妝室|洗手間)?\s*[)）]?\s*$/;
function baseName(name) {
  let n = name.trim();
  for (let i = 0; i < 3; i++) {          // 有些是「-男廁(無障礙)」這種疊兩層
    const m = n.replace(SUFFIX, '').trim();
    if (m === n || m.length < 2) break;
    n = m;
  }
  return n || name.trim();
}

const GRADE_RANK = { '特優級': 4, '優等級': 3, '普通級': 2, '加強級': 1, '改善級': 1 };
const cityOf = addr => {
  const m = (addr || '').replace(/^台/, '臺').match(/^(.{2}[縣市])/);
  return m ? m[1] : null;
};

// ---------- 讀資料 ----------
async function fetchApi() {
  const all = [];
  for (let offset = 0; ; offset += 1000) {
    const url = `https://data.moenv.gov.tw/api/v2/${DATASET}?api_key=${API_KEY}&format=JSON&limit=1000&offset=${offset}`;
    let body;
    for (let tryN = 1; ; tryN++) {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        body = await res.json();
        break;
      } catch (e) {
        if (tryN >= 3) throw new Error(`環境部 API 連不上（${e.message}）。金鑰可能換了，見檔案開頭說明。`);
        await new Promise(r => setTimeout(r, 2000 * tryN));
      }
    }
    const rows = Array.isArray(body) ? body : body.records || [];
    all.push(...rows);
    process.stdout.write(`\r下載中… ${all.length} 筆`);
    if (rows.length < 1000) break;
  }
  console.log();
  return all;
}

function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift().map(h => h.replace(/^﻿/, '').trim());
  return rows.filter(r => r.length > 1).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

async function readLocal(path) {
  const text = await readFile(path, 'utf8');
  const t = text.trimStart();
  if (t.startsWith('[') || t.startsWith('{')) { const j = JSON.parse(t); return Array.isArray(j) ? j : j.records; }
  return parseCsv(text);
}

// ---------- 整理 + 合併 ----------
const pick = (r, ...ks) => { for (const k of ks) if (r[k] != null && String(r[k]).trim() !== '') return String(r[k]).trim(); return null; };

function transform(raw) {
  const places = new Map();
  let bad = 0;
  for (const r of raw) {
    const lat = parseFloat(pick(r, 'latitude', '緯度'));
    const lng = parseFloat(pick(r, 'longitude', '經度'));
    const name = pick(r, 'name', '建檔名稱', '公廁名稱');
    if (!name || !(lat > 21 && lat < 27) || !(lng > 118 && lng < 123)) { bad++; continue; }
    const base = baseName(name).slice(0, 60);
    const address = pick(r, 'address', '地址');
    // 同名、座標在約 30 公尺內 → 同一個地點
    const key = `${base}@${lat.toFixed(3)},${lng.toFixed(3)}`;
    const grade = pick(r, 'grade', '等級');
    const no = pick(r, 'number', '建檔編號');
    const p = places.get(key);
    if (!p) {
      places.set(key, {
        moenv_no: no || key, source: 'moenv', status: 'active',
        name: base.length >= 2 ? base : name.slice(0, 60),
        address, city: cityOf(address),
        official_grade: grade,
        category: categorize(name, pick(r, 'type2', '公廁類別')),
        lat: +lat.toFixed(6), lng: +lng.toFixed(6),
        created_by: null,
        _n: 1,
      });
    } else {
      p._n++;
      if ((GRADE_RANK[grade] || 0) > (GRADE_RANK[p.official_grade] || 0)) p.official_grade = grade;
      if (no && no < p.moenv_no) p.moenv_no = no;   // 用最小的編號當代表，重跑時才會一樣
    }
  }
  return { rows: [...places.values()].map(({ _n, ...r }) => r), bad };
}

async function upsert(rows, url, key) {
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const res = await fetch(`${url}/rest/v1/toilets?on_conflict=moenv_no`, {
      method: 'POST',
      headers: {
        apikey: key,
        // 舊版 service_role（eyJ 開頭）要加 Authorization；新版 sb_secret_ 只放 apikey 就好
        ...(key.startsWith('eyJ') && { Authorization: `Bearer ${key}` }),
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify(chunk),
    });
    if (!res.ok) throw new Error(`Supabase 寫入失敗：${res.status} ${await res.text()}`);
    process.stdout.write(`\r寫入中… ${Math.min(i + 500, rows.length)} / ${rows.length}`);
  }
  console.log();
}

// ---------- 主程式 ----------
const url = DRY ? null : need('SUPABASE_URL').replace(/\/rest\/v1\/?$/, '').replace(/\/$/, '');
const key = DRY ? null : need('SUPABASE_SERVICE_KEY');

const raw = file ? await readLocal(file) : await fetchApi();
const { rows, bad } = transform(raw);
const count = (k) => rows.reduce((m, r) => (m[r[k] ?? '—'] = (m[r[k] ?? '—'] || 0) + 1, m), {});
console.log(`\n原始 ${raw.length} 筆 → 合併成 ${rows.length} 個地點（座標有問題略過 ${bad} 筆）`);
console.log('分類：', count('category'));
console.log('縣市：', count('city'));
console.log('範例：', rows.slice(0, 5).map(r => `${r.name}｜${r.city}｜${r.category}｜${r.official_grade}`));

if (DRY) { console.log('\n✅ 試跑完成，沒有寫進資料庫。確認沒問題後拿掉 --dry、加上 Supabase 金鑰正式匯入。'); process.exit(0); }
await upsert(rows, url, key);
console.log('🚽 匯入完成！打開網站放大地圖就看得到。');
