// rc-adj.js — "ปรับยอดตอนจ่าย" หัก/เพิ่มเงินคนขับในรอบที่ยังไม่ปิดจ่าย (26 ธ.ค. 69 · คุณหลิงสั่ง)
// Why: เจองานผิดของเดือนที่จ่ายไปแล้ว → ไม่แก้งาน/ยอดเก่า แต่ลงรายการไว้ให้ระบบคิดรวมตอนจ่ายรอบถัดไป พร้อมเลขที่งาน
// rc_pay_adj/{id}  รายการ · อ่าน/เขียนผ่านตัวกลางเท่านั้น (ไม่มีกฎให้เครื่องอ่านตรง = ปิดอยู่แล้ว) · ยกเลิก = ทำเครื่องหมาย ไม่ลบ
// ล็อก: อ่าน settlements/{เดือน}__16-end (ใบปิดงวดของหน้าเงินเดือนท่าทราย) ในธุรกรรมเดียวกับที่เขียน → ปิดแล้ว = เพิ่ม/แก้/ยกเลิกไม่ได้
// กดปิดงวดชนกับเพิ่มรายการ: ทุกการเปลี่ยนเพิ่มเลขรุ่นที่ settlements/rcadj__{เดือน} (เลขรุ่นอย่างเดียว ไม่มีจำนวนเงิน) → หน้าเงินเดือนเทียบเลขนี้ในธุรกรรมปิดงวด
import { Reject, tGet, tQuery, wSet, wLog } from './rc-store.js';
import { txGet } from './tha-auth.js';
import { isStaff, isOwner } from './rc-auth.js';
import { bkkDate } from './rc-jobs.js';
import { isVoid } from './rc-money.js';
import { bindPhotos } from './rc-photos.js';

export const ADJ_FROM = '2026-12';   // รอบแรกที่ใช้ได้ (เดือนก่อนหน้านี้จ่ายจบไปแล้วทั้งหมด)
const MAX_ST = 500000, N_MAX = 30, PHOTOS_MAX = 6, LIST_MAX = 500;
const EMP_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, ADJ_ID_RE = /^adj_[0-9a-f]{20}$/, YM_RE = /^20\d\d-(0[1-9]|1[0-2])$/;
const TH_M = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
export const ymTh = function (ym) { return TH_M[Number(ym.slice(5, 7)) - 1] + ' ' + String((Number(ym.slice(0, 4)) + 543) % 100); };
export function ymAdd(ym, n) { const k = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n; return Math.floor(k / 12) + '-' + String(k % 12 + 1).padStart(2, '0'); }
// รอบที่เลือกได้: 2 เดือนก่อน ถึงเดือนหน้า (ที่ปิดจ่ายแล้วเลือกไม่ได้)
export function adjMonths(today) { const c = today.slice(0, 7); return [-2, -1, 0, 1].map(function (n) { return ymAdd(c, n); }).filter(function (m) { return m >= ADJ_FROM; }); }
const settlePath = function (ym) { return 'settlements/' + ym + '__16-end'; };
export const adjVerPath = function (ym) { return 'settlements/rcadj__' + ym; };
// ใบปิดงวดมีทศนิยม (ยอดบาท) ตัวถอดแบบเข้มของ rc-store จะปฏิเสธ → ดูแค่ว่า "มีเอกสารไหม" จากของดิบ
export async function closedOf(ctx, yms) {
  const u = Array.from(new Set(yms)), raw = u.length ? await txGet(ctx.env, ctx.tx, u.map(settlePath)) : {}, out = {};
  u.forEach(function (m) { out[m] = !!raw[settlePath(m)]; });
  return out;
}
// รายการที่นับเงินของรอบหนึ่ง (ทุกคน หรือคนเดียว) · ผิดรูป = ไม่คิดยอด (ไม่เดาเงิน)
export async function adjRows(ctx, ym, emp) {
  const q = { ym: ym, status: 'on' }; if (emp) q.emp_id = emp;
  return (await tQuery(ctx.env, ctx.tx, 'rc_pay_adj', q, LIST_MAX)).map(function (r) {
    if (r.status !== 'on' || r.ym !== ym || (emp && r.emp_id !== emp) || typeof r.emp_id !== 'string' || !Number.isSafeInteger(r.amount_st) || (r.amount_st === 0 && r.kind !== 'carry') || typeof r.reason !== 'string') throw new Reject('state', 'รายการปรับยอดผิดรูป ติดต่อผู้ดูแล');
    return Object.assign({}, r, { id: r._id });
  });
}
export async function adjVer(ctx, ym) { const p = adjVerPath(ym), d = (await tGet(ctx.env, ctx.tx, [p]))[p]; return d && Number.isSafeInteger(d.ver) ? d.ver : 0; }
// แถวที่ส่งให้หน้าจอ/ใบสรุป
export function adjPub(r) { return { id: r.id, no: r.job_no || null, d: r.job_date || null, st: r.amount_st, reason: r.reason, k: r.kind === 'carry' ? 'carry' : null }; }

