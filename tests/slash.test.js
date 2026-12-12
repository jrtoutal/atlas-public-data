'use strict';
/* Slash（index.html）：看板的分組、篩選、新增與完成、存檔失敗的提示、行事曆新增。 */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./lib/harness');
const S = require('./lib/seeds');

after(() => h.stop());

/* 看板現在的樣子：每一組的標題和底下的案子 */
const board = (page) => page.evaluate(() => {
  const out = []; let cur = { group: '', rows: [] };
  for (const el of document.querySelectorAll('.lgrp, .lrh')) {
    if (el.classList.contains('lgrp')) { cur = { group: el.innerText.replace(/\s+/g, ' ').trim(), rows: [] }; out.push(cur); }
    else { if (!out.includes(cur)) out.push(cur); cur.rows.push(el.querySelector('b').textContent); }
  }
  return out;
});
const sorted = (b) => b.map((g) => ({ group: g.group, rows: [...g.rows].sort() })).sort((a, c) => a.group.localeCompare(c.group));
const openBoard = (extra) => h.open('index.html', Object.assign({ seed: S.slashBoard(), hash: 'b' }, extra || {}));

test('看板：預設依業主分組，數字正確', async () => {
  const o = await openBoard();
  try {
    assert.deepEqual(sorted(await board(o.page)), sorted([
      { group: '▾ 測試乙營造 2 案・2 件進行中・1 逾期', rows: ['二號', '測試案五號'] },   // 今天到期的那件不算逾期
      { group: '▾ 測試丁建設 1 案・1 件進行中', rows: ['四號'] },
      { group: '▾ 測試丙開發 1 案・1 件進行中', rows: ['三號'] },
      { group: '▾ 測試甲建設 1 案・0 件進行中', rows: ['測試案一號－A區'] }
    ]));
    assert.equal(await o.page.locator('.lrh.idle').count(), 1, '沒有進行中工作的案子只有一個');
    assert.match(await o.page.locator('#pb').innerText(), /5\s*建材專案[\s\S]*4\s*進行中的工作項目[\s\S]*1\s*逾期/);
    assert.deepEqual(o.errors, []);
  } finally { await o.close(); }
});

test('看板：收合一組，那一組的案子收起來', async () => {
  const o = await openBoard();
  try {
    const first = (await board(o.page))[0];
    await o.page.locator('.lgrp').first().click();
    const now = await board(o.page);
    assert.equal(now[0].group, first.group.replace('▾', '▸'));
    assert.deepEqual(now[0].rows, []);
    assert.equal(now.length, 4);
  } finally { await o.close(); }
});

test('看板：依主階段分組，照階段順序排', async () => {
  const o = await openBoard();
  try {
    await o.page.click('[data-bgm="st"]');
    const b = await board(o.page);
    assert.deepEqual(b.map((g) => g.group), ['▾ 指定規劃 3 案・2 件進行中', '▾ 詢價發包 1 案・1 件進行中・1 逾期', '▾ 選色打樣 1 案・1 件進行中']);
    assert.deepEqual(b.map((g) => [...g.rows].sort()), [['三號', '測試案一號－A區', '測試案五號'].sort(), ['二號'], ['四號']]);
  } finally { await o.close(); }
});

test('看板：搜尋會篩選，而且打字時游標留在搜尋框', async () => {
  const o = await openBoard();
  try {
    await o.page.fill('#bfQ', '測試乙');                                       // 用業主名字的一部分找
    await o.page.waitForFunction(() => document.querySelectorAll('.lrh').length === 2);
    assert.deepEqual((await board(o.page)).flatMap((g) => g.rows).sort(), ['二號', '測試案五號'].sort());
    assert.equal(await o.page.evaluate(() => document.activeElement.id), 'bfQ');
    await o.page.click('[data-bfclr]');
    await o.page.waitForFunction(() => document.querySelectorAll('.lrh').length === 5);
  } finally { await o.close(); }
});

test('看板：「要注意的」只留下逾期或兩天內到期的案子', async () => {
  const o = await openBoard();
  try {
    await o.page.check('#bfHot');
    assert.deepEqual((await board(o.page)).flatMap((g) => g.rows).sort(), ['二號', '四號', '測試案五號'].sort(), '三號的工作五天後才到期，不該出現');
  } finally { await o.close(); }
});

test('看板：有工作的建材專案，列上有連到用料頁的連結；上方入口也有用料', async () => {
  const o = await openBoard();
  try {
    const links = await o.page.evaluate(() => [...document.querySelectorAll('a.vbtn[href^="supply.html"]')].map((a) => a.getAttribute('href')).sort());
    assert.deepEqual(links, ['supply.html?jc=3', 'supply.html?jc=6', 'supply.html?jc=7', 'supply.html?jc=9']);
    const nav = await o.page.evaluate(() => [...document.querySelectorAll('nav.ent a')].map((a) => a.getAttribute('href')));
    for (const f of ['cases.html', 'supply.html', 'finder.html', 'catalog.html', 'law.html', 'far.html', 'cost.html', 'slashie.html']) assert.ok(nav.includes(f), '入口少了 ' + f);
  } finally { await o.close(); }
});

