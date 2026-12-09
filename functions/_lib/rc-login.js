// rc-login.js — ล็อกอินระบบรุ่งชัย: PIN รายคน + เครื่องที่เจ้าของอนุมัติ (แบบข้อ 4, 13.1, 13.14) · ขั้น B2e 26 พ.ย. 69
//
// ขั้นตอน (ไม่ต้องมีบัตร — /api/rc-login/<step>):
//   start : เครื่องสุ่ม secret เอง ส่ง { emp_id, pin, secret_hash, label } → PIN ถูก = สร้างคำขอเครื่อง (รออนุมัติ 24 ชม.)
//           ไม่มีรหัสจับคู่แล้ว (คุณหลิงเลือก 3 ธ.ค. 69): เจ้าของกดอนุมัติหลังคนขับโทรยืนยัน · คนเดียวมีคำขอค้าง > 1 = อนุมัติไม่ได้ ต้องปฏิเสธให้เหลือ 1
//   claim : (คุณหลิงเลือก 4 ธ.ค. 69) คนขับที่ยังไม่มี PIN เลือกชื่อตัวเอง + ตั้ง PIN เอง → สร้างคำขอเครื่องแบบ "ตั้ง PIN ครั้งแรก" (PIN เก็บเป็น salt+hash ในคำขอ ฝั่งเซิร์ฟเวอร์เท่านั้น)
//           PIN มีผลเมื่อเจ้าของกดอนุมัติเท่านั้น (ธุรกรรมเดียว: ตรวจซ้ำว่ายังไม่มีใครรับชื่อ → เขียน rc_auth + อนุมัติเครื่อง) · เฉพาะบทบาทคนขับ (เจ้าของ/แอดมินใช้ตั้งระบบ/เจ้าของตั้งให้)
//   names : รายชื่อ + สถานะ st = 'pin' (มี PIN แล้ว → ทาง "เคยเข้าแล้ว/เปลี่ยนมือถือ") · 'free' (คนขับยังไม่มี PIN → ตั้งเอง) · 'none' (เจ้าของ/แอดมินยังไม่มี PIN)
//   token : เครื่องส่ง { sid, secret } → hash ตรง + อนุมัติแล้ว + ไม่ถูกยกเลิก + ไม่หมดอายุ + คน active → ออก custom token (uid rc_<emp>, claims rc_emp/rc_sid)
// คำสั่งเจ้าของ (มีบัตร — /api/rc/<cmd>): pin-set · pin-clear (ล้าง PIN ให้คนขับตั้งเองใหม่) · device-approve · device-reject · device-revoke · device-logout (เครื่องตัวเอง) · emp-add · emp-set · devices-list
//
// การเก็บ PIN: HMAC-SHA256(RC_PIN_PEPPER, 'rc|' + salt + ':' + pin) — แทน PBKDF2 รอบสูงในแบบ เพราะ Cloudflare Functions จำกัด CPU ต่อคำขอ
//   ความปลอดภัยมาจาก pepper ที่อยู่แค่ใน Cloudflare secret (ฐานรั่วอย่างเดียวเดา PIN ไม่ได้) + ตัวจำกัดการเดา 3 ชั้น
// ตัวจำกัดการเดา (นับในธุรกรรมเดียวกับการตรวจ PIN): ต่อคน 5 ครั้ง = ล็อก 15 นาที (ครั้งถัดไป 60 นาที) · ต่อ IP 20 ครั้ง/ชม. = ล็อก 1 ชม.
//   · ทั้งระบบ 50 ครั้ง/10 นาที = ปิดล็อกอินด้วย PIN 30 นาที + แจ้ง Telegram · ล็อกอยู่ = ไม่ตรวจ PIN เลย
import { json, originOk, readBody, clientIp, sha256hex, safeEq, randomHex, randomPin, weakPin, customToken, accessToken, FB_PROJECT } from './tha-auth.js';
import { Reject, withTx5, tGet, tQuery, wSet, wLog } from './rc-store.js';
import { isOwner } from './rc-auth.js';
import { validDate, str } from './rc-jobs.js';
import { pushEnq, pushKick, oneLine } from './rc-push.js';

const EMP_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SID_RE = /^[A-Za-z0-9_-]{16,64}$/;   // เท่ากับ rc-auth (เครื่องใหม่ = 32 ตัว)
const HEX64 = /^[0-9a-f]{64}$/;
const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const LIMITS = { EMP_FAILS: 5, EMP_LOCK1: 15 * MIN, EMP_LOCK2: HOUR, IP_FAILS: 20, IP_WIN: HOUR, IP_LOCK: HOUR, G_FAILS: 50, G_WIN: 10 * MIN, G_LOCK: 30 * MIN, REQ_TTL: DAY, SESSION_TTL: 365 * DAY, ROTATE_AFTER: 30 * DAY, ROTATE_HARD: 37 * DAY, MAX_PENDING: 3, SID_FAILS: 10, SID_LOCK: 15 * MIN };
// มีบัญชี Firebase ของ uid นี้ไหม — ตอบ false เฉพาะเมื่อ Firebase ตอบสำเร็จ (200 + JSON object) และไม่มี users · อย่างอื่น = โยน error (ไม่เดาว่าไม่มี)
export async function rcUserExists(env, uid) {
  const at = await accessToken(env);
  const r = await fetch('https://identitytoolkit.googleapis.com/v1/projects/' + FB_PROJECT + '/accounts:lookup', { method: 'POST', signal: AbortSignal.timeout(20e3), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + at }, body: JSON.stringify({ localId: [uid] }) });
  if (r.status !== 200) throw new Error('lookup ' + r.status);
  const j = await r.json();
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('lookup bad body');
  // ไม่มีบัญชี = คำตอบถูกรูปของ Google ที่มี kind และไม่มี users เท่านั้น · อย่างอื่น (เช่น {} หรือ users ว่าง) = ไม่รู้ → error
  if (j.users === undefined) { if (j.kind === 'identitytoolkit#GetAccountInfoResponse') return false; throw new Error('lookup bad body'); }
  if (!Array.isArray(j.users) || !j.users.length) throw new Error('lookup bad users');
  // มีสมาชิก = ต้องเป็นบัญชีของ uid นี้พอดีทุกตัว · ผิดรูป/uid ไม่ตรง = ไม่รู้ → error
  if (!j.users.every(function (u) { return u && typeof u === 'object' && !Array.isArray(u) && u.localId === uid; })) throw new Error('lookup bad user');
  return true;
}
// ตัด refresh token ของ uid (เขียน validSince = since ที่กำหนดเอง ให้บันทึก "เวลาที่ตั้งใจส่ง" ลงคิวได้ก่อนส่งจริง)
export async function rcRevoke(env, uid, since) {
  const at = await accessToken(env);
  const r = await fetch('https://identitytoolkit.googleapis.com/v1/projects/' + FB_PROJECT + '/accounts:update', { method: 'POST', signal: AbortSignal.timeout(20e3), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + at }, body: JSON.stringify({ localId: uid, validSince: String(since) }) });
  if (!r.ok) throw new Error('revoke fail ' + r.status);
  return since;
}
export function deviceLimit(role) { return role === 'owner' || role === 'admin' ? 3 : 1; }

function pepper(env) { const p = env.RC_PIN_PEPPER || ''; if (p.length < 32) throw new Error('RC_PIN_PEPPER not set'); return p; }
async function pinHashRc(env, salt, pin) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pepper(env)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('rc|' + salt + ':' + pin));
  return Array.from(new Uint8Array(sig)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}
