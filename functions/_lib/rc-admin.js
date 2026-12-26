// rc-admin.js — ตั้งค่า / ปฏิทินวันหยุด / คำนวณใหม่ / ยอดรายได้คนขับให้หน้าเงินเดือนท่าทราย (ขั้น B2d · 26 พ.ย. 69)
// แบบข้อ 11.3: แอดมินแก้ตั้งค่าได้ยกเว้นเรื่องเงิน (คีย์เงิน = เจ้าของเท่านั้น) · แอดมินแก้ = แจ้ง Telegram ทุกครั้ง (ผ่าน rc_tg_outbox ในธุรกรรม)
// แบบข้อ 13.13: ยอดรายได้คนขับ = เจ้าของ (บัตรรุ่งชัย) เท่านั้น · ตอบแค่ยอดรวมรายคน
import * as M from './rc-money.js';
import * as D from './rc-day.js';
import { Reject, tGet, tQuery, wSet, wLog, stableJson } from './rc-store.js';
import { isStaff, isOwner } from './rc-auth.js';
import { bkkDate, addDays, validDate, str, CFG_PATHS, recalcDays, validRates } from './rc-jobs.js';
import { thaMyWithdrawals, thaMySlip } from './rc-wd.js';
import { adjRows, adjVer, adjPub, adjVerPath } from './rc-adj.js';
import { carryStale } from './rc-carry.js';   // อ้างกันสองทาง (ใช้ตอนเรียกเท่านั้น)

// ปฏิทิน/วันลา: เอกสารมีอยู่ = ทุกช่องต้องถูกรูปครบทุกสมาชิก (ผิด = ปฏิเสธ ไม่ข้ามเงียบ ๆ เพราะกระทบวันลา = เงิน)
function calOf(doc) {
  if (!doc) return { holidays: [], work: [] };
  const h = doc.holidays, w = doc.work;
  if (!Array.isArray(h) || !Array.isArray(w) || !h.every(validDate) || !w.every(function (x) { return x && typeof x.emp_id === 'string' && validDate(x.d); })) throw new Reject('state', 'ปฏิทินเดิมผิดรูป ติดต่อผู้ดูแล');
  return { holidays: h.slice(), work: w.slice() };
}
function absOf(doc) {
  if (!doc) return [];
  const it = doc.items;
  if (!Array.isArray(it) || !it.every(function (a) { return a && typeof a.emp_id === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(a.ym) && Number.isSafeInteger(a.days) && a.days >= 0; })) throw new Reject('state', 'ข้อมูลวันลาเดิมผิดรูป ติดต่อผู้ดูแล');
  return it.slice();
}

