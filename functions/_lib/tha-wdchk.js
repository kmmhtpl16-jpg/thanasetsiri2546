// tha-wdchk.js — เช็กเบิกเกิน 50% แทนการให้แอดมินดูรายได้คนขับ (26 ธ.ค. 69 · คุณหลิงเลือก "ให้ระบบเช็ก 50% แทน")
// กติกาเดียวกับหน้าเบิกของเจ้าของ (prWdOver): เบิกรวมทั้งเดือน ≥ 2 × รายได้ถึงวันนี้ = เกิน
// ไม่บอกรายได้: ตอบแค่ over / ok / na · ตรวจจากรายการเบิกที่บันทึกแล้วเท่านั้น (ไม่รับยอดลองถาม กันไล่เลขเดารายได้ · แก้ยอดทุกครั้งมีแจ้ง Telegram)
import { txGet, tgSend, fv } from './tha-auth.js';
import { Reject, withTx5, tGet, wPatch } from './rc-store.js';
import { bkkDate, CFG_PATHS } from './rc-jobs.js';
import { monthCalc } from './rc-admin.js';
import { ymAdd } from './rc-adj.js';
import { rawQuery, monthJobs, flt, sv, moneySt } from './rc-carry.js';

const STAFF_MAX = 6;   // แอดมินเช็กคนเดิมได้วันละ 6 ครั้ง · เกิน = na + แจ้งเจ้าของ (กันแก้ยอดทีละนิดแล้วเช็กซ้ำเพื่อไล่หารายได้ · Codex r6)
const esc = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
const baht = function (st) { return (st / 100).toLocaleString('en-US', { maximumFractionDigits: 2 }); };

