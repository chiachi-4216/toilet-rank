# 出恭指南 🚽 全台最舒適廁所，網民說了算

純靜態網站（不用 build）＋ Supabase。Vercel、Supabase 都用免費方案，每月 0 元。

## 上線步驟（約 20 分鐘）

1. **建 Supabase 專案**（免費），到 SQL Editor 貼上 `supabase/schema.sql` 全部執行。
2. **開登入**（Google 跟 LINE 都要設，步驟見下方「登入設定」）。
   Authentication → URL Configuration 的 Site URL 填你的 Vercel 網址。
3. **填 `config.js`**：Project Settings → API 的 Project URL 和 `anon` key。
   （anon key 本來就是公開的，放前端沒問題；`service_role` key 絕對不要放進來）
4. **推到 GitHub → Vercel Import**，Framework 選 Other，不用任何設定。
5. **匯入官方公廁資料**（在自己電腦跑一次就好，之後想更新再跑）：
   ```bash
   SUPABASE_URL=https://xxx.supabase.co \
   SUPABASE_SERVICE_KEY=你的service_role_key \
   MOENV_API_KEY=環境部API金鑰 \
   node scripts/import-moenv.mjs
   ```
   - API 金鑰到 https://data.moenv.gov.tw 註冊會員後免費申請
   - 預設資料集代碼 `fac_p_07`，如果報錯，去 https://data.moenv.gov.tw/swagger/ 搜「公廁」找正確代碼，
     用 `MOENV_DATASET=代碼` 指定
   - 也可以從 data.gov.tw「全國公廁建檔資料」手動下載 CSV：`node scripts/import-moenv.mjs ./檔名.csv`

`config.js` 沒填的時候會跑「示範模式」（假資料、不會存），可以先開來玩。

## 登入設定

### Google
Authentication → Sign In / Providers → Google 打開，填 Google Cloud 建的 OAuth Client ID / Secret。

### LINE（Supabase 沒有內建，用「自訂 OAuth 登入」接）
1. 到 LINE Developers Console → 建一個 Provider → 新增 **LINE Login** channel（App type 選 Web app）。
   記下 Channel ID 和 Channel secret。
2. Supabase Dashboard → Authentication → Sign In / Providers → **Custom OAuth Providers** → 新增，填：
   | 欄位 | 值 |
   |---|---|
   | Type | OAuth2 |
   | Identifier | `custom:line`（要跟 config.js 的 LINE_PROVIDER 一樣） |
   | Client ID / Secret | LINE 的 Channel ID / Channel secret |
   | Authorization URL | `https://access.line.me/oauth2/v2.1/authorize` |
   | Token URL | `https://api.line.me/oauth2/v2.1/token` |
   | Userinfo URL | `https://api.line.me/oauth2/v2.1/userinfo` |
   | Scopes | `openid profile` |
   | Email optional | **打開**（LINE 預設不給 email） |
3. 把 Supabase 那頁顯示的 **Callback URL** 複製，貼到 LINE channel 的 LINE Login → Callback URL。
4. LINE channel 狀態從 Developing 改成 **Published**，不然只有你自己登得進去。

## 規則（都寫在資料庫裡，前端改不掉）

- 要 Google 登入才能評分／新增；每人每間只能評一次（可修改）
- 網民新增的廁所先是「待確認」，累積 3 人評分自動轉正
- 每人每天最多新增 10 間
- 同一間被 3 個不同的人檢舉 → 自動隱藏，你到 Supabase Table Editor 的 `reports` 看，
  沒問題就把 `toilets.status` 改回 `active`
- 排行榜至少 3 人評分才上榜，用貝氏平均排序（避免 1 人 5 星就第一）
- 沒有照片功能，只有分數跟文字評論（最多 300 字）

## 免費額度大概撐多久

Supabase 免費資料庫 500MB。8 萬筆公廁約 30MB，一則評論不到 1KB，幾十萬則評論都放得下。
注意：Supabase 免費專案 7 天沒人用會暫停，有流量就不會。

## 檔案

- `index.html` `style.css` `app.js` — 網站本體
- `config.js` — Supabase 連線設定
- `demo-data.js` — 示範模式假資料
- `supabase/schema.sql` — 資料表、排行榜、權限規則
- `scripts/import-moenv.mjs` — 環境部公廁資料匯入