// ---------- ค่าตั้ง ----------
const MONEY_KEYS = ['allowance_per_month', 'deduct_per_absent_day', 'night_rate_default', 'general_day_rate', 'general_trip_rate', 'stop_rate', 'tank_price', 'fuel_price_default'];
const OTHER_DEC = { fuel_min_liters: 1000, tank_tol_liters: 100 };              // ทศนิยม ≤2 ตำแหน่ง · ค่าสูงสุด
const OTHER_INT = { tank_wait_min: 1440, tank_wait_missing_min: 10080, flat_km: 1000 };   // flat_km = เพดานระยะถนน (กม.) งานเหมาวันงานทั่วไป · 0 = กติกาเดิม (4 ธ.ค. 69)         // นาที จำนวนเต็ม
function decStr(v, max, key) {   // เก็บเลขทศนิยมเป็นข้อความ 2 ตำแหน่ง (Firestore เก็บเงินเป็นจำนวนเต็ม/ข้อความเท่านั้น)
  if (typeof v !== 'number' && typeof v !== 'string') throw new Reject('field', key + ' ต้องเป็นตัวเลข');
  let st; try { st = M.settingSt({ [key]: v }, key); } catch (e) { throw new Reject('field', key + ': ' + e.message); }
  if (st > max * 100) throw new Reject('field', key + ' เกิน ' + max);
  return D.stDec(st);
}
function validRateV2(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Reject('field', 'rate_v2 ต้องเป็นชุดข้อมูล');
  if (stableJson(v).length > 4000) throw new Reject('field', 'rate_v2 ใหญ่เกิน');
  const ok = Object.keys(v).every(function (k) { return ['from', 'mode', 'bands', 'payMax', 'payMin', 'rounds', 'waitCap', 'waitFree', 'waitRate'].indexOf(k) >= 0; });
  if (!ok) throw new Reject('field', 'rate_v2 มีช่องที่ไม่รู้จัก');
  const int = function (x, max) { return Number.isSafeInteger(x) && x >= 0 && x <= max; };
  if (!validDate(v.from) || ['off', 'trial', 'on', 'live'].indexOf(v.mode) < 0) throw new Reject('field', 'rate_v2 from/mode ผิด');
  if (!Array.isArray(v.bands) || v.bands.length > 30 || !v.bands.every(function (b) { return b && int(b.to, 10000) && b.to > 0 && int(b.price, 100000) && Object.keys(b).length === 2; })) throw new Reject('field', 'rate_v2 bands ผิด');
  if (!Array.isArray(v.rounds) || v.rounds.length > 10 || !v.rounds.every(function (r) { return r && typeof r.label === 'string' && r.label.length <= 40 && int(r.price, 100000) && Object.keys(r).length === 2; })) throw new Reject('field', 'rate_v2 rounds ผิด');
  ['payMax', 'payMin', 'waitCap', 'waitFree', 'waitRate'].forEach(function (k) { if (!int(v[k], 1000000)) throw new Reject('field', 'rate_v2 ' + k + ' ต้องเป็นจำนวนเต็มบาท'); });
  if (!v.bands.length) throw new Reject('field', 'rate_v2 ต้องมีช่วงระยะอย่างน้อย 1 ช่วง');
  for (let i = 1; i < v.bands.length; i++) if (!(v.bands[i].to > v.bands[i - 1].to)) throw new Reject('field', 'rate_v2 ช่วงระยะต้องเรียงจากน้อยไปมากไม่ซ้ำ');
  if (v.payMin > v.payMax) throw new Reject('field', 'rate_v2 payMin ต้องไม่เกิน payMax');
  const labels = v.rounds.map(function (r) { return r.label.trim(); }); if (labels.some(function (l, i) { return !l || labels.indexOf(l) !== i; })) throw new Reject('field', 'rate_v2 ชื่อรอบว่างหรือซ้ำ');
  return JSON.parse(stableJson(v));
}
export function normalizeSetting(key, value) {
  if (MONEY_KEYS.indexOf(key) >= 0) return decStr(value, 1000000, key);
  if (key === 'rate_v2') return validRateV2(value);
  if (Object.hasOwn(OTHER_DEC, key)) return decStr(value, OTHER_DEC[key], key);
  if (Object.hasOwn(OTHER_INT, key)) { if (!Number.isSafeInteger(value) || value < 0 || value > OTHER_INT[key]) throw new Reject('field', key + ' ต้องเป็นจำนวนเต็ม 0–' + OTHER_INT[key]); return value; }
  if (key === 'image_quality') { const s = str(value, 30, key); if (!s) throw new Reject('field', 'ต้องใส่ค่า'); return s; }
  if (key === 'tank_check_from') { if (!validDate(value)) throw new Reject('field', 'วันที่ผิด'); return value; }
  if (key === 'truck_sizes') { if (!Array.isArray(value) || value.length > 10 || !value.every(function (x) { return typeof x === 'string' && x.length > 0 && x.length <= 30; })) throw new Reject('field', 'ขนาดรถผิด'); return value.slice(); }
  throw new Reject('field', 'ไม่รู้จักค่าตั้งนี้');
}
export function isMoneyKey(key) { return key === 'rate_v2' || key === 'flat_km' || MONEY_KEYS.indexOf(key) >= 0; }   // flat_km ตัดสินค่าเที่ยวเหมา = เรื่องเงิน (เจ้าของเท่านั้น)
// ฉบับที่คนขับอ่านได้ (ไม่มีเงินค่าแรง): ราคาน้ำมันตั้งต้น · เกณฑ์ลิตร · คุณภาพรูป
// ฉบับที่คนขับอ่านได้ (ไม่มีค่าแรง/ค่าเที่ยว) · tank_price = ราคาน้ำมันถังท่าทรายที่หน้าเติมน้ำมันใช้ตั้งต้น (B6)
export function driverCfg(values) { return { fuel_price_default: values.fuel_price_default ?? null, tank_price: values.tank_price ?? null, fuel_min_liters: values.fuel_min_liters ?? null, image_quality: values.image_quality ?? null }; }
function outbox(ctx, text) { return wSet('rc_tg_outbox/' + ctx.opHash.slice(0, 32), { text: text, at: ctx.now, status: 'pending', by: ctx.actor.emp }, { mustNotExist: true }); }
function shortVal(v) { const s = typeof v === 'string' ? v : stableJson(v); return s.length > 120 ? s.slice(0, 117) + '...' : s; }