// ids = รายการเบิกที่เพิ่งบันทึก/แก้ (เดือนเดียวกัน) · คืน { rows: { รหัสพนักงาน: 'over'|'ok'|'na' }, tg } · tg = ส่ง Telegram แล้ว (null = ไม่มีเรื่องต้องส่ง)
export async function wdCheck(env, role, ym, ids) {
  if (typeof ym !== 'string' || !/^20\d\d-(0[1-9]|1[0-2])$/.test(ym)) throw new Reject('field', 'เดือนไม่ถูกต้อง');
  if (!Array.isArray(ids) || !ids.length || ids.length > 60 || !ids.every(function (x) { return typeof x === 'string' && /^[A-Za-z0-9]{1,40}$/.test(x); }) || new Set(ids).size !== ids.length) throw new Reject('field', 'รายการเบิกไม่ถูกต้อง');
  const r = await withTx5(env, async function (tx) {
    const nowMs = Date.now(), now = new Date(nowMs).toISOString(), today = bkkDate(nowMs), cur = today.slice(0, 7);
    if (ym > cur || ym < ymAdd(cur, -1)) throw new Reject('field', 'เช็กได้เฉพาะเดือนนี้กับเดือนก่อน');
    const ctx = { env: env, tx: tx, nowMs: nowMs, now: now };
    const cyc = 'settlements/' + ym + '__16-end';
    if ((await txGet(env, tx, [cyc]))[cyc]) throw new Reject('state', 'งวดสิ้นเดือนนี้ปิดแล้ว');
    const wds = await rawQuery(ctx, 'withdrawals', [flt('month', 'EQUAL', ym)], 1500);
    const by = {}; wds.forEach(function (d) { by[d.name.split('/').pop()] = d; });
    const mine = ids.map(function (id) { const d = by[id]; if (!d || sv(d.fields, 'kind') === 'settle' || !sv(d.fields, 'empId')) throw new Reject('not_found', 'ไม่พบรายการเบิกนี้'); return d; });
    const te = await rawQuery(ctx, 'employees', [flt('type', 'EQUAL', 'trip')], 100), emp = {}, link = {};
    te.forEach(function (d) { const id = d.name.split('/').pop(), rc = sv(d.fields, 'rcEmpId'); emp[id] = { rc: rc, name: sv(d.fields, 'nickname') || id }; if (rc) link[rc] = (link[rc] || 0) + 1; });
    ctx.docs = await tGet(env, tx, CFG_PATHS.concat(['rc_config/calendar', 'rc_config/absences']));
    const t = ctx.docs['rc_config/trucks'], s = ctx.docs['rc_config/settings'];
    if (!t || !Array.isArray(t.items) || !s || !s.values) throw new Error('config missing');
    ctx.cfg = { trucks: t.items, settings: s.values };
    const earn = {}; (await monthCalc(ctx, ym, await monthJobs(ctx, ym))).run(ym === cur ? today : null).forEach(function (x) { earn[x.rc_emp_id] = x.total_st; });
    const rows = {}, sum = {}, writes = [], spam = [];
    if (role === 'staff') {
      const who = Array.from(new Set(mine.map(function (d) { return sv(d.fields, 'empId'); }))).filter(function (id) { return emp[id] && emp[id].rc && /^[A-Za-z0-9_-]{1,60}$/.test(id); });
      const gp = function (id) { return 'tha_login_guard/_wdchkn_' + today + '_' + id; }, g = who.length ? await txGet(env, tx, who.map(gp)) : {};
      who.forEach(function (id) { const n = (Number(fv(g[gp(id)], 'n')) || 0) + 1; if (n > STAFF_MAX) rows[id] = 'na'; if (n === STAFF_MAX + 1) spam.push(emp[id].name); if (n <= STAFF_MAX + 1) writes.push(wPatch(gp(id), { n: n })); });
    }
    mine.forEach(function (d) {
      const id = sv(d.fields, 'empId'), e = emp[id]; if (id in rows) return;
      if (!e || !e.rc || link[e.rc] > 1 || !(e.rc in earn)) { rows[id] = 'na'; return; }   // ไม่ใช่คนขับ/ยังไม่จับคู่/จับคู่ซ้ำ = หน้าเว็บใช้วงเงินเดิม
      sum[id] = wds.reduce(function (a, w) { return sv(w.fields, 'empId') === id ? a + moneySt(w.fields, 'amount', 'ยอดเบิก') : a; }, 0);
      rows[id] = sum[id] > 0 && sum[id] >= 2 * earn[e.rc] ? 'over' : 'ok';
    });
    // ธงของแต่ละรายการ = ผล ณ ตอนบันทึก/แก้รายการนั้น (ความหมายเดิมของ isOverdrawn) ไม่ย้อนแก้รายการอื่น · ผลทุกครั้งคิดจากยอดรวมจริงของเดือน
    // จดผลบนรายการเบิก · แจ้งซ้ำเฉพาะเมื่อยอดของรายการนั้นเปลี่ยน (กดซ้ำ/เน็ตสะดุดไม่ส่งข้อความซ้ำ)
    const tell = {};
    mine.forEach(function (d) {
      const id = sv(d.fields, 'empId'), st = rows[id]; if (st === 'na') return;
      const amt = moneySt(d.fields, 'amount', 'ยอดเบิก'), old = d.fields.chk50St, same = sv(d.fields, 'chk50') === st && old && Number(old.integerValue) === amt;
      if (same && !!(d.fields.isOverdrawn && d.fields.isOverdrawn.booleanValue) === (st === 'over')) return;   // ธงถูกหน้าเว็บเขียนทับด้วยวงเงินเดิม = เขียนธงใหม่ แต่ไม่แจ้งซ้ำ
      if (st === 'over' && !same) (tell[id] = tell[id] || []).push(d.name.split('/').pop());
      writes.push(wPatch('withdrawals/' + d.name.split('/').pop(), { isOverdrawn: st === 'over', chk50: st, chk50St: amt, chk50At: now }, { mustExist: true }));
    });
    return { writes: writes, result: { now: now, spam: spam, rows: rows, tell: Object.keys(tell).map(function (id) { return { n: emp[id].name, st: sum[id], docs: tell[id] }; }) } };
  });
  let tg = null;
  if (r.spam.length) await tgSend(env, '⚠️ แอดมินท่าเช็กเบิก 50% ของ <b>' + r.spam.map(esc).join(', ') + '</b> เกิน ' + STAFF_MAX + ' ครั้งวันนี้ — ระบบหยุดเช็กคนนี้ถึงพรุ่งนี้ ดูประวัติแก้ยอดเบิกด้วย');
  if (r.tell.length) tg = await tgSend(env, '🚨 <b>เบิกเกินกติกา 50%</b> (ระบบเช็กให้ · เดือน ' + ym + ')\n' + r.tell.map(function (x) { return '• <b>' + esc(x.n) + '</b> เบิกรวมเดือนนี้ <b>' + baht(x.st) + ' ฿</b> — รายได้ถึงวันนี้ไม่เกินครึ่งของยอดเบิก'; }).join('\n') + '\nลงโดย ' + (role === 'admin' ? 'เจ้าของ' : 'แอดมินท่า') + ' · เจ้าของดูรายได้ได้ที่หน้าเบิก กด 🔑 ดึงยอดรุ่งชัย');
  // ส่งไม่สำเร็จ = ลบเครื่องหมาย "แจ้งแล้ว" ให้เช็กครั้งหน้าส่งใหม่ (ธงเกินยังอยู่) · หน้าเว็บส่งแทนและบอกบนจอด้วย
  if (tg === false) { try { await withTx5(env, async function (tx) { const ps = r.tell.reduce(function (a, x) { return a.concat(x.docs); }, []).map(function (id) { return 'withdrawals/' + id; }), cur = await txGet(env, tx, ps); return { writes: ps.filter(function (p) { return cur[p] && fv(cur[p], 'chk50At') === r.now; }).map(function (p) { return wPatch(p, { chk50St: null }, { mustExist: true }); }), result: null }; }); } catch (e) { console.warn('wdchk unmark'); } }
  return { rows: r.rows, tg: tg };
}