function amountOf(v) {
  if (!Number.isSafeInteger(v) || v === 0 || v % 100 !== 0) throw new Reject('field', 'จำนวนเงินต้องเป็นบาทเต็ม และมากกว่า 0');
  if (Math.abs(v) > MAX_ST) throw new Reject('field', 'ปรับได้ไม่เกิน ' + (MAX_ST / 100).toLocaleString('en-US') + ' บาทต่อรายการ');
  return v;
}
function reasonOf(v) {
  const s = typeof v === 'string' && v.length <= 1000 ? v.normalize('NFC').trim() : '';
  if (!s) throw new Reject('field', 'ต้องใส่เหตุผล');
  if (Array.from(s).length > 200 || /[\u0000-\u001F\u007F]/.test(s)) throw new Reject('field', 'เหตุผลยาวเกิน 200 ตัว หรือมีอักขระที่ใช้ไม่ได้');
  return s;
}
function photosOf(v) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > PHOTOS_MAX || new Set(v).size !== v.length || !v.every(function (p) { return typeof p === 'string'; })) throw new Reject('field', 'รูปหลักฐานได้ไม่เกิน ' + PHOTOS_MAX + ' รูป และห้ามซ้ำ');
  return v.slice();   // เจ้าของช่องอัป/โฟลเดอร์ ตรวจใน bindPhotos
}
function idOf(v) { if (typeof v !== 'string' || !ADJ_ID_RE.test(v)) throw new Reject('field', 'ไม่มีรายการนี้'); return v; }
function ymOk(ctx, ym) {
  if (typeof ym !== 'string' || !YM_RE.test(ym)) throw new Reject('field', 'รอบจ่ายผิดรูป');
  if (adjMonths(bkkDate(ctx.nowMs)).indexOf(ym) < 0) throw new Reject('field', 'รอบ ' + ymTh(ym) + ' เลือกไม่ได้');
  return ym;
}
function needOpen(closed, ym) { if (closed[ym]) throw new Reject('state', 'รอบ ' + ymTh(ym) + ' ปิดจ่ายแล้ว เพิ่ม/แก้/ยกเลิกไม่ได้'); }
// carry = จดว่ายกยอดของคนนี้จากเดือน from ไปเดือน to แล้ว (to ว่าง = ยกเลิก) · เดือนต้นทางปิดงวดแล้วเสมอ เลขรุ่นจึงไม่ขยับ
export async function verWrites(ctx, yms, carry) {
  const u = Array.from(new Set(yms)), all = Array.from(new Set(u.concat(carry ? [carry.from] : []))), d = await tGet(ctx.env, ctx.tx, all.map(adjVerPath));
  return all.map(function (m) { const o = d[adjVerPath(m)], v = o && Number.isSafeInteger(o.ver) ? o.ver : 0, c = Object.assign({}, o && o.carry);
    if (carry && carry.from === m) { if (carry.to) c[carry.emp] = carry.to; else delete c[carry.emp]; }
    return wSet(adjVerPath(m), Object.assign({ ym: m, kind: 'rcAdj', ver: u.indexOf(m) >= 0 ? v + 1 : v, at: ctx.now }, Object.keys(c).length ? { carry: c } : {}), o ? { updateTime: o._updateTime } : { mustNotExist: true }); });
}
function body(r) { const o = Object.assign({}, r); delete o.id; return o; }
function ownerOnly(ctx) { if (!isOwner(ctx.actor)) throw new Reject('forbidden', 'ปรับยอดได้เฉพาะเจ้าของ'); }
async function rowOf(ctx, b) {
  const id = idOf(b.id), d = ctx.docs['rc_pay_adj/' + id];
  if (!d) throw new Reject('not_found', 'ไม่มีรายการนี้');
  if (d.status !== 'on') throw new Reject('state', 'รายการนี้ถูกยกเลิกไปแล้ว');
  return { id: id, d: d };
}
const rowPaths = function (b) { return typeof b.id === 'string' && ADJ_ID_RE.test(b.id) ? ['rc_pay_adj/' + b.id] : []; };
const logId = function (ctx) { return ctx.opHash.slice(0, 24) + '_j'; };

