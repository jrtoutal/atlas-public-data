'use strict';
/* 用料（supply.html）：合約下單線、工廠回覆交貨日、關卡、下單提醒。
 * 測試裡的今天是 2026/12/13。假的一批：需要日 2027/03/01、國產合約交期 90 天 → 合約下單線 2026/12/01。 */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./lib/harness');
const S = require('./lib/seeds');

after(() => h.stop());

/* 新增時資料庫會自己補的預設值（假資料庫不會自己補，所以在這裡講） */
const DEFAULTS = {
  supply_batches: { site: null, origin: '國產', items: [], need_on: null, need_note: null, need_checked_on: null, lead_days: 90, buffer_days: 0, plan_on: null, gates: [], qty_note: null, note: null, ordered_on: null, arrived_on: null, fac_on: null, task_id: null, sort: 0, deleted_at: null },
  tasks: { deleted_at: null, done_on: null }
};
const CNY = '到需要日之前會跨農曆年（2/6），排程時跟工廠確認年假';

async function openSupply(o) {
  const x = Object.assign({ seed: S.supplyOne(), query: 'jc=7', defaults: DEFAULTS, viewport: { width: 1100, height: 1500 } }, o || {});
  const r = await h.open('supply.html', x);
  if (x.session !== false) await r.page.waitForSelector('.bx');
  return r;
}
/* 第一批現在畫面上的樣子 */
const card = (page, i = 0) => page.evaluate((n) => {
  const s = document.querySelectorAll('.bx')[n], t = (e) => (e ? e.textContent.replace(/\s+/g, ' ').trim() : null);
  return {
    title: t(s.querySelector('.tt')), pill: t(s.querySelector('.pill')), tone: s.className.replace('bx', '').trim(),
    line: t(s.querySelector('[data-r=line]')), vs: t(s.querySelector('[data-r=eta]')), gate: t(s.querySelector('.gt .lb')), gates: s.querySelectorAll('.gate').length,
    chips: [...s.querySelectorAll('.chip')].map((c) => c.textContent), checked: t(s.querySelector('.chk span')), sum: t(document.getElementById('sum'))
  };
}, i);
/* 在某一格打字後離開（等同使用者打完按 Tab），並等它存好 */
async function set(o, field, value, n) {
  const before = (await o.log()).length;
  const l = o.page.locator(`.bx [data-f="${field}"]`).first();
  await l.click(); await l.fill(value); await l.press('Tab');
  if (n !== 0) await o.page.waitForFunction((c) => window.__LOG.length > c, before);
  await o.settle(120);
}
const SUM = (bad, warn, ok, wait) => `${bad}工廠趕不上${warn}要注意${ok}正常${wait}已下單等到貨`;

test('一開始：已過合約下單線是「要注意」，不是「已經晚了」', async () => {
  const o = await openSupply();
  try {
    assert.deepEqual(await card(o.page), {
      title: '四號外牆測試甲窯業（國產）', pill: '已過合約下單線 12 天', tone: 'warn',
      line: '合約下單線2026/12/01已過 12 天，要請工廠確認排程', vs: '跟需要日比還沒有工廠的交貨日',
      gate: '下單前要過的關卡 還有 4 關', gates: 4, chips: [CNY], checked: '上次跟工地確認 2026/12/07（6 天前）', sum: SUM(0, 1, 0, 0)
    });
    assert.equal(await o.page.inputValue('#fP'), '7', '從 Slash 帶 ?jc=7 進來，只看那一案');
    assert.equal(await o.page.inputValue('.bx [data-f=need_on]'), '2027/03/01');
    assert.deepEqual(o.errors, []);
  } finally { await o.close(); }
});

