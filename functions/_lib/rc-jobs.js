// rc-jobs.js — คำสั่งงาน/จุดแวะของระบบรุ่งชัย (ขั้น B2b · 26 พ.ย. 69)
// ทุกคำสั่ง: อ่านทุกอย่างในธุรกรรม → ตรวจสิทธิ์จากข้อมูลปัจจุบัน → แก้ในหน่วยความจำ → คิดราคาทั้งวันใหม่ (rc-day) → คืน writes
// สิทธิ์ยกจาก RLS เดิม (backup schema.sql): jobs_insert / jobs_update_own (priced=false) / jobs_delete_own / jobs_guard_delete / stops_*
// ช่องเงินแก้ได้ทางเดียว: job-price (เจ้าของ) · คนอื่นส่งช่องเงินมา = ตีกลับ (allowlist)
import { U_PER_ST, autoPrice, isCompanyTruck, isVoid, roundDiv, settingSt, stopRateSt, stopsPaySt } from './rc-money.js';   // C2 r8: เดิม import * as M (ตัวรวมไม่รับ namespace import)
import { OWNER_SOURCES, daySummary, flatKmOf, isAuto, monthMerge, repriceDay, stDec, totalU } from './rc-day.js';   // C2 r8: เดิม import * as D (ตัวรวมไม่รับ namespace import)
import { Reject, withTx5, tGet, tQuery, wSet, wPatch, wLog, diff } from './rc-store.js';
import { isStaff, isOwner, only } from './rc-auth.js';
import { routePoints, straightKmT } from './rc-geo.js';
import { pushEnq, oneLine } from './rc-push.js';
import { newJob, voidJob, flatRelabel, flatRestore } from './rc-notify.js';   // C2 r8: เดิม import * as N (ตัวรวมไม่รับ namespace import)

export const JOB_TYPES = ['ส่งสินค้า', 'รับสินค้า', 'ทั่วไป', 'อื่นๆ'];
const DAY_LIMIT = 60, STOP_LIMIT = 60;            // เพดานอ่าน (tQuery โยน error ถ้าเกิน = ไม่คิดจากข้อมูลไม่ครบ)
const DAY_MAX = 40, STOP_MAX = 30;                 // เพดานเอกสาร "รวมที่ยกเลิกแล้ว" (ข้อมูลจริงวันละ ≤16 ใบ · จุดแวะ ≤3) → คิวรีไม่มีทางเกินเพดานอ่าน 60
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// ชื่อรูป: รูปใหม่ = <เวลา13หลัก>-<สุ่ม6> · รูปเดิมที่ย้ายมา (B6) มีชื่อพิเศษ 10 ไฟล์ (…-swap / …-fixbill) ใช้ต่อได้ (ผูกได้เฉพาะแถวเดิม — bindPhotos ตรวจ rc_photos)
const PHOTO_RE = /^[0-9a-f-]{36}\/\d{4}-\d{2}\/\d{13}-(?:[a-z0-9]{6}(?:-swap)?|fixbill)\.(jpg|webp|png)$/;

// ---------- วันที่ไทย ----------
export function bkkDate(nowMs) { return new Date(nowMs + 7 * 3600e3).toISOString().slice(0, 10); }
export function addDays(d, n) { return new Date(Date.parse(d + 'T00:00:00.000Z') + n * 864e5).toISOString().slice(0, 10); }
export function validDate(d) { if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false; const ms = Date.parse(d + 'T00:00:00.000Z'); return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === d; }

// ---------- ตรวจค่าที่ผู้ใช้ส่ง ----------
export function str(v, max, name) { if (v === undefined) return undefined; if (v === null) return null; if (typeof v !== 'string' || v.length > max) throw new Reject('field', 'ช่อง ' + name + ' ผิดรูป'); return v.trim(); }
export function coord(v, lo, hi, name) { if (v === undefined) return undefined; if (v === null) return null; if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new Reject('field', 'พิกัด ' + name + ' ผิด'); return v; }
export function nonNegInt(v, max, name) { if (v === undefined) return undefined; if (!Number.isSafeInteger(v) || v < 0 || v > max) throw new Reject('field', 'ช่อง ' + name + ' ต้องเป็นจำนวนเต็ม 0–' + max); return v; }
export function photos(v, emp, name) {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length > 12) throw new Reject('field', 'รูป ' + name + ' ผิด');
  const ok = Array.isArray(emp) ? emp : [emp];   // จุดแวะ: เจ้าของ/แอดมินแนบรูปจากโฟลเดอร์ตัวเองได้ด้วย (stopPhotoDirs)
  v.forEach(function (p) { if (typeof p !== 'string' || !PHOTO_RE.test(p) || ok.indexOf(p.slice(0, 36)) < 0) throw new Reject('field', 'รูปต้องอยู่ในโฟลเดอร์ของคนทำงาน'); });
  return v.slice();
}
// แก้ช่องรูปของรายการเดิม: รูปที่อยู่ในช่องนี้อยู่แล้ว (เช่น แอดมินอีกคนเคยเปลี่ยนไว้) คงไว้ได้ · รูปที่เพิ่มใหม่ต้องมาจากโฟลเดอร์ที่อนุญาต
// ช่องรูปก่อนแก้ที่หน้าจอเห็น (เปลี่ยน/เอารูปออกทั้งช่อง) · ไม่ตรงกับของจริงตอนบันทึก = มีคนแก้รูปพร้อมกัน → ปฏิเสธ (ไม่เขียนทับรูปที่เพิ่งเพิ่ม)
export function photosWas(was, row, fields) {
  if (was === undefined) return;
  if (!was || typeof was !== 'object' || Array.isArray(was)) throw new Reject('field', 'photos_was ผิดรูป');
  Object.keys(was).forEach(function (f) {
    if (fields.indexOf(f) < 0 || !Array.isArray(was[f])) throw new Reject('field', 'photos_was ผิดรูป');
    if (JSON.stringify(row[f] || []) !== JSON.stringify(was[f])) throw new Reject('state', 'รูปถูกแก้จากเครื่องอื่นแล้ว — ดึงข้อมูลล่าสุดแล้วลองใหม่');
  });
}
export function photosWasNeed(b, fields) { fields.forEach(function (f) { if (f in b && !(b.photos_was && typeof b.photos_was === 'object' && Array.isArray(b.photos_was[f]))) throw new Reject('field', 'แก้รูปต้องส่งรูปเดิมที่เห็น (photos_was.' + f + ')'); }); }
export function photosKeep(v, dirs, prev, name) {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length > 12) throw new Reject('field', 'รูป ' + name + ' ผิด');
  const keep = Array.isArray(prev) ? prev : [];
  v.forEach(function (p) { if (typeof p !== 'string' || !PHOTO_RE.test(p) || (keep.indexOf(p) < 0 && dirs.indexOf(p.slice(0, 36)) < 0)) throw new Reject('field', 'รูปต้องอยู่ในโฟลเดอร์ของคนทำงาน'); });
  return v.slice();
}
export function reqId(v, name) { if (typeof v !== 'string' || !ID_RE.test(v)) throw new Reject('field', 'ไม่มี ' + name); return v; }
// ปลายทาง = หมวด ไม่ใช่ที่อยู่ (ระบบเดิม CHECK jobs_dest_check + ปุ่ม DESTS ในแอปเดิม) · ใช้คิดว่าใครออกค่าแรง (costOwner: ไม่มีพิกัดปลายทาง + 'โรงงาน' = รุ่งชัย)
// งานรับสินค้าไม่ได้เลือก = 'โรงงาน' (แอปเดิมตั้งให้ตอนเปิดหน้าปิดงาน) · ค่าอื่น = ปฏิเสธ (ลงกลับระบบเดิมไม่ได้ + คิดเงินผิด) — 2 ธ.ค. 69
export const DESTS = ['โรงงาน', 'ส่งลูกค้า'];
export function destVal(v) { const s = str(v, 20, 'ปลายทาง'); if (s === undefined) return undefined; if (s === null || s === '') return null; if (DESTS.indexOf(s) < 0) throw new Reject('field', 'ปลายทางต้องเป็น โรงงาน หรือ ส่งลูกค้า'); return s; }
export function destDefault(type, d) { return type === 'รับสินค้า' && (d === null || d === undefined) ? 'โรงงาน' : (d === undefined ? null : d); }
export function reason(v) { const r = str(v, 200, 'เหตุผล'); if (!r) throw new Reject('field', 'ต้องใส่เหตุผล'); return r; }

// ---------- ค่าตั้งและรถ ----------
export const CFG_PATHS = ['rc_config/trucks', 'rc_config/settings'];
function cfgOf(docs) {
  const t = docs['rc_config/trucks'], s = docs['rc_config/settings'];
  if (!t || !Array.isArray(t.items) || !s || !s.values || typeof s.values !== 'object') throw new Error('ไม่มีค่าตั้งรถ/ค่าตั้งระบบ');
  return { trucks: t.items, settings: s.values };
}
export function checkTruck(cfg, truckId, jobType) {
  if (truckId === null || truckId === undefined) { if (jobType !== 'ทั่วไป') throw new Reject('field', 'ต้องเลือกรถ'); return null; }
  const t = cfg.trucks.find(function (x) { return x.id === truckId; });
  if (!t || t.active !== true) throw new Reject('field', 'ไม่พบรถคันนี้หรือปิดใช้แล้ว');
  return truckId;
}

// ---------- งานในหน่วยความจำ ----------
// total_u และ open เป็นค่าคำนวณ แต่ต้องนับเป็น "เปลี่ยน" ด้วย (ซ่อมค่าเก่าที่ผิด/ไม่มี ให้ถูกเขียนจริง)
const JOB_SKIP_LOG = ['updated_at', 'road_km_t', 'road_src', 'road_sig', 'road_at'];   // ระยะถนนคิดโดย cron (B5d) ไม่ลงประวัติ
const ROAD_F = { road_km_t: null, road_src: null, road_sig: null, road_at: null };
// ระยะเส้นตรงอัตโนมัติ (B5d): ตั้งเอง (km_manual · เจ้าของ/แอดมิน) = ไม่แตะ · คิดได้ = ใช้ค่าที่คิด (km_auto) · คิดไม่ได้และค่าเดิมมาจากการคิด = ล้างเป็น 0
function applyAutoKm(j, pts) { if (j.km_manual) return; const kt = straightKmT(pts); if (kt !== null) { j.km_t = kt; j.km_auto = true; } else if (j.km_auto) { j.km_t = 0; j.km_auto = false; } }
const sameXY = function (a, b) { return a.start_lat === b.start_lat && a.start_lng === b.start_lng && a.end_lat === b.end_lat && a.end_lng === b.end_lng; };
// ทุกครั้งที่เขียนงาน: คิดยอดรวม + ธง open (= งานเปิดที่ยังไม่ยกเลิก ใช้คิวรีหางานเปิดโดยไม่ติดใบที่ยกเลิกสะสม)
function withTotal(j) { const o = Object.assign({}, j); o.total_u = totalU(o); o.open = o.status === 'active' && !isVoid(o); o.ym = String(o.job_date).slice(0, 7); return o; }   // ym ตาม job_date เสมอ (ยอดเงินเดือนคิวรีด้วย ym)