export const ADMIN_COMMANDS = {};

ADMIN_COMMANDS['settings-set'] = {
  allow: ['opId', 'key', 'value'],
  paths: function () { return CFG_PATHS.concat(['rc_config/driver_cfg']); },
  run: async function (ctx, b) {
    const a = ctx.actor;
    if (!isStaff(a)) throw new Reject('forbidden', 'แก้ตั้งค่าได้เฉพาะเจ้าของ/แอดมิน');
    if (typeof b.key !== 'string' || !('value' in b)) throw new Reject('field', 'ต้องระบุ key และ value');
    if (isMoneyKey(b.key) && !isOwner(a)) throw new Reject('forbidden', 'ค่าตั้งเรื่องเงินแก้ได้เฉพาะเจ้าของ');
    const val = normalizeSetting(b.key, b.value);
    const sdoc = ctx.docs['rc_config/settings'];
    const before = sdoc.values[b.key] === undefined ? null : sdoc.values[b.key];
    if (stableJson(before) === stableJson(val)) throw new Reject('field', 'ค่าเท่าเดิม');
    const values = Object.assign({}, sdoc.values); values[b.key] = val;
    const writes = [
      wSet('rc_config/settings', { values: values, updated_at: ctx.now, updated_by: a.emp }, { updateTime: sdoc._updateTime }),
      wSet('rc_config/driver_cfg', Object.assign(driverCfg(values), { updated_at: ctx.now })),
      wLog(ctx.opHash.slice(0, 24) + '_s', 'settings', 'edit', b.key, a.emp, { [b.key]: { from: before, to: val } }, null, ctx.now)
    ];
    if (a.role === 'admin') writes.push(outbox(ctx, '⚙️ แอดมิน ' + (a.name || '') + ' (รหัส ' + a.emp.slice(0, 8) + ') แก้ตั้งค่าแอปรุ่งชัย: ' + b.key + ' จาก ' + shortVal(before) + ' เป็น ' + shortVal(val) + ' · ค่าเต็มดูในประวัติแก้ไข'));
    return { writes: writes, result: { key: b.key, value: val } };
  }
};

