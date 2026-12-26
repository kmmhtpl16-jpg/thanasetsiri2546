// rc-carry.js — "ยกยอดงวด" ค่าแรงช่วงหลังวันที่ดึงยอดถึงสิ้นเดือน (เช่น 26–31 ธ.ค.) ไปรวมจ่ายรอบถัดไป (26 ธ.ค. 69 · คุณหลิงเลือกแบบ 1: ระบบคิดให้ เจ้าของกดยืนยัน)
// ยอดยก = ยอดทั้งเดือน − ยอดที่ดึงไว้ตอนปิดงวด (pulled ไม่ใช่เงินที่จ่ายจริง → รายการหัก/บวกมือไม่ถูกคืนกลับ) − เงินเบิกที่ยังไม่ถูกหักในงวดนั้น
// ยืนยันแล้ว = รายการ rc_pay_adj ชนิด carry ในรอบถัดไป → ขึ้นใบสรุป/แอปคนขับ/ยอดที่หน้าเงินเดือนดึง ทางเดียวกับ "ปรับยอดตอนจ่าย"
// กันยกซ้ำ: จดรายชื่อที่ยกแล้วใน settlements/rcadj__{เดือนต้นทาง}.carry { คนขับ: เดือนปลายทาง } (ไม่มีจำนวนเงิน) ในธุรกรรมเดียวกัน
import * as M from './rc-money.js';
import { Reject, tGet, tQuery, wSet, wLog, docData } from './rc-store.js';
import { txGet, accessToken } from './tha-auth.js';
import { queryRowOk } from './rc-match.js';
import { isOwner } from './rc-auth.js';
import { bkkDate, CFG_PATHS } from './rc-jobs.js';
import { monthCalc } from './rc-admin.js';
import { ADJ_FROM, adjMonths, adjRows, adjVerPath, closedOf, verWrites, ymTh } from './rc-adj.js';

const FS = 'https://firestore.googleapis.com/v1/projects/thanasetsiri2546-20cb6/databases/(default)/documents';
const YM_RE = /^20\d\d-(0[1-9]|1[0-2])$/, EMP_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, SOCIAL_ST = 87500;   // ปกส ตัวเดียวกับ cycleBuildRows ของหน้าเงินเดือน

// อ่านในธุรกรรม คืนเอกสารดิบ (เอกสารท่าทรายมีเลขทศนิยม ตัวถอดแบบเข้มใช้ไม่ได้) · เกินเพดาน/ผิดรูป = ไม่คิดยอด
export async function rawQuery(ctx, coll, filters, limit) {
  const at = await accessToken(ctx.env);
  const where = filters.length === 1 ? filters[0] : { compositeFilter: { op: 'AND', filters: filters } };
  const r = await fetch(FS + ':runQuery', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + at }, body: JSON.stringify({ transaction: ctx.tx, structuredQuery: { from: [{ collectionId: coll }], where: where, limit: limit + 1 } }) });
  if (r.status === 409 || r.status === 429 || r.status >= 500) throw new Error('ABORTED');
  const j = await r.json().catch(function () { return null; });
  if (Array.isArray(j) && j.some(function (x) { return x && x.error && x.error.status === 'ABORTED'; })) throw new Error('ABORTED');
  if (r.status !== 200 || !Array.isArray(j) || !j.every(function (x) { return queryRowOk(x, coll); })) throw new Error('carry query ' + coll + ' ' + r.status);
  const docs = j.filter(function (x) { return x.document; }).map(function (x) { return x.document; });
  if (docs.length > limit) throw new Reject('limit', 'ข้อมูลเกินเพดานที่ระบบอ่านได้ในครั้งเดียว ติดต่อผู้ดูแล');
  return docs;
}
export const flt = function (f, op, v) { return { fieldFilter: { field: { fieldPath: f }, op: op, value: { stringValue: v } } }; };
export const sv = function (f, k) { const v = f && f[k]; return v && 'stringValue' in v ? v.stringValue : null; };
export function moneySt(f, k, what) {   // บาท (ทศนิยม) → สตางค์
  const v = f && f[k], n = v ? ('integerValue' in v ? Number(v.integerValue) : 'doubleValue' in v ? Number(v.doubleValue) : NaN) : NaN, st = Math.round(n * 100);
  if (!Number.isFinite(n) || !Number.isSafeInteger(st)) throw new Reject('state', what + 'ผิดรูป ติดต่อผู้ดูแล');
  return st;
}
const lastOf = function (ym) { return ym + '-' + String(M.daysInMonth(ym)).padStart(2, '0'); };
// งานทั้งเดือนตามวันที่ (ใช้กับ monthCalc)
export async function monthJobs(ctx, ym) {
  return (await rawQuery(ctx, 'rc_jobs', [flt('job_date', 'GREATER_THAN_OR_EQUAL', ym + '-01'), flt('job_date', 'LESS_THAN_OR_EQUAL', lastOf(ym))], 3000)).map(function (d) { const o = docData(d); Object.defineProperty(o, '_id', { value: d.name.split('/').pop(), enumerable: false }); return o; });
}