// ctx = { env, tx, actor, now (ISO), nowMs, docs, cfg, opHash } · คืน { writes, result }
// เครื่องมือรวม: อ่านวัน → แก้ → คิดราคาทั้งวัน → เขียนงาน/วัน/เดือน/log
// อ่าน "เอกสารล็อก" rc_days/{emp}_{date} ในธุรกรรมก่อน (สองคำขอแตะวันเดียวกัน = ชนกันที่เอกสารนี้ → Firestore บังคับทำทีละอัน)
//   แล้วจึงคิวรีงานของวันนั้น (คิวรีอย่างเดียวไม่กันงานใหม่ที่อีกคำขอกำลังสร้าง)
async function loadDays(ctx, keys) {   // keys = ['emp|date', ...] → { key: [jobs] }
  const out = {};
  ctx.orig = ctx.orig || {};
  const dd = await tGet(ctx.env, ctx.tx, keys.map(function (k) { const [emp, date] = k.split('|'); return 'rc_days/' + emp + '_' + date; }));
  ctx.dayDocs = ctx.dayDocs || {};
  keys.forEach(function (k) { const [emp, date] = k.split('|'); ctx.dayDocs[k] = dd['rc_days/' + emp + '_' + date]; });
  for (const k of keys) {
    if (out[k]) continue;
    const [emp, date] = k.split('|');
    out[k] = (await tQuery(ctx.env, ctx.tx, 'rc_jobs', { emp_id: emp, job_date: date }, DAY_LIMIT)).map(function (d) {
      const j = Object.assign({}, d); j.id = d._id;
      const o = Object.assign({}, d); o.id = d._id; Object.defineProperty(o, '_updateTime', { value: d._updateTime, enumerable: false });
      ctx.orig[j.id] = o;
      return j;
    });
    // วันที่มีงานอยู่แล้วแต่ไม่มีค่าตั้งที่ตรึงไว้ (ข้อมูลย้ายมาไม่ครบ) = ห้ามคิดใหม่ด้วยค่าตั้งปัจจุบัน
    const dd = ctx.dayDocs[k];
    if (out[k].length && !(dd && dd.rates_st)) { ctx.noRates = ctx.noRates || {}; ctx.noRates[k] = true; }
  }
  return out;
}
async function settle(ctx, before, dayKeys, days, extraWrites, logs) {
  // before = { jobId: เอกสารก่อนแก้ (null = ใหม่) } · days = { key: [jobs หลังแก้ในหน่วยความจำ] }
  const writes = [], changedJobs = {};
  const monthKeys = {};
  // อ่านสรุปเดือนที่เกี่ยวข้องก่อนเขียน (ธุรกรรม: อ่านทั้งหมดก่อน)
  dayKeys.forEach(function (k) { const [emp, date] = k.split('|'); monthKeys[emp + '_' + date.slice(0, 7)] = true; });
  const mdocs = await tGet(ctx.env, ctx.tx, Object.keys(monthKeys).map(function (m) { return 'rc_month/' + m; }));
  const daySums = {}, flatEv = [];
  dayKeys.forEach(function (k) {
    const [emp, date] = k.split('|');
    const jobs = days[k];
    // จุดเปลี่ยน = ระยะถนนเดิมใช้ไม่ได้แล้ว → ล้างก่อนคิดราคา (กติกาเหมาตามระยะไม่ใช้ระยะเก่า)
    jobs.forEach(function (j) { const p = before[j.id] !== undefined ? before[j.id] : findOrig(ctx, j.id); if (p && !p._isNew && (!sameXY(p, j) || (ctx.roadDirty && ctx.roadDirty[j.id]))) Object.assign(j, ROAD_F); });
    const rates = dayRates(ctx, k), trucksDay = trucksAsOf(ctx, rates);
    const patch = repriceDay(jobs, trucksDay, ratesAsSettings(rates), ctx.now);
    const after = jobs.map(function (j) { return patch[j.id] ? Object.assign({}, j, patch[j.id]) : j; });
    after.forEach(function (j) { if (patch[j.id] || before[j.id] !== undefined) changedJobs[j.id] = j; });
    // แจ้ง Telegram เมื่อราคาเจ้าของถูกติดป้ายเหมา / คืนราคาเดิม (กติกาเหมาตามระยะ · คุณหลิงสั่ง 4 ธ.ค. 69)
    jobs.forEach(function (j1, i) {
      if (!patch[j1.id]) return;
      const j2 = after[i], s1 = (j1.rate_snap && j1.rate_snap.source) || null, s2 = (j2.rate_snap && j2.rate_snap.source) || null;
      if (OWNER_SOURCES.indexOf(s1) >= 0 && s2 === 'เหมา50') flatEv.push({ f: flatRelabel, j0: j1, j: j2 });
      else if (s1 === 'เหมา50' && j1.rate_snap.prev && OWNER_SOURCES.indexOf(s2) >= 0) flatEv.push({ f: flatRestore, j0: j1, j: j2 });
    });
    days[k] = after;
    const sum = daySummary(emp, date, after, trucksDay);
    sum.rates_st = rates;   // ค่าตั้งราคาอัตโนมัติ "ของวันนั้น" (ตรึงไว้ ใช้ทุกครั้งที่คิดวันนี้ใหม่)
    daySums[k] = sum;
    writes.push(wSet('rc_days/' + emp + '_' + date, sum));
  });
  if (flatEv.length) {   // อ่านชื่อคนขับก่อนเขียน (ธุรกรรม: อ่านก่อนคืน writes)
    const ep = Array.from(new Set(flatEv.map(function (e) { return 'rc_employees/' + e.j.emp_id; })));
    const ed = await tGet(ctx.env, ctx.tx, ep);
    flatEv.forEach(function (e) { writes.push(e.f(ctx, e.j0, e.j, ed['rc_employees/' + e.j.emp_id] || null)); });
  }
  Object.keys(changedJobs).forEach(function (id) {
    const j = withTotal(changedJobs[id]); j.updated_at = ctx.now;
    const prev = before[id] !== undefined ? before[id] : findOrig(ctx, id);
    if (prev && !prev._isNew && (!sameXY(prev, j) || (ctx.roadDirty && ctx.roadDirty[id]))) Object.assign(j, ROAD_F);
    if (j.status === 'done' && !isVoid(j)) writes.push(wSet('rc_road_q/' + id, { job_id: id, status: 'wait', tries: 0, next_ms: ctx.nowMs, at: ctx.now, lease: null, lease_until: null }));
    if (prev && !prev._isNew) {
      const ch = diff(prev, j, JOB_SKIP_LOG.concat(['id']));
      if (!Object.keys(ch).length) return;
      writes.push(wSet('rc_jobs/' + id, strip(j), { updateTime: prev._updateTime }));
      logs.push({ tbl: 'jobs', action: logs.actionFor && logs.actionFor[id] || 'edit', row: id, changed: ch, snap: null });
    } else {
      writes.push(wSet('rc_jobs/' + id, strip(j), { mustNotExist: true }));
      logs.push({ tbl: 'jobs', action: 'add', row: id, changed: null, snap: strip(j) });
    }
  });
  Object.keys(monthKeys).forEach(function (mk) {
    const [emp, ym] = [mk.slice(0, mk.lastIndexOf('_')), mk.slice(mk.lastIndexOf('_') + 1)];
    const ds = dayKeys.filter(function (k) { return k.startsWith(emp + '|' + ym); }).map(function (k) { return daySums[k]; });
    writes.push(wSet('rc_month/' + mk, monthMerge(emp, ym, mdocs['rc_month/' + mk], ds)));
  });
  logs.forEach(function (l, i) { writes.push(wLog(ctx.opHash.slice(0, 24) + '_' + i, l.tbl, l.action, l.row, ctx.actor.emp, l.changed, l.snap, ctx.now)); });
  return writes.concat(extraWrites || []);
}
// ค่าตั้งราคาอัตโนมัติของวัน: ตรึงไว้ใน rc_days ตอนวันนั้นถูกคิดครั้งแรก (ของเดิม: ราคาคิดตอนบันทึกแล้วไม่เปลี่ยนตามค่าตั้งที่แก้ทีหลัง)
//   → แก้ค่าตั้ง general_day_rate / general_trip_rate วันนี้ ไม่ทำให้ราคาอัตโนมัติของวันก่อน ๆ เปลี่ยนเมื่อมีคำสั่งแตะวันนั้น
//   ตรึง: ค่าแรงวันทั่วไป · ค่าเหมาเที่ยว · รายชื่อรถบริษัท ณ ตอนนั้น (ธงรถบริษัทแก้ทีหลังไม่ทำให้ราคาวันเก่าเปลี่ยน)
//   ค่าจุดแวะ (stop_rate) ตรึงต่อจุดแวะตอนเพิ่มอยู่แล้ว (pay_st ของแต่ละจุด)
//   มีเอกสารวันแต่ค่าตรึงผิดรูป/ไม่ครบ หรือมีงานแต่ไม่มีค่าตรึง = ปฏิเสธ (ไม่ถอยไปใช้ค่าตั้งปัจจุบันเด็ดขาด)
export function validRates(r) {
  return !!r && typeof r === 'object' && Number.isSafeInteger(r.general_day_rate) && r.general_day_rate >= 0 && Number.isSafeInteger(r.general_trip_rate) && r.general_trip_rate >= 0
    && Array.isArray(r.co) && r.co.every(function (x) { return typeof x === 'string'; })
    && (r.flat_km === undefined || (Number.isSafeInteger(r.flat_km) && r.flat_km >= 0 && r.flat_km <= 1000));   // ไม่มี flat_km = วันก่อนเปิดกติกาเหมาตามระยะ (กติกาเดิม)
}
export function dayRates(ctx, k) {
  if (ctx.noRates && ctx.noRates[k]) throw new Reject('state', 'วันนี้ยังไม่ได้ตรึงค่าตั้งราคา (ข้อมูลย้ายมา) ติดต่อเจ้าของ');
  const d = ctx.dayDocs && ctx.dayDocs[k];
  if (d) {
    if (!validRates(d.rates_st)) throw new Reject('state', 'ค่าตั้งราคาที่ตรึงของวันนี้ผิดรูป ติดต่อเจ้าของ');
    const r = { general_day_rate: d.rates_st.general_day_rate, general_trip_rate: d.rates_st.general_trip_rate, co: d.rates_st.co.slice() };
    if (d.rates_st.flat_km !== undefined) r.flat_km = d.rates_st.flat_km;
    return r;
  }
  const r = { general_day_rate: settingSt(ctx.cfg.settings, 'general_day_rate'), general_trip_rate: settingSt(ctx.cfg.settings, 'general_trip_rate'),
    co: ctx.cfg.trucks.filter(function (t) { return t.company === true; }).map(function (t) { return t.id; }) };
  const fk = flatKmOf(ctx.cfg.settings); if (fk) r.flat_km = fk;   // ตรึงเพดานเหมาตามระยะเฉพาะวันที่เปิดกติกาแล้ว (ไม่เปิด = เอกสารวันรูปเดิม)
  return r;
}
export function ratesAsSettings(r) { return { general_day_rate: stDec(r.general_day_rate), general_trip_rate: stDec(r.general_trip_rate), flat_km: r.flat_km || 0 }; }
// รถตามค่าตรึงของวัน (ธง company จากรายชื่อที่ตรึง ไม่ใช่ค่าปัจจุบัน)
export function trucksAsOf(ctx, rates) {
  const out = ctx.cfg.trucks.map(function (t) { return { id: t.id, active: t.active, company: rates.co.indexOf(t.id) >= 0 }; });
  rates.co.forEach(function (id) { if (!out.some(function (t) { return t.id === id; })) out.push({ id: id, active: false, company: true }); });   // รถที่ถูกลบจากค่าตั้งแล้ว ยังนับเป็นรถบริษัทของวันนั้น
  return out;
}
export function strip(j) { const o = {}; Object.keys(j).forEach(function (k) { if (k !== 'id' && k[0] !== '_') o[k] = j[k]; }); return o; }
function findOrig(ctx, id) { return (ctx.orig && ctx.orig[id]) || null; }
function dayKey(j) { return j.emp_id + '|' + j.job_date; }
function replaceIn(list, j) { const i = list.findIndex(function (x) { return x.id === j.id; }); if (i >= 0) list[i] = j; else list.push(j); }
function removeFrom(list, id) { const i = list.findIndex(function (x) { return x.id === id; }); if (i >= 0) list.splice(i, 1); }

