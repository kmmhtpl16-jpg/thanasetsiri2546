// rc-match.js — เทียบบิลจิราวัฒน์ (ท่าทราย ext_sand_trips) กับงานรุ่งชัย (rc_jobs) · ขั้น B6c-2 · 30 พ.ย. 69 (แก้ตาม Codex B6c2 r1)
// แบบข้อ 10.4 + 13.12: เจ้าของ/แอดมินรุ่งชัยเท่านั้น · อ่านอย่างเดียว · ไม่มีเงิน · ยังไม่ผูกกับการจ่ายเงิน (แค่ให้เห็น)
// ข้อมูลท่าทรายที่ส่งออก (ขั้นต่ำ): เฉพาะเที่ยวที่ทะเบียนในบิล "ตรงเต็ม" กับรถรุ่งชัย → เลขบิล/วันที่/ทะเบียน/ตัน (ไม่ส่งชื่อท่า)
//   ทะเบียนไม่ชัด (เขียนแค่เลขท้าย/ตัวเลขตรงแต่หมวดต่าง/อ่านทะเบียนไม่ออก/ตรงหลายคัน) = จำนวนต่อวันเท่านั้น · รถอื่น = จำนวนต่อวันเท่านั้น
// กติกาจับคู่ (งานรุ่งชัยไม่มีน้ำหนัก → จับด้วย วันที่ + ทะเบียน = "จับคู่หลวม" ทุกคู่ ต้องมีคนดู):
//   1) รถคันเดียวกัน + เลขบิลที่คนขับพิมพ์ในงาน (bill_no) มีเลขหัว/หางของบิล + วันห่าง ≤ 1 วัน = "ตรงเลขบิล" (รถต่างคัน = ไม่จับ)
//   2) รถคันเดียวกัน วันเดียวกัน → จับตามลำดับ (เลขบิลน้อย↔งานเริ่มก่อน)
//   3) ที่เหลือ: บิลวัน d ↔ งานวัน d+1 (ชั่งเย็น ลงแอปเช้าวันรุ่งขึ้น — เจอจริง 19→20 พ.ย.) แล้วจึง d−1
//   ป้าย "มีหลายตัวเลือก" = บิลนั้นมีงานที่เป็นไปได้ (รถเดียวกัน ±1 วัน) มากกว่า 1 ใบ หรืองานนั้นมีบิลที่เป็นไปได้มากกว่า 1 ใบ
//   ขอบช่วง: อ่านบิล from−1..to+1 และงาน from−2..to+2 เพื่อจับให้ครบ แต่แสดง/นับเฉพาะบิลและงานในช่วงที่เลือก
import { Reject, tQuery } from './rc-store.js';
import { isStaff } from './rc-auth.js';
import { accessToken } from './tha-auth.js';
import { bkkDate, addDays, validDate, CFG_PATHS, JOB_TYPES } from './rc-jobs.js';

export const MATCH = { MAX_DAYS: 31, TRIPS_MAX: 3000, DAY_JOBS: 200, KW_MAX: 40, BACK_DAYS: 400 };
const FS = 'https://firestore.googleapis.com/v1/projects/thanasetsiri2546-20cb6/databases/(default)/documents';
const BILL_RE = /^\d{1,12}(-\d{1,12})?$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;
class PullError extends Error {}