test('需要日：看不懂的日期不存；改日期會記下今天跟工地確認過，並帶上原因', async () => {
  const o = await openSupply();
  try {
    await set(o, 'need_on', '2027/13/40', 0);
    assert.match(await o.page.getAttribute('.bx [data-f=need_on]', 'class'), /\bbad\b/);
    assert.equal(await o.page.locator('#st').innerText(), '日期看不懂，請打 8 個數字，例如 20270301');
    assert.deepEqual(await o.writes('supply_batches'), [], '看不懂的日期不應該寫進資料庫');

    await o.page.locator('.bx [data-f="need_note"]').fill('結構進度延後，工地說延到三月下旬');
    await set(o, 'need_on', '20270325');
    const up = (await o.writes('supply_batches')).map((x) => x[2]).find((x) => 'need_on' in x);
    assert.deepEqual(up, { need_on: '2027-03-25', need_checked_on: h.TODAY, need_note: '結構進度延後，工地說延到三月下旬' });
    const c = await card(o.page);
    assert.equal(c.pill, '12 天內要下單'); assert.equal(c.tone, 'warn');
    assert.equal(c.line, '合約下單線2026/12/25還有 12 天');
    assert.equal(c.checked, '上次跟工地確認 2026/12/13（0 天前）');
    assert.deepEqual(o.errors, []);
  } finally { await o.close(); }
});

test('關卡：打勾記下日期、可以自己加一關，加完游標留在輸入格', async () => {
  const o = await openSupply();
  try {
    await o.page.locator('.bx [data-g="0"]').check();
    const g1 = (await o.waitWrite('supply_batches', 'update'))[0][2].gates;
    assert.deepEqual(g1.map((g) => g.d), [h.TODAY, null, null, null]);
    assert.deepEqual(g1.map((g) => g.n), S.GATES);
    await o.settle(120);
    assert.equal((await card(o.page)).gate, '下單前要過的關卡 還有 3 關');

    await o.page.locator('.bx [data-gnew]').fill('加工項目確認');
    await o.page.locator('.bx [data-gnew]').press('Enter');
    const g2 = (await o.waitWrite('supply_batches', 'update', 2))[1][2].gates;
    assert.deepEqual(g2.map((g) => g.n), [...S.GATES, '加工項目確認']);
    await o.settle(120);
    const c = await card(o.page);
    assert.equal(c.gates, 5); assert.equal(c.gate, '下單前要過的關卡 還有 4 關');
    assert.deepEqual(await o.page.evaluate(() => [document.activeElement.dataset.gnew !== undefined, document.activeElement.value]), [true, ''], '加完一關，游標要留在同一格、內容清空，方便連續加');
  } finally { await o.close(); }
});

test('存檔的時候正在別格打字：打到一半的字和游標都不能被洗掉', async () => {
  const o = await openSupply();
  try {
    const lead = o.page.locator('.bx [data-f="lead_days"]');
    await lead.click(); await lead.fill('75'); await lead.press('Tab');       // 離開「交期」→ 開始存檔
    await o.page.keyboard.type('7');                                          // 同時已經在下一格（緩衝）打字
    await o.waitWrite('supply_batches', 'update');
    await o.settle(200);
    assert.deepEqual(await o.page.evaluate(() => [document.activeElement.dataset.f, document.activeElement.value]), ['buffer_days', '7']);
  } finally { await o.close(); }
});

test('合約交期與緩衝：改了就重算合約下單線；改產地不會動到已經手動改過的交期', async () => {
  const o = await openSupply();
  try {
    await set(o, 'need_on', '20270325');
    await set(o, 'lead_days', '75');
    await set(o, 'buffer_days', '7');
    let c = await card(o.page);
    assert.equal(c.line, '合約下單線2027/01/02還有 20 天'); assert.equal(c.pill, '正常'); assert.equal(c.tone, 'ok'); assert.equal(c.sum, SUM(0, 0, 1, 0));
    await o.page.locator('.bx [data-f="origin"]').selectOption('進口');
    await o.waitWrite('supply_batches', 'update', 4); await o.settle(120);
    assert.equal(await o.page.inputValue('.bx [data-f=lead_days]'), '75', '交期已經不是預設值，改產地不能把它蓋回 120');
    c = await card(o.page);
    assert.equal(c.title, '四號外牆測試甲窯業（進口）'); assert.equal(c.line, '合約下單線2027/01/02還有 20 天');
  } finally { await o.close(); }
});