// วันหยุดทั้งร้าน / วันที่นับว่าทำงานของคนหนึ่ง (กระทบวันลา = เงิน) — เจ้าของเท่านั้น
ADMIN_COMMANDS['calendar-mark'] = {
  allow: ['opId', 'kind', 'd', 'emp_id', 'on'],
  paths: function (b) { return CFG_PATHS.concat(['rc_config/calendar']).concat(typeof b.emp_id === 'string' && /^[0-9a-f-]{36}$/.test(b.emp_id) ? ['rc_employees/' + b.emp_id] : []); },
  run: async function (ctx, b) {
    if (!isOwner(ctx.actor)) throw new Reject('forbidden', 'ตั้งวันหยุด/วันทำงานได้เฉพาะเจ้าของ');
    if (['holiday', 'work'].indexOf(b.kind) < 0 || !validDate(b.d) || typeof b.on !== 'boolean') throw new Reject('field', 'ข้อมูลวันผิด');
    if (b.d > addDays(bkkDate(ctx.nowMs), 366)) throw new Reject('field', 'วันที่ไกลเกินไป');
    if (b.kind === 'work') { if (!ctx.docs['rc_employees/' + b.emp_id]) throw new Reject('field', 'ไม่พบพนักงาน'); }
    else if (b.emp_id !== undefined) throw new Reject('field', 'วันหยุดเป็นของทั้งร้าน ไม่ระบุคน');
    const cal = calOf(ctx.docs['rc_config/calendar']);
    const hol = cal.holidays, work = cal.work;
    const before = stableJson({ hol: hol, work: work });
    if (b.kind === 'holiday') { const i = hol.indexOf(b.d); if (b.on && i < 0) hol.push(b.d); if (!b.on && i >= 0) hol.splice(i, 1); hol.sort(); }
    else { const i = work.findIndex(function (w) { return w.emp_id === b.emp_id && w.d === b.d; }); if (b.on && i < 0) work.push({ emp_id: b.emp_id, d: b.d }); if (!b.on && i >= 0) work.splice(i, 1); }
    if (stableJson({ hol: hol, work: work }) === before) throw new Reject('field', 'ไม่มีอะไรเปลี่ยน');
    if (hol.length > 400 || work.length > 2000) throw new Reject('limit', 'รายการวันเกินเพดาน');
    const opts = ctx.docs['rc_config/calendar'] ? { updateTime: ctx.docs['rc_config/calendar']._updateTime } : { mustNotExist: true };
    return { writes: [
      wSet('rc_config/calendar', { holidays: hol, work: work, updated_at: ctx.now }, opts),
      wLog(ctx.opHash.slice(0, 24) + '_c', 'calendar', b.on ? 'add' : 'del', b.kind + ':' + (b.emp_id || '*') + ':' + b.d, ctx.actor.emp, null, { kind: b.kind, d: b.d, emp_id: b.emp_id || null }, ctx.now)
    ], result: { kind: b.kind, d: b.d, on: b.on } };
  }
};

// คำนวณใหม่ (ซ่อมสรุป) ช่วงไม่เกิน 7 วันของคนหนึ่ง — ใช้ค่าตั้งที่ตรึงไว้ของแต่ละวัน (ไม่เปลี่ยนราคาย้อนหลังตามค่าตั้งใหม่)
ADMIN_COMMANDS['recalc'] = {
  allow: ['opId', 'emp_id', 'from', 'to'],
  paths: function (b) { return CFG_PATHS.concat(typeof b.emp_id === 'string' && /^[0-9a-f-]{36}$/.test(b.emp_id) ? ['rc_employees/' + b.emp_id] : []); },
  run: async function (ctx, b) {
    if (!isStaff(ctx.actor)) throw new Reject('forbidden', 'เฉพาะเจ้าของ/แอดมิน');
    if (!ctx.docs['rc_employees/' + b.emp_id]) throw new Reject('field', 'ไม่พบพนักงาน');
    if (!validDate(b.from) || !validDate(b.to) || b.from > b.to || b.to > bkkDate(ctx.nowMs)) throw new Reject('field', 'ช่วงวันผิด');
    const dates = []; for (let d = b.from; d <= b.to; d = addDays(d, 1)) { dates.push(d); if (dates.length > 7) throw new Reject('field', 'คำนวณใหม่ได้ครั้งละไม่เกิน 7 วัน'); }
    return recalcDays(ctx, b.emp_id, dates);
  }
};

