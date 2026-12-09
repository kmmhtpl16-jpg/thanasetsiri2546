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
async function runQuery(env, coll, filters, limit) {
  let r, j;
  try {
    const at = await accessToken(env);
    const where = filters.length === 1 ? filters[0] : { compositeFilter: { op: 'AND', filters: filters } };
    const body = { structuredQuery: { from: [{ collectionId: coll }], where: where, limit: limit + 1 } };
    r = await fetch(FS + ':runQuery', { method: 'POST', signal: AbortSignal.timeout(7e3), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + at }, body: JSON.stringify(body) });
    j = await r.json();
  } catch (e) { throw new WdError(coll + ' fetch'); }
  if (r.status !== 200 || !Array.isArray(j) || !j.length || !j.every(function (x) { return queryRowOk(x, coll); })) throw new WdError(coll + ' ' + r.status);
  const docs = j.filter(function (x) { return x.document; }).map(function (x) { return x.document; });
  if (docs.length > limit) throw new WdError(coll + ' limit');
  return docs;
}
const eq = function (field, s) { return { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: s } } }; };

// คืน { linked:false } = ยังไม่จับคู่ในทะเบียนพนักงานท่าทราย · { linked:true, advanceSt, advanceN, settleSt, settleN } (สตางค์)
// โยน WdError = อ่านไม่ได้/ผิดรูป (ผู้เรียกแสดง "ดูยอดเบิกไม่ได้" แต่ยอดรายได้ยังแสดงตามปกติ)
export async function thaMyWithdrawals(env, rcEmpId, ym) {
  if (typeof rcEmpId !== 'string' || !/^[0-9a-f-]{36}$/.test(rcEmpId) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(ym))) throw new WdError('arg');
  const emps = await runQuery(env, 'employees', [eq('rcEmpId', rcEmpId)], 3);
  if (!emps.length) return { linked: false };
  if (emps.length > 1) throw new WdError('employees dup');
  const thaId = String(emps[0].name || '').split('/').pop();
  if (!thaId) throw new WdError('employees id');
  // หน้าเงินเดือนบันทึก empId = emp.id (รหัสเอกสาร employees) · เทียบ fields.id ด้วยถ้ามี (ต้องตรงกัน)
  const fid = fv(emps[0].fields, 'id');
  if (fid !== undefined && fid !== thaId) throw new WdError('employees id mismatch');
  const docs = await runQuery(env, 'withdrawals', [eq('empId', thaId), eq('month', ym)], MAX);
  // Codex C3 r5 ข้อ 6: รวมเป็นบาทก่อน แล้วปัดเป็นสตางค์ครั้งเดียวตอนท้าย (แบบหน้าเงินเดือนที่รวม amount แล้วค่อยแสดง)
  const raw = { a: 0, s: 0, s15: 0, sEnd: 0 };
  const out = { linked: true, advanceSt: 0, advanceN: 0, settleSt: 0, settleN: 0, settle15St: 0, settle15N: 0, settleEndSt: 0, settleEndN: 0 };
  docs.forEach(function (d) {
    const f = d.fields || {}, amt = fv(f, 'amount'), kind = fv(f, 'kind'), per = fv(f, 'period'), emp = fv(f, 'empId'), mo = fv(f, 'month');
    if (emp !== thaId || mo !== ym) throw new WdError('row key');
    if (typeof amt !== 'number' || !Number.isFinite(amt) || amt < 0 || amt > 10000000) throw new WdError('row amount');
    if (kind !== undefined && kind !== null && typeof kind !== 'string') throw new WdError('row kind');
    if (per !== undefined && per !== null && typeof per !== 'string') throw new WdError('row period');   // Codex C3 r6 ข้อ 1: period ชนิดผิด = ไม่ตอบ
    if (kind === 'settle') {   // งวดตามช่อง period ของหน้าเงินเดือน: '1-15' = งวดวันที่ 15 · '16-end' = งวดสิ้นเดือน · อื่น/ไม่มี = นับแค่ยอดรวม
      raw.s += amt; out.settleN++;
      if (per === '1-15') { raw.s15 += amt; out.settle15N++; } else if (per === '16-end') { raw.sEnd += amt; out.settleEndN++; }
    } else { raw.a += amt; out.advanceN++; }
  });
  out.advanceSt = Math.round(raw.a * 100); out.settleSt = Math.round(raw.s * 100); out.settle15St = Math.round(raw.s15 * 100); out.settleEndSt = Math.round(raw.sEnd * 100);
  if (!Number.isSafeInteger(out.advanceSt) || !Number.isSafeInteger(out.settleSt) || !Number.isSafeInteger(out.settle15St) || !Number.isSafeInteger(out.settleEndSt)) throw new WdError('sum');
  return out;
}
export { WdError };