// คำนวณ stops_pay ของงานจากจุดแวะทั้งหมดของงานนั้น (สัญญา rc-money ข้อ 1)
async function stopsOf(ctx, jobId) { return (await tQuery(ctx.env, ctx.tx, 'rc_job_stops', { job_id: jobId }, STOP_LIMIT)).map(function (d) { const s = Object.assign({}, d); s.id = d._id; return s; }); }
function stopsPayStOf(jobDate, stops) { return stopsPaySt(jobDate, stops.map(function (s) { return { pay: stDec(s.pay_st), void: s.void || null }; })); }

// อ่านงาน + ตรวจสิทธิ์เจ้าของรายการ
function jobOrReject(doc, id) { if (!doc) throw new Reject('not_found', 'ไม่พบงาน'); const j = Object.assign({}, doc); j.id = id; Object.defineProperty(j, '_updateTime', { value: doc._updateTime, enumerable: false }); return j; }
function canTouchJob(actor, j) {   // jobs_update_own: คนขับแก้งานตัวเองที่ยังไม่มีราคา · staff ทุกใบ
  if (isStaff(actor)) return;
  if (j.emp_id !== actor.emp) throw new Reject('forbidden', 'งานนี้ไม่ใช่ของคุณ');
  if (isVoid(j)) throw new Reject('forbidden', 'งานนี้ถูกยกเลิกแล้ว');
  if (j.priced === true) throw new Reject('forbidden', 'งานมีราคาแล้ว แก้ไม่ได้ ติดต่อเจ้าของ');
}
function canTouchStops(actor, j, today) {   // stops_*: คนขับ = งานตัวเอง และ (ยังไม่มีราคา หรือเป็นงานวันนี้)
  if (isStaff(actor)) return;
  if (j.emp_id !== actor.emp) throw new Reject('forbidden', 'งานนี้ไม่ใช่ของคุณ');
  if (isVoid(j)) throw new Reject('forbidden', 'งานนี้ถูกยกเลิกแล้ว');
  if (!(j.priced !== true || j.job_date === today)) throw new Reject('forbidden', 'งานมีราคาแล้ว แก้จุดแวะไม่ได้');
}

// งานเปิดค้าง (jobs_guard_dup): ตรวจจาก "งานจริง" (คิวรี status=active) ไม่เชื่อ pointer อย่างเดียว · อ่าน rc_active เป็นเอกสารล็อกของคนนั้น
//   ทุกคำสั่งที่เปลี่ยน "งานเปิด" ของคน (เปิด/ปิด/ยกเลิก/คืน) เรียก activeLock แล้วเขียน rc_active ใหม่ "ทุกครั้ง" (ล็อกเดียวกัน → ทำทีละอัน)
async function activeLock(ctx, emp, exceptId) {
  await tGet(ctx.env, ctx.tx, ['rc_active/' + emp]);
  return (await tQuery(ctx.env, ctx.tx, 'rc_jobs', { emp_id: emp, open: true }, 20)).filter(function (d) { return !d.void && d.status === 'active' && d._id !== exceptId; }).map(function (d) { return d._id; });
}
async function assertNoActive(ctx, emp, exceptId) {
  const act = await activeLock(ctx, emp, exceptId);
  if (act.length) throw new Reject('dup_active', 'มีงานที่ยังไม่ปิดอยู่แล้ว 1 ใบ ปิดใบเดิมก่อน', { job_id: act[0] });
}
function wActive(ctx, emp, jobId) { return wSet('rc_active/' + emp, { job_id: jobId || null, at: ctx.now }); }