// ---------- ทะเบียน ----------
// แกนทะเบียน (ต้องตรง "ทั้งข้อความ"): เลขนำหน้า ≤2 หลัก + อักษรไทย ≤3 ตัว + ขีด/จุด/ช่องว่าง (ไม่บังคับ) + เลข 1–4 หลัก
//   ไม่รับคำต่อท้ายใด ๆ (เช่น "12-3456 กข" อาจเป็นทะเบียนอื่น · ตัวอย่างสมมติ) · มีเลข/อักษรอื่นนำหน้าหรือตามหลัง = อ่านไม่ได้ (คืน '') → บิลนั้น "ไม่ชัด" นับอย่างเดียว
export function plateCore(s) {
  const t = String(s == null ? '' : s).normalize('NFC').replace(/[\u2010-\u2015\u2212]/g, '-').trim();
  const m = /^([0-9]{0,2})(?:\s*([\u0E01-\u0E2E]{1,3}))?(\s*[-.]\s*|\s+)?([0-9]{1,4})$/.exec(t);
  if (!m) return '';
  // ผลเก็บตำแหน่งตัวคั่นไว้เสมอ (หน้า-หลัง) · ไม่มีตัวคั่นและไม่มีอักษรไทย (เลขล้วน) แบ่งได้แบบเดียวเฉพาะ 6 หลัก (2+4) · อย่างอื่น = กำกวม
  const g2 = m[2] || '';
  if (!m[3] && !g2 && !(m[1].length === 2 && m[4].length === 4)) return '';
  if (!(m[1] + g2)) return '';   // ไม่มีหมวด (เขียนแค่เลขท้าย) = ระบุคันไม่ได้
  return m[1] + g2 + '-' + m[4];
}
export function plateDigits(s) { return String(s == null ? '' : s).replace(/\D/g, ''); }
function tailOf(p) { const m = /([0-9]{1,4})(?![0-9])[^0-9]*$/.exec(String(p == null ? '' : p)); return m ? m[1] : ''; }

// ---------- อ่านบิลจิราวัฒน์ของท่าทราย (service account · อ่านอย่างเดียว · นอกธุรกรรม = ไม่ล็อกเอกสารท่าทราย) ----------
function fv(f, k) {
  const v = f && f[k]; if (!v) return undefined;
  if ('stringValue' in v) return v.stringValue;
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('nullValue' in v) return null;
  return { bad: true };
}
// แถวผลของ runQuery: มีเอกสาร (ชื่อเอกสารอยู่ใน collection ที่ถาม) หรือเป็นแถวว่างที่ถูกรูป (readTime + ช่องที่รู้จักและชนิดถูก) · อย่างอื่น = ผิดรูป
//   skippedResults > 0 = มีผลถูกข้าม (เราไม่ได้ขอ offset) = ผลไม่ครบ → ผิดรูป
const DOC_PREFIX = 'projects/thanasetsiri2546-20cb6/databases/(default)/documents/';
export function queryRowOk(x, coll) {
  if (!x || typeof x !== 'object' || Array.isArray(x) || x.error) return false;
  const ks = Object.keys(x);
  if (!ks.every(function (k) { return ['document', 'readTime', 'skippedResults', 'done', 'transaction'].indexOf(k) >= 0; })) return false;
  if ('readTime' in x && !(typeof x.readTime === 'string' && ISO_RE.test(x.readTime))) return false;
  if ('done' in x && typeof x.done !== 'boolean') return false;
  if ('skippedResults' in x && x.skippedResults !== 0) return false;
  if ('transaction' in x && typeof x.transaction !== 'string') return false;
  if ('document' in x) {
    const d = x.document;
    if (!d || typeof d !== 'object' || Array.isArray(d) || typeof d.name !== 'string' || typeof coll !== 'string') return false;
    const rest = d.name.slice(DOC_PREFIX.length);
    if (d.name.slice(0, DOC_PREFIX.length) !== DOC_PREFIX || rest.slice(0, coll.length + 1) !== coll + '/' || !/^[^/]+$/.test(rest.slice(coll.length + 1))) return false;
    return !('fields' in d) || (!!d.fields && typeof d.fields === 'object' && !Array.isArray(d.fields));
  }
  return 'readTime' in x;
}
export async function thaJrTrips(env, from, to) {
  if (!validDate(from) || !validDate(to)) throw new PullError('range');
  let r, j;
  try {
    const at = await accessToken(env);
    const body = { structuredQuery: { from: [{ collectionId: 'ext_sand_trips' }], where: { compositeFilter: { op: 'AND', filters: [
      { fieldFilter: { field: { fieldPath: 'date' }, op: 'GREATER_THAN_OR_EQUAL', value: { stringValue: from } } },
      { fieldFilter: { field: { fieldPath: 'date' }, op: 'LESS_THAN_OR_EQUAL', value: { stringValue: to } } }] } }, limit: MATCH.TRIPS_MAX + 1 } };
    r = await fetch(FS + ':runQuery', { method: 'POST', signal: AbortSignal.timeout(20e3), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + at }, body: JSON.stringify(body) });
    j = await r.json();
  } catch (e) { throw new PullError('fetch'); }
  if (r.status !== 200 || !Array.isArray(j) || !j.length) throw new PullError('status');   // ผลว่างที่ถูกต้องยังมีแถว readTime 1 แถวเสมอ
  if (!j.every(function (x) { return queryRowOk(x, 'ext_sand_trips'); })) throw new PullError('body');
  const docs = j.filter(function (x) { return x.document; }).map(function (x) { return x.document; });
  if (docs.length > MATCH.TRIPS_MAX) throw new Reject('limit', 'บิลในช่วงนี้มากเกินไป ลดช่วงวันแล้วลองใหม่');
  const out = [];
  docs.forEach(function (d) {
    const id = d.name.split('/').pop();
    if (id.slice(0, 3) !== 'jr_') return;   // collection นี้มีแต่บิลจิราวัฒน์ (jr_) · อย่างอื่น = ไม่ใช่ของเรื่องนี้
    const f = d.fields || {}, date = fv(f, 'date'), bill = fv(f, 'bill'), plate = fv(f, 'plate'), tons = fv(f, 'tons');
    // ผิดรูป = ไม่ตัดสินจากข้อมูลไม่ครบ (กฎ Firestore บังคับรูปและช่องที่ต้องมีตอนสร้างอยู่แล้ว — ถ้าเจอคือมีคนแก้ด้วยวิธีอื่น)
    if (typeof date !== 'string' || !validDate(date) || typeof bill !== 'string' || !BILL_RE.test(bill) || typeof plate !== 'string' || !plate || plate.length > 30
      || typeof tons !== 'number' || !Number.isFinite(tons) || !(tons > 0 && tons < 1000)) throw new PullError('row');
    if (date < from || date > to) return;
    out.push({ bill: bill, date: date, plate: plate, tons: Math.round(tons * 100) / 100 });
  });
  return out;
}