// ยอดของฉัน (ขั้น B3c · แท็บ "ยอดของฉัน" ของคนขับ) — อ่านอย่างเดียว · ทุกบทบาทที่ active ดูได้เฉพาะ "ตัวเอง" (ไม่รับ emp_id จากผู้ส่ง)
// สูตรเดียวกับ tha-earnings (M.driverEarnings: ค่าเที่ยว + เบี้ยเลี้ยง − หักวันลา) · อ่านงานตามวันที่ทีละวันของเดือน เฉพาะ emp ในบัตร
ADMIN_COMMANDS['my-earnings'] = {
  readOnly: true,
  allow: ['ym'],
  paths: function () { return CFG_PATHS.concat(['rc_config/calendar', 'rc_config/absences']); },
  run: async function (ctx, b) {
    // คนขับเท่านั้น (สูตรเบี้ยเลี้ยงเป็นของคนขับ · tha-earnings ก็คิดเฉพาะบทบาท driver) — เจ้าของ/แอดมินดูยอดคนขับในหน้าเจ้าของ (B4)
    if (ctx.actor.role !== 'driver') throw new Reject('forbidden', 'ยอดของฉันใช้ได้เฉพาะคนขับ');
    if (typeof b.ym !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(b.ym)) throw new Reject('field', 'ym ต้องเป็น YYYY-MM');
    const today = bkkDate(ctx.nowMs);
    if (b.ym > today.slice(0, 7)) throw new Reject('field', 'ยังไม่ถึงเดือนนี้');
    if (b.ym < addDays(today, -400).slice(0, 7)) throw new Reject('field', 'เดือนเก่าเกินไป');
    const me = ctx.actor.emp;
    const m0 = b.ym + '-01', last = b.ym + '-' + String(M.daysInMonth(b.ym)).padStart(2, '0');
    const raw = [];
    for (let d = m0; d <= last; d = addDays(d, 1)) { (await tQuery(ctx.env, ctx.tx, 'rc_jobs', { emp_id: me, job_date: d }, 60)).forEach(function (x) { raw.push(x); }); }
    const dayPaths = []; raw.forEach(function (x) { const p = 'rc_days/' + x.emp_id + '_' + x.job_date; if (dayPaths.indexOf(p) < 0) dayPaths.push(p); });
    const dayDocs = dayPaths.length ? await tGet(ctx.env, ctx.tx, dayPaths) : {};
    const trucksDay = []; const jobs = raw.map(function (d) {
      if (d.emp_id !== me) throw new Error('my-earnings: งานไม่ใช่ของผู้ขอ');
      const j = Object.assign({}, d); j.id = d._id;
      const dd = dayDocs['rc_days/' + d.emp_id + '_' + d.job_date];
      if (!dd || !validRates(dd.rates_st)) throw new Reject('state', 'งานวันที่ ' + d.job_date + ' ไม่มีค่าตั้งที่ตรึงหรือผิดรูป ติดต่อเจ้าของ');
      const v = D.moneyView(j);
      if (v.truck_id) { const tid = v.truck_id + '|' + d.job_date + '|' + d.emp_id; trucksDay.push({ id: tid, company: dd.rates_st.co.indexOf(v.truck_id) >= 0 }); v.truck_id = tid; }
      return v;
    });
    const e = ctx.actor;   // ข้อมูลพนักงานปัจจุบันจากการตรวจบัตร (checkActor)
    const eds = await tGet(ctx.env, ctx.tx, ['rc_employees/' + me, adjVerPath(b.ym)]), ed = eds['rc_employees/' + me] || {}, mk = eds[adjVerPath(b.ym)];
    const emps = [{ id: me, name: ed.name || e.name || '', nickname: ed.nickname ?? null, role: 'driver', active: ed.status === 'active', start_date: ed.start_date || null }];
    // ปฏิทิน/วันลา: กรองเหลือรายการของผู้เรียกก่อนตรวจรูป (ข้อมูลคนอื่นผิดรูปจะไม่ทำให้ผู้เรียกรู้อะไร) · วันหยุดส่วนกลางตรวจเต็ม
    const calDoc = ctx.docs['rc_config/calendar'], absDoc = ctx.docs['rc_config/absences'];
    const mine = function (doc, key) { if (!doc) return null; const o = Object.assign({}, doc); o[key] = Array.isArray(doc[key]) ? doc[key].filter(function (x) { return x && x.emp_id === me; }) : doc[key]; return o; };
    const cal = calOf(mine(calDoc, 'work')), absences = absOf(mine(absDoc, 'items'));
    const dayMarks = cal.holidays.map(function (d) { return { kind: 'holiday', d: d }; }).concat(cal.work.map(function (w) { return { kind: 'work', emp_id: w.emp_id, d: w.d }; }));
    const settings = { allowance_per_month: ctx.cfg.settings.allowance_per_month, deduct_per_absent_day: ctx.cfg.settings.deduct_per_absent_day };
    const adjusts = await adjRows(ctx, b.ym, me);
    let out;
    try { out = M.driverEarnings(b.ym, null, today, { jobs: jobs, employees: emps, trucks: trucksDay, dayMarks: dayMarks, absences: absences, settings: settings, adjusts: adjusts }); }
    catch (err) { throw new Reject('field', err.message); }
    const x = out.find(function (r) { return r.rc_emp_id === me; }) || { job_pay_st: 0, job_count: 0, allowance_st: 0, leave_days: 0, deduct_st: 0, adjust_st: 0, adjusts: [], total_st: 0 };
    // ยอดที่เบิกแล้วของเดือนนี้ (หน้าเบิกเงินเดือนท่าทราย · คนในบัตรเท่านั้น) · อ่านไม่ได้ = wd null (ยอดรายได้ยังตอบตามปกติ)
    // จำกัดเวลารวม 8 วิ: ช้า/ค้าง = ไม่โชว์ยอดเบิก แต่ยอดรายได้ต้องกลับไปเสมอ
    let wd = null, tmr = null;
    try { const dl = Date.now() + 7700; wd = await Promise.race([thaMyWithdrawals(ctx.env, me, b.ym, dl), new Promise(function (res, rej) { tmr = setTimeout(function () { rej(new Error('wd timeout')); }, 8e3); })]); } catch (err) { wd = null; } finally { if (tmr) clearTimeout(tmr); }
    return { writes: [], result: { ym: b.ym, asOf: ctx.now, jobPaySt: x.job_pay_st, jobCount: x.job_count, allowanceSt: x.allowance_st, leaveDays: x.leave_days, deductSt: x.deduct_st, adjustSt: x.adjust_st, adjusts: x.adjusts.map(adjPub), carriedTo: (mk && mk.carry && mk.carry[me]) || null, totalSt: x.total_st, wd: wd } };
  }
};

