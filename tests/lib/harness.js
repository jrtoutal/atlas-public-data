'use strict';
/* 測試共用：開一個本機小網站放 repo 的頁面，用無頭瀏覽器打開，
 * 把 supabase-js 換成假的，其他對外連線一律擋下來並記錄。
 * 測試完全不碰正式資料庫，也不需要網路。 */
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const STUB = fs.readFileSync(path.join(__dirname, 'supabase-stub.js'), 'utf8');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

/* 測試裡的「今天」固定在這一天，日期算出來的結果才不會天天變 */
const TODAY = '2026-12-13';
const NOW = TODAY + 'T10:00:00+08:00';
const UID = '00000000-0000-4000-8000-000000000001';

let browser = null, server = null, origin = null;

function serve(req, res) {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch (_) { res.writeHead(400); return res.end(); }
  if (p === '/') p = '/index.html';
  const file = path.join(ROOT, p);
  const type = TYPES[path.extname(file)];
  if (!file.startsWith(ROOT + path.sep) || !type || p.startsWith('/tests/') || p.startsWith('/.')) { res.writeHead(404); return res.end('not found'); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(buf);
  });
}

async function start() {
  if (!server) {
    server = http.createServer(serve);
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    origin = 'http://127.0.0.1:' + server.address().port;
  }
  if (!browser) browser = await chromium.launch();
}

async function stop() {
  if (browser) await browser.close();
  if (server) await new Promise((ok) => server.close(ok));
  browser = server = origin = null;
}

/* 等頁面安靜下來：假資料庫沒有動作超過 quiet 毫秒 */
async function settle(page, quiet = 150, max = 8000) {
  await page.waitForLoadState('load');
  const t0 = Date.now();
  let last = -1, since = Date.now();
  while (Date.now() - t0 < max) {
    const n = await page.evaluate(() => (window.__LOG ? window.__LOG.length : 0) + (window.__READS ? window.__READS.length : 0)).catch(() => -2);
    if (n !== last) { last = n; since = Date.now(); }
    else if (Date.now() - since >= quiet) return;
    await new Promise((ok) => setTimeout(ok, 40));
  }
}

/**
 * 打開一頁。
 * @param {string} file  例如 'supply.html'
 * @param {object} o     seed 假資料；session=false 表示沒登入；defaults 新增時資料庫會補的預設值；
 *                       fail 指定哪張表要回錯誤；query／hash 網址參數；viewport 視窗大小
 */
async function open(file, o = {}) {
  await start();
  const ctx = await browser.newContext({ viewport: o.viewport || { width: 1300, height: 1000 }, timezoneId: 'Asia/Taipei', locale: 'zh-TW' });
  const page = await ctx.newPage();
  const errors = [], external = [];
  page.on('pageerror', (e) => errors.push('頁面錯誤：' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console.error：' + m.text()); });
  page.on('dialog', (d) => (o.dialog === 'dismiss' ? d.dismiss() : d.accept(o.promptText)).catch(() => {}));
  await page.clock.install({ time: new Date(o.now || NOW) });
  await page.addInitScript(([seed, stub]) => { window.__SEED = seed; window.__STUB = stub; },
    [o.seed || {}, { session: o.session !== false, defaults: o.defaults || {}, fail: o.fail || {}, loginFail: !!o.loginFail, delay: o.delay || 0 }]);
  await page.route('**/*', (route) => {
    const req = route.request(), url = req.url();
    if (url.startsWith(origin + '/')) return route.continue();
    external.push(url);
    if (/@supabase\/supabase-js/.test(url)) return route.fulfill({ contentType: 'application/javascript', body: STUB });
    const t = req.resourceType();
    if (t === 'image') return route.fulfill({ contentType: 'image/png', body: PNG });
    if (t === 'stylesheet') return route.fulfill({ contentType: 'text/css', body: '' });
    if (t === 'script') return route.fulfill({ contentType: 'application/javascript', body: '' });
    return route.fulfill({ contentType: 'application/json', body: '{}' });
  });
  await page.goto(origin + '/' + file + (o.query ? '?' + o.query : '') + (o.hash ? '#' + o.hash : ''));
  await settle(page);
  return {
    page, ctx, errors, external, origin,
    settle: (q, m) => settle(page, q, m),
    log: () => page.evaluate(() => window.__LOG),
    writes: (table) => page.evaluate((t) => window.__LOG.filter((x) => !t || x[0] === t), table || null),
    reads: () => page.evaluate(() => window.__READS),
    unknown: () => page.evaluate(() => window.__UNKNOWN),
    /* 等某一筆寫入出現（頁面多半是延遲存檔，不能用固定秒數等） */
    waitWrite: async (table, op, n = 1, timeout = 6000) => {
      await page.waitForFunction(([t, k, c]) => window.__LOG.filter((x) => x[0] === t && (!k || x[1] === k)).length >= c, [table, op || null, n], { timeout });
      return page.evaluate(([t, k]) => window.__LOG.filter((x) => x[0] === t && (!k || x[1] === k)), [table, op || null]);
    },
    db: (table) => page.evaluate((t) => window.__DB[t] || [], table),
    close: () => ctx.close()
  };
}

module.exports = { open, start, stop, settle, ROOT, TODAY, NOW, UID };