test('下單提醒：沒填預計下單日就用合約下單線；填了下單日提醒完成，清掉又重開', async () => {
  const o = await openSupply();
  try {
    await set(o, 'plan_on', '');
    const t1 = (await o.waitWrite('tasks', 'update'))[0];
    assert.deepEqual([t1[2], t1[3]], [{ due_at: '2026-12-01T00:00:00+00:00' }, { id: 19 }], '提醒日改成合約下單線');

    await set(o, 'ordered_on', '20261220');
    const t2 = (await o.waitWrite('tasks', 'update', 2))[1];
    assert.deepEqual([t2[2], t2[3]], [{ status: '完成', done_on: '2026-12-20' }, { id: 19 }]);
    let c = await card(o.page);
    assert.equal(c.pill, '已下單・等工廠回覆交貨日'); assert.equal(c.line, '合約下單線2026/12/01下單時已過線 19 天');

    await set(o, 'ordered_on', '');
    const t3 = (await o.waitWrite('tasks', 'update', 3))[2];
    assert.deepEqual([t3[2], t3[3]], [{ status: '待辦', done_on: null }, { id: 19 }]);
    c = await card(o.page);
    assert.equal(c.pill, '已過合約下單線 12 天');
    assert.deepEqual(o.errors, []);
  } finally { await o.close(); }
});

test('工廠回覆交貨日：趕不趕得上是拿它跟需要日比，不是用交期去推', async () => {
  const o = await openSupply();
  try {
    await set(o, 'fac_on', '20270225');
    let c = await card(o.page);
    assert.deepEqual([c.pill, c.tone, c.vs, c.chips, c.sum], ['工廠可 2/25 交，趕得上', 'ok', '跟需要日比早 4 天', [], SUM(0, 0, 1, 0)]);
    assert.equal(c.line, '合約下單線2026/12/01已過 12 天，要請工廠確認排程', '合約線過了還是照實顯示');

    await set(o, 'fac_on', '20270310');
    c = await card(o.page);
    assert.deepEqual([c.pill, c.tone, c.vs, c.sum], ['工廠交貨晚 9 天', 'bad', '跟需要日比晚 9 天', SUM(1, 0, 0, 0)]);

    await set(o, 'fac_on', '');
    await set(o, 'ordered_on', '20261220');
    c = await card(o.page);
    assert.deepEqual([c.pill, c.tone, c.chips, c.sum], ['已下單・等工廠回覆交貨日', 'warn', [CNY], SUM(0, 1, 0, 0)]);

    await set(o, 'fac_on', '20270225');
    c = await card(o.page);
    assert.deepEqual([c.pill, c.tone, c.vs, c.chips, c.sum], ['已下單・工廠 2/25 交', 'ok', '跟需要日比早 4 天', [], SUM(0, 0, 0, 1)]);

    await set(o, 'lead_days', '120');
    assert.equal((await card(o.page)).line, '合約下單線2026/11/01下單時已過線 49 天');
    assert.deepEqual(o.errors, []);
  } finally { await o.close(); }
});

test('下單之後工地又改需要日：要提醒通知工廠；工廠回覆新的交貨日之後提醒才消失', async () => {
  const o = await openSupply({ seed: S.supplyOne({ ordered_on: '2026-12-20', fac_on: '2027-02-25' }) });
  try {
    const r = await o.page.evaluate(() => {
      const b = B[0], t = (sec) => new Date(Date.now() + sec * 1000).toISOString().replace('Z', '+00:00');
      LOGS[b.id] = [
        { kind: 'need', old_val: '2027-03-01', new_val: '2027-03-15', at: t(30) },   // 最新：工地改需要日
        { kind: 'fac', new_val: '2027-02-25', at: t(20) },
        { kind: 'order', new_val: '2026-12-20', at: t(10) },
        { kind: 'need', old_val: null, new_val: '2027-03-01', at: t(0) }
      ];
      const before = calc(b).tell;
      LOGS[b.id].unshift({ kind: 'fac', new_val: '2027-03-10', at: t(40) });         // 工廠回覆了新的交貨日
      return [before, calc(b).tell];
    });
    assert.deepEqual(r, [true, false]);
  } finally { await o.close(); }
});

