'use strict';
/* 案件中心（cases.html）的聯絡人：類型可以自己新增、名片正反面與旋轉、下一步待辦上行事曆。 */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./lib/harness');
const S = require('./lib/seeds');

after(() => h.stop());

const BUILTIN = ['—', '地主/住戶', '建築師/設計師', '營造廠/工程行', '建設公司/業主', '合作夥伴/代書', '工廠'];
const ADD = '＋ 新增類型…';

async function openContact(seed) {
  const o = await h.open('cases.html', { seed, query: 't=ct' });
  await o.page.evaluate(() => { CUR = DATA.ct[0]; showForm(); });      // 等同在左邊樹狀點這位聯絡人
  await o.page.waitForSelector('#f-kind');
  return o;
}
const kindOptions = (page) => page.$$eval('#f-kind option', (os) => os.map((x) => x.textContent + (x.selected ? '*' : '')));

test('聯絡人類型：可以自己新增，存到聯絡人，也存成之後都選得到的選項', async () => {
  const o = await openContact(S.oneContact());
  try {
    const p = o.page;
    assert.deepEqual(await kindOptions(p), ['—*', ...BUILTIN.slice(1), ADD]);
    await p.selectOption('#f-kind', ADD);
    await p.waitForFunction(() => document.getElementById('f-kind').tagName === 'INPUT');   // 選「新增」後變成可以打字的格子
    await p.fill('#f-kind', '測試類型');
    await p.press('#f-kind', 'Tab');
    await p.click('#btnSave');
    const up = (await o.waitWrite('contacts', 'update'))[0];
    assert.equal(up[2].kind, '測試類型');
    assert.deepEqual(up[3], { id: 49 });
    const ui = (await o.waitWrite('ui_state', 'upsert'))[0];
    assert.deepEqual(ui[2], { user_id: h.UID, key: 'ct_kinds', data: { items: ['測試類型'] } });
    await p.waitForFunction(() => document.getElementById('f-kind').tagName === 'SELECT');
    assert.deepEqual(await kindOptions(p), [...BUILTIN, '測試類型*', ADD]);
    assert.deepEqual(o.errors, []);
  } finally { await o.close(); }
});

test('聯絡人類型：自己加的類型，重新開頁（或換一台裝置）還在', async () => {
  const seed = S.oneContact({ kind: '測試類型' }); seed.ui_state = [S.ui('ct_kinds', { items: ['測試類型'] })];
  const o = await openContact(seed);
  try {
    assert.deepEqual(await kindOptions(o.page), [...BUILTIN, '測試類型*', ADD]);
  } finally { await o.close(); }
});

