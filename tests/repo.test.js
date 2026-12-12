'use strict';
/* 不用開瀏覽器的檢查：整個 repo 裡沒有密鑰、每一頁都擋搜尋引擎、
 * 外部程式庫版本釘死、頁面之間的連結沒有斷。 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ROOT } = require('./lib/harness');

const SKIP_DIRS = new Set(['.git', 'node_modules', 'artifacts']);
function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = path.join(dir, name), st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out); else if (st.size < 5 * 1024 * 1024) out.push(p);
  }
  return out;
}
const FILES = walk(ROOT);
const PAGES = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html')).sort();
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('repo 裡有 11 個頁面（多了或少了要更新測試清單）', () => {
  assert.deepEqual(PAGES, ['cases.html', 'catalog.html', 'cost-map.html', 'cost.html', 'far.html', 'finder.html', 'index.html', 'ipas.html', 'law.html', 'slashie.html', 'supply.html']);
});

test('整個 repo 沒有密鑰', () => {
  /* 規則寫成拼起來的字串，這個檔案自己才不會被掃到 */
  const RULES = [
    ['Supabase secret key', new RegExp('sb_' + 'secret_[A-Za-z0-9_-]{8,}')],
    ['Notion token', new RegExp('\\b(?:ntn_[A-Za-z0-9]{20,}|secret_[A-Za-z0-9]{32,})')],
    ['Google OAuth client secret', new RegExp('GOC' + 'SPX-[A-Za-z0-9_-]{10,}')],
    ['GitHub token', new RegExp('\\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})')],
    ['私鑰', new RegExp('-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE ' + 'KEY-----')]
  ];
  const JWT = /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;
  const hits = [];
  for (const f of FILES) {
    const rel = path.relative(ROOT, f);
    if (/(^|\/)\.env|\.atlas_env$/.test(rel)) { hits.push(rel + '：環境變數檔不可以放進 repo'); continue; }
    let s; try { s = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
    for (const [name, re] of RULES) if (re.test(s)) hits.push(rel + '：' + name);
    for (const m of s.match(JWT) || []) {
      let role = '?'; try { role = JSON.parse(Buffer.from(m.split('.')[1], 'base64url').toString()).role || '?'; } catch (_) {}
      if (role !== 'anon') hits.push(rel + '：JWT（role=' + role + '）');
    }
  }
  assert.deepEqual(hits, []);
});

test('頁面裡的 Supabase 金鑰是公開用的那一把，而且每頁一致', () => {
  const seen = new Set();
  for (const f of PAGES) {
    const s = read(f);
    const url = (s.match(/SB_URL\s*=\s*'([^']+)'/) || [])[1], key = (s.match(/SB_KEY\s*=\s*'([^']+)'/) || [])[1];
    if (!url && !key) continue;                      // 沒接資料庫的頁（關聯圖）
    assert.match(url, /^https:\/\/[a-z0-9]+\.supabase\.co$/, f);
    assert.match(key, /^sb_publishable_/, f + '：只能放 publishable key');
    seen.add(url + ' ' + key);
  }
  assert.equal(seen.size, 1, '各頁的網址或金鑰不一致');
});

test('每一頁都擋搜尋引擎；除了要連 Google 登入的頁，都不送出來源網址', () => {
  const NEEDS_REFERRER = ['index.html', 'slashie.html'];   // 行事曆要連 Google，擋掉來源網址會連不上
  for (const f of PAGES) {
    const s = read(f);
    assert.match(s, /<meta name="robots" content="noindex,nofollow">/, f + ' 少了 noindex');
    if (!NEEDS_REFERRER.includes(f)) assert.match(s, /<meta name="referrer" content="no-referrer">/, f + ' 少了 no-referrer');
  }
});

test('外部程式庫都釘在確切版本', () => {
  for (const f of PAGES) {
    for (const m of read(f).matchAll(/<script[^>]*\ssrc="(https?:\/\/[^"]+)"/g)) {
      const u = new URL(m[1]);
      assert.equal(u.host, 'cdn.jsdelivr.net', `${f}：程式庫來源不在白名單 ${u.host}`);
      assert.match(u.pathname, /@\d+\.\d+\.\d+\//, `${f}：${m[1]} 沒有釘確切版本`);
    }
  }
});

test('頁面之間的連結都指到存在的檔案', () => {
  const broken = [];
  for (const f of PAGES) {
    const s = read(f);
    const re = /(?:href|src)\s*=\s*["'`]([A-Za-z0-9_-]+\.html)|location(?:\.href)?\s*=\s*["'`]([A-Za-z0-9_-]+\.html)|open\(\s*["'`]([A-Za-z0-9_-]+\.html)/g;
    for (const m of s.matchAll(re)) { const to = m[1] || m[2] || m[3]; if (!PAGES.includes(to)) broken.push(`${f} → ${to}`); }
  }
  assert.deepEqual([...new Set(broken)], []);
});

test('測試檔裡沒有真實的案名、客戶或廠商', () => {
  /* 假資料一律用「測試」開頭的名字。這裡擋的是「看起來像真名」的字尾，
   * 不把真名寫進清單（寫進來就等於公開了）。 */
  const bad = [];
  for (const f of FILES.filter((x) => x.startsWith(path.join(ROOT, 'tests') + path.sep) && /\.(js|json|md)$/.test(x) && !x.endsWith('package-lock.json'))) {
    const s = fs.readFileSync(f, 'utf8');
    for (const m of s.matchAll(/['"`]([^'"`\n]{0,12}(?:建設|營造|開發|窯業|實業|工程行|事務所))['"`]/g)) if (!m[1].startsWith('測試') && !/[\/／、]/.test(m[1])) bad.push(path.relative(ROOT, f) + '：' + m[1]);
  }
  assert.deepEqual(bad, []);
});