test('新增一批：進口預設合約交期 120 天、帶四個關卡；沒有需要日就標「缺需要日」', async () => {
  const o = await openSupply({ query: '' });
  try {
    const p = o.page;
    assert.equal(await p.inputValue('#fP'), '');
    await p.click('#add');
    await p.selectOption('#nP', '3'); await p.fill('#nZ', '公設地坪'); await p.fill('#nV', '測試進口廠'); await p.selectOption('#nO', '進口');
    await p.click('#nOk');
    const ins = (await o.waitWrite('supply_batches', 'insert'))[0];
    assert.deepEqual(ins[2], { jc_project_id: 3, zone: '公設地坪', vendor: '測試進口廠', origin: '進口', lead_days: 120, gates: S.GATES.map((n) => ({ n, d: null })) });
    await p.waitForFunction(() => document.querySelectorAll('.bx').length === 2);
    const cards = [await card(p, 0), await card(p, 1)];
    const fresh = cards.find((c) => c.title.startsWith('二號'));
    assert.deepEqual([fresh.title, fresh.pill], ['二號公設地坪測試進口廠（進口）', '缺需要日']);
    assert.deepEqual(o.errors, []);
  } finally { await o.close(); }
});

test('到貨：標成已到貨，不再算進任何一類要注意的', async () => {
  const o = await openSupply({ seed: S.supplyOne({ ordered_on: '2026-12-14' }) });
  try {
    await set(o, 'arrived_on', '20270220');
    const c = await card(o.page);
    assert.deepEqual([c.pill, c.tone, c.chips, c.sum], ['已到貨', 'done', [], SUM(0, 0, 0, 0)]);
  } finally { await o.close(); }
});

test('刪掉一批：是收起來不是真的刪，下單提醒也一起收', async () => {
  const o = await openSupply();
  try {
    await o.page.locator('.bx [data-a=del]').first().click();                  // 確認視窗由測試自動按確定
    const up = (await o.waitWrite('supply_batches', 'update'))[0];
    assert.deepEqual(Object.keys(up[2]), ['deleted_at']); assert.deepEqual(up[3], { id: 2 });
    const rpc = (await o.waitWrite('rpc', 'soft_delete'))[0];
    assert.deepEqual(rpc[2], { tbl: 'tasks', ids: [19] });
    await o.page.waitForFunction(() => document.querySelectorAll('.bx').length === 0);
    assert.equal((await o.db('supply_batches')).length, 1, '資料還在，只是標記刪除');
    assert.deepEqual(o.errors, []);
  } finally { await o.close(); }
});

test('存不進去要明講', async () => {
  const o = await openSupply({ fail: { 'supply_batches:update': '模擬寫入失敗' } });
  try {
    await set(o, 'lead_days', '75', 0);
    await o.page.waitForFunction(() => /失敗/.test(document.getElementById('st').textContent), null, { timeout: 5000 });
    assert.match(await o.page.locator('#st').innerText(), /模擬寫入失敗/);
    assert.equal((await o.db('supply_batches'))[0].lead_days, 90, '資料庫沒有被改');
  } finally { await o.close(); }
});

test('手機寬度：有資料時也不會橫向捲動', async () => {
  const o = await openSupply({ query: '', viewport: { width: 390, height: 800 } });
  try {
    assert.ok(await o.page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    assert.deepEqual(o.errors, []);
  } finally { await o.close(); }
});
