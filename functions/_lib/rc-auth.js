// rc-auth.js — ตัวตนของผู้เรียก API รุ่งชัย (แบบข้อ 4, 13.1) · ขั้น B2a 26 พ.ย. 69
// ตัวตนมาจากบัตร Firebase เท่านั้น: uid = 'rc_' + rc_emp · claims rc_emp, rc_sid (สตริง) · ไม่มี tha_role (บัตรท่าทรายใช้ไม่ได้)
// บทบาท/สถานะ อ่านจาก rc_employees ปัจจุบัน และเครื่องจาก rc_sessions ปัจจุบัน "ในธุรกรรมเดียวกับการเขียน" (checkActor)
// ไม่รับ emp_id / บทบาท จาก body เด็ดขาด
import { verifyIdToken, originOk, readBody } from './tha-auth.js';
import { Reject, normIso } from './rc-store.js';

const EMP_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SID_RE = /^[A-Za-z0-9_-]{16,64}$/;

// ขั้นแรก (นอกธุรกรรม): ตรวจลายเซ็น/อายุบัตร + รูปแบบ claim · คืน { uid, emp, sid }
export async function rcToken(env, request) {
  const h = request.headers.get('Authorization') || '';
  const m = /^Bearer (\S{20,4096})$/.exec(h);
  if (!m) throw new Reject('auth', 'ไม่มีบัตรผ่าน');
  const p = await verifyIdToken(env, m[1]);
  if (!p) throw new Reject('auth', 'บัตรผ่านไม่ถูกต้องหรือหมดอายุ');
  if (p.tha_role !== undefined) throw new Reject('auth', 'บัตรท่าทรายใช้กับระบบรุ่งชัยไม่ได้');
  const emp = p.rc_emp, sid = p.rc_sid;
  if (typeof emp !== 'string' || !EMP_RE.test(emp) || typeof sid !== 'string' || !SID_RE.test(sid)) throw new Reject('auth', 'บัตรผ่านไม่ใช่ของระบบรุ่งชัย');
  if (p.sub !== 'rc_' + emp) throw new Reject('auth', 'บัตรผ่านไม่ตรงตัวคน');
  return { uid: p.sub, emp: emp, sid: sid };
}
export function actorPaths(t) { return ['rc_sessions/' + t.sid, 'rc_employees/' + t.emp]; }
// ขั้นสอง (ในธุรกรรม): docs = ผล tGet ที่มี actorPaths · คืน { emp, sid, role }
// เวลา: ต้องเป็น ISO UTC รูปแบบเดียว (ค่าที่ Firestore timestampValue คืน) แปลงเป็นตัวเลขก่อนเทียบ · ผิดรูป/หาย = ไม่ผ่าน
export function isoMs(v) {
  try { return Date.parse(normIso(v, 'เวลา')); } catch (e) { return NaN; }   // วันที่ต้องมีจริง (30 ก.พ. = ไม่ผ่าน)
}
export function checkActor(t, docs, nowIso) {
  const s = docs['rc_sessions/' + t.sid], e = docs['rc_employees/' + t.emp];
  const now = isoMs(nowIso), exp = s ? isoMs(s.expires_at) : NaN;
  if (!Number.isFinite(now)) throw new Error('nowIso ผิดรูป');
  if (!s || s.emp_id !== t.emp || s.revoked !== false || s.pending_approval !== false || !Number.isFinite(exp) || !(exp > now)) throw new Reject('session', 'เครื่องนี้ยังไม่ได้รับอนุมัติหรือถูกยกเลิกแล้ว');
  if (!e || e.status !== 'active') throw new Reject('inactive', 'บัญชีนี้ถูกปิดใช้งาน');
  if (['owner', 'admin', 'driver'].indexOf(e.role) < 0) throw new Reject('inactive', 'บทบาทไม่ถูกต้อง');
  return { emp: t.emp, sid: t.sid, uid: t.uid, role: e.role, name: e.name };
}
export function isStaff(a) { return a.role === 'owner' || a.role === 'admin'; }
export function isOwner(a) { return a.role === 'owner'; }

// อ่านคำขอ: ต้องมาจากหน้าเว็บโดเมนเดียว + JSON ไม่เกินขนาด
export async function rcBody(request, env, maxBytes) {
  if (request.method !== 'POST') throw new Reject('method', 'ใช้ POST เท่านั้น');
  if (!originOk(request, env)) throw new Reject('origin', 'ที่มาของคำขอไม่ถูกต้อง');
  const b = await readBody(request, maxBytes || 16384);
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Reject('body', 'ข้อมูลที่ส่งมาไม่ถูกต้อง');
  return b;
}
// allowlist: ช่องที่ส่งมาต้องอยู่ในรายการเท่านั้น (เกิน = ตีกลับพร้อมชื่อช่อง)
export function only(body, allowed) {
  const extra = Object.keys(body).filter(function (k) { return allowed.indexOf(k) < 0; });
  if (extra.length) {   // บอกชื่อช่องแบบตัดสั้น (ข้อความไว้แสดงเป็นตัวหนังสือเท่านั้น ห้ามแทรกเป็น HTML)
    const names = extra.slice(0, 10).map(function (k) { return String(k).replace(/[^A-Za-z0-9_]/g, '?').slice(0, 40); });
    throw new Reject('field', 'ส่งช่องที่ไม่อนุญาต: ' + names.join(', '), { fields: names });
  }
  return body;
}