// รูปสลิปโอน 1 ใบของคนขับ (9 ธ.ค. 69 · คุณหลิงเลือก "ติดชื่อในสลิป") — อ่านอย่างเดียว · คนขับเท่านั้น · เห็นเฉพาะสลิปที่เจ้าของติดชื่อตัวเอง
// ไม่มี/ไม่ใช่ของตัวเอง/ยังไม่จับคู่ = ตอบ not_found เหมือนกัน (ไม่บอกว่าสลิปใบนั้นมีอยู่) · อ่านไม่ได้ = retry
ADMIN_COMMANDS['my-wd-slip'] = {
  readOnly: true,
  noCfg: true,
  allow: ['id'],
  paths: function () { return []; },
  run: async function (ctx, b) {
    if (ctx.actor.role !== 'driver') throw new Reject('forbidden', 'ดูสลิปได้เฉพาะคนขับ');
    if (typeof b.id !== 'string' || !/^[A-Za-z0-9]{1,40}$/.test(b.id)) throw new Reject('field', 'รหัสสลิปไม่ถูกต้อง');
    let r = null, tmr = null;
    try { r = await Promise.race([thaMySlip(ctx.env, ctx.actor.emp, b.id), new Promise(function (res, rej) { tmr = setTimeout(function () { rej(new Error('slip timeout')); }, 9e3); })]); }
    catch (err) { throw new Reject('retry', 'เปิดสลิปไม่ได้ ลองใหม่อีกครั้ง'); }
    finally { if (tmr) clearTimeout(tmr); }
    if (!r) throw new Reject('not_found', 'ไม่พบสลิปนี้');
    return { writes: [], result: { img: r.img, w: r.w, h: r.h } };
  }
};