test('看板：新增一張卡片，會寫進待辦，畫面顯示已存', async () => {
  const o = await openBoard();
  try {
    await o.page.click('[data-bgm="none"]');
    await o.page.click('[data-cadd="二號|指定規劃"]');                         // 二號這個案子的「指定規劃」那一格
    await o.page.fill('#bN', '測試項');
    await o.page.click('#bEdF button[type=submit]');
    const ins = await o.waitWrite('tasks', 'insert');
    assert.deepEqual(ins[0][2], { kind: '案件', title: '測試項', tag: '指定', status: '待辦', due_at: h.TODAY + 'T00:00:00+00:00', jc_project_id: 3, ur_project_id: null, tm: null, end_on: null, contact_id: null });
    await o.page.waitForFunction(() => /已存/.test(document.getElementById('saveSt').textContent));
    assert.ok(await o.page.locator('[data-lp="二號"][data-lg="指定規劃"] .lc', { hasText: '測試項' }).isVisible(), '新卡片要留在那一格');
    assert.equal((await o.db('tasks')).length, 5);
    assert.deepEqual(o.errors, []);
  } finally { await o.close(); }
});

test('看板：存檔失敗要明講，卡片不能不見', async () => {
  const o = await openBoard({ fail: { 'tasks:insert': '模擬寫入失敗' } });
  try {
    await o.page.click('[data-bgm="none"]');
    await o.page.click('[data-cadd="二號|指定規劃"]');
    await o.page.fill('#bN', '會失敗的');
    await o.page.click('#bEdF button[type=submit]');
    await o.page.waitForFunction(() => /存檔失敗/.test(document.getElementById('saveSt').textContent), null, { timeout: 6000 });
    assert.equal(await o.page.locator('#saveSt').innerText(), '⚠ 存檔失敗：模擬寫入失敗');
    assert.ok(await o.page.locator('.lc', { hasText: '會失敗的' }).first().isVisible(), '存不進去的卡片要留在畫面上');
    assert.equal((await o.db('tasks')).length, 4, '資料庫不應該多一筆');
  } finally { await o.close(); }
});

test('看板：按完成，待辦改成完成並記下完成日', async () => {
  const o = await openBoard();
  try {
    await o.page.click('[data-ldone="12"]');                                  // 三號的「選色」
    const up = (await o.waitWrite('tasks', 'update')).find((x) => String(x[3].id) === '12');
    assert.ok(up, '要有一筆更新寫到這張卡片');
    assert.equal(up[2].status, '完成');
    assert.equal(up[2].done_on, h.TODAY);
    const row = (await o.db('tasks')).find((t) => t.id === 12);
    assert.equal(row.status, '完成');
    assert.deepEqual(o.errors, []);
  } finally { await o.close(); }
});

test('行事曆：兩週一排；在某一天雙擊可以新增，連同新的聯絡人一起建', async () => {
  const o = await h.open('index.html', { seed: S.slashBoard() });
  try {
    const p = o.page;
    assert.equal(await p.locator('.dcol').count(), 14, '行事曆一排 14 天');
    const [H0, HH] = await p.evaluate(() => [H0, HH]);                        // 頁面自己的起始小時與每小時高度
    const bx = await p.locator('.dcol').nth(2).boundingBox();
    await p.mouse.dblclick(bx.x + bx.width / 2, bx.y + (14.5 - H0 + 0.1) * HH); // 第三天的 14:30
    await p.waitForSelector('#aD');
    assert.equal(await p.inputValue('#aD'), '2026/12/15');
    assert.equal(await p.inputValue('#aTm'), '14:30');
    await p.fill('#aN', '拜訪測試窗口');
    await p.click('[data-akind="td"]');
    assert.equal(await p.inputValue('#aN'), '拜訪測試窗口', '切換種類不能清掉已經打的字');
    assert.equal(await p.inputValue('#aTm'), '14:30');
    await p.selectOption('#aRm', '30');
    await p.type('#aW', '測試窗口');
    await p.click('[data-wnew]');
    const c = await o.waitWrite('contacts', 'insert');
    assert.deepEqual(c[0][2], { name: '測試窗口', scope: '建材' });
    await p.waitForFunction(() => document.getElementById('aWV').value !== '');
    const cid = Number(await p.inputValue('#aWV'));
    await p.click('#anF button[type=submit]');
    const t = await o.waitWrite('tasks', 'insert');
    assert.deepEqual(t[0][2], { kind: '案件', title: '拜訪測試窗口', tag: '指定', status: '待辦', due_at: '2026-12-15T00:00:00+00:00', jc_project_id: null, ur_project_id: null, tm: '14:30', end_on: null, contact_id: cid });
    assert.deepEqual(o.errors, []);
  } finally { await o.close(); }
});

test('提醒時間換算：有時間的預設 60 分鐘前；整天的預設前一天 17:00；「一天前」在整天是前一天 09:00', async () => {
  const o = await h.open('index.html', { seed: S.slashBoard() });
  try {
    assert.deepEqual(await o.page.evaluate(() => [rmMin('', true), rmMin('', false), rmMin('1d', false), rmMin('1d', true), rmMin('30', false)]), [60, 420, 900, 1440, 420]);
  } finally { await o.close(); }
});