export const ADJ_COMMANDS = {};

// เพิ่มรายการ: ผูกงาน (job_id → คนขับ/เลขที่/วันที่ มาจากงานจริง ไม่เชื่อหน้าจอ) หรือไม่ผูกงาน (emp_id)
// ack = เจ้าของเห็นคำเตือนแล้วกดยืนยัน (งานนี้มีรายการอยู่แล้ว / งานอยู่ในเดือนที่ยังไม่จ่าย)
ADJ_COMMANDS['adj-add'] = {
  noCfg: true,
  allow: ['opId', 'job_id', 'emp_id', 'ym', 'amount_st', 'reason', 'photos', 'ack'],
  paths: function (b) { return typeof b.job_id === 'string' && EMP_RE.test(b.job_id) ? ['rc_jobs/' + b.job_id] : (typeof b.emp_id === 'string' && EMP_RE.test(b.emp_id) ? ['rc_employees/' + b.emp_id] : []); },
  run: async function (ctx, b) {
    ownerOnly(ctx);
    const ym = ymOk(ctx, b.ym), amount = amountOf(b.amount_st), reason = reasonOf(b.reason), pics = photosOf(b.photos);
    if (b.ack !== undefined && typeof b.ack !== 'boolean') throw new Reject('field', 'ack ผิดรูป');
    let emp, job = null;
    if (b.job_id !== undefined) {
      if (b.emp_id !== undefined) throw new Reject('field', 'ผูกงานแล้ว ไม่ต้องระบุคนขับ');
      job = typeof b.job_id === 'string' && EMP_RE.test(b.job_id) ? ctx.docs['rc_jobs/' + b.job_id] : null;
      if (!job || isVoid(job) || job.status !== 'done') throw new Reject('field', 'ไม่พบงานนี้ หรืองานยังไม่จบ/ถูกยกเลิก');
      emp = job.emp_id;
      const ep = 'rc_employees/' + emp; ctx.docs[ep] = (await tGet(ctx.env, ctx.tx, [ep]))[ep];
    } else emp = b.emp_id;
    const e = typeof emp === 'string' && EMP_RE.test(emp) ? ctx.docs['rc_employees/' + emp] : null;
    if (!e || e.role !== 'driver') throw new Reject('field', 'ไม่พบคนขับ');
    const jm = job ? String(job.job_date).slice(0, 7) : null;
    const closed = await closedOf(ctx, jm && jm >= ADJ_FROM ? [ym, jm] : [ym]);
    needOpen(closed, ym);
    if ((await adjRows(ctx, ym, emp)).length >= N_MAX) throw new Reject('limit', 'คนนี้มีรายการปรับยอดรอบนี้ครบ ' + N_MAX + ' รายการแล้ว');
    if (job && b.ack !== true) {
      const warn = [];
      const dup = await tQuery(ctx.env, ctx.tx, 'rc_pay_adj', { job_id: b.job_id, status: 'on' }, LIST_MAX);
      if (dup.length) warn.push('งานนี้มีรายการปรับยอดอยู่แล้ว ' + dup.length + ' รายการ (' + dup.map(function (r) { return (r.amount_st < 0 ? 'หัก ' : 'เพิ่ม ') + Math.abs(r.amount_st) / 100 + ' รอบ ' + ymTh(r.ym); }).join(', ') + ')');
      if (jm >= ADJ_FROM && !closed[jm]) warn.push('งานนี้อยู่ในเดือน ' + ymTh(jm) + ' ที่ยังไม่ปิดจ่าย แก้ที่งานโดยตรงได้เลย (ถ้าแก้งานแล้วปรับยอดด้วย เงินจะเปลี่ยน 2 ครั้ง)');
      if (warn.length) throw new Reject('need_ack', warn.join(' · '));
    }
    const id = 'adj_' + ctx.opHash.slice(0, 20), w = [];
    await bindPhotos(ctx, ctx.actor.emp, pics, [], 'pay_adj', id, 'photos', w);
    const row = { emp_id: emp, ym: ym, amount_st: amount, reason: reason, job_id: job ? b.job_id : null, job_no: job ? (job.no || null) : null, job_date: job ? job.job_date : null, photos: pics,
      status: 'on', created_by: ctx.actor.emp, created_at: ctx.now, updated_at: ctx.now, cancel: null };
    return { writes: [wSet('rc_pay_adj/' + id, row, { mustNotExist: true })].concat(w, await verWrites(ctx, [ym]), [wLog(logId(ctx), 'pay_adj', 'add', id, ctx.actor.emp, null, row, ctx.now)]), result: { id: id } };
  }
};