// ---------- จับคู่ (ฟังก์ชันล้วน · เทสต์ตรงได้) ----------
const partsOf = function (bill) { return bill.split('-').map(Number); };
const t0 = function (j) { const ms = Date.parse(j.created_at || ''); return Number.isFinite(ms) ? ms : -Infinity; };   // ไม่มีเวลา = มาก่อน (ตรวจรูปเวลาแล้วก่อนเรียง)
const dayDiff = function (a, b) { return Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 864e5); };
function jobWhat(j) { const s = [j.material, j.dest || j.label].filter(function (x) { return typeof x === 'string' && x.trim(); }).join(' · '); return s.length > 120 ? s.slice(0, 117) + '...' : s; }
function bad(msg) { const e = new Error(msg); e.matchBad = true; return e; }
// bills: [{bill,date,plate,tons}] (ช่วง from−1..to+1) · jobs: rc_jobs (มี id · ช่วง from−2..to+2) · trucks: rc_config/trucks.items
// opt: { from, to, kw } → { matched, billsNoJob, jobsNoBill, other, unsure, counts } · ข้อมูลรถ/งานผิดรูป = โยน (ไม่ข้ามเงียบ)
export function matchJr(bills, jobs, trucks, opt) {
  const from = opt.from, to = opt.to, kw = (opt.kw || '').trim();
  const inR = function (d) { return d >= from && d <= to; };
  if (!Array.isArray(trucks)) throw bad('trucks');
  const byCore = {}, byDig = {}, byTail = {}, plateOf = {};
  trucks.forEach(function (t) {
    if (!t || typeof t.id !== 'string' || !t.id || typeof t.plate !== 'string' || !t.plate || Object.prototype.hasOwnProperty.call(plateOf, t.id)) throw bad('truck');   // รหัสรถซ้ำ = ค่าตั้งผิด
    plateOf[t.id] = t.plate;
    const c = plateCore(t.plate), d = plateDigits(t.plate), tl = tailOf(t.plate);
    if (c) (byCore[c] = byCore[c] || []).push(t.id);
    if (d.length >= 3) (byDig[d] = byDig[d] || []).push(t.id);
    if (tl.length >= 3) (byTail[tl] = byTail[tl] || []).push(t.id);
  });
  const uniq = function (a) { return Array.from(new Set(a || [])); };
  // บิล → รถรุ่งชัย: ตรงเต็มคันเดียวเท่านั้น · ส่อว่าอาจเป็นรถรุ่งชัยแต่ยืนยันไม่ได้ = "ไม่ชัด" (นับต่อวัน) · ที่เหลือ = รถอื่น (นับต่อวัน)
  const rcBills = [], other = {}, unsure = {};
  bills.slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : partsOf(a.bill)[0] - partsOf(b.bill)[0] || (a.bill < b.bill ? -1 : 1); }).forEach(function (b) {
    const core = plateCore(b.plate), c = uniq(byCore[core]);
    if (core && c.length === 1) { rcBills.push({ b: b, tid: c[0], m: null }); return; }
    const maybe = c.length > 1 || !core || uniq(byDig[plateDigits(b.plate)]).length > 0 || (/^[0-9]{3,4}$/.test(core) && uniq(byTail[core]).length > 0);
    if (!inR(b.date)) return;
    if (maybe) unsure[b.date] = (unsure[b.date] || 0) + 1; else other[b.date] = (other[b.date] || 0) + 1;
  });
  // งาน: ไม่ยกเลิก · มีรถ · ไม่ใช่งานทั่วไป (เหมาวัน) · คำกรอง (เช่น ทราย) ใช้กับการจับตามวัน+ทะเบียน และรายการงานที่ไม่มีบิล
  //   (กันจับบิลทรายเข้ากับงานรับหินของรถคันเดียวกันวันเดียวกัน — เจอจริง 19 พ.ย.) · ตรงเลขบิลไม่ใช้คำกรอง (คนขับพิมพ์เลขบิลเองแล้ว)
  const low = kw.toLowerCase();
  const kwHit = function (j) { return !low || [j.material, j.dest, j.label].some(function (x) { return typeof x === 'string' && x.toLowerCase().indexOf(low) >= 0; }); };
  // ทุกช่องที่มีผลต่อการคัด/จับ/แสดง ต้องถูกชนิด (ตัวกลางเขียนรูปนี้เสมอ) · ผิด = หยุด ไม่เดา
  const optStr = function (v) { return v === null || v === undefined || typeof v === 'string'; };
  const voidOk = function (v) { return v === null || v === undefined || (!!v && typeof v === 'object' && !Array.isArray(v) && typeof v.at === 'string' && isoOpt(v.at) && typeof v.by === 'string' && !!v.by.trim() && typeof v.reason === 'string'); };
  const isoOpt = function (v) {   // วันเวลาต้องมีจริง (30 ก.พ. ที่ Date.parse ปัดไปเดือนถัดไป = ไม่รับ)
    if (v === null || v === undefined) return true;
    if (typeof v !== 'string' || !ISO_RE.test(v)) return false;
    const ms = Date.parse(v); return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 19) === v.slice(0, 19);
  };   // เวลาใช้เรียงลำดับ → ต้องเป็นเวลา ISO จริง
  jobs.forEach(function (j) {
    if (!j || typeof j.id !== 'string' || !validDate(j.job_date) || !optStr(j.truck_id) || JOB_TYPES.indexOf(j.job_type) < 0 || ['active', 'done'].indexOf(j.status) < 0
      || !voidOk(j.void) || !optStr(j.bill_no) || !optStr(j.material) || !optStr(j.dest) || !optStr(j.label)
      || !isoOpt(j.created_at) || !isoOpt(j.end_at)) throw bad('job');
  });
  const JA = jobs.filter(function (j) { return !j.void && typeof j.truck_id === 'string' && j.job_type !== 'ทั่วไป'; })
    .sort(function (a, b) { return a.job_date < b.job_date ? -1 : a.job_date > b.job_date ? 1 : (t0(a) < t0(b) ? -1 : t0(a) > t0(b) ? 1 : (a.id < b.id ? -1 : 1)); });
  const J = JA.filter(kwHit);
  const used = {};
  const pair = function (rb, j, kind) { rb.m = { j: j, kind: kind }; used[j.id] = 1; };
  const billHit = function (rb, j) {
    if (j.truck_id !== rb.tid || Math.abs(dayDiff(j.job_date, rb.b.date)) > 1 || typeof j.bill_no !== 'string') return false;
    const ps = partsOf(rb.b.bill).filter(function (n) { return n >= 100; });   // เลขสั้นกว่า 3 หลักไม่ใช้เทียบ (ชนง่าย)
    const nums = (j.bill_no.match(/\d+/g) || []).filter(function (x) { return x.length >= 3 && x.length <= 12; }).map(Number);
    return ps.some(function (p) { return nums.indexOf(p) >= 0; });
  };
  // 1) ตรงเลขบิลที่คนขับพิมพ์ (รถคันเดียวกันเท่านั้น) · หลายใบ = วันเดียวกันก่อน แล้วเริ่มก่อน
  rcBills.forEach(function (rb) {
    const hit = JA.filter(function (j) { return !used[j.id] && billHit(rb, j); })
      .sort(function (a, b) { return Math.abs(dayDiff(a.job_date, rb.b.date)) - Math.abs(dayDiff(b.job_date, rb.b.date)); });
    if (hit.length) pair(rb, hit[0], 'bill');
  });
  // 2) รถเดียวกัน วันเดียวกัน (ตามลำดับ) · 3) บิล d ↔ งาน d+1 · แล้ว d−1
  const free = function (tid, d) { return J.filter(function (j) { return !used[j.id] && j.truck_id === tid && j.job_date === d; }); };
  const groups = {};
  rcBills.forEach(function (rb) { if (!rb.m) { const k = rb.tid + '|' + rb.b.date; (groups[k] = groups[k] || []).push(rb); } });
  const keys = Object.keys(groups).sort(function (a, b) { const x = a.split('|')[1], y = b.split('|')[1]; return x < y ? -1 : x > y ? 1 : (a < b ? -1 : 1); });
  keys.forEach(function (k) { const g = groups[k], fj = free(k.split('|')[0], k.split('|')[1]); for (let i = 0; i < g.length && i < fj.length; i++) pair(g[i], fj[i], 'day'); });
  [1, -1].forEach(function (off) {
    keys.forEach(function (k) {
      const g = groups[k].filter(function (rb) { return !rb.m; }); if (!g.length) return;
      const fj = free(k.split('|')[0], addDays(k.split('|')[1], off));
      if (off === -1) fj.reverse();   // งานวันก่อน: เอางานที่เริ่มหลังสุดก่อน (ใกล้เวลาบิลที่สุด)
      for (let i = 0; i < g.length && i < fj.length; i++) pair(g[i], fj[i], off === 1 ? 'next' : 'prev');
    });
  });
  // ป้ายหลายตัวเลือก: นับผู้สมัครทั้งสองฝั่งภายใน ±1 วัน (รถเดียวกัน) ไม่ว่าจะถูกจับไปแล้วหรือไม่
  const candJobs = function (rb) { return JA.filter(function (j) { return j.truck_id === rb.tid && Math.abs(dayDiff(j.job_date, rb.b.date)) <= 1 && (kwHit(j) || billHit(rb, j)); }).length; };
  const candBills = function (j) { return rcBills.filter(function (rb) { return rb.tid === j.truck_id && Math.abs(dayDiff(j.job_date, rb.b.date)) <= 1; }).length; };
  // ---------- ผล (ไม่มีเงิน · บิลเฉพาะในช่วง) ----------
  const jobOut = function (j) { return { id: j.id, date: j.job_date, plate: plateOf[j.truck_id] || '(รถที่ถูกลบ)', start: j.created_at || null, end: j.end_at || null, status: j.status === 'active' ? 'active' : 'done', what: jobWhat(j) }; };
  // ทะเบียนที่ส่งออก = ทะเบียนรถรุ่งชัยในค่าตั้ง (ไม่ส่งข้อความดิบจากบิล ซึ่งอาจมีคำอื่นพ่วง)
  const billOut = function (rb) { return { bill: rb.b.bill, date: rb.b.date, plate: plateOf[rb.tid], tons: rb.b.tons }; };
  const shown = rcBills.filter(function (rb) { return inR(rb.b.date); });
  // คู่ที่แสดง = บิลในช่วง หรืองานในช่วง (งานในช่วงที่ถูกบิลวันข้างเคียงจับไป ต้องเห็น ไม่หายไปเฉย ๆ) · outside = บิลอยู่นอกช่วงที่เลือก
  const matched = rcBills.filter(function (rb) { return rb.m && (inR(rb.b.date) || inR(rb.m.j.job_date)); }).map(function (rb) { return Object.assign(billOut(rb), { kind: rb.m.kind, multi: candJobs(rb) > 1 || candBills(rb.m.j) > 1, outside: !inR(rb.b.date), job: jobOut(rb.m.j) }); });
  const billsNoJob = shown.filter(function (rb) { return !rb.m; }).map(billOut);
  const inRange = JA.filter(function (j) { return !used[j.id] && inR(j.job_date); });
  const jobsNoBill = inRange.filter(kwHit).map(jobOut);
  const sum = function (o) { return Object.keys(o).reduce(function (s, k) { return s + o[k]; }, 0); };
  return { matched: matched, billsNoJob: billsNoJob, jobsNoBill: jobsNoBill, other: other, unsure: unsure,
    counts: { bills: shown.length + sum(other) + sum(unsure), rcBills: shown.length, otherBills: sum(other), unsureBills: sum(unsure), matched: matched.length, billsNoJob: billsNoJob.length, jobsNoBill: jobsNoBill.length, jobsHiddenByKw: inRange.length - jobsNoBill.length } };
}