// โหมดลองดูหน้าจอคนขับ (10 ธ.ค. 69 · คุณหลิงสั่ง) — เจ้าของเท่านั้น · อ่านอย่างเดียว
// เรียกคำสั่งของคนขับตัวเดิมแทนคนที่เลือก → ตัวเลข/สลิปตรงกับที่คนขับเห็นเสมอ (ไม่มีสูตรชุดที่สอง)
// ตรวจสิทธิ์เจ้าของก่อนอ่านข้อมูลใด ๆ · คนที่เลือกต้องเป็นคนขับที่ยังทำงานอยู่ (ตรงกับตัวเลือกบนหน้าจอ)
async function asDriver(ctx, emp) {
  if (!isOwner(ctx.actor)) throw new Reject('forbidden', 'ดูหน้าจอคนขับได้เฉพาะเจ้าของ');
  if (typeof emp !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(emp)) throw new Reject('field', 'รหัสคนขับไม่ถูกต้อง');
  const e = (await tGet(ctx.env, ctx.tx, ['rc_employees/' + emp]))['rc_employees/' + emp];
  if (!e || e.role !== 'driver' || e.status !== 'active') throw new Reject('not_found', 'ไม่พบคนขับคนนี้');
  return Object.assign({}, ctx, { actor: { emp: emp, sid: null, uid: null, role: 'driver', name: e.name } });
}
ADMIN_COMMANDS['view-earnings'] = {
  readOnly: true,
  allow: ['ym', 'emp'],
  paths: ADMIN_COMMANDS['my-earnings'].paths,
  run: async function (ctx, b) { return ADMIN_COMMANDS['my-earnings'].run(await asDriver(ctx, b.emp), { ym: b.ym }); }
};
ADMIN_COMMANDS['view-wd-slip'] = {
  readOnly: true,
  noCfg: true,
  allow: ['id', 'emp'],
  paths: ADMIN_COMMANDS['my-wd-slip'].paths,
  run: async function (ctx, b) { return ADMIN_COMMANDS['my-wd-slip'].run(await asDriver(ctx, b.emp), { id: b.id }); }
};

// ตัวคิดยอดทั้งเดือนของคนขับทุกคนจากงานดิบ (tha-earnings และยกยอดงวด rc-carry ใช้ตัวเดียวกัน) · run(upTo) คิดซ้ำได้หลายวันโดยไม่อ่านฐานใหม่
export async function monthCalc(ctx, ym, raw) {
  // ธงรถบริษัท (สิทธิ์เบี้ยเลี้ยง "ทำงาน") ใช้รายชื่อที่ตรึงในเอกสารวันของงานนั้น เหมือนตอนคิดราคา · วันที่มีงานแต่ไม่มีเอกสารวัน = ปฏิเสธ
  const dayPaths = []; raw.forEach(function (x) { const p = 'rc_days/' + x.emp_id + '_' + x.job_date; if (dayPaths.indexOf(p) < 0) dayPaths.push(p); });
  const dayDocs = dayPaths.length ? await tGet(ctx.env, ctx.tx, dayPaths) : {};
  const trucksDay = []; const jobs = raw.map(function (d) {
    const j = Object.assign({}, d); j.id = d._id;
    const dd = dayDocs['rc_days/' + d.emp_id + '_' + d.job_date];
    if (!dd || !validRates(dd.rates_st)) throw new Reject('state', 'งานวันที่ ' + d.job_date + ' ไม่มีค่าตั้งที่ตรึงหรือผิดรูป ติดต่อผู้ดูแล');   // ตรวจเข้มแบบเดียวกับตอนคิดราคา
    const v = D.moneyView(j);
    if (v.truck_id) { const tid = v.truck_id + '|' + d.job_date + '|' + d.emp_id; trucksDay.push({ id: tid, company: dd.rates_st.co.indexOf(v.truck_id) >= 0 }); v.truck_id = tid; }
    return v;
  });
  const emps = (await tQuery(ctx.env, ctx.tx, 'rc_employees', { role: 'driver' }, 60)).map(function (e) { return { id: e._id, name: e.name, nickname: e.nickname ?? null, role: 'driver', active: e.status === 'active', start_date: e.start_date || null }; });
  const cal = calOf(ctx.docs['rc_config/calendar']), absences = absOf(ctx.docs['rc_config/absences']);
  const dayMarks = cal.holidays.map(function (d) { return { kind: 'holiday', d: d }; }).concat(cal.work.map(function (w) { return { kind: 'work', emp_id: w.emp_id, d: w.d }; }));
  const settings = { allowance_per_month: ctx.cfg.settings.allowance_per_month, deduct_per_absent_day: ctx.cfg.settings.deduct_per_absent_day };
  const adjusts = await adjRows(ctx, ym), today = bkkDate(ctx.nowMs);
  return { run: function (upTo) {
    try { return M.driverEarnings(ym, upTo || null, today, { jobs: jobs, employees: emps, trucks: trucksDay, dayMarks: dayMarks, absences: absences, settings: settings, adjusts: adjusts }); }
    catch (e) { throw new Reject('field', e.message); }
  } };
}

