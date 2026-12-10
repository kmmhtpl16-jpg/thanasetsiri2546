// rc-wd.js — ยอดที่เบิกแล้วของคนขับ (แท็บ "ยอดของฉัน") · 4 ธ.ค. 69 · คุณหลิงเลือก "แยก 2 บรรทัด" (เบิกกลางเดือน / จ่ายปิดงวด)
// อ่านอย่างเดียวจากหน้าเบิกเงินเดือนท่าทราย (โปรเจกต์ Firestore เดียวกัน · service account · นอกธุรกรรม แบบ rc-tank อ่าน fuel_out)
//   1) employees ที่ rcEmpId == คนขับในบัตร (ต้องมี 0 หรือ 1 คน · มากกว่า = ไม่ตอบ กันโชว์ยอดของคนอื่น)
//   2) withdrawals ที่ empId == คนนั้น และ month == เดือนที่ขอ (ช่อง month เดียวกับที่หน้าเงินเดือนใช้)
//   แยกแบบหน้าเงินเดือน: kind === 'settle' = จ่ายปิดงวด (แยกงวดวันที่ 15 / สิ้นเดือน ตามช่อง period · คุณหลิงขอ 4 ธ.ค.) · อย่างอื่น = เบิกกลางเดือน
// ตอบแค่ยอดรวม + จำนวนครั้ง (ไม่ส่งหมายเหตุ/ผู้บันทึก/รหัสพนักงานท่าทรายออกไป) · ข้อมูลผิดรูป = ไม่ตอบ (ไม่เดายอดเงิน)
import { accessToken } from './tha-auth.js';
import { queryRowOk } from './rc-match.js';

const FS = 'https://firestore.googleapis.com/v1/projects/thanasetsiri2546-20cb6/databases/(default)/documents';
const MAX = 200;
class WdError extends Error {}

function fv(f, k) {
  const v = f && f[k]; if (!v) return undefined;
  if ('stringValue' in v) return v.stringValue;
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  return { bad: true };
}
async function runQuery(env, coll, filters, limit, fields, ms) {
  let r, j;
  try {
    const at = await accessToken(env);
    const where = filters.length === 1 ? filters[0] : { compositeFilter: { op: 'AND', filters: filters } };
    const sq = { from: [{ collectionId: coll }], where: where, limit: limit + 1 };
    if (fields) sq.select = { fields: fields.map(function (f) { return { fieldPath: f }; }) };   // ไม่ดึงรูปสลิป (ใหญ่) ตอนค้นรายการ
    const body = { structuredQuery: sq };
    r = await fetch(FS + ':runQuery', { method: 'POST', signal: AbortSignal.timeout(ms || 7e3), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + at }, body: JSON.stringify(body) });
    j = await r.json();
  } catch (e) { throw new WdError(coll + ' fetch'); }
  if (r.status !== 200 || !Array.isArray(j) || !j.length || !j.every(function (x) { return queryRowOk(x, coll); })) throw new WdError(coll + ' ' + r.status);
  const docs = j.filter(function (x) { return x.document; }).map(function (x) { return x.document; });
  if (docs.length > limit) throw new WdError(coll + ' limit');
  return docs;
}
const eq = function (field, s) { return { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: s } } }; };
// ช่อง emps ของสลิป = รายชื่อ (รหัสพนักงานท่าทราย) ที่เจ้าของติ๊กว่าสลิปนี้เป็นของใคร · ผิดรูป = null (ไม่ถือว่ามีชื่อ)
function strArr(f, k) {
  const v = f && f[k]; if (!v || !v.arrayValue) return null;
  const a = v.arrayValue.values || [];
  if (a.length > 50 || !a.every(function (x) { return x && typeof x.stringValue === 'string' && x.stringValue.length > 0 && x.stringValue.length <= 64; })) return null;
  return a.map(function (x) { return x.stringValue; });
}
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const SLIP_ID_RE = /^[A-Za-z0-9]{1,40}$/;
// หารหัสพนักงานท่าทรายของคนขับในบัตร (0 = ยังไม่จับคู่ · >1 = ไม่ตอบ กันโชว์ของคนอื่น)
async function thaEmpOf(env, rcEmpId) {
  const emps = await runQuery(env, 'employees', [eq('rcEmpId', rcEmpId)], 3);
  if (!emps.length) return null;
  if (emps.length > 1) throw new WdError('employees dup');
  const thaId = String(emps[0].name || '').split('/').pop();
  if (!thaId || !/^[A-Za-z0-9_-]{1,64}$/.test(thaId)) throw new WdError('employees id');   // รหัสพนักงานท่าทราย (เช่น e1733...) · ใช้เทียบ/ค้นเท่านั้น ไม่ต่อใน URL
  const fid = fv(emps[0].fields, 'id');
  if (fid !== undefined && fid !== thaId) throw new WdError('employees id mismatch');
  return thaId;
}