// คำนวณใหม่ทั้งวัน (ซ่อม total_u / open / ราคาอัตโนมัติด้วยค่าตั้งที่ตรึงไว้ / rc_days / rc_month) — ใช้โดย recalc (rc-admin)
export async function recalcDays(ctx, emp, dates) {
  const all = dates.map(function (d) { return emp + '|' + d; });
  const days0 = await loadDays(ctx, all);
  // วันที่ไม่มีงานและไม่เคยมีเอกสารวัน = ข้าม (ไม่สร้างค่าตรึงล่วงหน้าจากค่าตั้งปัจจุบัน)
  const keys = all.filter(function (k) { return days0[k].length > 0 || ctx.dayDocs[k]; });
  const days = {}; keys.forEach(function (k) { days[k] = days0[k]; });
  if (!keys.length) return { writes: [], result: { emp_id: emp, days: 0, jobs_fixed: 0 } };
  const before = {};
  keys.forEach(function (k) { days[k].forEach(function (j) { before[j.id] = ctx.orig[j.id]; }); });
  const writes = await settle(ctx, before, keys, days, [], []);
  const jobWrites = writes.filter(function (w) { return w.update && /\/rc_jobs\//.test(w.update.name); }).length;
  return { writes: writes, result: { emp_id: emp, days: keys.length, jobs_fixed: jobWrites } };
}

// ระยะถนนมาถึง (cron rc-road) → บันทึกระยะ + คิดราคาวันนั้นใหม่ในธุรกรรมเดียว (กติกาเหมาตามระยะใช้ระยะถนน · 4 ธ.ค. 69)
//   วันที่ไม่ได้เปิดกติกา (ค่าตรึงไม่มี flat_km) = บันทึกระยะอย่างเดียวแบบเดิม · คืน writes ที่รวมการบันทึกระยะแล้ว
export async function roadSettle(ctx, j0, road) {
  const k = dayKey(j0);
  const days = await loadDays(ctx, [k]);
  const patchOnly = [wPatch('rc_jobs/' + j0.id, road, { updateTime: j0._updateTime })];
  if (ctx.noRates && ctx.noRates[k]) return patchOnly;
  const rk = dayRates(ctx, k);
  if (!rk.flat_km) return patchOnly;
  const cur = days[k].find(function (x) { return x.id === j0.id; });
  if (!cur) return patchOnly;
  Object.assign(cur, road);
  const before = {}; before[j0.id] = ctx.orig[j0.id];   // ใบอื่นเขียนเฉพาะที่ราคาเปลี่ยน (settle หา orig เอง)
  const logs = []; logs.actionFor = {}; logs.actionFor[j0.id] = 'road';
  // ระยะถนนมาถึงไม่ได้เปลี่ยนจุดของงานใด → ไม่ตั้งคิวระยะใหม่ให้ใบไหน (กันคิววน/ปลุกคิวที่ dead · Codex flat45 r1 ข้อร้ายแรง 1)
  const writes = (await settle(ctx, before, [k], days, [], logs)).filter(function (w) { return !(w.update && /\/rc_road_q\//.test(w.update.name)); });
  const name = '/rc_jobs/' + j0.id;
  const hasJob = writes.some(function (w) { return w.update && w.update.name.endsWith(name) && !w.updateMask; });
  return hasJob ? writes : writes.concat(patchOnly);
}

// ================= คำสั่ง =================
// แต่ละคำสั่ง: allow = ช่องที่รับ · paths(body, t) = เอกสารที่ต้องอ่านเพิ่ม · run(ctx, body) → { writes, result }
import { bindPhotos, assertDistinct } from './rc-photos.js';
export const COMMANDS = {};
// รอคิวโรงโม่ (แบบแอปเดิม v42 · เจ้าของเคาะ 9 ธ.ค. 69): คนขับกด "รับสินค้า" ตอนถึงโรงโม่ → เปิดงานพร้อมเวลาถึง/เริ่มนับ
// เก็บเฉพาะตอนเปิดงานรับสินค้า (เหมือนเดิม: ช่อง wait_* รับเฉพาะตอนสร้าง) · ค่ารอเป็นเงินที่เจ้าของใส่เอง (wait_pay_st ใน job-price)
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
function isoMs(v, name) { if (typeof v !== 'string' || !ISO_RE.test(v) || !Number.isFinite(Date.parse(v))) throw new Reject('field', 'เวลา' + name + 'ไม่ถูกต้อง'); return Date.parse(v); }
export function waitIn(ctx, b) {
  const none = { wait_at: null, wait_from: null, wait_lat: null, wait_lng: null, wait_place: null, wait_flag: null };
  const keys = ['wait_from', 'wait_lat', 'wait_lng', 'wait_place', 'wait_flag'];
  if (b.wait_at === undefined || b.wait_at === null) { if (keys.some(function (k) { return b[k] !== undefined && b[k] !== null; })) throw new Reject('field', 'ข้อมูลรอคิวไม่ครบ'); return none; }
  if (b.job_type !== 'รับสินค้า') throw new Reject('field', 'รอคิวโรงโม่ใช้กับงานรับสินค้าเท่านั้น');
  let at = isoMs(b.wait_at, 'ถึงโรงโม่');
  if (at > ctx.nowMs + 120000) throw new Reject('field', 'เวลาถึงโรงโม่ต้องไม่อยู่ในอนาคต');
  // เน็ตหลุดนานจนคิวส่งช้าเกิน 24 ชม. = ไม่เก็บเวลารอ แต่ยังรับงาน (งานจริงต้องไม่หาย · Codex r1)
  if (at < ctx.nowMs - 24 * 3600e3) return none;
  if (at > ctx.nowMs) at = ctx.nowMs;   // นาฬิกามือถือเร็วไม่เกิน 2 นาที = ใช้เวลาตัวกลาง
  let from = b.wait_from === undefined || b.wait_from === null ? at : isoMs(b.wait_from, 'เริ่มนับรอคิว');
  if (from < at) throw new Reject('field', 'เวลาเริ่มนับรอคิวไม่ถูกต้อง');
  if (from > ctx.nowMs) from = Math.max(at, ctx.nowMs);   // เริ่มงานก่อนโรงโม่เปิด = ยังไม่มีเวลารอ
  let place = null;
  if (b.wait_place !== undefined && b.wait_place !== null) {
    if (typeof b.wait_place !== 'string' || b.wait_place.length > 64) throw new Reject('field', 'โรงโม่ไม่ถูกต้อง');
    const pl = ctx.docs['rc_config/places'], list = (pl && Array.isArray(pl.items)) ? pl.items : [];
    if (!list.some(function (p) { return p && p.id === b.wait_place; })) throw new Reject('field', 'ไม่พบโรงโม่นี้ในรายการสถานที่');
    place = b.wait_place;
  }
  const flag = b.wait_flag === undefined || b.wait_flag === null ? '' : b.wait_flag;
  if (typeof flag !== 'string' || flag.length > 80 || (flag && !/^[a-z]{1,20}(,[a-z]{1,20}){0,7}$/.test(flag))) throw new Reject('field', 'ธงรอคิวไม่ถูกต้อง');
  return { wait_at: new Date(at).toISOString(), wait_from: new Date(from).toISOString(),
    wait_lat: coord(b.wait_lat, -90, 90, 'lat') ?? null, wait_lng: coord(b.wait_lng, -180, 180, 'lng') ?? null, wait_place: place, wait_flag: flag || null };
}

// เด้งมือถือเจ้าของ + แอดมินเมื่อลงงานใหม่ (คุณหลิงขอ 10 ธ.ค. 69) · บนจอล็อก: ชื่อคนขับ · ประเภทงาน (จากรายการ) · ทะเบียน · ไม่มีเงิน ไม่มีข้อความที่พิมพ์เอง
// อยู่ในธุรกรรมเดียวกับงาน (ส่งซ้ำ/งานไม่ผ่าน = ไม่เด้ง) · ส่งจริงหลัง commit (after: push_kick) · ล้ม = cron ส่งแทน
// คนขับแจ้ง "นอนรอที่หน้างาน" → เด้งมือถือเจ้าของให้มากดยืนยัน (26 ธ.ค. 69) · ไม่มีเงิน/พิกัดบนจอล็อก · tag slp_<งาน> = กดแล้วเปิดไปที่งานนั้น
function pushSleep(ctx, job, e) {
  const h = job.id.replace(/-/g, ''), t = ctx.cfg.trucks.find(function (x) { return x && x.id === job.truck_id; });
  const body = [oneLine(e ? (e.nickname || e.name) : '–', 40), 'นอนรอที่หน้างาน'].concat(t ? [oneLine(t.plate, 20)] : [], ['กดเพื่อยืนยัน']).join(' · ');
  const id = 'slp_' + h + '_' + ctx.nowMs.toString(36);
  return { id: id, w: pushEnq(id, { kind: 'sleep', aud: 'owner', title: '🌙 คนขับแจ้งว่า นอนรอที่หน้างาน', body: body, tag: 'slp_' + h }, ctx.now) };
}
function pushNewJob(ctx, job, today) {
  const id = 'new_' + job.id.replace(/-/g, ''), e = ctx.docs['rc_employees/' + job.emp_id], t = ctx.cfg.trucks.find(function (x) { return x && x.id === job.truck_id; });
  const d = job.job_date.split('-');
  const body = [oneLine(e ? (e.nickname || e.name) : '–', 40), job.job_type === 'ทั่วไป' ? 'งานทั่วไป' : job.job_type].concat(t ? [oneLine(t.plate, 20)] : [], job.job_date !== today ? ['ลงย้อนหลังวันที่ ' + Number(d[2]) + '/' + Number(d[1])] : []).join(' · ');
  return { id: id, w: pushEnq(id, { kind: 'new_job', aud: 'staff', title: '🚚 ลงงานใหม่', body: body, tag: id }, ctx.now) };
}

// ---------- หมายเลขงาน (คุณหลิงสั่ง 19 ธ.ค. 69) ----------
// แบบ 6912-087 = ปี พ.ศ. 2 หลัก + เดือน (ตามวันที่งานตอนออกเลข) + ลำดับในเดือน · ออกแล้วไม่เปลี่ยน ไม่ใช้ซ้ำ (แก้วันที่/ลบงาน เลขเดิมอยู่กับใบเดิม)
// ตัวนับ rc_jobno/<ปี-เดือน> { n } อ่าน+เขียน+เขียนช่อง no ในธุรกรรมเดียวกัน (สองใบพร้อมกัน = ชนที่ตัวนับ แล้วลองใหม่ → เลขไม่ซ้ำ)
export function jobNoText(ym, n) { return String((Number(ym.slice(0, 4)) + 543) % 100).padStart(2, '0') + ym.slice(5, 7) + '-' + String(n).padStart(3, '0'); }
const noPath = function (ym) { return 'rc_jobno/' + ym; };
const noOf = function (d) { if (!d) return null; if (!Number.isSafeInteger(d.n) || d.n < 0) throw new Error('ตัวนับหมายเลขงานเสีย'); return d.n; };
// งานใหม่: ออกเลข "หลังบันทึกงานเสร็จ" ในธุรกรรมแยก (เรียกจาก [cmd].js) — ไม่ให้คนลงงานพร้อมกันต้องรอ/ตีกลับเพราะแย่งตัวนับ
//   ล้ม/ชนกัน = งานยังครบทุกอย่าง แค่ยังไม่มีเลข → job-no-fill ตามเก็บ · เดือนที่งานเก่ายังไม่เคยมีเลข = ไม่ออก รอไล่ตามลำดับทีเดียว
export async function jobNoAfter(env, jobId) {
  return withTx5(env, async function (tx) {
    const jp = 'rc_jobs/' + jobId, j = (await tGet(env, tx, [jp]))[jp];
    if (!j || j.no || typeof j.ym !== 'string') return { writes: [], result: null };
    const p = noPath(j.ym); let n = noOf((await tGet(env, tx, [p]))[p]);
    if (n === null) { const q = await tQuery(env, tx, 'rc_jobs', { ym: j.ym }, 1, { upTo: true }); if (q.more || q.length !== 1) return { writes: [], result: null }; n = 0; }
    const no = jobNoText(j.ym, n + 1);
    return { writes: [wPatch(jp, { no: no }, { updateTime: j._updateTime }), wSet(p, { n: n + 1, at: new Date().toISOString() })], result: no };
  });
}
// ไล่ใส่เลขให้งานเก่าของเดือนหนึ่ง (หน้าเจ้าของ/แอดมินเรียกเองเมื่อเห็นงานที่ยังไม่มีเลข) · เติมเฉพาะช่อง no ไม่แตะราคา/ข้อมูลอื่น · ทำซ้ำได้ ใบที่มีเลขแล้วไม่เปลี่ยน
const NO_READ = 500, NO_WRITE = 400;
COMMANDS['job-no-fill'] = {
  noCfg: true,
  allow: ['opId', 'ym'],
  paths: function (b) { if (typeof b.ym !== 'string' || !/^20\d\d-(0[1-9]|1[0-2])$/.test(b.ym)) throw new Reject('field', 'เดือนไม่ถูกต้อง'); return [noPath(b.ym)]; },
  run: async function (ctx, b) {
    if (!isStaff(ctx.actor)) throw new Reject('forbidden', 'เฉพาะเจ้าของ/แอดมิน');
    const p = noPath(b.ym); let n = noOf(ctx.docs[p]) || 0;
    const L = (await tQuery(ctx.env, ctx.tx, 'rc_jobs', { ym: b.ym }, NO_READ)).filter(function (j) { return !j.no; });
    const key = function (j) { return j.job_date + '|' + (j.created_at || '') + '|' + j._id; };
    L.sort(function (x, y) { const a = key(x), c = key(y); return a < c ? -1 : a > c ? 1 : 0; });
    const now = L.slice(0, NO_WRITE);
    const writes = now.map(function (j) { n++; return wPatch('rc_jobs/' + j._id, { no: jobNoText(b.ym, n) }, { updateTime: j._updateTime }); });
    if (writes.length) writes.push(wSet(p, { n: n, at: ctx.now }));
    return { writes: writes, result: { filled: now.length, more: L.length > now.length } };
  }
};

COMMANDS['job-open'] = {
  after: 'push_kick',
  allow: ['opId', 'job_type', 'truck_id', 'material', 'dest', 'label', 'note', 'bill_no', 'start_lat', 'start_lng', 'photos_start', 'job_date', 'status', 'nights',
    'wait_at', 'wait_from', 'wait_lat', 'wait_lng', 'wait_place', 'wait_flag'],
  paths: function (b, t) { return CFG_PATHS.concat(['rc_active/' + t.emp]).concat(b && b.wait_at !== undefined ? ['rc_config/places'] : []); },
  run: async function (ctx, b) {
    const a = ctx.actor, today = bkkDate(ctx.nowMs);
    if (JOB_TYPES.indexOf(b.job_type) < 0) throw new Reject('field', 'ประเภทงานไม่ถูกต้อง');
    const date = b.job_date === undefined ? today : b.job_date;
    if (!validDate(date) || date > today) throw new Reject('field', 'วันที่งานไม่ถูกต้อง');
    if (!isStaff(a) && date < addDays(today, -3)) throw new Reject('field', 'ลงงานย้อนหลังได้ไม่เกิน 3 วัน');
    if (isStaff(a) && date < addDays(today, -400)) throw new Reject('field', 'วันที่เก่าเกินไป');
    const status = b.status === undefined ? (b.job_type === 'ทั่วไป' ? 'done' : 'active') : b.status;
    if (status !== 'active' && status !== 'done') throw new Reject('field', 'สถานะไม่ถูกต้อง');
    // คนขับ: งานส่ง/รับ/อื่น ต้องเปิดแล้วปิด (ห้ามสร้างเป็นปิดแล้วทันที) · งานทั่วไปปิดทันทีตามแบบเดิม · staff ลงย้อนหลังแบบปิดแล้วได้
    if (!isStaff(a) && status === 'done' && b.job_type !== 'ทั่วไป') throw new Reject('field', 'คนขับต้องเปิดงานก่อนแล้วจึงปิด');
    if (b.job_type === 'ทั่วไป' && status !== 'done') throw new Reject('field', 'งานทั่วไปบันทึกเป็นปิดแล้วเท่านั้น');
    const truck = checkTruck(ctx.cfg, b.truck_id === undefined ? null : b.truck_id, b.job_type);
    if (status === 'active') await assertNoActive(ctx, a.emp, null);
    const wt = waitIn(ctx, b);
    const id = crypto.randomUUID();
    const k0 = a.emp + '|' + date;
    const days = await loadDays(ctx, [k0]);
    const r0 = dayRates(ctx, k0);
    const base = autoPrice({ op: 'open', job: { id: id, job_type: b.job_type, truck_id: truck, status: status }, dayJobs: [], trucks: trucksAsOf(ctx, r0), settings: ratesAsSettings(r0) });
    const job = {
      id: id, emp_id: a.emp, job_date: date, ym: date.slice(0, 7), job_type: b.job_type, truck_id: truck,
      material: str(b.material, 100, 'สินค้า') ?? null, dest: status === 'done' ? destDefault(b.job_type, destVal(b.dest)) : (destVal(b.dest) ?? null), label: str(b.label, 200, 'ชื่องาน') ?? '',
      note: str(b.note, 1000, 'หมายเหตุ') ?? '', bill_no: str(b.bill_no, 60, 'เลขบิล') ?? null,
      start_lat: coord(b.start_lat, -90, 90, 'lat') ?? null, start_lng: coord(b.start_lng, -180, 180, 'lng') ?? null, end_lat: null, end_lng: null,
      photos_start: photos(b.photos_start, a.emp, 'เริ่มงาน') || [], photos_end: [],
      ...wt,
      status: status, km_t: 0, nights: (isStaff(a) ? nonNegInt(b.nights, 60, 'คืน') : 0) ?? 0, night_rate_st: null, qty_milli: null, stops_pay_st: 0, wait_pay_st: 0,
      price_st: base.price_st, pay_mode: base.pay_mode, days: base.days, priced: false, priced_at: null, priced_by: null, flat_trip: false,
      rate_snap: null, void: null, cost_owner: null, created_at: ctx.now, created_by: a.emp,
      end_at: status === 'done' ? ctx.now : null, closed_at: status === 'done' ? ctx.now : null,
      hold_at: null, hold_by: null, hold_lat: null, hold_lng: null, ...SLEEP0
    };
    const k = dayKey(job);
    if (days[k].length >= DAY_MAX) throw new Reject('limit', 'วันนี้มีงานครบ ' + DAY_MAX + ' ใบแล้ว (นับรวมที่ยกเลิก) ติดต่อเจ้าของ');
    days[k].push(job);
    const before = {}; before[id] = { _isNew: true };
    const extra = status === 'active' ? [wActive(ctx, a.emp, id)] : [];
    await bindPhotos(ctx, a.emp, job.photos_start, [], 'jobs', id, 'photos_start', extra);
    // 19 ธ.ค. 69 คุณหลิงเลือก: งานใหม่เด้งในแอปอย่างเดียว ไม่ส่ง Telegram · สร้างข้อความเด้งไม่ได้เท่านั้น = ส่ง Telegram แทน (ไม่ให้เงียบ)
    let pn = null; try { pn = pushNewJob(ctx, job, today); } catch (e) {}   // สร้างข้อความเด้งไม่ได้ (ข้อมูลรถ/ชื่อเพี้ยน) = ลงงานได้ตามปกติ ไม่เด้ง
    extra.push(pn ? pn.w : newJob(ctx, job, ctx.docs['rc_employees/' + a.emp]));
    const writes = await settle(ctx, before, [k], days, extra, []);
    const saved = days[k].find(function (x) { return x.id === id; });
    return { writes: writes, result: { job_id: id, price_st: saved.price_st, priced: saved.priced, push_ids: pn ? [pn.id] : [] } };
  }
};

COMMANDS['job-close'] = {
  allow: ['opId', 'job_id', 'end_lat', 'end_lng', 'km_t', 'photos_end', 'note', 'bill_no', 'dest', 'nights'],
  paths: function (b) { return CFG_PATHS.concat(['rc_jobs/' + reqId(b.job_id, 'งาน')]); },
  run: async function (ctx, b) {
    const j0 = jobOrReject(ctx.docs['rc_jobs/' + b.job_id], b.job_id);
    canTouchJob(ctx.actor, j0);
    if (j0.status !== 'active') throw new Reject('state', 'งานนี้ปิดไปแล้ว');
    const others = await activeLock(ctx, j0.emp_id, j0.id);
    const j = Object.assign({}, j0, {
      status: 'done', end_at: ctx.now, closed_at: ctx.now,
      end_lat: coord(b.end_lat, -90, 90, 'lat') ?? j0.end_lat, end_lng: coord(b.end_lng, -180, 180, 'lng') ?? j0.end_lng,
      km_t: nonNegInt(b.km_t, 100000, 'กม.') ?? j0.km_t, photos_end: photos(b.photos_end, j0.emp_id, 'ปิดงาน') || j0.photos_end,
      note: str(b.note, 1000, 'หมายเหตุ') ?? j0.note, bill_no: str(b.bill_no, 60, 'เลขบิล') ?? j0.bill_no,
    });
    // คุณหลิงเคาะ 26 ธ.ค. 69: คนขับตั้งจำนวนคืนเองไม่ได้ (แจ้งได้ เจ้าของยืนยันจึงนับ) · เครื่องเก่า/คิวออฟไลน์ยังส่ง nights มา = รับงานแต่ไม่นับ ไม่ตีกลับ
    if (isStaff(ctx.actor) && b.nights !== undefined) setNights(ctx, j, j0, b.nights);
    // ปุ่มปลายทางตอนปิดงาน (แบบแอปเดิม) · ไม่ส่งมา = ใช้ค่าเดิมถ้าอยู่ในหมวด (ค่าเก่านอกหมวด = ถือว่าว่าง) · รับสินค้าที่ว่าง = โรงงาน
    j.dest = destDefault(j.job_type, 'dest' in b ? destVal(b.dest) : (DESTS.indexOf(j0.dest) >= 0 ? j0.dest : null));
    // ระยะ: เจ้าของ/แอดมินส่งมา = ตั้งเอง · อื่น ๆ = ตัวกลางคิดเส้นตรงจากพิกัด ต้นทาง→ปลายทาง→จุดแวะ (แบบเดิม) · คนขับส่งมา = ใช้เฉพาะเมื่อพิกัดไม่พอให้คิด
    if (b.km_t !== undefined && isStaff(ctx.actor)) j.km_manual = true;
    else { if (b.km_t !== undefined) j.km_auto = false; applyAutoKm(j, routePoints(j, await stopsOf(ctx, j.id))); }
    const k = dayKey(j); const days = await loadDays(ctx, [k]); replaceIn(days[k], j);
    const before = {}; before[j.id] = j0;
    const extra = [wActive(ctx, j0.emp_id, others[0])];   // เขียนล็อกทุกครั้ง (ชี้งานเปิดจริงที่เหลือ ถ้ามี)
    assertDistinct([j.photos_start, j.photos_end], [j0.photos_start, j0.photos_end]);
    await bindPhotos(ctx, j0.emp_id, j.photos_end, j0.photos_end, 'jobs', j.id, 'photos_end', extra);
    const writes = await settle(ctx, before, [k], days, extra, []);
    const saved = days[k].find(function (x) { return x.id === j.id; });
    return { writes: writes, result: { job_id: j.id, price_st: saved.price_st, priced: saved.priced, flat_trip: saved.flat_trip } };
  }
};

// ---------- รอลงตอนเช้า (คุณหลิงสั่ง 19 ธ.ค. 69) ----------
// ขึ้นของตอนเย็น ลงหน้างานเช้าวันถัดไป: งานยัง "เปิดอยู่" (status active · เปิดงานอื่นซ้อนไม่ได้) แค่ติดเวลา hold_at · นับเที่ยววันขึ้นของ (job_date) ครั้งเดียว ไม่เพิ่มค่าเที่ยว
//   ปิดงานแล้วยังเก็บ hold_at ไว้ → หน้าเจ้าของรู้ว่าเที่ยวนี้ขึ้น–ลงคนละวัน
const HOLD_TYPES = ['ส่งสินค้า', 'รับสินค้า'];
// ---------- นอนรอที่หน้างาน (คุณหลิงเคาะ 26 ธ.ค. 69) ----------
// ค้างคืน = คนขับไม่ได้กลับบ้าน นอนรอหน้างาน · คนขับแค่แจ้ง (hold_sleep) · เจ้าของตอบ (hold_ok) จึงนับ: ยืนยัน 1 ครั้ง = 1 คืน เกินนั้นเจ้าของแก้จำนวนเอง
//   hold_sleep: null (ไม่ได้ถาม/เครื่องเก่า) | 'home' กลับบ้าน | 'site' นอนรอหน้างาน · hold_ok: null รอเจ้าของ | 'yes' | 'no'
const SLEEP0 = { hold_sleep: null, hold_ok: null, hold_ok_at: null, hold_ok_by: null };
const SLEEPS = ['home', 'site'];
const claimed = function (j) { return !!j.hold_at && j.hold_sleep === 'site'; };
function nightAns(ctx, j, yes) { j.hold_ok = yes ? 'yes' : 'no'; j.hold_ok_at = ctx.now; j.hold_ok_by = ctx.actor.emp; }
// มีคืนแต่ยังไม่มีราคาต่อคืน = ใช้ค่าตั้งต้น (ไม่งั้นยอดรวมคิดเป็น 0) · เรียกเฉพาะตอนมีคนยืนยัน/แก้คืน/ใส่ราคางานนั้น ไม่ไล่แก้งานเก่า
function nightRateFill(ctx, j) { if (j.nights > 0 && j.night_rate_st == null) j.night_rate_st = settingSt(ctx.cfg.settings, 'night_rate_default'); }
// เจ้าของ/แอดมินแก้จำนวนคืน · งานที่คนขับแจ้งไว้: เจ้าของเท่านั้น และถือเป็นการตอบคำแจ้งไปด้วย (มากกว่า 0 = ใช่ · จากมีเป็น 0 = ไม่นับ)
function setNights(ctx, j, j0, v) {
  const n = nonNegInt(v, 60, 'คืน');
  if (n === undefined || n === (j0.nights || 0)) return;
  if (claimed(j0)) {
    if (!isOwner(ctx.actor)) throw new Reject('forbidden', 'คนขับแจ้งนอนรอที่หน้างานไว้ ให้เจ้าของเป็นคนยืนยันจำนวนคืน');
    if ((j0.hold_ok === 'yes') !== (n > 0)) { nightAns(ctx, j, n > 0); if (n > 0 && j.wait_pay_st > 0) j.wait_pay_st = 0; }   // นับค้างคืน = ไม่มีค่ารอ เหมือน job-night (job-price ส่งค่ารอมาเอง = ใช้ตามที่เจ้าของพิมพ์)
  }
  j.nights = n; nightRateFill(ctx, j);
}
const REOPEN_MS = 30 * 60e3;   // คนขับย้อนปิดงานเองได้ 30 นาที
async function holdSet(ctx, b, on) {
  const j0 = jobOrReject(ctx.docs['rc_jobs/' + b.job_id], b.job_id);
  canTouchJob(ctx.actor, j0);
  if (isVoid(j0)) throw new Reject('state', 'งานนี้ถูกยกเลิกแล้ว');
  if (j0.status !== 'active') throw new Reject('state', 'งานนี้ปิดไปแล้ว');
  if (HOLD_TYPES.indexOf(j0.job_type) < 0) throw new Reject('field', 'รอลงตอนเช้าใช้กับงานส่ง/รับสินค้าเท่านั้น');
  if (b.sleep !== undefined && SLEEPS.indexOf(b.sleep) < 0) throw new Reject('field', 'คำตอบเลิกงานไม่ถูกต้อง');
  if (!!j0.hold_at === on) return { writes: [], result: { job_id: j0.id, hold_at: j0.hold_at || null } };   // กดซ้ำ = คงเวลาเดิม
  if (!on && claimed(j0) && j0.nights > 0 && !isOwner(ctx.actor)) throw new Reject('forbidden', 'เจ้าของนับค้างคืนให้แล้ว ถ้ากดผิดจริง ๆ ให้บอกเจ้าของ');   // กันคืนที่ยืนยันแล้วหายเพราะกดย้อนพลาด
  const others = await activeLock(ctx, j0.emp_id, j0.id);   // ล็อกงานเปิดของคนนี้ (กดพร้อมปิดงาน/ยกเลิก = ทำทีละอัน)
  // จุดที่กดรอลง (26 ธ.ค. 69) = รถจอดไหนคืนนั้น · ไม่ใช่พิกัดที่ลง · ต้องมาครบคู่ ไม่งั้นถือว่าไม่มี
  const la = on ? coord(b.hold_lat, -90, 90, 'lat') : null, lo = on ? coord(b.hold_lng, -180, 180, 'lng') : null, okGeo = la != null && lo != null;
  const j = Object.assign({}, j0, { hold_at: on ? ctx.now : null, hold_by: on ? ctx.actor.emp : null, hold_lat: okGeo ? la : null, hold_lng: okGeo ? lo : null }, SLEEP0, { hold_sleep: on ? (b.sleep || null) : null });
  if (on ? b.sleep === 'site' : j0.hold_sleep === 'site') { j.nights = 0; j.night_rate_st = null; }   // แจ้งนอนหน้างาน = เริ่มที่ 0 รอเจ้าของยืนยัน (คืนที่ใครใส่ไว้ก่อนแจ้งไม่นับแทนการยืนยัน) · ย้อนกลับ = ล้าง · กลับบ้าน/เครื่องเก่า = ไม่แตะจำนวนคืน
  const k = dayKey(j); const days = await loadDays(ctx, [k]); replaceIn(days[k], j);
  const before = {}; before[j.id] = j0;
  const logs = []; logs.actionFor = {}; logs.actionFor[j.id] = on ? 'hold' : 'unhold';
  const extra = [wActive(ctx, j0.emp_id, others[0] || j0.id)]; let pn = null;
  if (claimed(j)) { const e = (await tGet(ctx.env, ctx.tx, ['rc_employees/' + j0.emp_id]))['rc_employees/' + j0.emp_id]; try { pn = pushSleep(ctx, j, e); extra.push(pn.w); } catch (x) { pn = null; } }   // สร้างข้อความเด้งไม่ได้ = ยังบันทึกได้ เจ้าของเห็นในแอป
  return { writes: await settle(ctx, before, [k], days, extra, logs), result: { job_id: j.id, hold_at: j.hold_at, push_ids: pn ? [pn.id] : [] } };
}
COMMANDS['job-hold'] = {
  allow: ['opId', 'job_id', 'hold_lat', 'hold_lng', 'sleep'],   // พิกัดตอนกด (หาไม่ได้ = ไม่ส่ง ยังกดรอลงได้) · sleep = home/site (เครื่องเก่าไม่ส่ง = ไม่มีคำแจ้ง)
  after: 'push_kick',
  paths: function (b) { return CFG_PATHS.concat(['rc_jobs/' + reqId(b.job_id, 'งาน')]); },
  run: function (ctx, b) { return holdSet(ctx, b, true); }
};
COMMANDS['job-unhold'] = {
  allow: ['opId', 'job_id'],
  paths: function (b) { return CFG_PATHS.concat(['rc_jobs/' + reqId(b.job_id, 'งาน')]); },
  run: function (ctx, b) { return holdSet(ctx, b, false); }
};
// เจ้าของตอบคำแจ้ง "นอนรอที่หน้างาน": ใช่ = นับ 1 คืน · ไม่ใช่ = 0 · ทำได้ทั้งก่อน/หลังปิดงาน และหลังใส่ราคาแล้ว (คิดยอดใหม่ให้) · กดซ้ำ = ไม่นับซ้ำ
//   hold_at = คำแจ้งที่หน้าจอเห็น (คนขับย้อน/แจ้งใหม่ไปแล้ว = ไม่รับคำตอบเก่า) · ได้ค่าค้างคืน = ไม่มีค่ารอคิว (คุณหลิงสั่ง 2 พ.ย. 69)
COMMANDS['job-night'] = {
  allow: ['opId', 'job_id', 'hold_at', 'ok'],
  paths: function (b) { return CFG_PATHS.concat(['rc_jobs/' + reqId(b.job_id, 'งาน')]); },
  run: async function (ctx, b) {
    if (!isOwner(ctx.actor)) throw new Reject('forbidden', 'ยืนยันค้างคืนได้เฉพาะเจ้าของ');
    const j0 = jobOrReject(ctx.docs['rc_jobs/' + b.job_id], b.job_id);
    if (typeof b.ok !== 'boolean') throw new Reject('field', 'ต้องเลือกว่านับหรือไม่นับ');
    if (isVoid(j0)) throw new Reject('state', 'งานนี้ถูกยกเลิกแล้ว');
    if (!claimed(j0) || b.hold_at !== j0.hold_at) throw new Reject('state', 'คนขับแก้คำแจ้งไปแล้ว — ดึงข้อมูลล่าสุดแล้วดูใหม่');
    if (j0.hold_ok === (b.ok ? 'yes' : 'no')) return { writes: [], result: { job_id: j0.id, nights: j0.nights } };
    const j = Object.assign({}, j0); nightAns(ctx, j, b.ok);
    j.nights = b.ok ? Math.max(1, j0.nights || 0) : 0;
    if (b.ok && j.wait_pay_st > 0) j.wait_pay_st = 0;
    nightRateFill(ctx, j);
    const k = dayKey(j); const days = await loadDays(ctx, [k]); replaceIn(days[k], j);
    const before = {}; before[j.id] = j0;
    const logs = []; logs.actionFor = {}; logs.actionFor[j.id] = b.ok ? 'night_yes' : 'night_no';
    return { writes: await settle(ctx, before, [k], days, [], logs), result: { job_id: j.id, nights: j.nights } };
  }
};
// ย้อน "ลงเสร็จ ปิดงาน" กลับเป็นรอลง (เฉพาะงานที่เคยกดรอลงตอนเช้า) · ล้างเวลา/พิกัด/ระยะที่ปิดผิด รูปและราคาของงานอื่นไม่แตะ
//   คนขับ: งานตัวเอง ภายใน 30 นาทีหลังปิด และเจ้าของยังไม่ใส่ราคา · แอดมิน: ยังไม่มีราคาเจ้าของ · เจ้าของ: ได้ทุกใบ (ราคาที่ใส่ไว้ถูกล้าง ต้องใส่ใหม่หลังปิด)
COMMANDS['job-reopen'] = {
  allow: ['opId', 'job_id'],
  paths: function (b) { return CFG_PATHS.concat(['rc_jobs/' + reqId(b.job_id, 'งาน')]); },
  run: async function (ctx, b) {
    const a = ctx.actor, j0 = jobOrReject(ctx.docs['rc_jobs/' + b.job_id], b.job_id);
    if (!isStaff(a) && j0.emp_id !== a.emp) throw new Reject('forbidden', 'งานนี้ไม่ใช่ของคุณ');
    if (isVoid(j0)) throw new Reject('state', 'งานนี้ถูกยกเลิกแล้ว');
    if (j0.status !== 'done') throw new Reject('state', 'งานนี้ยังไม่ปิด');
    if (!j0.hold_at || HOLD_TYPES.indexOf(j0.job_type) < 0) throw new Reject('state', 'ย้อนกลับได้เฉพาะงานที่กดรอลงตอนเช้าไว้');
    // ราคาเจ้าของ (รวมใบที่ถูกติดป้ายเหมาแต่เก็บราคาเจ้าของไว้ใน prev)
    const owned = !isAuto(j0) || !!(j0.rate_snap && j0.rate_snap.prev);
    if (owned && !isOwner(a)) throw new Reject('forbidden', 'เจ้าของใส่ราคางานนี้แล้ว ให้เจ้าของย้อนให้');
    if (!isStaff(a) && !(Date.parse(j0.closed_at || '') > ctx.nowMs - REOPEN_MS)) throw new Reject('forbidden', 'ย้อนเองได้ภายใน 30 นาทีหลังปิดงาน เกินแล้วให้เจ้าของย้อนให้');
    const others = await activeLock(ctx, j0.emp_id, j0.id);
    if (others.length) throw new Reject('dup_active', 'มีงานใหม่เปิดอยู่แล้ว ย้อนงานเก่าไม่ได้ ให้ปิดใบใหม่ก่อน', { job_id: others[0] });
    if (!isStaff(a)) {   // คนขับเปิดงานใหม่หลังปิดใบนี้แล้ว (แม้ใบใหม่ปิดไปแล้ว/ลงวันย้อนหลัง) = ย้อนเองไม่ได้ · คนขับลงย้อนได้ 3 วัน → ดูวันนี้กับ 4 วันก่อน (เผื่อปิดก่อนเที่ยงคืนแล้วย้อนหลังเที่ยงคืน)
      for (let i = 0; i <= 4; i++) {
        const L = await tQuery(ctx.env, ctx.tx, 'rc_jobs', { emp_id: j0.emp_id, job_date: addDays(bkkDate(ctx.nowMs), -i) }, DAY_LIMIT);
        if (L.some(function (o) { return o._id !== j0.id && !o.void && o.created_by === j0.emp_id && Date.parse(o.created_at || '') >= Date.parse(j0.closed_at); })) throw new Reject('state', 'เปิดงานใหม่ไปแล้ว ย้อนงานเก่าไม่ได้ ให้เจ้าของย้อนให้');
      }
    }
    const j = Object.assign({}, j0, { status: 'active', end_at: null, closed_at: null, end_lat: null, end_lng: null });
    if (!j.km_manual) { j.km_t = 0; j.km_auto = false; }
    if (owned) Object.assign(j, { rate_snap: null, priced: false, priced_at: null, priced_by: null, price_st: 0, flat_trip: false, pay_mode: 'เที่ยว', days: 1, qty_milli: null, night_rate_st: j0.hold_ok === 'yes' ? j0.night_rate_st : null, wait_pay_st: 0 });
    if (j.hold_ok === 'yes') nightRateFill(ctx, j);   // คืนที่เจ้าของยืนยันแล้วยังอยู่ (ย้อนแค่การลงของ)
    ctx.roadDirty = Object.assign({}, ctx.roadDirty || {}); ctx.roadDirty[j.id] = true;   // ระยะถนนเดิมใช้ไม่ได้ (คิดใหม่ตอนปิดรอบหน้า)
    const k = dayKey(j); const days = await loadDays(ctx, [k]); replaceIn(days[k], j);
    const before = {}; before[j.id] = j0;
    const logs = []; logs.actionFor = {}; logs.actionFor[j.id] = 'reopen';
    return { writes: await settle(ctx, before, [k], days, [wActive(ctx, j0.emp_id, j.id)], logs), result: { job_id: j.id } };
  }
};

const EDIT_DRIVER = ['material', 'dest', 'label', 'note', 'bill_no', 'photos_start', 'photos_end', 'truck_id', 'km_t'];
const EDIT_STAFF = EDIT_DRIVER.concat(['job_type', 'job_date', 'nights', 'start_lat', 'start_lng', 'end_lat', 'end_lng']);
COMMANDS['job-edit'] = {
  allow: ['opId', 'job_id', 'cost_owner', 'photos_was'].concat(EDIT_STAFF),   // cost_owner = เจ้าของเท่านั้น (ตรวจใน run)
  paths: function (b) { return CFG_PATHS.concat(['rc_jobs/' + reqId(b.job_id, 'งาน')]); },
  run: async function (ctx, b) {
    const a = ctx.actor, j0 = jobOrReject(ctx.docs['rc_jobs/' + b.job_id], b.job_id);
    canTouchJob(a, j0);
    if (isVoid(j0)) throw new Reject('state', 'งานนี้ถูกยกเลิกแล้ว');
    const fields = Object.keys(b).filter(function (k) { return k !== 'opId' && k !== 'job_id'; });
    if (!fields.length) throw new Reject('field', 'ไม่มีอะไรให้แก้');
    const allowed = isOwner(a) ? EDIT_STAFF.concat(['cost_owner', 'photos_was']) : isStaff(a) ? EDIT_STAFF.concat(['photos_was']) : EDIT_DRIVER;
    const bad = fields.filter(function (k) { return allowed.indexOf(k) < 0; });
    if (bad.length) throw new Reject('field', 'แก้ช่องนี้ไม่ได้: ' + bad.join(', '));
    if (isStaff(a)) photosWasNeed(b, ['photos_start', 'photos_end']);   // เจ้าของ/แอดมินแทนที่ช่องรูป = ต้องบอกรูปเดิมที่เห็น
    photosWas(b.photos_was, j0, ['photos_start', 'photos_end']);
    const j = Object.assign({}, j0);
    if ('material' in b) j.material = str(b.material, 100, 'สินค้า');
    if ('dest' in b) j.dest = destVal(b.dest);
    if ('label' in b) j.label = str(b.label, 200, 'ชื่องาน') ?? '';
    if ('note' in b) j.note = str(b.note, 1000, 'หมายเหตุ') ?? '';
    if ('bill_no' in b) j.bill_no = str(b.bill_no, 60, 'เลขบิล');
    const pdirs = staffPhotoDirs(a, j0.emp_id);
    if ('photos_start' in b) j.photos_start = photosKeep(b.photos_start, pdirs, j0.photos_start, 'เริ่มงาน');
    if ('photos_end' in b) j.photos_end = photosKeep(b.photos_end, pdirs, j0.photos_end, 'ปิดงาน');
    if ('km_t' in b) {
      j.km_t = nonNegInt(b.km_t, 100000, 'กม.');
      if (isStaff(a)) j.km_manual = true;   // เจ้าของ/แอดมินตั้งเอง = ระบบไม่คิดทับ
      else { if (j0.km_manual || straightKmT(routePoints(j0, await stopsOf(ctx, j0.id))) !== null) throw new Reject('field', 'ระยะทางคิดจากพิกัดอัตโนมัติ คนขับแก้เองไม่ได้ (ให้เจ้าของแก้)'); j.km_auto = false; }
    }
    if ('nights' in b) setNights(ctx, j, j0, b.nights);
    if ('cost_owner' in b) { if (b.cost_owner !== null && b.cost_owner !== 'rc' && b.cost_owner !== 'ts') throw new Reject('field', 'บริษัทที่ออกค่าแรงไม่ถูกต้อง'); j.cost_owner = b.cost_owner; }   // null = ตามค่าอัตโนมัติ
    ['start_lat', 'end_lat'].forEach(function (f) { if (f in b) j[f] = coord(b[f], -90, 90, f); });
    ['start_lng', 'end_lng'].forEach(function (f) { if (f in b) j[f] = coord(b[f], -180, 180, f); });
    if (!('km_t' in b) && !sameXY(j0, j)) applyAutoKm(j, routePoints(j, await stopsOf(ctx, j.id)));
    if ('job_type' in b) {
      if (JOB_TYPES.indexOf(b.job_type) < 0) throw new Reject('field', 'ประเภทงานไม่ถูกต้อง');
      if (b.job_type !== j0.job_type && j0.status !== 'done') throw new Reject('state', 'เปลี่ยนประเภทได้เฉพาะงานที่ปิดแล้ว (งานเปิดอยู่ให้คนขับปิดก่อน)');
      j.job_type = b.job_type;
      // งานที่ระบบคุมราคา: วิธีคิดเงินตามประเภทใหม่ (ทั่วไป = วัน · อื่น = เที่ยว) ไม่ค้างค่าจากประเภทเดิม
      if (b.job_type !== j0.job_type && isAuto(j0)) { j.pay_mode = b.job_type === 'ทั่วไป' ? 'วัน' : 'เที่ยว'; j.days = 1; j.qty_milli = null; }
    }
    if ('truck_id' in b || 'job_type' in b) j.truck_id = checkTruck(ctx.cfg, 'truck_id' in b ? b.truck_id : j0.truck_id, j.job_type);
    if ('job_date' in b) {
      if (!validDate(b.job_date) || b.job_date > bkkDate(ctx.nowMs) || b.job_date < addDays(bkkDate(ctx.nowMs), -400)) throw new Reject('field', 'วันที่งานไม่ถูกต้อง');
      j.job_date = b.job_date; j.ym = b.job_date.slice(0, 7);
    }
    const k0 = dayKey(j0), k1 = dayKey(j);
    const keys = k0 === k1 ? [k0] : [k0, k1];
    const days = await loadDays(ctx, keys);
    if (k0 !== k1) { removeFrom(days[k0], j.id); if (days[k1].length >= DAY_MAX) throw new Reject('limit', 'วันปลายทางมีงานครบ ' + DAY_MAX + ' ใบแล้ว (นับรวมที่ยกเลิก)'); }
    // วันที่เปลี่ยน → สูตรจุดแวะ (sum/max) อาจเปลี่ยน
    if (j.job_date !== j0.job_date) { const st = await stopsOf(ctx, j.id); j.stops_pay_st = stopsPayStOf(j.job_date, st); }
    replaceIn(days[k1], j);
    const before = {}; before[j.id] = j0;
    const pw = [];
    assertDistinct([j.photos_start, j.photos_end], [j0.photos_start, j0.photos_end]);
    if ('photos_start' in b) await bindPhotosDirs(ctx, pdirs, j.photos_start, j0.photos_start, 'jobs', j.id, 'photos_start', pw);
    if ('photos_end' in b) await bindPhotosDirs(ctx, pdirs, j.photos_end, j0.photos_end, 'jobs', j.id, 'photos_end', pw);
    const writes = await settle(ctx, before, keys, days, pw, []);
    const saved = days[k1].find(function (x) { return x.id === j.id; });
    return { writes: writes, result: { job_id: j.id, price_st: saved.price_st, priced: saved.priced } };
  }
};

// เจ้าของใส่/แก้ราคา (ทางเดียวที่แตะช่องเงิน) · ราคาเจ้าของไม่ถูกระบบคิดทับ
COMMANDS['job-price'] = {
  allow: ['opId', 'job_id', 'price_st', 'pay_mode', 'days', 'qty_milli', 'nights', 'night_rate_st', 'wait_pay_st', 'label'],
  paths: function (b) { return CFG_PATHS.concat(['rc_jobs/' + reqId(b.job_id, 'งาน')]); },
  run: async function (ctx, b) {
    if (!isOwner(ctx.actor)) throw new Reject('forbidden', 'ใส่ราคาได้เฉพาะเจ้าของ');
    const j0 = jobOrReject(ctx.docs['rc_jobs/' + b.job_id], b.job_id);
    if (isVoid(j0)) throw new Reject('state', 'งานนี้ถูกยกเลิกแล้ว');
    if (j0.status !== 'done') throw new Reject('state', 'งานยังไม่ปิด ใส่ราคาไม่ได้');
    const j = Object.assign({}, j0);
    j.price_st = nonNegInt(b.price_st, 100000000, 'ราคา'); if (j.price_st === undefined) throw new Reject('field', 'ต้องใส่ราคา');
    if ('pay_mode' in b) { if (['เที่ยว', 'วัน', 'คิว'].indexOf(b.pay_mode) < 0) throw new Reject('field', 'วิธีคิดเงินไม่ถูกต้อง'); j.pay_mode = b.pay_mode; }
    if ('days' in b) { j.days = nonNegInt(b.days, 60, 'วัน'); if (j.days < 1) throw new Reject('field', 'วันต้องอย่างน้อย 1'); }
    if ('qty_milli' in b) j.qty_milli = b.qty_milli === null ? null : nonNegInt(b.qty_milli, 1000000000, 'จำนวนคิว');
    if ('nights' in b) setNights(ctx, j, j0, b.nights);
    if ('night_rate_st' in b) j.night_rate_st = b.night_rate_st === null ? null : nonNegInt(b.night_rate_st, 10000000, 'ค่าค้างคืน');
    if ('wait_pay_st' in b) j.wait_pay_st = nonNegInt(b.wait_pay_st, 10000000, 'ค่ารอ');
    if ('label' in b) j.label = str(b.label, 200, 'ชื่องาน') ?? '';   // ชื่องานตามสมุดราคา (ปุ่มยืนยันในแชท B5b)
    if (j.pay_mode === 'คิว' && j.qty_milli == null) throw new Reject('field', 'คิดเป็นคิวต้องใส่จำนวนคิว');
    nightRateFill(ctx, j);
    j.priced = true; j.priced_at = ctx.now; j.priced_by = ctx.actor.emp; j.flat_trip = false;
    j.rate_snap = { source: 'เจ้าของ', price_st: j.price_st, by: ctx.actor.emp, at: ctx.now };
    const k = dayKey(j); const days = await loadDays(ctx, [k]); replaceIn(days[k], j);
    const before = {}; before[j.id] = j0;
    const writes = await settle(ctx, before, [k], days, [], []);
    const saved = days[k].find(function (x) { return x.id === j.id; });
    return { writes: writes, result: { job_id: j.id, total_st: roundDiv(totalU(saved), U_PER_ST) } };
  }
};
// เจ้าของคืนงานให้ระบบคิดราคาเอง (ลบราคาเจ้าของ)
COMMANDS['job-unprice'] = {
  allow: ['opId', 'job_id'],
  paths: function (b) { return CFG_PATHS.concat(['rc_jobs/' + reqId(b.job_id, 'งาน')]); },
  run: async function (ctx, b) {
    if (!isOwner(ctx.actor)) throw new Reject('forbidden', 'เฉพาะเจ้าของ');
    const j0 = jobOrReject(ctx.docs['rc_jobs/' + b.job_id], b.job_id);
    if (isVoid(j0)) throw new Reject('state', 'งานนี้ถูกยกเลิกแล้ว คืนงานก่อน');
    if (!j0.rate_snap || OWNER_SOURCES.indexOf(j0.rate_snap.source) < 0) throw new Reject('state', 'งานนี้ไม่ได้ใช้ราคาเจ้าของ');
    // คืนสภาพช่องเงินให้เหมือนงานที่ระบบเพิ่งสร้าง (ตาม INSERT เดิม) แล้วให้ repriceDay ตั้งราคาตามกติกา
    const j = Object.assign({}, j0, { rate_snap: null, priced: false, priced_at: null, priced_by: null, price_st: 0, flat_trip: false,
      pay_mode: j0.job_type === 'ทั่วไป' ? 'วัน' : 'เที่ยว', days: 1, qty_milli: null, nights: j0.hold_ok === 'yes' ? j0.nights : 0, night_rate_st: j0.hold_ok === 'yes' ? j0.night_rate_st : null, wait_pay_st: 0 });
    nightRateFill(ctx, j);   // คืนที่เจ้าของยืนยันแล้วไม่หายไปกับราคา
    const k = dayKey(j); const days = await loadDays(ctx, [k]); replaceIn(days[k], j);
    const before = {}; before[j.id] = j0;
    return { writes: await settle(ctx, before, [k], days, [], []), result: { job_id: j.id } };
  }
};

// ยกเลิกงาน (แทนการลบจริง) · กติกาเดิม jobs_delete_own + jobs_guard_delete
COMMANDS['job-void'] = {
  allow: ['opId', 'job_id', 'reason'],
  paths: function (b) { return CFG_PATHS.concat(['rc_jobs/' + reqId(b.job_id, 'งาน')]); },
  run: async function (ctx, b) {
    const a = ctx.actor, j0 = jobOrReject(ctx.docs['rc_jobs/' + b.job_id], b.job_id), why = reason(b.reason);
    if (isVoid(j0)) throw new Reject('state', 'งานนี้ถูกยกเลิกไปแล้ว');
    if (a.role === 'driver') {
      const today = bkkDate(ctx.nowMs);
      const okRule = j0.emp_id === a.emp && j0.job_date === today
        && (j0.priced !== true || j0.job_type === 'ทั่วไป' || isCompanyTruck(ctx.cfg.trucks, j0.truck_id))   // สิทธิ์ยกเลิก (ไม่ใช่การคิดเงิน) ใช้ธงรถปัจจุบันเหมือน RLS เดิม
        && Date.parse(j0.created_at) > ctx.nowMs - 30 * 60e3
        && (['ส่งสินค้า', 'รับสินค้า'].indexOf(j0.job_type) < 0 || j0.status === 'active');
      if (!okRule) throw new Reject('forbidden', 'ยกเลิกได้เฉพาะงานตัวเองของวันนี้ ภายใน 30 นาที (งานส่ง/รับที่ปิดแล้ว ให้เจ้าของยกเลิก)');
    } else if (a.role === 'admin' && j0.priced === true) throw new Reject('forbidden', 'แอดมินยกเลิกงานที่มีราคาแล้วไม่ได้ ต้องให้เจ้าของ');
    const others = await activeLock(ctx, j0.emp_id, j0.id);
    const j = Object.assign({}, j0, { void: { at: ctx.now, by: a.emp, reason: why } });
    const k = dayKey(j); const days = await loadDays(ctx, [k]); replaceIn(days[k], j);
    const before = {}; before[j.id] = j0;
    const drv = (await tGet(ctx.env, ctx.tx, ['rc_employees/' + j0.emp_id]))['rc_employees/' + j0.emp_id];
    const extra = [wActive(ctx, j0.emp_id, others[0]), voidJob(ctx, j0, drv, why)];
    const logs = []; logs.actionFor = {}; logs.actionFor[j.id] = 'del';
    return { writes: await settle(ctx, before, [k], days, extra, logs), result: { job_id: j.id } };
  }
};
// คืนงานที่ยกเลิก (เจ้าของเท่านั้น) · ชนกติกา = ปฏิเสธพร้อมบอกใบที่ชน (แบบข้อ 13.7)
COMMANDS['job-unvoid'] = {
  allow: ['opId', 'job_id'],
  paths: function (b) { return CFG_PATHS.concat(['rc_jobs/' + reqId(b.job_id, 'งาน')]); },
  run: async function (ctx, b) {
    if (!isOwner(ctx.actor)) throw new Reject('forbidden', 'คืนงานได้เฉพาะเจ้าของ');
    const j0 = jobOrReject(ctx.docs['rc_jobs/' + b.job_id], b.job_id);
    if (!isVoid(j0)) throw new Reject('state', 'งานนี้ไม่ได้ถูกยกเลิก');
    const othersAct = await activeLock(ctx, j0.emp_id, j0.id);
    if (j0.status === 'active' && othersAct.length) throw new Reject('dup_active', 'คนนี้มีงานเปิดค้างอีกใบ ปิดก่อนจึงคืนได้', { job_id: othersAct[0] });
    const j = Object.assign({}, j0, { void: null });
    const k = dayKey(j); const days = await loadDays(ctx, [k]);
    replaceIn(days[k], j);
    const rk = dayRates(ctx, k);
    const trial = repriceDay(days[k], trucksAsOf(ctx, rk), ratesAsSettings(rk), ctx.now);
    const cur = {}; days[k].forEach(function (x) { cur[x.id] = x; });
    // ชน (แบบข้อ 13.7) 2 แบบ: (ก) งานอื่นจะเสียเงิน (สิทธิ์ที่ใบอื่นใช้อยู่ถูกดึงกลับ)
    //   (ข) ใบที่คืนเองจะได้น้อยกว่าก่อนยกเลิก เพราะสิทธิ์ 300/เหมาถูกใบอื่นใช้ไปแล้ว → ปฏิเสธพร้อมบอกใบที่ถือสิทธิ์อยู่
    //   งานอื่นได้สิทธิ์คืน (เช่น เหมากลับมาเมื่อมีงานทั่วไป) ไม่นับว่าชน
    const losers = Object.keys(trial).filter(function (id) { return id !== j.id && 'price_st' in trial[id] && trial[id].price_st < (cur[id].price_st || 0); });
    const selfNew = 'price_st' in (trial[j.id] || {}) ? trial[j.id].price_st : (j.price_st || 0);
    let holders = [];
    if (isAuto(j0) && selfNew < (j0.price_st || 0)) {
      const sameRight = function (x) { return j0.job_type === 'ทั่วไป' ? x.job_type === 'ทั่วไป' : (x.job_type === 'ส่งสินค้า' || x.job_type === 'รับสินค้า'); };
      holders = days[k].filter(function (x) { return x.id !== j.id && !isVoid(x) && sameRight(x) && (x.price_st || 0) > 0; }).map(function (x) { return x.id; });
      if (!holders.length) holders = ['(ราคาเปลี่ยนตามกติกา)'];
    }
    if (losers.length || holders.length) throw new Reject('conflict', 'คืนไม่ได้: สิทธิ์ 300/เหมาของวันนั้นถูกใบอื่นใช้แล้ว แก้ใบนั้นก่อน', { jobs: losers.concat(holders) });
    const before = {}; before[j.id] = j0;
    const logs = []; logs.actionFor = {}; logs.actionFor[j.id] = 'restore';
    const extra = [wActive(ctx, j.emp_id, j.status === 'active' ? j.id : othersAct[0])];
    return { writes: await settle(ctx, before, [k], days, extra, logs), result: { job_id: j.id } };
  }
};

// ---------- จุดแวะ ----------
function stopOrReject(doc, id) { if (!doc) throw new Reject('not_found', 'ไม่พบจุดแวะ'); const s = Object.assign({}, doc); s.id = id; Object.defineProperty(s, '_updateTime', { value: doc._updateTime, enumerable: false }); return s; }
// รูปจุดแวะ (คุณหลิง 9 ธ.ค. 69: เจ้าของ/แอดมินเพิ่มจุดแวะ + รูปให้งานของคนขับ) · รูปที่เจ้าของถ่ายอยู่โฟลเดอร์เจ้าของ (ช่องอัปออกให้โฟลเดอร์คนขอเท่านั้น)
//   คนขับ = โฟลเดอร์คนขับของงานเท่านั้น (เหมือนเดิม) · staff = โฟลเดอร์คนขับของงาน + โฟลเดอร์ตัวเอง · ผูกรูปแยกตามโฟลเดอร์ (bindPhotos ตรวจช่อง/เครื่องของเจ้าของโฟลเดอร์)
// โฟลเดอร์รูปที่รับได้: ของคนทำงาน + (เจ้าของ/แอดมิน) โฟลเดอร์ตัวเอง — เปลี่ยนรูป/แนบรูปแทนคนขับแบบแอปเดิม
export function staffPhotoDirs(a, ownerEmp) { return isStaff(a) && a.emp && a.emp !== ownerEmp ? [ownerEmp, a.emp] : [ownerEmp]; }
function stopPhotoDirs(a, j0) { return staffPhotoDirs(a, j0.emp_id); }
export async function bindPhotosDirs(ctx, dirs, list, old, tbl, rowId, field, pw) {
  for (const d of dirs) {
    const mine = function (p) { return typeof p === 'string' && p.slice(0, 36) === d; };
    await bindPhotos(ctx, d, (list || []).filter(mine), (old || []).filter(mine), tbl, rowId, field, pw);
  }
}
async function bindStopPhotos(ctx, dirs, list, old, rowId, pw) { return bindPhotosDirs(ctx, dirs, list, old, 'job_stops', rowId, 'photos', pw); }
async function stopSettle(ctx, j0, stopWrites, logs, more) {
  const st = await stopsOf(ctx, j0.id);
  stopWrites.forEach(function (s) { replaceIn(st, s.after); });   // ใช้ค่าหลังแก้ในหน่วยความจำ
  const j = Object.assign({}, j0, { stops_pay_st: stopsPayStOf(j0.job_date, st) });
  if (j0.status === 'done') applyAutoKm(j, routePoints(j, st));
  ctx.roadDirty = Object.assign({}, ctx.roadDirty || {}); ctx.roadDirty[j.id] = true;
  const k = dayKey(j); const days = await loadDays(ctx, [k]); replaceIn(days[k], j);
  const before = {}; before[j.id] = j0;
  const extra = stopWrites.map(function (s) { return s.write; }).concat(more || []);
  return { writes: await settle(ctx, before, [k], days, extra, logs), result: { job_id: j.id, stops_pay_st: j.stops_pay_st } };
}
COMMANDS['stop-add'] = {
  allow: ['opId', 'job_id', 'lat', 'lng', 'material', 'note', 'photos', 'pay_st'],
  paths: function (b) { return CFG_PATHS.concat(['rc_jobs/' + reqId(b.job_id, 'งาน')]); },
  run: async function (ctx, b) {
    const a = ctx.actor, j0 = jobOrReject(ctx.docs['rc_jobs/' + b.job_id], b.job_id);
    canTouchStops(a, j0, bkkDate(ctx.nowMs));
    if (isVoid(j0)) throw new Reject('state', 'งานนี้ถูกยกเลิกแล้ว');
    if ('pay_st' in b && !isOwner(a)) throw new Reject('field', 'กำหนดค่าจุดแวะได้เฉพาะเจ้าของ');
    const pay = isOwner(a) && 'pay_st' in b ? nonNegInt(b.pay_st, 10000000, 'ค่าจุดแวะ') : stopRateSt(ctx.cfg.settings);
    const existing = await stopsOf(ctx, j0.id);
    if (existing.length >= STOP_MAX) throw new Reject('limit', 'จุดแวะครบ ' + STOP_MAX + ' จุดแล้ว (นับรวมที่ยกเลิก) ติดต่อเจ้าของ');
    const id = crypto.randomUUID();
    const s = { job_id: j0.id, emp_id: j0.emp_id, seq: existing.reduce(function (m, x) { return Math.max(m, x.seq || 0); }, 0) + 1, lat: coord(b.lat, -90, 90, 'lat') ?? null, lng: coord(b.lng, -180, 180, 'lng') ?? null,
      material: str(b.material, 100, 'สินค้า') ?? null, note: str(b.note, 500, 'หมายเหตุ') ?? null, photos: photos(b.photos, stopPhotoDirs(a, j0), 'จุดแวะ') || [],
      pay_st: pay, void: null, at: ctx.now, created_at: ctx.now, created_by: a.emp };
    const after = Object.assign({ id: id }, s);
    const pw = []; await bindStopPhotos(ctx, stopPhotoDirs(a, j0), s.photos, [], id, pw);
    return stopSettle(ctx, j0, [{ after: after, write: wSet('rc_job_stops/' + id, s, { mustNotExist: true }) }], [{ tbl: 'job_stops', action: 'add', row: id, changed: null, snap: s }], pw);
  }
};
COMMANDS['stop-edit'] = {
  allow: ['opId', 'stop_id', 'lat', 'lng', 'material', 'note', 'photos', 'pay_st', 'photos_was'],
  paths: function (b) { return CFG_PATHS.concat(['rc_job_stops/' + reqId(b.stop_id, 'จุดแวะ')]); },
  run: async function (ctx, b) {
    const a = ctx.actor, s0 = stopOrReject(ctx.docs['rc_job_stops/' + b.stop_id], b.stop_id);
    const jd = await tGet(ctx.env, ctx.tx, ['rc_jobs/' + s0.job_id]);
    const j0 = jobOrReject(jd['rc_jobs/' + s0.job_id], s0.job_id);
    canTouchStops(a, j0, bkkDate(ctx.nowMs));
    if (isVoid(s0)) throw new Reject('state', 'จุดแวะนี้ถูกยกเลิกแล้ว');
    if ('pay_st' in b && !isOwner(a)) throw new Reject('field', 'แก้ค่าจุดแวะได้เฉพาะเจ้าของ');
    if ('photos_was' in b && !isStaff(a)) throw new Reject('field', 'แก้ช่องนี้ไม่ได้: photos_was');
    if (isStaff(a)) photosWasNeed(b, ['photos']);   // เจ้าของ/แอดมินแทนที่รูปจุดแวะ = ต้องบอกรูปเดิมที่เห็น
    photosWas(b.photos_was, s0, ['photos']);
    const s = Object.assign({}, s0);
    if ('lat' in b) s.lat = coord(b.lat, -90, 90, 'lat'); if ('lng' in b) s.lng = coord(b.lng, -180, 180, 'lng');
    if ('material' in b) s.material = str(b.material, 100, 'สินค้า'); if ('note' in b) s.note = str(b.note, 500, 'หมายเหตุ');
    if ('photos' in b) {
      const dirs = stopPhotoDirs(a, j0), old = s0.photos || [];
      s.photos = photos(b.photos, dirs.concat(old.map(function (p) { return String(p).slice(0, 36); })), 'จุดแวะ');
      // รูปเดิมของจุดนี้ (โฟลเดอร์ใดก็ได้) คงไว้ได้ · รูปใหม่ต้องมาจากโฟลเดอร์ที่ผู้แก้แนบได้เท่านั้น (แล้วผูก/ตรวจช่องใน bindStopPhotos)
      s.photos.forEach(function (p) { if (old.indexOf(p) < 0 && dirs.indexOf(p.slice(0, 36)) < 0) throw new Reject('field', 'รูปต้องอยู่ในโฟลเดอร์ของคนทำงาน'); });
    }
    if ('pay_st' in b) s.pay_st = nonNegInt(b.pay_st, 10000000, 'ค่าจุดแวะ');
    const ch = diff(s0, s, ['id']); if (!Object.keys(ch).length) throw new Reject('field', 'ไม่มีอะไรเปลี่ยน');
    const pw = []; if ('photos' in b) await bindStopPhotos(ctx, stopPhotoDirs(a, j0), s.photos, s0.photos, s0.id, pw);
    return stopSettle(ctx, j0, [{ after: s, write: wSet('rc_job_stops/' + s0.id, strip(s), { updateTime: s0._updateTime }) }], [{ tbl: 'job_stops', action: 'edit', row: s0.id, changed: ch, snap: null }], pw);
  }
};
COMMANDS['stop-void'] = {
  allow: ['opId', 'stop_id', 'reason'],
  paths: function (b) { return CFG_PATHS.concat(['rc_job_stops/' + reqId(b.stop_id, 'จุดแวะ')]); },
  run: async function (ctx, b) {
    const a = ctx.actor, s0 = stopOrReject(ctx.docs['rc_job_stops/' + b.stop_id], b.stop_id), why = reason(b.reason);
    const jd = await tGet(ctx.env, ctx.tx, ['rc_jobs/' + s0.job_id]);
    const j0 = jobOrReject(jd['rc_jobs/' + s0.job_id], s0.job_id);
    canTouchStops(a, j0, bkkDate(ctx.nowMs));
    if (isVoid(s0)) throw new Reject('state', 'จุดแวะนี้ถูกยกเลิกไปแล้ว');
    const s = Object.assign({}, s0, { void: { at: ctx.now, by: a.emp, reason: why } });
    return stopSettle(ctx, j0, [{ after: s, write: wSet('rc_job_stops/' + s0.id, strip(s), { updateTime: s0._updateTime }) }], [{ tbl: 'job_stops', action: 'del', row: s0.id, changed: diff(s0, s, ['id']), snap: null }]);
  }
};

export { only };
