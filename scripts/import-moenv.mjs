// 匯入環境部「全國公廁建檔資料」到 Supabase
//
// 用法（在自己電腦上跑，需要 Node 18+）：
//   SUPABASE_URL=https://xxx.supabase.co \
//   SUPABASE_SERVICE_KEY=<service_role key，不要放進前端！> \
//   MOENV_API_KEY=<環境部開放資料 API key> \
//   node scripts/import-moenv.mjs
//
// 或者用手動下載的檔案（CSV 或 JSON）：
//   node scripts/import-moenv.mjs ./toilets.csv
//
// API key 免費申請：https://data.moenv.gov.tw → 會員登入 → API 金鑰
// 資料集代碼預設 fac_p_07；如果抓不到，到 https://data.moenv.gov.tw/swagger/ 搜「公廁」，
// 把正確代碼填到 MOENV_DATASET。

import { readFile } from 'node:fs/promises';

const SUPABASE_URL = need('SUPABASE_URL');
const SERVICE_KEY = need('SUPABASE_SERVICE_KEY');
const DATASET = process.env.MOENV_DATASET || 'fac_p_07';
const file = process.argv[2];

function need(k) {
  const v = process.env[k];
  if (!v) { console.error(`缺少環境變數 ${k}`); process.exit(1); }
  return v;
}

// ---- 分類：官方 type/type2 + 名稱關鍵字 ----
const RULES = [
  ['hotel',   /飯店|旅館|酒店|旅店|hotel|會館|民宿/i],
  ['mall',    /百貨|購物|商場|量販|商城|outlet|mall|賣場|商圈|夜市|市場/i],
  ['station', /車站|捷運|轉運|機場|高鐵|台鐵|臺鐵|客運|交通|轉乘|航空站|港/i],
  ['gas',     /加油站|加氣站/i],
  ['park',    /公園|綠地|風景|森林|遊憩|觀光|步道|海水浴場|河濱|自行車道|休憩|遊客中心/i],
];
export function categorize(...texts) {
  const s = texts.filter(Boolean).join(' ');
  for (const [cat, re] of RULES) if (re.test(s)) return cat;
  return 'other';
}

// ---- 讀資料 ----
async function fetchApi() {
  const key = need('MOENV_API_KEY');
  const all = [];
  for (let offset = 0; ; offset += 1000) {
    const url = `https://data.moenv.gov.tw/api/v2/${DATASET}?api_key=${key}&format=json&limit=1000&offset=${offset}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`環境部 API 回應 ${res.status}（資料集代碼 ${DATASET} 對嗎？）`);
    const body = await res.json();
    const rows = Array.isArray(body) ? body : body.records || [];
    all.push(...rows);
    process.stdout.write(`\r已下載 ${all.length} 筆`);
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
  if (path.endsWith('.json')) { const j = JSON.parse(text); return Array.isArray(j) ? j : j.records; }
  return parseCsv(text);
}

// 欄位名稱英文/中文都吃
const pick = (r, ...ks) => { for (const k of ks) if (r[k] != null && r[k] !== '') return String(r[k]).trim(); return null; };

function toRow(r) {
  const lat = parseFloat(pick(r, 'latitude', '緯度'));
  const lng = parseFloat(pick(r, 'longitude', '經度'));
  const name = pick(r, 'name', '公廁名稱', '名稱');
  if (!name || !(lat > 21 && lat < 27) || !(lng > 118 && lng < 123)) return null;
  const type = pick(r, 'type', '公廁類別', '公廁類型');
  const type2 = pick(r, 'type2');
  return {
    moenv_no: pick(r, 'number', '公廁編號') || `${name}@${lat},${lng}`,
    source: 'moenv',
    status: 'active',
    name: name.slice(0, 60),
    address: pick(r, 'address', '地址', '公廁地址'),
    city: pick(r, 'country', 'city', '縣市'),
    official_grade: pick(r, 'grade', '等級', '公廁級別'),
    category: categorize(type, type2, name),
    lat, lng,
    created_by: null,
  };
}

async function upsert(rows) {
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const res = await fetch(`${SUPABASE_URL}/rest/v1/toilets?on_conflict=moenv_no`, {
      method: 'POST',
      headers: {
        apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify(chunk),
    });
    if (!res.ok) throw new Error(`Supabase 寫入失敗：${res.status} ${await res.text()}`);
    process.stdout.write(`\r已寫入 ${Math.min(i + 500, rows.length)} / ${rows.length}`);
  }
  console.log();
}

const raw = file ? await readLocal(file) : await fetchApi();
const seen = new Set();
const rows = raw.map(toRow).filter(r => r && !seen.has(r.moenv_no) && seen.add(r.moenv_no));
const count = rows.reduce((m, r) => (m[r.category] = (m[r.category] || 0) + 1, m), {});
console.log(`有效 ${rows.length} 筆，分類：`, count);
if (raw[0]) console.log('第一筆原始資料長這樣（對欄位用）：', raw[0]);
await upsert(rows);
console.log('完成 🚽');