// คืน { linked:false } = ยังไม่จับคู่ในทะเบียนพนักงานท่าทราย · { linked:true, advanceSt, advanceN, settleSt, settleN } (สตางค์)
// โยน WdError = อ่านไม่ได้/ผิดรูป (ผู้เรียกแสดง "ดูยอดเบิกไม่ได้" แต่ยอดรายได้ยังแสดงตามปกติ)
export async function thaMyWithdrawals(env, rcEmpId, ym, deadlineMs) {
  if (typeof rcEmpId !== 'string' || !/^[0-9a-f-]{36}$/.test(rcEmpId) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(ym))) throw new WdError('arg');
  // หน้าเงินเดือนบันทึก empId = emp.id (รหัสเอกสาร employees) · เทียบ fields.id ด้วยถ้ามี (ต้องตรงกัน)
  const thaId = await thaEmpOf(env, rcEmpId);
  if (!thaId) return { linked: false };
  const docs = await runQuery(env, 'withdrawals', [eq('empId', thaId), eq('month', ym)], MAX);
  // Codex C3 r5 ข้อ 6: รวมเป็นบาทก่อน แล้วปัดเป็นสตางค์ครั้งเดียวตอนท้าย (แบบหน้าเงินเดือนที่รวม amount แล้วค่อยแสดง)
  const raw = { a: 0, s: 0, s15: 0, sEnd: 0 };
  const out = { linked: true, advanceSt: 0, advanceN: 0, settleSt: 0, settleN: 0, settle15St: 0, settle15N: 0, settleEndSt: 0, settleEndN: 0, items: [], slips: null };
  docs.forEach(function (d) {
    const f = d.fields || {}, amt = fv(f, 'amount'), kind = fv(f, 'kind'), per = fv(f, 'period'), emp = fv(f, 'empId'), mo = fv(f, 'month');
    if (emp !== thaId || mo !== ym) throw new WdError('row key');
    if (typeof amt !== 'number' || !Number.isFinite(amt) || amt < 0 || amt > 10000000) throw new WdError('row amount');
    if (kind !== undefined && kind !== null && typeof kind !== 'string') throw new WdError('row kind');
    if (per !== undefined && per !== null && typeof per !== 'string') throw new WdError('row period');   // Codex C3 r6 ข้อ 1: period ชนิดผิด = ไม่ตอบ
    const dt = fv(f, 'date');
    // r1 9 ธ.ค.: รายการทีละครั้ง (วันที่ + ยอด + ชนิด) ไม่ส่งหมายเหตุ/ผู้บันทึก · วันที่ผิดรูป/ไม่มี = d '' (ยอดยังนับ) · จ่ายปิดงวดอาจลงวันที่ต้นเดือนถัดไปได้
    out.items.push({ d: (typeof dt === 'string' && DATE_RE.test(dt)) ? dt : '', st: Math.round(amt * 100), k: kind === 'settle' ? 's' : 'a', p: (per === '1-15' || per === '16-end') ? per : '' });
    if (kind === 'settle') {   // งวดตามช่อง period ของหน้าเงินเดือน: '1-15' = งวดวันที่ 15 · '16-end' = งวดสิ้นเดือน · อื่น/ไม่มี = นับแค่ยอดรวม
      raw.s += amt; out.settleN++;
      if (per === '1-15') { raw.s15 += amt; out.settle15N++; } else if (per === '16-end') { raw.sEnd += amt; out.settleEndN++; }
    } else { raw.a += amt; out.advanceN++; }
  });
  out.advanceSt = Math.round(raw.a * 100); out.settleSt = Math.round(raw.s * 100); out.settle15St = Math.round(raw.s15 * 100); out.settleEndSt = Math.round(raw.sEnd * 100);
  if (!Number.isSafeInteger(out.advanceSt) || !Number.isSafeInteger(out.settleSt) || !Number.isSafeInteger(out.settle15St) || !Number.isSafeInteger(out.settleEndSt)) throw new WdError('sum');
  out.items.sort(function (x, y) { return x.d < y.d ? -1 : x.d > y.d ? 1 : 0; });
  // สลิปที่เจ้าของติดชื่อคนนี้ไว้ (เดือนเดียวกัน) · ไม่ส่งรูป ส่งแค่รหัส+วันที่ · อ่านไม่ได้ = slips null (ยอดเบิกยังแสดงได้)
  // Codex r1 ข้อ 3: ค้นสลิปช้า/ล้ม ต้องไม่ทำให้ยอดเบิกหาย → จำกัด 3 วิ แยกจากยอดเบิก
  // Codex r2 ข้อ 1: ใช้เวลาที่เหลือก่อนเส้นตายของผู้เรียก (เผื่อ 300 มิลลิวินาที) · เหลือไม่พอ = ไม่ค้นสลิปเลย คืนยอดเบิกทันที
  const left = Math.min(3e3, (Number.isFinite(deadlineMs) ? deadlineMs : Date.now() + 3e3) - Date.now() - 300);
  if (left < 500) { out.slips = null; return out; }
  let tmr = null;
  try { out.slips = await Promise.race([mySlips(env, thaId, ym, left), new Promise(function (res, rej) { tmr = setTimeout(function () { rej(new Error('slips timeout')); }, left); })]); }
  catch (e) { out.slips = null; } finally { if (tmr) clearTimeout(tmr); }
  return out;
}
async function mySlips(env, thaId, ym, ms) {
  // Codex r1 ข้อ 1: ค้นเฉพาะเดือนที่ขอ (ดัชนีช่องเดียว month มีอยู่แล้ว ไม่ต้องสร้างดัชนีใหม่) แล้วกรองชื่อในเครื่องตัวกลาง · ไม่ดึงรูป
  const docs = await runQuery(env, 'wd_slips', [eq('month', ym)], 400, ['date', 'month', 'cycle', 'emps'], ms);
  const out = [];
  docs.forEach(function (d) {
    const id = String(d.name || '').split('/').pop(), f = d.fields || {};
    const emps = strArr(f, 'emps'), mo = fv(f, 'month'), dt = fv(f, 'date'), cy = fv(f, 'cycle');
    if (!SLIP_ID_RE.test(id) || !emps || emps.indexOf(thaId) < 0) return;   // ต้องมีชื่อคนนี้จริง (ไม่เชื่อผลค้นอย่างเดียว)
    if (mo !== ym) return;
    // Codex r1 ข้อ 5: สลิปตามงวดต้องเป็นงวดของเดือนนี้ · cycle ผิดรูป/คนละเดือน = ไม่นับเป็นสลิปงวด (ใช้วันที่แทน)
    const cm = (typeof cy === 'string') ? /^cyc_(\d{4}-\d{2})_(1-15|16-end)$/.exec(cy) : null;
    const c = (cm && cm[1] === ym) ? cm[2] : '';
    out.push({ id: id, d: (typeof dt === 'string' && DATE_RE.test(dt)) ? dt : '', c: c });
  });
  out.sort(function (x, y) { return x.d < y.d ? -1 : x.d > y.d ? 1 : (x.id < y.id ? -1 : 1); });
  return out;   // Codex r2 ข้อ 2: ไม่ตัดเงียบ (ทั้งเดือนจำกัด 400 ใบอยู่แล้ว · เกิน = slips null → หน้าคนขับบอกว่าดูสลิปไม่ได้)
}
// รูปสลิป 1 ใบ (คนขับกดดู) — ต้องมีชื่อคนในบัตรอยู่ใน emps ของสลิปนั้น · ไม่มี/ไม่ใช่ของตัวเอง = ตอบเหมือนกัน (ไม่บอกว่ามีใบนี้อยู่)
export async function thaMySlip(env, rcEmpId, slipId) {
  if (typeof rcEmpId !== 'string' || !/^[0-9a-f-]{36}$/.test(rcEmpId) || typeof slipId !== 'string' || !SLIP_ID_RE.test(slipId)) throw new WdError('arg');
  const thaId = await thaEmpOf(env, rcEmpId);
  if (!thaId) return null;
  let r, j;
  try {
    const at = await accessToken(env);
    const mask = ['img', 'emps', 'w', 'h'].map(function (f) { return 'mask.fieldPaths=' + f; }).join('&');
    r = await fetch(FS + '/wd_slips/' + slipId + '?' + mask, { signal: AbortSignal.timeout(7e3), headers: { Authorization: 'Bearer ' + at } });
    j = await r.json();
  } catch (e) { throw new WdError('slip fetch'); }
  if (r.status === 404) return null;
  if (r.status !== 200 || !j || typeof j !== 'object' || String(j.name || '').split('/').pop() !== slipId || !/\/documents\/wd_slips\/[^/]+$/.test(String(j.name || ''))) throw new WdError('slip ' + r.status);
  const f = j.fields || {}, emps = strArr(f, 'emps');
  if (!emps || emps.indexOf(thaId) < 0) return null;
  const img = fv(f, 'img');
  if (typeof img !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(img) || img.length > 1500000) throw new WdError('slip img');
  const w = fv(f, 'w'), h = fv(f, 'h');
  return { img: img, w: (typeof w === 'number' && w > 0 && w < 10000) ? Math.round(w) : 0, h: (typeof h === 'number' && h > 0 && h < 10000) ? Math.round(h) : 0 };
}
export { WdError };
