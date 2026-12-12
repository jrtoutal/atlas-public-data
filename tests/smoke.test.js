'use strict';
/* 每一頁的基本檢查：打得開、沒有錯誤、沒登入看不到資料、手機寬度不會橫向捲動、
 * 對外只連白名單上的網域。資料庫是空的假資料庫。 */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./lib/harness');

after(() => h.stop());

/* gate：登入畫面的區塊；app：登入後才出現的區塊（有些頁沒有獨立的 app 區塊） */
const PAGES = [
  { file: 'index.html',    name: 'Slash',    title: /^Slash$/,          gate: '#gate',  reads: true },
  { file: 'supply.html',   name: '用料',     title: /^用料$/,           gate: '#login', app: '#app', reads: true },
  { file: 'cases.html',    name: '案件中心', title: /^ATLAS 案件中心 v/, gate: '#login', app: '#app', reads: true },
  { file: 'catalog.html',  name: '型錄',     title: /^ATLAS 型錄 v/,     gate: '#login', app: '#app', reads: true },
  { file: 'finder.html',   name: '選色表',   title: /^ATLAS 選色表 v/,   gate: '#gate',  reads: true },
  { file: 'law.html',      name: '法規',     title: /^ATLAS 法規條文庫 v/, gate: '#login', app: '#app', reads: true },
  { file: 'far.html',      name: '容積獎勵', title: /^ATLAS 容積獎勵 v/,  gate: '#login', app: '#app', reads: true },
  { file: 'cost.html',     name: '成本分析', title: /^ATLAS 成本分析 v/,  gate: '#login', app: '#app', reads: true },
  { file: 'ipas.html',     name: 'iPAS',     title: /^ATLAS iPAS 證照 v/, gate: '#login', app: '#app', reads: true },
  { file: 'slashie.html',  name: 'Slashie',  title: /^Slashie/,         gate: '#gate',  reads: true },
  { file: 'cost-map.html', name: '試算表關聯圖', title: /關聯圖/,        gate: null }
];

/* 已知還沒修的問題：修好之後把這裡的項目拿掉，測試就會開始把關 */
const KNOWN = {
  hscroll: ['catalog.html']            // 型錄在手機寬度會橫向捲動（2026-12-13 測到，空資料時多出約 105px）
};

/* 頁面可以連出去的網域。多了新的網域，測試會擋下來，要人看過才加進來。 */
const ALLOWED_HOSTS = ['cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];

const visible = (page, sel) => page.evaluate((s) => {
  const e = document.querySelector(s); if (!e) return null;
  const c = getComputedStyle(e); return c.display !== 'none' && c.visibility !== 'hidden';
}, sel);

for (const P of PAGES) {
  test(`${P.name}：登入後打得開，沒有錯誤`, async () => {
    const o = await h.open(P.file);
    try {
      assert.deepEqual(o.errors, [], '頁面出現錯誤');
      assert.match(await o.page.title(), P.title);
      if (P.gate) assert.equal(await visible(o.page, P.gate), false, '登入後登入畫面應該收起來');
      if (P.app) assert.equal(await visible(o.page, P.app), true, '登入後主畫面應該出現');
      if (P.reads) {
        assert.ok((await o.reads()).length > 0, '登入後應該有讀資料');
        assert.deepEqual(await o.unknown(), [], '頁面用了假資料庫還沒做的查詢方法，先補 tests/lib/supabase-stub.js');
      }
      assert.ok((await o.page.evaluate(() => document.body.innerText.trim().length)) > 20, '畫面是空的');
    } finally { await o.close(); }
  });

  if (P.gate) {
    test(`${P.name}：沒登入只看到登入畫面，不會去讀資料`, async () => {
      const o = await h.open(P.file, { session: false });
      try {
        assert.deepEqual(o.errors, []);
        assert.equal(await visible(o.page, P.gate), true, '沒登入應該看到登入畫面');
        if (P.app) assert.equal(await visible(o.page, P.app), false, '沒登入不應該看到主畫面');
        assert.ok(await o.page.locator('input[type=password]').first().isVisible(), '要有密碼欄');
        assert.deepEqual(await o.reads(), [], '沒登入不應該讀任何資料表');
        assert.deepEqual((await o.log()).filter((x) => x[0] !== 'auth'), [], '沒登入不應該寫任何資料');
      } finally { await o.close(); }
    });

    test(`${P.name}：密碼錯會提示，密碼對就進得去`, async () => {
      const bad = await h.open(P.file, { session: false, loginFail: true });
      try {
        await bad.page.locator('input[type=email]').first().fill('tester@example.test');
        await bad.page.locator('input[type=password]').first().fill('wrong');
        await bad.page.locator('input[type=password]').first().press('Enter');
        await bad.settle(250);
        assert.equal(await visible(bad.page, P.gate), true, '密碼錯還是要留在登入畫面');
        assert.match(await bad.page.locator(P.gate).innerText(), /失敗|錯誤|不正確|不對/, '密碼錯要有提示');
        assert.deepEqual(await bad.reads(), [], '登入失敗不應該讀資料');
        assert.deepEqual(bad.errors, []);
      } finally { await bad.close(); }

      const ok = await h.open(P.file, { session: false });
      try {
        await ok.page.locator('input[type=email]').first().fill('tester@example.test');
        await ok.page.locator('input[type=password]').first().fill('whatever');
        await ok.page.locator('input[type=password]').first().press('Enter');
        await ok.page.waitForFunction((s) => { const e = document.querySelector(s); return e && getComputedStyle(e).display === 'none'; }, P.gate, { timeout: 5000 });
        await ok.settle();
        assert.ok((await ok.reads()).length > 0, '登入成功後要開始讀資料');
        assert.deepEqual(ok.errors, []);
      } finally { await ok.close(); }
    });
  }

  test(`${P.name}：手機寬度不會橫向捲動`, { skip: KNOWN.hscroll.includes(P.file) ? '已知問題，還沒修' : false }, async () => {
    const o = await h.open(P.file, { viewport: { width: 390, height: 800 } });
    try {
      const over = await o.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(over <= 0, `整頁比螢幕寬了 ${over}px`);
      assert.deepEqual(o.errors, []);
    } finally { await o.close(); }
  });

  test(`${P.name}：對外只連白名單網域`, async () => {
    const o = await h.open(P.file);
    try {
      const hosts = [...new Set(o.external.map((u) => new URL(u).host))];
      const extra = hosts.filter((x) => !ALLOWED_HOSTS.includes(x));
      assert.deepEqual(extra, [], '多了沒看過的對外連線');
    } finally { await o.close(); }
  });
}

/* 已知問題的反向檢查：如果哪天修好了，這個測試會提醒把 KNOWN 的項目拿掉 */
for (const file of KNOWN.hscroll) {
  test(`${file}：手機橫向捲動的已知問題還在（修好後請從 KNOWN 拿掉）`, async () => {
    const o = await h.open(file, { viewport: { width: 390, height: 800 } });
    try {
      const over = await o.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(over > 0, '看起來已經修好了：把 smoke.test.js 裡 KNOWN.hscroll 的這一頁拿掉，讓測試開始把關');
    } finally { await o.close(); }
  });
}