// แก้: จำนวนเงิน / เหตุผล / รอบ / รูป · ทั้งรอบเดิมและรอบใหม่ต้องยังไม่ปิดจ่าย · เปลี่ยนคนขับหรืองานไม่ได้ (ยกเลิกแล้วลงใหม่)
ADJ_COMMANDS['adj-edit'] = {
  noCfg: true,
  allow: ['opId', 'id', 'was', 'ym', 'amount_st', 'reason', 'photos'],
  paths: rowPaths,
  run: async function (ctx, b) {
    ownerOnly(ctx);
    const x = await rowOf(ctx, b), d = x.d;
    if (b.was !== d.updated_at) throw new Reject('state', 'รายการนี้เพิ่งถูกแก้จากอีกเครื่อง ดูยอดล่าสุดแล้วแก้ใหม่');
    if (d.kind === 'carry') throw new Reject('state', 'รายการยกยอดแก้ไม่ได้ ให้ยกเลิกแล้วคิดยอดใหม่');
    const old = Array.isArray(d.photos) ? d.photos : [];
    const nx = Object.assign({}, d, { ym: b.ym === undefined || b.ym === d.ym ? d.ym : ymOk(ctx, b.ym), amount_st: amountOf(b.amount_st), reason: reasonOf(b.reason), photos: b.photos === undefined ? old : photosOf(b.photos) });
    const ch = {}; ['ym', 'amount_st', 'reason', 'photos'].forEach(function (k) { if (JSON.stringify(nx[k]) !== JSON.stringify(k === 'photos' ? old : d[k])) ch[k] = { from: k === 'photos' ? old : d[k], to: nx[k] }; });
    if (!Object.keys(ch).length) throw new Reject('field', 'ไม่มีอะไรเปลี่ยน');
    const closed = await closedOf(ctx, [d.ym, nx.ym]); needOpen(closed, d.ym); needOpen(closed, nx.ym);
    if (nx.ym !== d.ym && (await adjRows(ctx, nx.ym, d.emp_id)).length >= N_MAX) throw new Reject('limit', 'คนนี้มีรายการปรับยอดรอบนั้นครบ ' + N_MAX + ' รายการแล้ว');
    const w = []; await bindPhotos(ctx, ctx.actor.emp, nx.photos, old, 'pay_adj', x.id, 'photos', w);
    nx.updated_at = ctx.now;
    return { writes: [wSet('rc_pay_adj/' + x.id, body(nx), { updateTime: d._updateTime })].concat(w, await verWrites(ctx, [d.ym, nx.ym]), [wLog(logId(ctx), 'pay_adj', 'edit', x.id, ctx.actor.emp, ch, null, ctx.now)]), result: { id: x.id } };
  }
};