// แผนยกยอดของทุกคนในเดือนต้นทาง (คิดสดในธุรกรรมทุกครั้ง · ใช้ทั้งตอนดูและตอนยืนยัน)
async function plan(ctx, from) {
  if (!isOwner(ctx.actor)) throw new Reject('forbidden', 'ยกยอดได้เฉพาะเจ้าของ');
  const today = bkkDate(ctx.nowMs), cur = today.slice(0, 7);
  if (typeof from !== 'string' || !YM_RE.test(from) || from < ADJ_FROM) throw new Reject('field', 'เดือนที่จะยกยอดไม่ถูกต้อง');
  if (from >= cur) throw new Reject('state', 'ยกยอด ' + ymTh(from) + ' ได้เมื่อจบเดือนแล้ว');
  const tos = adjMonths(today).filter(function (m) { return m > from; });
  const closed = await closedOf(ctx, [from].concat(tos)), to = tos.find(function (m) { return !closed[m]; }) || null;
  if (!closed[from]) return { from: from, to: to, closed: false, rows: [] };
  const last = lastOf(from);
  const te = await rawQuery(ctx, 'employees', [flt('type', 'EQUAL', 'trip')], 100);
  const link = {}; te.forEach(function (d) { const rc = sv(d.fields, 'rcEmpId'); if (!rc) return; const id = d.name.split('/').pop(); (link[rc] = link[rc] || []).push({ id: id, active: !!(d.fields.active && d.fields.active.booleanValue === true) }); });
  const rcs = Object.keys(link).filter(function (k) { return EMP_RE.test(k); });
  const tripP = function (id) { return 'settlements/trip__' + from + '__' + id; };
  const paths = []; rcs.forEach(function (k) { link[k].forEach(function (x) { paths.push(tripP(x.id)); }); });
  const cyc = 'settlements/' + from + '__16-end', trips = await txGet(ctx.env, ctx.tx, paths.concat([cyc]));
  const so = trips[cyc] && trips[cyc].fields && trips[cyc].fields.socialIds, soIds = so && so.arrayValue ? (so.arrayValue.values || []).map(function (v) { return v.stringValue; }) : null;   // ใครถูกหัก ปกส. ตอนปิดงวด · ใบปิดรุ่นเก่าไม่มี = คิดย้อนจากเงินที่จ่ายจริงตอนปิด
  const shutAt = trips[cyc] && sv(trips[cyc].fields, 'settledAt');
  const wds = await rawQuery(ctx, 'withdrawals', [flt('month', 'EQUAL', from)], 1500);
  const jobs = await monthJobs(ctx, from);
  const calc = await monthCalc(ctx, from, jobs), memo = {};
  const at = function (d) { if (!memo[d]) { memo[d] = {}; calc.run(d).forEach(function (x) { memo[d][x.rc_emp_id] = x; }); } return memo[d]; };
  const mk = (await tGet(ctx.env, ctx.tx, [adjVerPath(from)]))[adjVerPath(from)], marks = (mk && mk.carry) || {};
  const done = {}; (await tQuery(ctx.env, ctx.tx, 'rc_pay_adj', { carry_from: from, status: 'on' }, 100)).forEach(function (r) { done[r.emp_id] = r; });
  const rows = rcs.map(function (rc) {
    const full = at(last)[rc], name = full ? (full.nickname || full.name) : rc.slice(0, 8), row = { emp: rc, name: name, bad: null };
    const old = done[rc]; if (old) row.done = { id: old._id, st: old.amount_st, ym: old.ym, was: old.updated_at, withDiff: old.carry.with_diff };
    const stop = function (t) { row.bad = t; return row; };
    if (link[rc].length > 1) return stop('จับคู่กับพนักงานท่าทรายมากกว่า 1 คน');
    if (!full) return stop('ไม่พบยอดเดือนนี้ในแอปค่าเที่ยว');
    if (!!old !== !!marks[rc] || (old && old.ym !== marks[rc])) return stop('รายการยกยอดไม่ตรงกับที่จดไว้ ติดต่อผู้ดูแล');
    const id = link[rc][0].id, t = trips[tripP(id)], f = t && t.fields;
    if (!f) return stop('ไม่มียอดเดือนนี้ในหน้าเงินเดือน');
    const up = sv(f, 'upTo');
    if (!up || up.slice(0, 7) !== from || !/^\d{4}-\d{2}-\d{2}$/.test(up) || !f.pulled) return stop('ตอนปิดงวดใส่ยอดเอง ไม่ได้กดดึงยอด ระบบจึงคิดยอดยกให้ไม่ได้ — ใช้ “เพิ่มรายการเอง” แทน');
    const T = moneySt(f, 'total', 'ยอดปิดงวด'), P = moneySt(f, 'pulled', 'ยอดที่ดึงไว้');
    let adv = 0, settle = 0, early = 0, before = 0;
    wds.forEach(function (w) { const g = w.fields || {}; if (sv(g, 'empId') !== id) return; const a = moneySt(g, 'amount', 'ยอดเบิก'); if (a < 0) throw new Reject('state', 'ยอดเบิกผิดรูป ติดต่อผู้ดูแล'); if (sv(g, 'period') !== '16-end') early += a; else if (sv(g, 'kind') === 'settle') settle += a; else { adv += a; const c = sv(g, 'createdAt'); before = !c || !shutAt ? NaN : c <= shutAt ? before + a : before; } });
    if (early) return stop('มีเงินเบิก ' + early / 100 + ' บาท อยู่ในงวด 1–15 ซึ่งงวดสิ้นเดือนไม่ได้หัก ต้องตรวจเอง');
    // เบิกที่ยังไม่ถูกหัก = เงินออกทั้งหมด − ยอดงวด (รวม ปกส.) · ครอบคลุมทั้งเบิกหลังปิดงวดและเบิกเกินตั้งแต่ก่อนปิด
    const soc = soIds ? (soIds.indexOf(id) >= 0 ? SOCIAL_ST : 0) : settle > 0 || T - before === SOCIAL_ST ? T - settle - before : NaN;   // ไม่มีจ่ายปิดงวดและเหลือ 0 = แยกไม่ออกว่าหัก ปกส. ไหม → ตรวจเอง
    if (soc !== 0 && soc !== SOCIAL_ST) return stop('ใบปิดงวดนี้ไม่ได้จดเรื่องหัก ปกส. และคิดย้อนจากเงินที่จ่ายไม่ลงตัว ต้องตรวจเอง');
    const over = adv + settle + soc - T;
    if (over < 0) return stop('ยอดเบิกน้อยกว่าตอนปิดงวด (มีการลบ/แก้รายการเบิก) ต้องตรวจเอง');
    const cut = at(up)[rc], diff = (cut ? cut.total_st : 0) - P, base = full.total_st - P - over;   // diff = ช่วงที่จ่ายไปแล้วถูกแก้ภายหลัง
    Object.assign(row, { upTo: up, fullSt: full.total_st, pulledSt: P, advSt: over, diffSt: diff, st: base, handSt: T - P, active: link[rc][0].active });
    return row;
  }).sort(function (a, b) { return a.name.localeCompare(b.name, 'th'); });
  return { from: from, to: to, closed: true, last: last, rows: rows };
}
const amountWith = function (r, withDiff) { return withDiff ? r.st : r.st - r.diffSt; };

