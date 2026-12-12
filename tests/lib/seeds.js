'use strict';
/* 假資料。規則：案名、業主、廠商、聯絡人一律用「測試」開頭的假名，
 * 不可以放任何真實的案子、客戶、廠商或個人資料（這個 repo 看得到）。 */
const { TODAY, UID } = require('./harness');

const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const day = (n) => addDays(TODAY, n);
const at = (n) => day(n) + 'T00:00:00+00:00';

const jc = (id, name, short, client, extra) => Object.assign({
  id, name, short_name: short, client_name: client, builder_name: null, status: '進行中', categories: [], closed_on: null,
  created_at: '2026-11-01T00:00:00+00:00', updated_at: '2026-12-01T00:00:00+00:00', track_date: null, use_ym: null, sites: [], deleted_at: null
}, extra || {});

const task = (id, title, tag, due, jcId, extra) => Object.assign({
  id, kind: '案件', title, tag, status: '待辦', due_at: due, end_on: null, tm: null, done_on: null,
  jc_project_id: jcId, ur_project_id: null, contact_id: null, progress_id: null, created_at: '2026-12-01T00:00:00+00:00', deleted_at: null
}, extra || {});

const ui = (key, data) => ({ user_id: UID, key, data });

/* Slash 看板：五個案子、四個業主、四件進行中的工作（一件逾期、一件今天起跑十天、一件今天到期、一件五天後） */
function slashBoard() {
  return {
    jc_projects: [
      jc(1, '測試案一號－A區', null, '測試甲建設'),
      jc(3, '測試案二號', '二號', '測試乙營造'),
      jc(6, '測試案三號／東棟', '三號', '測試丙開發'),
      jc(7, '測試案四號大樓新建工程', '四號', '測試丁建設'),
      jc(9, '測試案五號', null, '測試乙營造')
    ],
    tasks: [
      task(10, '送樣品', '試燒', at(0), 7, { end_on: day(10) }),
      task(11, '報價', '報價', at(-3), 3),
      task(12, '選色', '選色', at(5), 6),
      task(13, '補報價', '報價', at(0), 9)                 // 今天到期、沒有結束日：今天到期不算逾期
    ],
    ui_state: [ui('slash', { pmain: { '二號': '詢價發包', '四號': '選色打樣' } })],
    ur_projects: [], contacts: [], jc_project_contacts: [], finder_state: []
  };
}

/* 案件中心聯絡人：一位建材聯絡人，有名片正面 */
function oneContact(extra) {
  return {
    contacts: [Object.assign({ id: 49, name: '測試窗口', company: '測試丁建設', title: null, phone: null, email: null, kind: null, scope: '建材', note: null, card_path: null, card_back: null, created_at: '2026-12-01T00:00:00+00:00', deleted_at: null }, extra || {})],
    jc_projects: [], ur_projects: [], tasks: [], ui_state: []
  };
}

/* 用料：一個案子一批外牆磚（國產、四個試燒編號），需要日 2027/03/01、合約交期 90 天，還沒下單 */
const GATES = ['試燒顏色確認', '建築師或業主簽認', '合約', '工地提供數量（圖面＋損耗＋備品）'];
function supplyOne(extra) {
  return {
    jc_projects: [jc(7, '測試案四號大樓新建工程', '四號', '測試丁建設'), jc(3, '測試案二號', '二號', '測試乙營造')],
    supply_batches: [Object.assign({
      id: 2, jc_project_id: 7, zone: '外牆', site: null, vendor: '測試甲窯業', origin: '國產',
      items: [{ c: 'T0001', s: '4x25x1', n: '顏色需要調整' }, { c: 'T0002', s: '4x25x1' }, { c: 'T0003', s: '4x25x1' }, { c: 'T0004', s: '4x25x1' }],
      need_on: '2027-03-01', need_note: '工地第一次給的日期', need_checked_on: day(-6), lead_days: 90, buffer_days: 0, plan_on: day(7),
      gates: GATES.map((n) => ({ n, d: null })), qty_note: null, note: null, ordered_on: null, arrived_on: null, fac_on: null,
      task_id: 19, sort: 0, created_at: '2026-12-07T00:00:00+00:00', updated_at: '2026-12-07T00:00:00+00:00', deleted_at: null
    }, extra || {})],
    supply_log: [{ id: 1, batch_id: 2, at: '2026-12-07T02:00:00+00:00', kind: 'need', old_val: null, new_val: '2027-03-01', note: '工地第一次給的日期' }],
    tasks: [task(19, '下單：外牆 測試甲窯業 4 項', '訂購', at(7), 7)]
  };
}

module.exports = { day, at, addDays, jc, task, ui, slashBoard, oneContact, supplyOne, GATES };