ADJ_COMMANDS['adj-cancel'] = {
  noCfg: true,
  allow: ['opId', 'id', 'was', 'reason'],
  paths: rowPaths,
  run: async function (ctx, b) {
    ownerOnly(ctx);
    const x = await rowOf(ctx, b), d = x.d, why = reasonOf(b.reason);
    if (b.was !== d.updated_at) throw new Reject('state', 'รายการนี้เพิ่งถูกแก้จากอีกเครื่อง ดูยอดล่าสุดแล้วยกเลิกใหม่');
    needOpen(await closedOf(ctx, [d.ym]), d.ym);
    const cancel = { by: ctx.actor.emp, at: ctx.now, reason: why };
    return { writes: [wSet('rc_pay_adj/' + x.id, Object.assign(body(d), { status: 'off', cancel: cancel, updated_at: ctx.now }), { updateTime: d._updateTime })].concat(await verWrites(ctx, [d.ym], d.kind === 'carry' ? { from: d.carry_from, emp: d.emp_id, to: null } : null),
      [wLog(logId(ctx), 'pay_adj', 'del', x.id, ctx.actor.emp, { status: { from: 'on', to: 'off' }, cancel: { from: null, to: why } }, null, ctx.now)]), result: { id: x.id } };
  }
};

// รายการทั้งหมด + รอบไหนปิดจ่ายแล้ว (เจ้าของ/แอดมิน · แอดมินดูอย่างเดียว เพราะหน้าสรุป/ใบสรุปของแอดมินต้องได้ยอดเท่าเจ้าของ)
ADJ_COMMANDS['adj-list'] = {
  readOnly: true,
  noCfg: true,
  allow: [],
  paths: function () { return []; },
  run: async function (ctx) {
    if (!isStaff(ctx.actor)) throw new Reject('forbidden', 'เฉพาะเจ้าของ/แอดมิน');
    const on = await tQuery(ctx.env, ctx.tx, 'rc_pay_adj', { status: 'on' }, LIST_MAX), off = await tQuery(ctx.env, ctx.tx, 'rc_pay_adj', { status: 'off' }, LIST_MAX);
    const months = adjMonths(bkkDate(ctx.nowMs)), rows = Array.from(on).concat(Array.from(off));
    const closed = await closedOf(ctx, months.concat(rows.map(function (r) { return r.ym; }).filter(function (m) { return YM_RE.test(m); })));
    return { writes: [], result: { months: months, closed: closed, next: months.find(function (m) { return !closed[m]; }) || null,
      items: rows.map(function (r) { return { id: r._id, emp_id: r.emp_id, ym: r.ym, amount_st: r.amount_st, reason: r.reason, k: r.kind === 'carry' ? 'carry' : null, cf: r.carry_from || null, job_id: r.job_id || null, no: r.job_no || null, d: r.job_date || null, photos: Array.isArray(r.photos) ? r.photos.slice() : [], on: r.status === 'on', cancel: r.cancel ? r.cancel.reason : null, at: r.created_at, was: r.updated_at }; }) } };
  }
};