function newSid() { const a = new Uint8Array(24); crypto.getRandomValues(a); return btoa(String.fromCharCode.apply(null, a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
// ชื่อเครื่องที่ผู้ขอพิมพ์เอง: บรรทัดเดียว ไม่มีอักขระควบคุม/สลับทิศ/ล่องหน (Codex CLAIM r2 ข้อ 4 · กันข้อความหลอกใน Telegram)
function cleanLabel(t) { return Array.from(String(t)).map(function (c) { const n = c.codePointAt(0); return (n < 32 || (n >= 127 && n <= 159) || (n >= 0x200b && n <= 0x200f) || (n >= 0x2028 && n <= 0x202e) || (n >= 0x2060 && n <= 0x206f) || n === 0xfeff) ? ' ' : c; }).join('').replace(/[<>&]/g, '').replace(/\s+/g, ' ').trim(); }
const ms = function (iso) { const n = Date.parse(iso || ''); return Number.isFinite(n) ? n : 0; };
const isoAt = function (t) { return new Date(t).toISOString(); };

// ---------- ตัวจำกัดการเดา ----------
function g(doc) { return doc || { fails: 0, lock_until: null, level: 0, win_start: null }; }
function lockedUntil(doc, now) { const u = ms(doc && doc.lock_until); return u > now ? u : 0; }
function failEmp(d, now) { d = Object.assign({}, g(d)); d.fails = (d.fails || 0) + 1; if (d.fails >= LIMITS.EMP_FAILS) { d.level = (d.level || 0) + 1; d.lock_until = isoAt(now + (d.level >= 2 ? LIMITS.EMP_LOCK2 : LIMITS.EMP_LOCK1)); d.fails = 0; } d.at = isoAt(now); return d; }
function failWin(d, now, win, cap, lock) { d = Object.assign({}, g(d)); if (!d.win_start || ms(d.win_start) + win < now) { d.win_start = isoAt(now); d.fails = 0; } d.fails = (d.fails || 0) + 1; let tripped = false; if (d.fails >= cap) { d.lock_until = isoAt(now + lock); d.fails = 0; d.win_start = isoAt(now); tripped = true; } d.at = isoAt(now); return { d: d, tripped: tripped }; }

// ---------- ทางเข้าไม่ต้องมีบัตร ----------
export async function onLoginRequest(context, step) {
  const { request, env } = context;
  try {
    if (request.method !== 'POST') return json({ ok: false, error: 'use POST' }, 405);
    if (!originOk(request, env)) return json({ ok: false, code: 'origin', error: 'ที่มาของคำขอไม่ถูกต้อง' }, 403);
    const b = await readBody(request, 4096);
    if (!b || typeof b !== 'object' || Array.isArray(b)) return json({ ok: false, code: 'body', error: 'ข้อมูลไม่ถูกต้อง' }, 400);
    if (env && env.RC_FREEZE === '1' && (step === 'start' || step === 'setup' || step === 'claim')) return json({ ok: false, code: 'frozen', error: 'ระบบปิดรับข้อมูลชั่วคราว ติดต่อเจ้าของ' }, 423);   // บัตรของเครื่องเดิมยังออกได้ (อ่านอย่างเดียว)
    if (step === 'start') return await loginStart(env, request, b, context);
    if (step === 'claim') return await loginClaim(env, request, b, context);
    if (step === 'token') return await loginToken(env, request, b);
    if (step === 'names') return await loginNames(env, b);
    if (step === 'setup') return await loginSetup(env, request, b);
    if (step === 'cancel') return await loginCancel(env, b);
    return json({ ok: false, code: 'not_found', error: 'ไม่มีขั้นตอนนี้' }, 404);
  } catch (e) {
    if (e instanceof Reject) return json({ ok: false, code: e.code, error: e.message }, e.code === 'retry' ? 503 : 400);
    return json({ ok: false, code: 'server', error: 'ระบบขัดข้อง ลองใหม่อีกครั้ง' }, 500);
  }
}

// ตั้งระบบครั้งแรก (เตรียมขั้น C · 30 พ.ย. 69 · แก้ตาม Codex C0 r1): ข้อมูลที่ย้ายมาไม่มี PIN ใครเลย และ pin-set ต้องมีเจ้าของที่ล็อกอินอยู่แล้ว
// → ทางเดียวเข้าแอปเป็นคนแรก · ใช้รหัสตั้งระบบ (หัว x-rc-setup-key = RC_SETUP_KEY ≥ 40 ตัวสุ่ม · คุณหลิงตั้งใน Cloudflare เฉพาะช่วงตั้งระบบ แล้วลบ)
// ทำทุกอย่างใน "ธุรกรรมเดียว": ตั้ง PIN สุ่ม + ผูกเครื่องที่ขอ (อนุมัติแล้ว) + เครื่องหมายใช้แล้ว rc_config/bootstrap (ต้องยังไม่มี) → ไม่มีช่วงกลางให้แทรก
// เครื่องสร้าง sid + secret เองและเก็บไว้ก่อนส่ง → คำตอบหาย (เน็ตหลุด) ก็ยังเข้าได้ด้วยเครื่องนั้น แล้วตั้ง PIN ใหม่ให้ตัวเองในแอป
// เงื่อนไข: ยังไม่เคยตั้งระบบ · คนนี้เป็นเจ้าของ active · ยังไม่มี PIN · ไม่มีเครื่อง/คำขอค้างของคนนี้ · ไม่มีเจ้าของ/แอดมินคนไหนมีเครื่องที่ใช้ได้
// เดารหัสผิด: นับใน rc_login_guard/setup (20 ครั้ง/ชม. = ปิดทางนี้ 1 ชม. + แจ้ง Telegram) · PIN ไม่เก็บ ไม่ลงประวัติ · คำตอบ no-store
const SETUP = { FAILS: 20, WIN: HOUR, LOCK: HOUR, KEY_MIN: 40, KEY_MAX: 200 };
const SID32 = /^[A-Za-z0-9_-]{32}$/;
function noStore(r) { r.headers.set('Cache-Control', 'no-store'); return r; }
async function loginSetup(env, request, b) {
  const key = request.headers.get('x-rc-setup-key') || '';
  const conf = env.RC_SETUP_KEY || '';
  const keys = Object.keys(b).filter(function (k) { return ['emp_id', 'sid', 'secret_hash', 'label'].indexOf(k) < 0; });
  if (keys.length || typeof b.emp_id !== 'string' || !EMP_RE.test(b.emp_id) || typeof b.sid !== 'string' || !SID32.test(b.sid) || typeof b.secret_hash !== 'string' || !HEX64.test(b.secret_hash))
    return noStore(json({ ok: false, code: 'field', error: 'ข้อมูลไม่ครบหรือผิดรูป' }, 400));
  if (conf.length < SETUP.KEY_MIN) return noStore(json({ ok: false, code: 'forbidden', error: 'ปิดการตั้งระบบอยู่' }, 403));   // ไม่ได้ตั้งรหัส = ปิดทางนี้ (ไม่แตะฐาน)
  const label = cleanLabel(str(b.label === undefined ? '' : b.label, 60, 'ชื่อเครื่อง') || '');
  const keyOk = key.length >= SETUP.KEY_MIN && key.length <= SETUP.KEY_MAX && safeEq(await sha256hex(key), await sha256hex(conf));
  const out = await withTx5(env, async function (tx) {
    const now = Date.now(), nowIso = isoAt(now);
    const P = { emp: 'rc_employees/' + b.emp_id, auth: 'rc_auth/' + b.emp_id, boot: 'rc_config/bootstrap', g: 'rc_login_guard/setup', sess: 'rc_sessions/' + b.sid, fz: 'rc_config/freeze' };
    const d = await tGet(env, tx, Object.values(P));
    if (d[P.fz] && d[P.fz].on === true) return { writes: [], result: { st: 423, body: { ok: false, code: 'frozen', error: 'ระบบปิดรับข้อมูลชั่วคราว (ถอยกลับ/ปรับปรุง) — ห้ามลงงานในแอปนี้ ติดต่อเจ้าของ' } } };
    if (lockedUntil(d[P.g], now)) return { writes: [], result: { st: 429, body: { ok: false, code: 'locked', error: 'ใส่รหัสตั้งระบบผิดหลายครั้ง ปิดไว้ชั่วคราว' } } };
    if (!keyOk) {
      const gw = failWin(d[P.g], now, SETUP.WIN, SETUP.FAILS, SETUP.LOCK), w = [wSet(P.g, gw.d)];
      if (gw.tripped) w.push(wSet('rc_tg_outbox/slock_' + now, { text: '🚨 มีคนใส่รหัสตั้งระบบแอปรุ่งชัยผิดหลายครั้ง ปิดทางตั้งระบบ 1 ชม. · ควรลบ RC_SETUP_KEY ใน Cloudflare', at: nowIso, status: 'pending', by: null }));
      return { writes: w, result: { st: 403, body: { ok: false, code: 'forbidden', error: 'รหัสตั้งระบบไม่ถูกต้อง' } } };
    }
    const no = function (st, msg) { return { writes: [], result: { st: st, body: { ok: false, code: st === 403 ? 'forbidden' : 'state', error: msg } } }; };
    if (d[P.boot]) return no(409, 'ตั้งระบบไปแล้ว ให้เจ้าของที่เข้าแอปได้เป็นคนตั้ง PIN ให้');
    const emp = d[P.emp];
    if (!emp || emp.role !== 'owner' || emp.status !== 'active') return no(403, 'ใช้ได้เฉพาะเจ้าของที่ยังใช้งานอยู่');
    if (d[P.auth] && d[P.auth].hash != null) return no(409, 'คนนี้มี PIN อยู่แล้ว');   // hash = null = PIN ถูกล้าง (กู้คืนหลังเหตุผิดปกติ / ปิดใช้งาน) ตั้งใหม่ได้
    if (d[P.sess]) return no(409, 'รหัสเครื่องซ้ำ ลองใหม่');
    if ((await tQuery(env, tx, 'rc_sessions', { emp_id: b.emp_id, revoked: false }, 1, { upTo: true })).length) return no(409, 'คนนี้มีเครื่องหรือคำขอเครื่องที่ยังไม่ยกเลิก');
    for (const role of ['owner', 'admin']) {   // มีเจ้าของ/แอดมินที่เข้าได้อยู่แล้ว = ไม่ใช่การตั้งระบบครั้งแรก
      const staff = await tQuery(env, tx, 'rc_employees', { role: role, status: 'active' }, 20);
      for (const e of staff) { const ss = (await tQuery(env, tx, 'rc_sessions', { emp_id: e._id, revoked: false }, 60)).map(withSid); if (activeOf(ss, now).length) return no(409, 'มีเจ้าของ/แอดมินที่เข้าแอปได้อยู่แล้ว'); }
    }
    let pin = null; for (let i = 0; i < 50 && !pin; i++) { const c = randomPin(); if (!weakPin(c)) pin = c; }
    if (!pin) throw new Error('no pin');
    const salt = randomHex(16);
    return { writes: [
      wSet(P.boot, { used_at: nowIso, by_emp: b.emp_id, sid: b.sid, via: 'setup' }, { mustNotExist: true }),
      wSet(P.auth, { salt: salt, hash: await pinHashRc(env, salt, pin), set_at: nowIso, set_by: 'setup-key' }, d[P.auth] ? { updateTime: d[P.auth]._updateTime } : { mustNotExist: true }),
      wSet(P.sess, { emp_id: b.emp_id, label: label, secret_hash: b.secret_hash, secret_set_at: nowIso, pending_approval: false, revoked: false, created_at: nowIso,
        request_expires_at: nowIso, pair_code: null, approved_by: 'setup-key', approved_at: nowIso, expires_at: isoAt(now + LIMITS.SESSION_TTL), expires_ms: now + LIMITS.SESSION_TTL, last_seen_at: null }, { mustNotExist: true }),
      wSet('rc_login_guard/emp_' + b.emp_id, { fails: 0, lock_until: null, level: 0, win_start: null, at: nowIso }),
      wLog('setup_' + b.sid.slice(0, 20), 'sessions', 'add', b.sid, b.emp_id, null, { label: label, approved: true, via: 'setup-key' }, nowIso),
      wSet('rc_tg_outbox/setup_' + b.sid.slice(0, 20), { text: '🔐 ตั้งระบบครั้งแรก: เจ้าของ ' + (emp.name || '') + ' ได้ PIN และผูกเครื่อง (' + label + ') ด้วยรหัสตั้งระบบ · ลบ RC_SETUP_KEY ใน Cloudflare ได้แล้ว · ถ้าไม่ใช่คุณ แจ้งห้อง Code ทันที', at: nowIso, status: 'pending', by: b.emp_id }, { mustNotExist: true })
    ], result: { st: 200, body: { ok: true, pin: pin, sid: b.sid } } };
  });
  return noStore(json(out.body, out.st));
}

async function loginStart(env, request, b, context) {
  const keys = Object.keys(b).filter(function (k) { return ['emp_id', 'pin', 'secret_hash', 'label'].indexOf(k) < 0; });
  if (keys.length) return json({ ok: false, code: 'field', error: 'ส่งช่องที่ไม่อนุญาต' }, 400);
  if (typeof b.emp_id !== 'string' || !EMP_RE.test(b.emp_id) || typeof b.pin !== 'string' || !/^\d{6}$/.test(b.pin) || typeof b.secret_hash !== 'string' || !HEX64.test(b.secret_hash))
    return json({ ok: false, code: 'field', error: 'ข้อมูลไม่ครบหรือผิดรูป' }, 400);
  const label = cleanLabel(str(b.label === undefined ? '' : b.label, 60, 'ชื่อเครื่อง') || '');
  const ipKey = 'ip_' + (await sha256hex('rc_ip|' + clientIp(request))).slice(0, 32);
  const out = await withTx5(env, async function (tx) {
    const now = Date.now(), nowIso = isoAt(now);
    const P = { emp: 'rc_employees/' + b.emp_id, auth: 'rc_auth/' + b.emp_id, ge: 'rc_login_guard/emp_' + b.emp_id, gi: 'rc_login_guard/' + ipKey, gg: 'rc_login_guard/global', fz: 'rc_config/freeze' };
    const d = await tGet(env, tx, Object.values(P));
    if (d[P.fz] && d[P.fz].on === true) return { writes: [], result: { st: 423, body: { ok: false, code: 'frozen', error: 'ระบบปิดรับข้อมูลชั่วคราว (ถอยกลับ/ปรับปรุง) — ห้ามลงงานในแอปนี้ ติดต่อเจ้าของ' } } };
    const lock = Math.max(lockedUntil(d[P.gg], now), lockedUntil(d[P.gi], now), lockedUntil(d[P.ge], now));
    if (lock) return { writes: [], result: { st: 429, body: { ok: false, code: 'locked', error: 'กด PIN ผิดหลายครั้ง ล็อกไว้ชั่วคราว', until: isoAt(lock) } } };
    const emp = d[P.emp], auth = d[P.auth];
    let good = false;
    if (emp && auth && typeof auth.salt === 'string' && typeof auth.hash === 'string' && emp.status === 'active') good = safeEq(await pinHashRc(env, auth.salt, b.pin), auth.hash);
    else await pinHashRc(env, 'x', b.pin);   // เวลาใกล้เคียงกันทุกกรณี (ไม่บอกว่าคนนี้มีอยู่ไหม)
    if (!good) {
      const w = [wSet(P.ge, failEmp(d[P.ge], now))];
      const ip = failWin(d[P.gi], now, LIMITS.IP_WIN, LIMITS.IP_FAILS, LIMITS.IP_LOCK); w.push(wSet(P.gi, ip.d));
      const gl = failWin(d[P.gg], now, LIMITS.G_WIN, LIMITS.G_FAILS, LIMITS.G_LOCK); w.push(wSet(P.gg, gl.d));
      if (gl.tripped) w.push(wSet('rc_tg_outbox/glock_' + now, { text: '🚨 มีคนกด PIN แอปรุ่งชัยผิดจำนวนมาก ปิดล็อกอินด้วย PIN 30 นาที', at: nowIso, status: 'pending', by: null }));
      return { writes: w, result: { st: 401, body: { ok: false, code: 'wrong', error: 'ชื่อหรือ PIN ไม่ถูกต้อง' } } };
    }
    // PIN ถูก: ล้างตัวนับของคนนี้เท่านั้น (ตัวนับ IP/ทั้งระบบ ไม่ล้าง — กันคนรู้ PIN ตัวเองสลับเดาของคนอื่น) · สร้างคำขอเครื่อง
    const writes = [wSet(P.ge, { fails: 0, lock_until: null, level: 0, win_start: null, at: nowIso })];
    const sess = (await tQuery(env, tx, 'rc_sessions', { emp_id: b.emp_id, revoked: false }, 60)).map(withSid);
    const pend = sess.filter(function (s) { return s.pending_approval === true && s.revoked === false && ms(s.request_expires_at) > now; }).sort(function (x, y) { return ms(x.created_at) - ms(y.created_at); });
    // คำขอ/เครื่องที่หมดอายุแล้ว → ปิดทิ้ง (ไม่ให้ revoked:false สะสม: ต่อคนจึงมีไม่เกิน โควตา + 3 คำขอ)
    const exp0 = expiredOf(sess, now);
    exp0.forEach(function (o) { writes.push(wSet('rc_sessions/' + o.sid, shut(o, { revoked: true, revoked_at: nowIso, revoke_reason: 'expired' }))); });
    await cancelSlots(env, tx, b.emp_id, exp0.map(function (o) { return o.sid; }), nowIso, writes);
    while (pend.length >= LIMITS.MAX_PENDING) { const o = pend.shift(); writes.push(wSet('rc_sessions/' + o.sid, shut(strip(o), { revoked: true, revoked_at: nowIso, revoke_reason: 'replaced_request' }))); }
    const sid = newSid();
    const s = { emp_id: b.emp_id, label: label, secret_hash: b.secret_hash, secret_set_at: nowIso, pending_approval: true, revoked: false, created_at: nowIso,
      request_expires_at: isoAt(now + LIMITS.REQ_TTL), pair_code: null, approved_by: null, approved_at: null, expires_at: isoAt(now + LIMITS.REQ_TTL), expires_ms: now + LIMITS.REQ_TTL, last_seen_at: null };
    const approved = false;   // ตั้งระบบครั้งแรกย้ายไปทาง /api/rc-login/setup (ธุรกรรมเดียว) · ล็อกอินปกติต้องให้เจ้าของอนุมัติเสมอ
    writes.push(wSet('rc_sessions/' + sid, s, { mustNotExist: true }));
    writes.push(wSet('rc_tg_outbox/req_' + sid.slice(0, 20), { text: approved ? '📱 เจ้าของ ' + (emp.name || '') + ' ผูกเครื่องด้วยรหัสตั้งระบบ (' + label + ')' : '📱 ขออนุมัติเครื่อง: ' + (emp.name || '') + ' (' + label + ') · อนุมัติเฉพาะเมื่อคนขับบอกต่อหน้า หรือโทรกลับเบอร์คนขับที่บันทึกไว้แล้วยืนยันว่าเพิ่งขอ', at: nowIso, status: 'pending', by: b.emp_id }, { mustNotExist: true }));
    writes.push(wLog('login_' + sid.slice(0, 20), 'sessions', 'add', sid, b.emp_id, null, { label: label, approved: approved }, nowIso));
    const pid = 'req_' + sid.slice(0, 20);   // ชื่อคนขับบนจอล็อก (คุณหลิงเลือก 3 ธ.ค. 69) · ไม่มี PIN/รหัส
    writes.push(pushEnq(pid, { kind: 'req', title: '📱 มีคนขอเข้าแอปค่าเที่ยว', body: oneLine(emp.nickname || emp.name, 40) + ' · ยืนยันตัวคนขับก่อนอนุมัติ', tag: pid }, nowIso));   // Codex PUSH r1 ข้อ 2: ไม่ใส่ชื่อเครื่องที่ผู้ขอพิมพ์เอง (กันข้อความแปลกขึ้นจอล็อก)
    return { writes: writes, result: { st: 200, body: { ok: true, sid: sid, approved: approved }, push: pid } };
  });
  // คำขอเครื่องใหม่สำเร็จ → เด้งเตือนมือถือเจ้าของทันทีหลัง commit (คิวอยู่ในฐานแล้ว · ล้ม = cron ส่งแทน)
  if (out.push) { const pk = pushKick(env, [out.push]).catch(function () {}); if (context && typeof context.waitUntil === 'function') context.waitUntil(pk); else await pk; }
  return json(out.body, out.st);
}

// คนขับตั้ง PIN เอง (คุณหลิงเลือก 4 ธ.ค. 69): ใช้ได้เฉพาะคนขับ active ที่ยังไม่มี PIN · ไม่มีการตรวจ PIN (ยังไม่มีให้เดา) → ตัวจำกัดนับ "ทุกคำขอ" แทน
//   ต่อ IP 20 ครั้ง/ชม. (ทุกคำขอ) = พัก 1 ชม. · ทั้งระบบนับเฉพาะคำขอที่ "สร้างคำขอเครื่องได้จริง" 40 ครั้ง/ชม. = ปิดทางนี้ 1 ชม. + แจ้ง Telegram (ทางใส่ PIN เดิมยังใช้ได้)
//   Codex CLAIM r1 ข้อ 1: คำขอที่ถูกปฏิเสธ (ชื่อมี PIN แล้ว/ไม่ใช่คนขับ) ไม่นับรวมทั้งระบบ → ยิงชื่อผิดซ้ำ ๆ ปิดทางของทุกคนไม่ได้ · ข้อ 2: คำขอค้างครบ 3 ใบ = ไม่รับเพิ่ม (ไม่แทนที่ใบเก่า → คำขอจริงไม่ถูกเบียดทิ้ง)
// PIN ใหม่เก็บเป็น claim_salt + claim_hash ในเอกสารคำขอ (rc_sessions อ่าน/เขียนจากเครื่องไม่ได้ ตามกฎ) · ยังไม่ใช่ PIN จนเจ้าของอนุมัติ
// ความเสี่ยงที่รับไว้: คนที่อยู่ในกลุ่ม LINE ขอแทนชื่อคนอื่นได้ → เจ้าของต้องยืนยันตัวต่อหน้า/โทรกลับก่อนกด · ขอซ้ำชื่อเดียว = อนุมัติไม่ได้ (กฎเดิม)
export const CLAIM = { IP_CAP: 20, IP_WIN: HOUR, IP_LOCK: HOUR, G_CAP: 40, G_WIN: HOUR, G_LOCK: 30 * MIN, N_CAP: 3, N_WIN: HOUR, N_LOCK: HOUR };
// Codex CLAIM r2 ข้อ 1 (แก้ r3): ต่อชื่อ สร้างคำขอตั้งเองได้ 3 ใบ/ชม. (นับตอนสร้าง · ยกเลิกเองแล้วไม่คืนสิทธิ์) → วน "ขอ → ยกเลิก" ชื่อเดียวปิดทั้งระบบไม่ได้ ต้องใช้หลายชื่อ (≥14 ชื่อถ้าไม่มีคำขอจริงนับอยู่ก่อน · น้อยกว่านั้นถ้ามี — Codex r3 ข้อ 1)
//   ปฏิเสธคำขอไม่คืนโควตาต่อชื่อ → คนขับรอ ≤1 ชม. หรือใช้ทางสำรอง (ตั้ง PIN ใหม่ให้ + "เคยเข้าแล้ว")
// Codex CLAIM r2 ข้อ 1/3 (ส่วนที่เหลือรับเป็นความเสี่ยง): คนตั้งใจป่วนที่มีลิงก์และไล่ขอครบทุกชื่อที่ยังว่าง ยังทำให้ทางตั้ง PIN เองปิด 30 นาที หรือจองคำขอของชื่อหนึ่งได้ 1 ชม. — ไม่ทำให้ใครได้ PIN/เข้าแอป
//   ทางกู้: เจ้าของปฏิเสธคำขอแปลก ๆ · หรือ "ตั้ง PIN ใหม่ให้ (สำรอง)" แล้วคนขับเข้าทาง "เคยเข้าแล้ว" (ทาง start ใช้ตัวนับแยก ไม่ถูกปิดด้วย)
function hasPin(a) { return !!(a && typeof a.hash === 'string' && a.hash); }
async function loginClaim(env, request, b, context) {
  const keys = Object.keys(b).filter(function (k) { return ['emp_id', 'pin', 'secret_hash', 'label'].indexOf(k) < 0; });
  if (keys.length) return json({ ok: false, code: 'field', error: 'ส่งช่องที่ไม่อนุญาต' }, 400);
  if (typeof b.emp_id !== 'string' || !EMP_RE.test(b.emp_id) || typeof b.pin !== 'string' || !/^\d{6}$/.test(b.pin) || typeof b.secret_hash !== 'string' || !HEX64.test(b.secret_hash))
    return json({ ok: false, code: 'field', error: 'ข้อมูลไม่ครบหรือผิดรูป' }, 400);
  if (weakPin(b.pin)) return json({ ok: false, code: 'weak', error: 'PIN ง่ายเกินไป (ห้ามเลขเรียงหรือเลขซ้ำทั้งหมด) ตั้งใหม่' }, 400);
  const label = cleanLabel(str(b.label === undefined ? '' : b.label, 60, 'ชื่อเครื่อง') || '');
  const ipKey = 'claimip_' + (await sha256hex('rc_ip|' + clientIp(request))).slice(0, 32);
  const out = await withTx5(env, async function (tx) {
    const now = Date.now(), nowIso = isoAt(now);
    const P = { emp: 'rc_employees/' + b.emp_id, auth: 'rc_auth/' + b.emp_id, ge: 'rc_login_guard/emp_' + b.emp_id, gi: 'rc_login_guard/' + ipKey, gg: 'rc_login_guard/claim_global', gn: 'rc_login_guard/claimemp_' + b.emp_id, fz: 'rc_config/freeze' };
    const d = await tGet(env, tx, Object.values(P));
    if (d[P.fz] && d[P.fz].on === true) return { writes: [], result: { st: 423, body: { ok: false, code: 'frozen', error: 'ระบบปิดรับข้อมูลชั่วคราว (ถอยกลับ/ปรับปรุง) — ห้ามลงงานในแอปนี้ ติดต่อเจ้าของ' } } };
    const lock = Math.max(lockedUntil(d[P.gg], now), lockedUntil(d[P.gi], now));
    if (lock) return { writes: [], result: { st: 429, body: { ok: false, code: 'locked', error: 'ขอบ่อยเกินไป พักไว้ชั่วคราว', until: isoAt(lock) } } };
    // ต่อ IP: นับทุกคำขอ (สำเร็จหรือไม่) ก่อนตรวจอย่างอื่น
    const ip = failWin(d[P.gi], now, CLAIM.IP_WIN, CLAIM.IP_CAP, CLAIM.IP_LOCK);
    const writes = [wSet(P.gi, ip.d)];
    const emp = d[P.emp], auth = d[P.auth];
    const no = function (st, code, msg) { return { writes: writes, result: { st: st, body: { ok: false, code: code, error: msg } } }; };
    if (!emp || emp.status !== 'active' || emp.role !== 'driver') return no(403, 'forbidden', 'ชื่อนี้ตั้ง PIN เองไม่ได้ ติดต่อเจ้าของ');
    if (hasPin(auth)) return no(409, 'claimed', 'ชื่อนี้มีคนรับไปแล้ว ถ้าเป็นของคุณ ให้กด "เคยเข้าแล้ว / เปลี่ยนมือถือ" แล้วใส่ PIN เดิม');
    const sess = (await tQuery(env, tx, 'rc_sessions', { emp_id: b.emp_id, revoked: false }, 60)).map(withSid);
    const pend = sess.filter(function (s) { return s.pending_approval === true && s.revoked === false && ms(s.request_expires_at) > now; });
    if (pend.length >= LIMITS.MAX_PENDING) return no(429, 'busy', 'ชื่อนี้มีคำขอค้างอยู่หลายใบ ให้เจ้าของกดปฏิเสธก่อน แล้วค่อยขอใหม่');
    const nl = lockedUntil(d[P.gn], now);
    if (nl) return { writes: writes, result: { st: 429, body: { ok: false, code: 'busy', error: 'ชื่อนี้ขอตั้ง PIN บ่อยเกินไป รอสักพักแล้วขอใหม่ หรือติดต่อเจ้าของ', until: isoAt(nl) } } };
    writes.push(wSet(P.gn, failWin(d[P.gn], now, CLAIM.N_WIN, CLAIM.N_CAP, CLAIM.N_LOCK).d));
    const exp0 = expiredOf(sess, now);
    exp0.forEach(function (o) { writes.push(wSet('rc_sessions/' + o.sid, shut(o, { revoked: true, revoked_at: nowIso, revoke_reason: 'expired' }))); });
    await cancelSlots(env, tx, b.emp_id, exp0.map(function (o) { return o.sid; }), nowIso, writes);
    // ทั้งระบบ: นับเฉพาะคำขอที่ผ่านทุกเงื่อนไข (กำลังจะสร้าง)
    const gl = failWin(d[P.gg], now, CLAIM.G_WIN, CLAIM.G_CAP, CLAIM.G_LOCK);
    writes.push(wSet(P.gg, gl.d));
    if (gl.tripped) writes.push(wSet('rc_tg_outbox/clock_' + now, { text: '🚨 มีคำขอ "ตั้ง PIN ครั้งแรก" แอปรุ่งชัยจำนวนมาก ปิดทางนี้ 30 นาที (ทางใส่ PIN เดิมยังใช้ได้) · ปฏิเสธคำขอที่ไม่รู้จักในการ์ดรออนุมัติ · คนขับที่รอ: ใช้ "ตั้ง PIN ใหม่ให้ (สำรอง)" แล้วให้เข้าทาง "เคยเข้าแล้ว"', at: nowIso, status: 'pending', by: null }));
    const salt = randomHex(16), hash = await pinHashRc(env, salt, b.pin);   // คำนวณหลังผ่านตัวจำกัดและเงื่อนไขแล้วเท่านั้น (Codex CLAIM r1 ข้อ 5)
    // เขียนเอกสารตัวนับของคนนี้ (ไม่ล้างค่า) → ชนธุรกรรมกับการอนุมัติที่อ่านเอกสารนี้ (เหมือน start)
    writes.push(wSet(P.ge, Object.assign({}, g(d[P.ge]), { at: nowIso })));
    const sid = newSid();
    writes.push(wSet('rc_sessions/' + sid, { emp_id: b.emp_id, label: label, secret_hash: b.secret_hash, secret_set_at: nowIso, pending_approval: true, revoked: false, created_at: nowIso,
      request_expires_at: isoAt(now + LIMITS.REQ_TTL), pair_code: null, approved_by: null, approved_at: null, expires_at: isoAt(now + LIMITS.REQ_TTL), expires_ms: now + LIMITS.REQ_TTL, last_seen_at: null,
      claim: true, claim_salt: salt, claim_hash: hash }, { mustNotExist: true }));
    writes.push(wSet('rc_tg_outbox/req_' + sid.slice(0, 20), { text: '🆕 ขอตั้ง PIN ครั้งแรก + เข้าเครื่อง: ' + (emp.name || '') + ' (' + label + ') · อนุมัติเฉพาะเมื่อคนขับบอกต่อหน้า หรือโทรกลับเบอร์คนขับที่บันทึกไว้แล้วยืนยันว่าเพิ่งขอ', at: nowIso, status: 'pending', by: b.emp_id }, { mustNotExist: true }));
    writes.push(wLog('claim_' + sid.slice(0, 20), 'sessions', 'add', sid, b.emp_id, null, { label: label, approved: false, claim: true }, nowIso));
    const pid = 'req_' + sid.slice(0, 20);
    writes.push(pushEnq(pid, { kind: 'req', title: '🆕 คนขับขอตั้ง PIN ครั้งแรก', body: oneLine(emp.nickname || emp.name, 40) + ' · ยืนยันตัวคนขับก่อนอนุมัติ', tag: pid }, nowIso));
    return { writes: writes, result: { st: 200, body: { ok: true, sid: sid, approved: false, claim: true }, push: pid } };
  });
  if (out.push) { const pk = pushKick(env, [out.push]).catch(function () {}); if (context && typeof context.waitUntil === 'function') context.waitUntil(pk); else await pk; }
  return json(out.body, out.st);
}

// เครื่องยกเลิกคำขอของตัวเอง (ปุ่ม "ยกเลิก เริ่มใหม่") · ต้องมี sid + secret ของคำขอนั้น · ยกเลิกได้เฉพาะคำขอที่ยังรออนุมัติ (เครื่องที่อนุมัติแล้วใช้ "ออก")
// ไม่มีรหัสจับคู่แล้ว → คำขอค้างหลายใบของคนเดียว = อนุมัติไม่ได้ · ปุ่มนี้กันคนขับที่กดเริ่มใหม่เองไม่ให้เกิดคำขอซ้ำ
async function loginCancel(env, b) {
  const keys = Object.keys(b).filter(function (k) { return ['sid', 'secret'].indexOf(k) < 0; });
  if (keys.length) return json({ ok: false, code: 'field', error: 'ส่งช่องที่ไม่อนุญาต' }, 400);
  if (typeof b.sid !== 'string' || !SID_RE.test(b.sid) || typeof b.secret !== 'string' || b.secret.length < 32 || b.secret.length > 128) return json({ ok: false, code: 'field', error: 'ข้อมูลผิดรูป' }, 400);
  const h = await sha256hex(b.secret);
  const out = await withTx5(env, async function (tx) {
    const now = Date.now(), nowIso = isoAt(now);
    const sp = 'rc_sessions/' + b.sid, gp = 'rc_login_guard/sid_' + b.sid;
    const d0 = await tGet(env, tx, [sp, gp]);
    const s = d0[sp];
    if (!s) return { writes: [], result: { st: 401, body: { ok: false, code: 'session', error: 'ไม่พบคำขอนี้' } } };
    const sl = lockedUntil(d0[gp], now);
    if (sl) return { writes: [], result: { st: 429, body: { ok: false, code: 'locked', error: 'ลองผิดหลายครั้ง พักไว้ชั่วคราว', until: isoAt(sl) } } };
    if (!safeEq(h, s.secret_hash || '')) {   // นับรวมกับตัวนับ secret ผิดของ token (ผิดครบ 10 = พัก 15 นาที)
      const gd = Object.assign({}, g(d0[gp])); gd.fails = (gd.fails || 0) + 1; gd.at = nowIso;
      if (gd.fails >= LIMITS.SID_FAILS) { gd.fails = 0; gd.lock_until = isoAt(now + LIMITS.SID_LOCK); }
      return { writes: [wSet(gp, gd)], result: { st: 401, body: { ok: false, code: 'session', error: 'ไม่พบคำขอนี้' } } };
    }
    if (s.revoked !== false || s.pending_approval !== true) return { writes: [], result: { st: 200, body: { ok: true, cancelled: false, approved: s.revoked === false && s.pending_approval === false } } };
    return { writes: [wSet(sp, shut(strip(s), { revoked: true, revoked_at: nowIso, revoke_reason: 'cancelled_by_device' }), { updateTime: s._updateTime }),
      wLog('cancel_' + b.sid.slice(0, 20), 'sessions', 'del', b.sid, s.emp_id, null, { reason: 'cancelled_by_device' }, nowIso)], result: { st: 200, body: { ok: true, cancelled: true } } };
  });
  return json(out.body, out.st);
}

// รายชื่อให้เลือกก่อนกด PIN (แบบข้อ 4.2) · เฉพาะคน active · ส่ง id + ชื่อที่แสดง + st (ไม่มีบทบาท/ข้อมูลอื่น)
// st: 'pin' = มี PIN แล้ว (ชื่อถูกรับแล้ว → ไม่แสดงในรายการตั้ง PIN เอง) · 'free' = คนขับยังไม่มี PIN · 'none' = เจ้าของ/แอดมินยังไม่มี PIN (ใช้ตอนตั้งระบบเท่านั้น)
async function loginNames(env, b) {
  if (Object.keys(b).length) return json({ ok: false, code: 'field', error: 'ส่งช่องที่ไม่อนุญาต' }, 400);
  const list = await withTx5(env, async function (tx) {
    const rows = await tQuery(env, tx, 'rc_employees', { status: 'active' }, 60);
    const au = rows.length ? await tGet(env, tx, rows.map(function (e) { return 'rc_auth/' + e._id; })) : {};
    return { writes: [], result: rows.map(function (e) { return { emp_id: e._id, name: String(e.nickname || e.name || '').slice(0, 40), st: hasPin(au['rc_auth/' + e._id]) ? 'pin' : e.role === 'driver' ? 'free' : 'none' }; }).sort(function (x, y) { return x.name < y.name ? -1 : x.name > y.name ? 1 : 0; }) };
  });
  return json({ ok: true, people: list }, 200);
}

async function loginToken(env, request, b) {
  const keys = Object.keys(b).filter(function (k) { return ['sid', 'secret', 'new_secret_hash'].indexOf(k) < 0; });
  if (keys.length) return json({ ok: false, code: 'field', error: 'ส่งช่องที่ไม่อนุญาต' }, 400);
  if (typeof b.sid !== 'string' || !SID_RE.test(b.sid) || typeof b.secret !== 'string' || b.secret.length < 32 || b.secret.length > 128) return json({ ok: false, code: 'field', error: 'ข้อมูลผิดรูป' }, 400);
  if (b.new_secret_hash !== undefined && (typeof b.new_secret_hash !== 'string' || !HEX64.test(b.new_secret_hash))) return json({ ok: false, code: 'field', error: 'ข้อมูลผิดรูป' }, 400);
  const h = await sha256hex(b.secret);
  const out = await withTx5(env, async function (tx) {
    const now = Date.now(), nowIso = isoAt(now);
    const sp = 'rc_sessions/' + b.sid, gp = 'rc_login_guard/sid_' + b.sid;
    const d0 = await tGet(env, tx, [sp, gp]);
    const s = d0[sp];
    if (!s) return { writes: [], result: { st: 401, body: { ok: false, code: 'session', error: 'ไม่พบเครื่องนี้ ล็อกอินใหม่' } } };
    const ep = 'rc_employees/' + s.emp_id; const e = (await tGet(env, tx, [ep]))[ep];
    const sl = lockedUntil(d0[gp], now);
    if (sl) return { writes: [], result: { st: 429, body: { ok: false, code: 'locked', error: 'ลองผิดหลายครั้ง พักไว้ชั่วคราว', until: isoAt(sl) } } };
    // ยอมรับเฉพาะ secret ปัจจุบัน · คำตอบหมุนหาย: เครื่องเก็บ secret ใหม่ไว้ก่อนส่ง แล้วลอง "ใหม่ก่อน เก่าทีหลัง" (ฝั่งเครื่อง B3) — เซิร์ฟเวอร์ไม่มีช่วงผ่อนผัน
    if (!safeEq(h, s.secret_hash || '')) {
      // ผิดครบ 10 = พักเครื่องนี้ 15 นาที (ไม่ยกเลิกถาวร — กันคนรู้ sid สั่งตัดเครื่องคนอื่น)
      const gd = Object.assign({}, g(d0[gp])); gd.fails = (gd.fails || 0) + 1; gd.at = nowIso;
      if (gd.fails >= LIMITS.SID_FAILS) { gd.fails = 0; gd.lock_until = isoAt(now + LIMITS.SID_LOCK); }
      return { writes: [wSet(gp, gd)], result: { st: 401, body: { ok: false, code: 'session', error: 'เครื่องนี้ใช้ไม่ได้ ล็อกอินใหม่' } } };
    }
    if (s.revoked !== false) return { writes: [], result: { st: 401, body: { ok: false, code: 'session', error: 'เครื่องนี้ถูกยกเลิกแล้ว' } } };
    if (s.pending_approval !== false) {
      if (ms(s.request_expires_at) <= now) return { writes: [], result: { st: 401, body: { ok: false, code: 'session', error: 'คำขอหมดอายุ ล็อกอินใหม่' } } };
      return { writes: [], result: { st: 202, body: { ok: false, code: 'pending', error: 'รอเจ้าของอนุมัติเครื่อง' } } };
    }
    if (!(ms(s.expires_at) > now)) return { writes: [], result: { st: 401, body: { ok: false, code: 'session', error: 'เครื่องนี้หมดอายุ ล็อกอินใหม่' } } };
    if (!e || e.status !== 'active') return { writes: [], result: { st: 403, body: { ok: false, code: 'inactive', error: 'บัญชีนี้ถูกปิดใช้งาน' } } };
    const age = now - ms(s.secret_set_at);
    const upd = Object.assign({}, s, { last_seen_at: nowIso });
    let rotated = false;
    if (age > LIMITS.ROTATE_AFTER && b.new_secret_hash) {
      if (b.new_secret_hash === s.secret_hash) return { writes: [], result: { st: 400, body: { ok: false, code: 'field', error: 'รหัสเครื่องใหม่ต้องไม่ซ้ำของเดิม' } } };
      Object.assign(upd, { secret_hash: b.new_secret_hash, secret_set_at: nowIso }); rotated = true;
    }
    else if (age > LIMITS.ROTATE_HARD) return { writes: [], result: { st: 401, body: { ok: false, code: 'rotate', error: 'ต้องเปลี่ยนรหัสเครื่องก่อน', rotate: true } } };
    const tw = [wSet(sp, upd, { updateTime: s._updateTime })];
    if (d0[gp] && d0[gp].fails) tw.push(wSet(gp, { fails: 0, lock_until: null, level: 0, win_start: null, at: nowIso }));   // ถูกแล้วล้างตัวนับ
    return { writes: tw, result: { st: 200, emp: s.emp_id, body: { ok: true, rotated: rotated, rotate_due: !rotated && age > LIMITS.ROTATE_AFTER } } };
  });
  if (out.st !== 200) return json(out.body, out.st);
  // ออกบัตรหลัง commit (เครื่องยังใช้ได้ ณ เวลาธุรกรรม) · อายุ 1 ชม. · บทบาทไม่อยู่ในบัตร (อ่านจาก rc_employees ทุกคำขอ)
  out.body.token = await customToken(env, 'rc_' + out.emp, { rc_emp: out.emp, rc_sid: b.sid });
  return json(out.body, 200);
}
function withSid(s) { Object.defineProperty(s, 'sid', { value: s._id, enumerable: false }); return s; }   // sid ไม่ถูกคัดลอกตอนเขียนกลับ · _updateTime คงอยู่
// ปิดคำขอ/เครื่อง: ถ้ามี PIN ที่รอรับ (claim_*) ให้ล้างทิ้งด้วย (ไม่ค้างในเอกสารที่ปิดแล้ว)
function shut(o, extra) { const x = Object.assign({}, o, extra); if (x.claim_salt != null || x.claim_hash != null) { x.claim_salt = null; x.claim_hash = null; } return x; }
function strip(o) { const x = {}; Object.keys(o).forEach(function (k) { if (k !== 'sid' && k[0] !== '_') x[k] = o[k]; }); return x; }
// ช่องอัปรูปที่ยังรอ (pending) ของคน/เครื่องที่ถูกตัด → cancelled ในธุรกรรมเดียวกัน (แบบข้อ 13.14) · sids = null คือทุกเครื่อง
async function cancelSlots(env, tx, emp, sids, nowIso, writes) {
  if (Array.isArray(sids) && !sids.length) return 0;
  // ทั้งคน: ช่องรอต่อคนต้องมีเพดาน (B2f บังคับตอนสร้าง ≤ 40) · รายเครื่อง: query ตาม sid (ไม่ขึ้นกับจำนวนของทั้งคน)
  let slots = [];
  if (sids) { for (const sid of sids) (await tQuery(env, tx, 'rc_photos', { emp_id: emp, sid: sid, status: 'pending' }, 100)).forEach(function (p) { slots.push(p); }); }
  else slots = await tQuery(env, tx, 'rc_photos', { emp_id: emp, status: 'pending' }, 200);
  let n = 0;
  slots.forEach(function (p) { const o = Object.assign({}, p); o.status = 'cancelled'; o.cancelled_at = nowIso; writes.push(wSet('rc_photos/' + p._id, o, { updateTime: p._updateTime })); n++; });
  return n;
}
// ตัดเครื่องเกินโควตา: ถอดเครื่องที่ไม่ได้ใช้นานที่สุดจนเหลือ keep เครื่อง (ของเดิม device_attach / device_trim)
function trim(active, keep, nowIso, writes) {
  const list = active.slice().sort(function (x, y) { return (ms(x.last_seen_at || x.approved_at) - ms(y.last_seen_at || y.approved_at)) || (ms(x.created_at) - ms(y.created_at)); });
  const gone = [];
  while (list.length > Math.max(0, keep)) { const o = list.shift(); writes.push(wSet('rc_sessions/' + o.sid, shut(strip(o), { revoked: true, revoked_at: nowIso, revoke_reason: 'replaced' }))); gone.push(o.sid); }
  return gone;
}

// ---------- คำสั่งเจ้าของ (ผ่าน dispatcher มีบัตร) ----------
async function sessionsOf(ctx, emp) { return (await tQuery(ctx.env, ctx.tx, 'rc_sessions', { emp_id: emp, revoked: false }, 60)).map(withSid); }
function expiredOf(list, now) { return list.filter(function (s) { return s.revoked === false && (s.pending_approval === true ? !(ms(s.request_expires_at) > now) : !(ms(s.expires_at) > now)); }); }
function activeOf(list, now) { return list.filter(function (s) { return s.pending_approval === false && s.revoked === false && ms(s.expires_at) > now; }); }
function ownerOnly(ctx) { if (!isOwner(ctx.actor)) throw new Reject('forbidden', 'เฉพาะเจ้าของ'); }
function empId(v) { if (typeof v !== 'string' || !EMP_RE.test(v)) throw new Reject('field', 'ไม่มีพนักงาน'); return v; }
function sidOf(v) { if (typeof v !== 'string' || !SID_RE.test(v)) throw new Reject('field', 'ไม่มีเครื่อง'); return v; }
function outbox(ctx, tag, text) { return wSet('rc_tg_outbox/' + tag + '_' + ctx.opHash.slice(0, 24), { text: text, at: ctx.now, status: 'pending', by: ctx.actor.emp }, { mustNotExist: true }); }

export const USER_COMMANDS = {};

// สวิตช์ปิดรับข้อมูลทั้งระบบ (ถอยกลับระหว่างขั้น D) — เจ้าของเท่านั้น · คำสั่งเดียวที่ทำได้ขณะปิด · ลงประวัติ + แจ้ง Telegram
USER_COMMANDS['freeze-set'] = {
  allow: ['opId', 'on', 'reason', 'rev'],
  freezeExempt: true,
  noCfg: true,
  paths: function () { return ['rc_config/freeze']; },
  run: async function (ctx, b) {
    ownerOnly(ctx);
    if (typeof b.on !== 'boolean') throw new Reject('field', 'ต้องระบุเปิดหรือปิด');
    const why = str(b.reason === undefined ? '' : b.reason, 200, 'เหตุผล') || '';
    if (b.on && !why) throw new Reject('field', 'ต้องใส่เหตุผล');
    const cur = ctx.docs['rc_config/freeze'];
    if (typeof b.rev !== 'string' || b.rev.length > 40) throw new Reject('field', 'ต้องระบุรุ่นของสวิตช์ที่เห็น');
    if (b.rev !== ((cur && typeof cur.rev === 'string' && cur.rev) || '')) throw new Reject('conflict', 'สถานะสวิตช์เพิ่งเปลี่ยน โหลดหน้าใหม่แล้วดูอีกครั้ง');   // rev = ค่าสุ่มใหม่ทุกครั้งที่เปลี่ยน → คำขอเก่า/มาช้า ไม่กลับค่าที่ใหม่กว่า
    if ((cur && cur.on === true) === b.on) throw new Reject('field', b.on ? 'ปิดรับข้อมูลอยู่แล้ว' : 'เปิดรับข้อมูลอยู่แล้ว');
    return { writes: [
      wSet('rc_config/freeze', { on: b.on, reason: why || null, by: ctx.actor.emp, at: ctx.now, rev: randomHex(12) }, cur ? { updateTime: cur._updateTime } : { mustNotExist: true }),
      wLog(ctx.opHash.slice(0, 24) + '_f', 'config', 'edit', 'freeze', ctx.actor.emp, { on: { from: !!(cur && cur.on), to: b.on } }, null, ctx.now),
      outbox(ctx, 'frz', (b.on ? '⛔ ปิดรับข้อมูลแอปรุ่งชัยทั้งระบบ' : '✅ เปิดรับข้อมูลแอปรุ่งชัยอีกครั้ง') + ' โดย ' + (ctx.actor.name || '') + (why ? ' · ' + why : ''))
    ], result: { on: b.on } };
  }
};

// ตั้ง/เปลี่ยน PIN ให้พนักงาน (รวมตัวเอง): ระบบสุ่ม PIN ที่ไม่ใช่เลขง่าย คืนให้เจ้าของเห็นครั้งเดียว (ไม่เก็บในผล opId)
USER_COMMANDS['pin-set'] = {
  allow: ['opId', 'emp_id'],
  sanitizeOp: function (r) { return { emp_id: r.emp_id, pin_shown: true, cancelled_requests: r.cancelled_requests }; },
  paths: function (b) { return ['rc_employees/' + empId(b.emp_id), 'rc_auth/' + b.emp_id]; },
  run: async function (ctx, b) {
    ownerOnly(ctx);
    const e = ctx.docs['rc_employees/' + b.emp_id];
    if (!e || e.status !== 'active') throw new Reject('field', 'ไม่พบพนักงาน หรือปิดใช้งานแล้ว');
    let pin = null; for (let i = 0; i < 50 && !pin; i++) { const c = randomPin(); if (!weakPin(c)) pin = c; }
    if (!pin) throw new Error('no pin');
    const salt = randomHex(16), prev = ctx.docs['rc_auth/' + b.emp_id];
    // คำขอเครื่องที่ยังรออนุมัติ (สร้างด้วย PIN เดิม) → ยกเลิกทั้งหมด · เครื่องที่อนุมัติแล้วคงไว้
    const pendW = []; (await sessionsOf(ctx, b.emp_id)).filter(function (s) { return s.pending_approval === true; }).forEach(function (s) { pendW.push(wSet('rc_sessions/' + s.sid, shut(s, { revoked: true, revoked_at: ctx.now, revoke_reason: 'pin_changed', revoked_by: ctx.actor.emp }), { updateTime: s._updateTime })); });
    return { writes: pendW.concat([
      wSet('rc_auth/' + b.emp_id, { salt: salt, hash: await pinHashRc(ctx.env, salt, pin), set_at: ctx.now, set_by: ctx.actor.emp }),
      wSet('rc_login_guard/emp_' + b.emp_id, { fails: 0, lock_until: null, level: 0, win_start: null, at: ctx.now }),
      wLog(ctx.opHash.slice(0, 24) + '_p', 'auth', prev ? 'edit' : 'add', b.emp_id, ctx.actor.emp, null, null, ctx.now),
      outbox(ctx, 'pin', '🔐 ตั้ง PIN ใหม่ให้ ' + (e.name || '') + ' แล้ว (โดยเจ้าของ ' + (ctx.actor.name || '') + ')')
    ]), result: { emp_id: b.emp_id, pin: pin, cancelled_requests: pendW.length } };
  }
};

// ล้าง PIN คนขับ (ลืม PIN · คุณหลิงเลือก 4 ธ.ค. 69) → ชื่อกลับไปอยู่ในรายการ "ตั้ง PIN เอง" · คำขอเครื่องที่ค้าง (ทำด้วย PIN เดิม) ถูกปิดทั้งหมด
// เครื่องที่อนุมัติแล้วยังใช้ต่อได้ (ผูกกับรหัสเครื่อง ไม่ใช่ PIN) · คนขับมีได้ 1 เครื่อง → อนุมัติเครื่องใหม่ = ถอดเครื่องเก่าเอง · เฉพาะคนขับ (เจ้าของ/แอดมินใช้ "ตั้ง PIN ใหม่")
USER_COMMANDS['pin-clear'] = {
  allow: ['opId', 'emp_id'],
  paths: function (b) { return ['rc_employees/' + empId(b.emp_id), 'rc_auth/' + b.emp_id]; },
  run: async function (ctx, b) {
    ownerOnly(ctx);
    const e = ctx.docs['rc_employees/' + b.emp_id], a = ctx.docs['rc_auth/' + b.emp_id];
    if (!e || e.status !== 'active') throw new Reject('field', 'ไม่พบพนักงาน หรือปิดใช้งานแล้ว');
    if (e.role !== 'driver') throw new Reject('field', 'ล้าง PIN ให้ตั้งเองได้เฉพาะคนขับ (เจ้าของ/แอดมิน ใช้ "ตั้ง PIN ใหม่")');
    if (!hasPin(a)) throw new Reject('state', 'คนนี้ยังไม่มี PIN อยู่แล้ว (ตั้งเองได้เลย)');
    const w = []; (await sessionsOf(ctx, b.emp_id)).filter(function (s) { return s.pending_approval === true; }).forEach(function (s) { w.push(wSet('rc_sessions/' + s.sid, shut(s, { revoked: true, revoked_at: ctx.now, revoke_reason: 'pin_cleared', revoked_by: ctx.actor.emp }), { updateTime: s._updateTime })); });
    const n = w.length;
    w.push(wSet('rc_auth/' + b.emp_id, { salt: null, hash: null, cleared_at: ctx.now, cleared_by: ctx.actor.emp }, { updateTime: a._updateTime }));
    w.push(wSet('rc_login_guard/emp_' + b.emp_id, { fails: 0, lock_until: null, level: 0, win_start: null, at: ctx.now }));
    w.push(wSet('rc_login_guard/claimemp_' + b.emp_id, { fails: 0, lock_until: null, win_start: null, at: ctx.now }));   // ล้าง PIN แล้ว คนขับขอตั้งใหม่ได้ทันที
    w.push(wLog(ctx.opHash.slice(0, 24) + '_k', 'auth', 'edit', b.emp_id, ctx.actor.emp, null, { cleared: true }, ctx.now));
    w.push(outbox(ctx, 'pinc', '🔓 ล้าง PIN ของ ' + (e.name || '') + ' แล้ว (โดยเจ้าของ ' + (ctx.actor.name || '') + ') · คนขับต้องตั้ง PIN ใหม่และรออนุมัติ'));
    return { writes: w, result: { emp_id: b.emp_id, cancelled_requests: n } };
  }
};

USER_COMMANDS['device-approve'] = {
  allow: ['opId', 'sid'],
  paths: function (b) { return ['rc_sessions/' + sidOf(b.sid)]; },
  after: 'revoke_uid',
  run: async function (ctx, b) {
    ownerOnly(ctx);
    const s = ctx.docs['rc_sessions/' + b.sid];
    if (!s || s.revoked !== false || s.pending_approval !== true) throw new Reject('state', 'ไม่มีคำขอนี้ หรือจัดการไปแล้ว');
    if (!(ms(s.request_expires_at) > ctx.nowMs)) throw new Reject('state', 'คำขอหมดอายุ ให้คนขับล็อกอินใหม่');
    const ed = await tGet(ctx.env, ctx.tx, ['rc_employees/' + s.emp_id]); const e = ed['rc_employees/' + s.emp_id];
    if (!e || e.status !== 'active') throw new Reject('state', 'พนักงานคนนี้ปิดใช้งานแล้ว');
    const writes = [];
    // อ่านเอกสารตัวนับ PIN ของคนนี้ในธุรกรรมเดียวกัน: ล็อกอินที่ PIN ถูกเขียนเอกสารนี้ทุกครั้ง → คำขอใหม่ที่เกิดพร้อมการอนุมัติ = ธุรกรรมชนกัน (ลองใหม่แล้วเห็นคำขอซ้ำ) ไม่หลุดการตรวจข้างล่าง
    await tGet(ctx.env, ctx.tx, ['rc_login_guard/emp_' + s.emp_id]);
    const all = await sessionsOf(ctx, s.emp_id);
    // ไม่มีรหัสจับคู่: คนเดียวมีคำขอค้างที่ยังไม่หมดอายุมากกว่า 1 = อาจมีคนอื่นรู้ PIN แล้วขอพร้อมกัน → ห้ามเลือกอนุมัติ ต้องปฏิเสธให้เหลือ 1 (แล้วให้คนขับขอใหม่)
    const others = all.filter(function (o) { return o.sid !== b.sid && o.revoked === false && o.pending_approval === true && ms(o.request_expires_at) > ctx.nowMs; });
    if (others.length) throw new Reject('state', 'คนนี้มีคำขอค้าง ' + (others.length + 1) + ' เครื่อง — กดปฏิเสธทุกคำขอของคนนี้ แล้วให้คนขับขอใหม่ครั้งเดียว (ถ้าคนขับไม่ได้ขอเอง ให้ตั้ง PIN ใหม่)');
    // คำขอแบบ "ตั้ง PIN ครั้งแรก": PIN มีผลตอนนี้ (ธุรกรรมเดียวกับการอนุมัติ) · ต้องยังไม่มีใครรับชื่อ + ยังเป็นคนขับ
    // คำขอแบบใส่ PIN เดิม: pin-set / pin-clear / ปิดใช้งาน ปิดคำขอค้างทั้งหมดอยู่แล้ว
    const ap = 'rc_auth/' + s.emp_id, auth = (await tGet(ctx.env, ctx.tx, [ap]))[ap];
    if (s.claim === true) {
      if (e.role !== 'driver') throw new Reject('state', 'คนนี้ไม่ใช่คนขับแล้ว ตั้ง PIN เองไม่ได้ — ปฏิเสธคำขอนี้');
      if (hasPin(auth)) throw new Reject('state', 'ชื่อนี้มี PIN แล้ว (มีคนรับไปก่อน) — ปฏิเสธคำขอนี้ ถ้าไม่แน่ใจให้ล้าง PIN แล้วให้คนขับตัวจริงขอใหม่');
      if (typeof s.claim_salt !== 'string' || !/^[0-9a-f]{32}$/.test(s.claim_salt) || typeof s.claim_hash !== 'string' || !HEX64.test(s.claim_hash)) throw new Reject('state', 'คำขอนี้ไม่มี PIN ที่ตั้งไว้ — ปฏิเสธแล้วให้คนขับขอใหม่');
      writes.push(wSet(ap, { salt: s.claim_salt, hash: s.claim_hash, set_at: ctx.now, set_by: 'self-claim', claim_sid: b.sid, approved_by: ctx.actor.emp }, auth ? { updateTime: auth._updateTime } : { mustNotExist: true }));
      writes.push(wSet('rc_login_guard/emp_' + s.emp_id, { fails: 0, lock_until: null, level: 0, win_start: null, at: ctx.now }));
      writes.push(wLog(ctx.opHash.slice(0, 24) + '_c', 'auth', auth ? 'edit' : 'add', s.emp_id, ctx.actor.emp, null, { via: 'self-claim' }, ctx.now));
    }
    const exp1 = expiredOf(all, ctx.nowMs).filter(function (o) { return o.sid !== b.sid; });
    exp1.forEach(function (o) { writes.push(wSet('rc_sessions/' + o.sid, shut(o, { revoked: true, revoked_at: ctx.now, revoke_reason: 'expired' }))); });
    await cancelSlots(ctx.env, ctx.tx, s.emp_id, exp1.map(function (o) { return o.sid; }), ctx.now, writes);
    const gone = trim(activeOf(all, ctx.nowMs), deviceLimit(e.role) - 1, ctx.now, writes);
    await cancelSlots(ctx.env, ctx.tx, s.emp_id, gone, ctx.now, writes);
    writes.push(wSet('rc_sessions/' + b.sid, shut(s, { pending_approval: false, approved_by: ctx.actor.emp, approved_at: ctx.now, expires_at: isoAt(ctx.nowMs + LIMITS.SESSION_TTL), expires_ms: ctx.nowMs + LIMITS.SESSION_TTL }), { updateTime: s._updateTime }));
    writes.push(wLog(ctx.opHash.slice(0, 24) + '_a', 'sessions', 'edit', b.sid, ctx.actor.emp, { pending_approval: { from: true, to: false } }, null, ctx.now));
    writes.push(outbox(ctx, 'appr', '📱 อนุมัติเครื่อง ' + (e.name || '') + ' (' + (s.label || '') + ')' + (s.claim === true ? ' + PIN ที่คนขับตั้งเอง' : '') + ' โดย ' + (ctx.actor.name || '') + (gone.length ? ' · ถอดเครื่องเก่า ' + gone.length + ' เครื่อง' : '')));
    return { writes: writes, result: { sid: b.sid, emp_id: s.emp_id, claim: s.claim === true, replaced: gone.length, revoke_uid: gone.length ? 'rc_' + s.emp_id : null } };
  }
};
USER_COMMANDS['device-reject'] = {
  allow: ['opId', 'sid'],
  paths: function (b) { return ['rc_sessions/' + sidOf(b.sid)]; },
  run: async function (ctx, b) {
    ownerOnly(ctx);
    const s = ctx.docs['rc_sessions/' + b.sid];
    if (!s || s.revoked !== false || s.pending_approval !== true) throw new Reject('state', 'ไม่มีคำขอนี้ หรือจัดการไปแล้ว');
    return { writes: [wSet('rc_sessions/' + b.sid, shut(s, { revoked: true, revoked_at: ctx.now, revoke_reason: 'rejected', revoked_by: ctx.actor.emp }), { updateTime: s._updateTime }),
      wLog(ctx.opHash.slice(0, 24) + '_r', 'sessions', 'del', b.sid, ctx.actor.emp, null, null, ctx.now)], result: { sid: b.sid } };
  }
};
function revokeOne(ctx, sid, s, reason) {
  return [wSet('rc_sessions/' + sid, shut(s, { revoked: true, revoked_at: ctx.now, revoke_reason: reason, revoked_by: ctx.actor.emp }), { updateTime: s._updateTime }),
    /* รหัสเครื่องเต็ม (B7: ตัด 6 ตัว = ยกเลิกหลายเครื่องในคำสั่งเดียวชนชื่อกันได้ → ทั้งคำสั่งล้ม) */
    wLog(ctx.opHash.slice(0, 24) + '_v' + sid, 'sessions', 'del', sid, ctx.actor.emp, null, { reason: reason }, ctx.now)];
}
USER_COMMANDS['device-revoke'] = {
  allow: ['opId', 'sid'],
  paths: function (b) { return ['rc_sessions/' + sidOf(b.sid)]; },
  after: 'revoke_uid',
  run: async function (ctx, b) {
    ownerOnly(ctx);
    const s = ctx.docs['rc_sessions/' + b.sid];
    if (!s || s.revoked !== false) throw new Reject('state', 'เครื่องนี้ถูกยกเลิกไปแล้ว');
    const w = revokeOne(ctx, b.sid, s, 'owner_revoke');
    await cancelSlots(ctx.env, ctx.tx, s.emp_id, [b.sid], ctx.now, w);
    return { writes: w, result: { sid: b.sid, revoke_uid: 'rc_' + s.emp_id } };
  }
};
USER_COMMANDS['device-logout'] = {   // ออกจากระบบเครื่องตัวเอง (ทุกบทบาท)
  allow: ['opId'],
  paths: function () { return []; },
  after: 'revoke_uid',
  run: async function (ctx) {
    const s = ctx.docs['rc_sessions/' + ctx.actor.sid];
    const w = revokeOne(ctx, ctx.actor.sid, s, 'logout');
    await cancelSlots(ctx.env, ctx.tx, ctx.actor.emp, [ctx.actor.sid], ctx.now, w);
    return { writes: w, result: { sid: ctx.actor.sid, revoke_uid: 'rc_' + ctx.actor.emp } };
  }
};

const ROLES = ['owner', 'admin', 'driver'], PAY = ['rc', 'ts'];
USER_COMMANDS['emp-add'] = {
  allow: ['opId', 'name', 'nickname', 'role', 'pay_via', 'start_date'],
  paths: function () { return []; },
  run: async function (ctx, b) {
    ownerOnly(ctx);
    const name = str(b.name, 80, 'ชื่อ'); if (!name) throw new Reject('field', 'ต้องใส่ชื่อ');
    if (ROLES.indexOf(b.role) < 0 || PAY.indexOf(b.pay_via === undefined ? 'rc' : b.pay_via) < 0) throw new Reject('field', 'บทบาท/ผู้จ่ายไม่ถูกต้อง');
    if (b.start_date !== undefined && !validDate(b.start_date)) throw new Reject('field', 'วันเริ่มงานผิด');
    const id = crypto.randomUUID();
    const e = { name: name, nickname: str(b.nickname, 40, 'ชื่อเล่น') ?? null, role: b.role, status: 'active', pay_via: b.pay_via || 'rc', start_date: b.start_date || ctx.now.slice(0, 10), created_at: ctx.now, left_at: null };
    return { writes: [wSet('rc_employees/' + id, e, { mustNotExist: true }), wLog(ctx.opHash.slice(0, 24) + '_e', 'employees', 'add', id, ctx.actor.emp, null, e, ctx.now),
      outbox(ctx, 'emp', '👤 เพิ่มพนักงาน ' + name + ' (' + b.role + ')')], result: { emp_id: id } };
  }
};
// แก้พนักงาน · ปิดใช้งาน/ลดบทบาท = ธุรกรรมเดียว (แบบข้อ 13.14): สถานะ + ยกเลิกเครื่องทั้งหมด/เกินโควตา + ช่องรูปที่รออัปเป็น cancelled
USER_COMMANDS['emp-set'] = {
  allow: ['opId', 'emp_id', 'status', 'role', 'name', 'nickname', 'pay_via', 'start_date'],
  paths: function (b) { return ['rc_employees/' + empId(b.emp_id), 'rc_auth/' + b.emp_id]; },
  after: 'revoke_uid',
  run: async function (ctx, b) {
    ownerOnly(ctx);
    const e0 = ctx.docs['rc_employees/' + b.emp_id]; if (!e0) throw new Reject('not_found', 'ไม่พบพนักงาน');
    const e = Object.assign({}, e0);
    if ('status' in b) { if (['active', 'left'].indexOf(b.status) < 0) throw new Reject('field', 'สถานะไม่ถูกต้อง'); e.status = b.status; e.left_at = b.status === 'left' ? ctx.now : null; }
    if ('role' in b) { if (ROLES.indexOf(b.role) < 0) throw new Reject('field', 'บทบาทไม่ถูกต้อง'); e.role = b.role; }
    if ('name' in b) { const n = str(b.name, 80, 'ชื่อ'); if (!n) throw new Reject('field', 'ต้องใส่ชื่อ'); e.name = n; }
    if ('nickname' in b) e.nickname = str(b.nickname, 40, 'ชื่อเล่น');
    if ('pay_via' in b) { if (PAY.indexOf(b.pay_via) < 0) throw new Reject('field', 'ผู้จ่ายไม่ถูกต้อง'); e.pay_via = b.pay_via; }
    if ('start_date' in b) { if (!validDate(b.start_date)) throw new Reject('field', 'วันเริ่มงานผิด'); e.start_date = b.start_date; }
    // ต้องเหลือเจ้าของที่ใช้งานอย่างน้อย 1 คน (employees_keep_one_owner)
    if (e0.role === 'owner' && e0.status === 'active' && !(e.role === 'owner' && e.status === 'active')) {
      const owners = (await tQuery(ctx.env, ctx.tx, 'rc_employees', { role: 'owner' }, 20)).filter(function (x) { return x._id !== b.emp_id && x.status === 'active'; });
      if (!owners.length) throw new Reject('state', 'ต้องเหลือเจ้าของที่เปิดใช้งานอย่างน้อย 1 คน');
    }
    const writes = [wSet('rc_employees/' + b.emp_id, e, { updateTime: e0._updateTime })];
    const sess = await sessionsOf(ctx, b.emp_id);
    let revoked = 0;
    // ปิดใช้งาน หรือ เปลี่ยนบทบาท (แบบข้อ 13.14) = ยกเลิกทุกเครื่อง + คำขอค้าง + ช่องรูปที่รอ ในธุรกรรมเดียว → ต้องล็อกอิน/ขออนุมัติใหม่
    if (e.status !== 'active' || e.role !== e0.role) {
      const why = e.status !== 'active' ? 'emp_' + e.status : 'role_change';
      sess.filter(function (s) { return s.revoked === false; }).forEach(function (s) { revokeOne(ctx, s.sid, s, why).forEach(function (w) { writes.push(w); }); revoked++; });
      await cancelSlots(ctx.env, ctx.tx, b.emp_id, null, ctx.now, writes);
    }
    // ปิดใช้งาน = ล้าง PIN ทิ้งในธุรกรรมเดียวกัน (เปิดกลับมาต้องให้เจ้าของตั้ง PIN ใหม่ — PIN เดิมที่คนออกไปแล้วรู้ ใช้ไม่ได้)
    if (e.status !== 'active' && ctx.docs['rc_auth/' + b.emp_id]) writes.push(wSet('rc_auth/' + b.emp_id, { salt: null, hash: null, cleared_at: ctx.now, cleared_by: ctx.actor.emp }));
    writes.push(wLog(ctx.opHash.slice(0, 24) + '_s', 'employees', 'edit', b.emp_id, ctx.actor.emp, null, { status: e.status, role: e.role }, ctx.now));
    if (e.status !== e0.status || e.role !== e0.role) writes.push(outbox(ctx, 'emps', '👤 ' + (e.name || '') + ': สถานะ ' + e.status + ' · บทบาท ' + e.role + (revoked ? ' · ยกเลิกเครื่อง ' + revoked + ' เครื่อง' : '')));
    return { writes: writes, result: { emp_id: b.emp_id, revoked_sessions: revoked, revoke_uid: (revoked || e.status !== 'active') ? 'rc_' + b.emp_id : null } };
  }
};
USER_COMMANDS['devices-list'] = {
  readOnly: true,
  allow: ['emp_id'],
  paths: function (b) { return b.emp_id === undefined ? [] : ['rc_employees/' + empId(b.emp_id)]; },
  run: async function (ctx, b) {
    ownerOnly(ctx);
    // Codex CLAIM r6: คำขอค้าง (รวมที่หมดอายุแต่ยังไม่ถูกปิด) เกิน 100 ต้องไม่ทำให้การ์ดเจ้าของเปิดไม่ได้ → ไล่ทีละหน้า 100 สูงสุด 10 หน้า ในธุรกรรมเดียว · เกิน = more:true
    let list = [], more = false;
    if (b.emp_id) list = await sessionsOf(ctx, b.emp_id);
    else {
      let after = null;
      for (let page = 0; page < 10; page++) {
        const Q = await tQuery(ctx.env, ctx.tx, 'rc_sessions', { pending_approval: true, revoked: false }, 100, { upTo: true, after: after });
        Q.forEach(function (s) { list.push(withSid(s)); });
        more = Q.more === true && Q.length > 0; if (!more) break; after = Q[Q.length - 1]._id;
      }
    }
    return { writes: [], result: { more: more, devices: list.filter(function (s) { return s.revoked === false && (s.pending_approval === true ? ms(s.request_expires_at) > ctx.nowMs : ms(s.expires_at) > ctx.nowMs); }).map(function (s) { return { sid: s.sid, emp_id: s.emp_id, label: s.label, pending: s.pending_approval, claim: s.claim === true, created_at: s.created_at, approved_at: s.approved_at, expires_at: s.expires_at, last_seen_at: s.last_seen_at }; }) } };
  }
};

// คำสั่งกลุ่มนี้ไม่ใช้ค่าตั้งรถ/เงิน (rc_config)
Object.keys(USER_COMMANDS).forEach(function (k) { USER_COMMANDS[k].noCfg = true; });