test('名片：加背面、翻面、轉 90 度、拿掉正面後背面遞補', async () => {
  const o = await openContact(S.oneContact({ card_path: 'cards/a.jpg' }));
  try {
    const p = o.page;
    const state = () => p.evaluate(() => ({
      front: CUR.card_path, back: CUR.card_back, flip: document.getElementById('ctCardFlip')?.textContent || null,
      size: [document.getElementById('ctCardImg')?.naturalWidth, document.getElementById('ctCardImg')?.naturalHeight], open: !!document.querySelector('.cclb')
    }));
    const sized = (w, hgt) => p.waitForFunction(([a, b]) => { const i = document.getElementById('ctCardImg'); return i && i.naturalWidth === a && i.naturalHeight === b; }, [w, hgt]);

    await sized(300, 160);                                                    // 假的正面：橫式 300×160
    assert.deepEqual(await state(), { front: 'cards/a.jpg', back: null, flip: null, size: [300, 160], open: false });

    await p.click('.ccard[data-card]');
    await p.waitForSelector('.cclb');
    assert.deepEqual(await p.$$eval('.cctb button', (b) => b.map((x) => x.textContent)), ['＋ 加背面', '⟳ 轉 90°', '換一張', '拿掉', '關閉']);

    /* 加背面：直式 200×400 */
    const png = Buffer.from(await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 200; c.height = 400; c.getContext('2d').fillRect(0, 0, 50, 50); return c.toDataURL('image/png').split(',')[1]; }), 'base64');
    const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('.cctb [data-a=back]')]);
    await fc.setFiles({ name: 'back.png', mimeType: 'image/png', buffer: png });
    const u1 = (await o.waitWrite('contacts', 'update'))[0];
    assert.match(u1[2].card_back, /^cards\/49_\d+\.jpg$/);
    assert.deepEqual(Object.keys(u1[2]), ['card_back'], '加背面只動背面欄位');
    await sized(200, 400);                                                    // 直式的背面完整顯示，沒有被裁成橫的
    let s = await state();
    assert.equal(s.flip, '2/2'); assert.equal(s.front, 'cards/a.jpg'); assert.equal(s.back, u1[2].card_back);

    await p.click('#ctCardFlip');                                             // 翻回正面
    await sized(300, 160);
    assert.equal((await state()).flip, '1/2');

    /* 正面轉 90 度：存成新檔、換掉路徑、刪掉舊檔，寬高對調 */
    await p.click('.ccard[data-card]');
    await p.waitForSelector('.cclb');
    await p.click('.cctb [data-a=rot]');
    const u2 = (await o.waitWrite('contacts', 'update', 2))[1];
    assert.match(u2[2].card_path, /^cards\/49_\d+\.jpg$/);
    assert.notEqual(u2[2].card_path, 'cards/a.jpg');
    await sized(160, 300);
    const rm1 = (await o.waitWrite('storage:samples', 'remove'))[0];
    assert.deepEqual(rm1[2], { paths: ['cards/a.jpg'] });

    /* 拿掉正面：背面遞補成正面 */
    await p.evaluate(() => { ctSide = 0; });
    if (!(await state()).open) { await p.click('.ccard[data-card]'); await p.waitForSelector('.cclb'); }
    await p.click('.cctb [data-a=del]');
    const u3 = (await o.waitWrite('contacts', 'update', 3))[2];
    assert.deepEqual(u3[2], { card_path: u1[2].card_back, card_back: null });
    await sized(200, 400);
    s = await state();
    assert.deepEqual([s.front, s.back, s.flip], [u1[2].card_back, null, null]);
    assert.deepEqual(o.errors, []);
  } finally { await o.close(); }
});

test('聯絡人的下一步待辦：存檔後變成一筆「追蹤」待辦，會出現在行事曆', async () => {
  const o = await openContact(S.oneContact());
  try {
    const p = o.page;
    await p.fill('#f-next_action', '回電確認樣品');
    await p.fill('#f-next_date', '20261220');                                 // 日期打 8 個數字
    await p.press('#f-next_date', 'Tab');
    assert.equal(await p.inputValue('#f-next_date'), '2026/12/20');
    await p.click('#btnSave');
    const ins = (await o.waitWrite('tasks', 'insert'))[0];
    assert.deepEqual(ins[2], { title: '回電確認樣品', due_at: '2026-12-20T00:00:00+00:00', contact_id: 49, kind: '案件', tag: '追蹤', status: '待辦', jc_project_id: null, ur_project_id: null });
    assert.deepEqual(o.errors, []);
  } finally { await o.close(); }
});

/* 已知問題（2026-12-13 測試抓到，還沒修）：
 * 同一位聯絡人再存一次，會再多一筆一樣的待辦；改日期也是新增而不是更新原本那筆。
 * 原因是找「已經有的那筆」時用的種類對不上。修好之後把 todo 拿掉。 */
test('聯絡人的下一步待辦：再存一次不會重複，改日期是更新同一筆', { todo: '已知問題，等修' }, async () => {
  const o = await openContact(S.oneContact());
  try {
    const p = o.page;
    await p.fill('#f-next_action', '回電確認樣品');
    await p.fill('#f-next_date', '20261220'); await p.press('#f-next_date', 'Tab');
    await p.click('#btnSave');
    await o.waitWrite('tasks', 'insert');
    await p.click('#btnSave');
    await o.waitWrite('contacts', 'update', 2); await o.settle(400);
    assert.equal((await o.writes('tasks')).filter((x) => x[1] === 'insert').length, 1, '再存一次不應該多一筆');
    await p.fill('#f-next_date', '20261222'); await p.press('#f-next_date', 'Tab');
    await p.click('#btnSave');
    const up = (await o.waitWrite('tasks', 'update'))[0];
    assert.equal(up[2].due_at, '2026-12-22T00:00:00+00:00');
    assert.equal((await o.db('tasks')).length, 1);
  } finally { await o.close(); }
});