// ตอนดึงยอดรอบปลายทาง: ยอดยกที่ยืนยันไว้ยังเท่ากับที่คิดสดไหม (งาน/วันลา/เบิกเดือนต้นทางถูกแก้ภายหลัง) · คืนชื่อคนที่ไม่ตรง → หน้าเงินเดือนไม่รับยอด
export async function carryStale(ctx, ym, drivers) {
  const L = []; drivers.forEach(function (x) { x.adjusts.forEach(function (a) { if (a.kind === 'carry') L.push({ n: x.nickname || x.name, a: a }); }); });
  if (!L.length || (await closedOf(ctx, [ym]))[ym]) return [];
  const P = {}, froms = Array.from(new Set(L.map(function (x) { return x.a.carry_from; })));
  for (const f of froms) { try { P[f] = await plan(ctx, f); } catch (e) { if (!(e instanceof Reject)) throw e; P[f] = { rows: [] }; } }
  return L.filter(function (x) { const r = P[x.a.carry_from].rows.find(function (y) { return y.emp === x.a.emp_id; }); return !r || r.bad || amountWith(r, x.a.carry.with_diff) !== x.a.amount_st; }).map(function (x) { return x.n; });
}

export const CARRY_COMMANDS = {};
const paths = function () { return CFG_PATHS.concat(['rc_config/calendar', 'rc_config/absences']); };
CARRY_COMMANDS['carry-plan'] = {
  readOnly: true,
  allow: ['from'],
  paths: paths,
  run: async function (ctx, b) { return { writes: [], result: await plan(ctx, b.from) }; }
};
// ยืนยันทีละคน · amount_st = ยอดที่เห็นบนจอ (คิดใหม่ในธุรกรรมแล้วไม่เท่า = ไม่บันทึก) · with_diff ต้องเลือกเมื่อช่วงที่จ่ายแล้วถูกแก้ภายหลัง
CARRY_COMMANDS['carry-add'] = {
  allow: ['opId', 'from', 'to', 'emp_id', 'amount_st', 'with_diff'],
  paths: paths,
  run: async function (ctx, b) {
    if (!Number.isSafeInteger(b.amount_st) || (b.with_diff !== undefined && typeof b.with_diff !== 'boolean')) throw new Reject('field', 'ข้อมูลยกยอดผิดรูป');
    const p = await plan(ctx, b.from), r = p.rows.find(function (x) { return x.emp === b.emp_id; });
    if (!p.closed) throw new Reject('state', 'ยังไม่ได้ปิดงวด ' + ymTh(b.from));
    if (!p.to) throw new Reject('state', 'ไม่มีรอบจ่ายถัดไปที่ยังเปิดอยู่');
    if (b.to !== p.to) throw new Reject('state', 'รอบที่จะรับยอดยกเปลี่ยนไปแล้ว ดูยอดใหม่ก่อนยืนยัน');
    if (!r) throw new Reject('field', 'ไม่พบคนขับ');
    if (r.done) throw new Reject('state', 'คนนี้ยืนยันยกยอดไปแล้ว');
    if (r.bad) throw new Reject('state', r.bad);
    if (r.diffSt && b.with_diff === undefined) throw new Reject('field', 'เลือกก่อนว่าจะรวมส่วนที่แก้ภายหลังไหม');
    const wd = r.diffSt ? b.with_diff : true, st = amountWith(r, wd);
    if (st !== b.amount_st) throw new Reject('state', 'ยอดเปลี่ยนไปแล้ว ดูยอดใหม่ก่อนยืนยัน');
    if ((await adjRows(ctx, p.to, r.emp)).length >= 30) throw new Reject('limit', 'คนนี้มีรายการปรับยอดรอบนี้ครบแล้ว');
    const id = 'adj_' + ctx.opHash.slice(0, 20), d1 = Number(r.upTo.slice(8)) + 1, d2 = Number(p.last.slice(8));
    const row = { emp_id: r.emp, ym: p.to, amount_st: st, reason: 'ยกมาจาก ' + ymTh(p.from) + (d1 < d2 ? ' (วันที่ ' + d1 + '–' + d2 + ')' : d1 === d2 ? ' (วันที่ ' + d1 + ')' : ''), kind: 'carry', carry_from: p.from,
      carry: { up_to: r.upTo, full_st: r.fullSt, pulled_st: r.pulledSt, adv_st: r.advSt, diff_st: r.diffSt, with_diff: wd },
      job_id: null, job_no: null, job_date: null, photos: [], status: 'on', created_by: ctx.actor.emp, created_at: ctx.now, updated_at: ctx.now, cancel: null };
    return { writes: [wSet('rc_pay_adj/' + id, row, { mustNotExist: true })].concat(await verWrites(ctx, [p.to], { from: p.from, emp: r.emp, to: p.to }),
      [wLog(ctx.opHash.slice(0, 24) + '_j', 'pay_adj', 'add', id, ctx.actor.emp, null, row, ctx.now)]), result: { id: id, ym: p.to } };
  }
};
