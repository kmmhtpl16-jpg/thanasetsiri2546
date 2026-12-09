// rc-scan.js — อ่านทีละหน้าแบบหมุนเวียน + cursor + ความคืบหน้า (ย้ายออกจาก rc-cron.js ตรงตัว · C2 r3 1 ธ.ค. 69)
// แยกไฟล์เพื่อตัดวง import rc-tg/rc-road ↔ rc-cron (ตัวรวมไฟล์ C2 ไม่รับ import วงกลมแล้ว) · rc-cron ส่งต่อชื่อเดิม (export { ... }) ให้ผู้เรียกเดิม
import { withTx5, tGet, tQuery, wSet } from './rc-store.js';

// ---------- อ่านทีละหน้าแบบหมุนเวียน ----------
// อ่านต่อจาก cursor ของรอบก่อน · ถึงท้ายแล้ว = วนกลับต้นรอบถัดไป · ขนาดหน้า = จำนวนที่งานนั้นทำได้ต่อรอบ (revoke/photo ทำทุกรายการที่อ่าน)
// → ทุกรายการได้ทำภายใน ceil(N/หน้า) รอบ ไม่ว่ารายการต้นแถวจะค้างแค่ไหน · outbox: รายการที่ทำแล้วออกจากสถานะเสมอ (sent/dead หรือ tries+1 จนครบ 5) จึงไม่ค้างบังแถว
// cursor เก็บใน rc_config/cursor_<งาน> (เอกสารแยกต่องาน) · บันทึกท้ายรอบตามความคืบหน้าจริง (ดู progress) · Worker ถูกตัดกลางรายการ = cursor ไม่บันทึก รอบหน้าอ่านหน้าเดิม (ทำซ้ำได้ไม่เสียหาย)
export async function scan(env, tx, coll, status, limit, cur, next, extra) {
  const key = coll + '.' + status, after = typeof cur[key] === 'string' ? cur[key] : '';
  const eq = Object.assign({ status: status }, extra || {});
  const L = await tQuery(env, tx, coll, eq, limit, { upTo: true, after: after || undefined });
  next[key] = L.more ? L[L.length - 1]._id : '';   // ถึงท้ายแถว = หน้าสั้น แล้ววนกลับต้นในรอบถัดไป (ไม่เติมจากต้นแถว → ลำดับในหน้าเรียงตามชื่อเสมอ cursor เดินทางเดียว)
  return L;
}
export async function cursorRead(env, tx, name) { const p = 'rc_config/cursor_' + name, d = (await tGet(env, tx, [p]))[p]; const o = {}; if (d) Object.keys(d).forEach(function (k) { if (k[0] !== '_') o[k] = d[k]; }); return o; }
export async function cursorSave(env, name, next) { await withTx5(env, async function () { return { writes: [wSet('rc_config/cursor_' + name, next)], result: null }; }); }
// ความคืบหน้าต่อรายการ: วนทำตามลำดับหน้า (ต่อสถานะเรียงตามชื่อเอกสาร) · เริ่มรายการ = นับว่าพิจารณาแล้ว (หยุดได้แค่ก่อนเริ่มรายการ)
// หยุดกลางหน้า → cursor ของสถานะนั้น = รายการสุดท้ายที่เริ่มแล้ว (รอบหน้าต่อจากนั้น ไม่วนหน้าเดิม) · สถานะที่ยังไม่เริ่ม = cursor เดิม · ทำครบ = หน้าถัดไป
// สลับสถานะทีละรายการ (round-robin) → ทุกสถานะได้เริ่มรายการทุกรอบที่มีเวลาพอ ≥ 1 รายการต่อสถานะ · ลำดับภายในสถานะยังตามหน้า (progress ใช้ได้)
// เริ่มจากสถานะที่ต่างกันในแต่ละรอบ: หมุนตามตัวนับรอบของงานนั้น (rot ในเอกสาร cursor · +1 ทุกรอบที่บันทึก) ไม่ผูกกับเวลา
//   → แม้มีเวลาแค่ 1 รายการต่อรอบ ทุกสถานะได้เริ่มภายใน 'จำนวนสถานะ' รอบที่จบปกติ (ใช้ได้ทั้งงานทุก 5 นาทีและงานวันละครั้ง)
export function interleave(arrs, rot) {
  const out = [], off = (Number.isSafeInteger(rot) && rot > 0 ? rot : 0) % arrs.length, max = Math.max.apply(null, arrs.map(function (a) { return a.length; }).concat([0]));
  for (let i = 0; i < max; i++) for (let j = 0; j < arrs.length; j++) { const a = arrs[(j + off) % arrs.length]; if (a[i]) out.push(a[i]); }
  return out;
}
export function progress(cur, next, list) {
  const cnt = {}, n = {}, last = {};
  list.forEach(function (x) { cnt[x.k] = (cnt[x.k] || 0) + 1; });
  return {
    start: function (x) { last[x.k] = x.id; n[x.k] = (n[x.k] || 0) + 1; },
    cursor: function () { const o = {}; Object.keys(next).forEach(function (k) { o[k] = (n[k] || 0) >= (cnt[k] || 0) ? next[k] : (last[k] || (typeof cur[k] === 'string' ? cur[k] : '')); }); return o; }
  };
}