// ยอดรายได้คนขับ (แทน Edge Function tha-driver-earnings) — อ่านอย่างเดียว · เจ้าของเท่านั้น
ADMIN_COMMANDS['tha-earnings'] = {
  readOnly: true,
  allow: ['ym', 'upTo'],
  paths: function () { return CFG_PATHS.concat(['rc_config/calendar', 'rc_config/absences']); },
  run: async function (ctx, b) {
    if (!isOwner(ctx.actor)) throw new Reject('forbidden', 'ดูยอดรายได้คนขับได้เฉพาะเจ้าของ');
    if (typeof b.ym !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(b.ym)) throw new Reject('field', 'ym ต้องเป็น YYYY-MM');
    if (b.upTo !== undefined && b.upTo !== null && (!validDate(b.upTo) || b.upTo.slice(0, 7) !== b.ym)) throw new Reject('field', 'upTo ต้องอยู่ในเดือนนั้น');
    const today = bkkDate(ctx.nowMs);
    if (b.upTo && b.upTo > today) throw new Reject('field', 'upTo ต้องไม่เกินวันนี้');
    if (b.ym > today.slice(0, 7)) throw new Reject('field', 'ยังไม่ถึงเดือนนี้');
    // อ่านงานตาม "วันที่" ทีละวันของเดือน (ไม่พึ่งช่อง ym) → งานที่ ym หาย/ผิดก็ไม่หลุดจากยอด
    const m0 = b.ym + '-01', last = b.ym + '-' + String(M.daysInMonth(b.ym)).padStart(2, '0');
    const raw = [];
    for (let d = m0; d <= last; d = addDays(d, 1)) { (await tQuery(ctx.env, ctx.tx, 'rc_jobs', { job_date: d }, 200)).forEach(function (x) { raw.push(x); }); }
    const out = (await monthCalc(ctx, b.ym, raw)).run(b.upTo), ver = await adjVer(ctx, b.ym), stale = await carryStale(ctx, b.ym, out);
    // รูปแบบเดียวกับ Edge Function เดิม (หน้าเงินเดือนท่าทรายอ่านช่องเหล่านี้) · เงินเป็นบาท
    return { writes: [], result: { ym: b.ym, upTo: b.upTo || (today < b.ym + '-' + String(M.daysInMonth(b.ym)).padStart(2, '0') ? today : b.ym + '-' + String(M.daysInMonth(b.ym)).padStart(2, '0')), asOf: ctx.now, adjVer: ver, carryStale: stale,
      drivers: out.map(function (x) { return { rcEmpId: x.rc_emp_id, name: x.name, nickname: x.nickname, jobPay: x.job_pay_st / 100, jobCount: x.job_count, allowance: x.allowance_st / 100, leaveDays: x.leave_days, deduct: x.deduct_st / 100, adjust: x.adjust_st / 100, adjusts: x.adjusts.map(adjPub), total: x.total_st / 100 }; }) } };
  }
};