// ---------- คำสั่ง ----------
export const MATCH_COMMANDS = {};
MATCH_COMMANDS['match-jr'] = {
  readOnly: true,
  allow: ['from', 'to', 'kw'],
  paths: function () { return CFG_PATHS.slice(); },
  run: async function (ctx, b) {
    if (!isStaff(ctx.actor)) throw new Reject('forbidden', 'เทียบบิลจิราวัฒน์ได้เฉพาะเจ้าของ/แอดมิน');
    if (!validDate(b.from) || !validDate(b.to) || b.from > b.to) throw new Reject('field', 'ช่วงวันผิด');
    const today = bkkDate(ctx.nowMs);
    if (b.to > today) throw new Reject('field', 'วันสิ้นสุดต้องไม่เกินวันนี้');
    if (b.from < addDays(today, -MATCH.BACK_DAYS)) throw new Reject('field', 'วันที่เก่าเกินไป');
    if (addDays(b.from, MATCH.MAX_DAYS - 1) < b.to) throw new Reject('field', 'เทียบได้ครั้งละไม่เกิน ' + MATCH.MAX_DAYS + ' วัน');
    if (b.kw !== undefined && b.kw !== null && (typeof b.kw !== 'string' || b.kw.length > MATCH.KW_MAX || /[\u0000-\u001f\u007f]/.test(b.kw))) throw new Reject('field', 'คำกรองผิดรูป');
    let bills;
    try { bills = await thaJrTrips(ctx.env, addDays(b.from, -1), addDays(b.to, 1)); }
    catch (e) { if (e instanceof Reject) throw e; throw new Reject('retry', e instanceof PullError && e.message === 'row' ? 'ข้อมูลบิลฝั่งท่าทรายผิดรูป ติดต่อผู้ดูแล' : 'อ่านบิลฝั่งท่าทรายไม่ได้ ลองใหม่อีกครั้ง'); }
    const jobs = [];
    for (let d = addDays(b.from, -2); d <= addDays(b.to, 2); d = addDays(d, 1)) {
      (await tQuery(ctx.env, ctx.tx, 'rc_jobs', { job_date: d }, MATCH.DAY_JOBS)).forEach(function (x) { const j = Object.assign({}, x); j.id = x._id; jobs.push(j); });
    }
    let r;
    try { r = matchJr(bills, jobs, ctx.cfg.trucks, { from: b.from, to: b.to, kw: b.kw || '' }); }
    catch (e) { if (e && e.matchBad) throw new Reject('state', 'ข้อมูลรถหรืองานรุ่งชัยผิดรูป ติดต่อผู้ดูแล'); throw e; }
    return { writes: [], result: Object.assign({ from: b.from, to: b.to, kw: (b.kw || '').trim(), asOf: ctx.now }, r) };
  }
};
