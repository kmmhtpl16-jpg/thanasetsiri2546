// rc-push.js — แจ้งเตือนเด้งมือถือเจ้าของ (Web Push) · 3 ธ.ค. 69 (คุณหลิงเลือก: เด้งแม้ปิดแอป · บอกชื่อคนขับ · เรื่อง "ขอเข้าแอป" + "งานรอใส่ราคา" · ขึ้นพร้อมวันย้าย)
// ทางเดินข้อมูล:
//   เหตุการณ์ (ขอเครื่อง / การ์ดรอราคา) → เขียน rc_push_outbox/<id> "ในธุรกรรมเดียวกับเหตุการณ์" (ส่งซ้ำ = ไม่สร้างซ้ำ · mustNotExist)
//   → ส่งทันทีหลัง commit (Pages: waitUntil) + cron ทุก 5 นาทีเก็บตก (ลองใหม่ ≤ 5 ครั้ง · เก่ากว่า 2 ชม. ไม่ส่ง)
//   ส่งถึง: เครื่องใน rc_push_devices ที่ active และ session ของเครื่องนั้นยังใช้ได้ (ไม่ถูกยกเลิก · อนุมัติแล้ว · ไม่หมดอายุ) และพนักงานเป็นเจ้าของ active ณ ตอนส่ง
//   ข้อความบนจอล็อก: หัวข้อ + ชื่อคนขับ/งาน · ไม่มีเงิน ไม่มี PIN ไม่มีรหัสใด ๆ
// รหัสลับ: RC_VAPID_JWK (JSON {kty,crv,x,y,d} ของกุญแจ P-256) — ตั้งใน Pages และ Worker rc-cron (ค่าเดียวกัน) · ไม่ตั้ง = ไม่ส่ง (คิวค้างรอ) แอปอื่นทำงานปกติ
// ปลายทางส่ง: เฉพาะผู้ให้บริการ push ที่รู้จัก (Apple / Google / Mozilla / Microsoft) https เท่านั้น — กันตัวกลางถูกใช้ยิงไปที่อื่น
// เข้ารหัสตาม RFC 8291 (aes128gcm) + VAPID RFC 8292 ด้วย WebCrypto ล้วน (ไม่มีไลบรารีเพิ่ม)
import { withTx5, tGet, tQuery, wSet, wPatch, Reject } from './rc-store.js';
import { randomHex, sha256hex } from './tha-auth.js';
import { isStaff } from './rc-auth.js';
import { scan, cursorRead, cursorSave, progress, interleave } from './rc-scan.js';

const MIN = 60e3, HOUR = 60 * MIN;
// BUDGET (Codex PUSH r1 ข้อ 3): หยุดเริ่มเครื่องใหม่เมื่อเกิน 75 วิ (ที่เหลือไว้รอบหน้า) · LEASE 3 นาที (Codex PUSH r4: เผื่อเวลาเข้ารหัส/บันทึก ≈ 90 วิ)
// การส่ง = "พยายามส่ง อาจซ้ำได้" ภายใต้เพดาน (ลองไม่เกิน 5 ครั้ง · อายุคิว ≤ 2 ชม. · เครื่องที่ผู้ให้บริการปฏิเสธ/เลิกใช้ = ข้าม → สถานะ partial) — ไม่รับประกันว่าถึงทุกเครื่อง
// ซ้ำได้ในกรณีหายาก (ส่งสำเร็จแต่บันทึกไม่ทัน / lease หมดกลางทาง) · tag เดียวกันทับแจ้งเตือนเดิมบนเครื่อง (บางเครื่องอาจมีเสียงซ้ำ 1 ครั้ง)
export const PUSH = { LEASE: 3 * MIN, BUDGET: 75e3, TIMEOUT: 10e3, MAX_TRIES: 5, MAX_AGE: 2 * HOUR, PAGE: { pending: 20, failed: 5, sending: 5 }, DEV_MAX: 50, OWN_DEV_MAX: 5, DDEV_MAX: 100, DRV_OWN_MAX: 3, DRV_RETRY_MS: 2500, TTL: 3600, HOLD: 10 * MIN, HOLD_MAX: 5 };   // HOLD (Codex PUSH r10–r15): จอง endpoint หลังกดปิด 10 นาที (หน้าเว็บรอผลยกเลิกจริง ปุ่มล็อกจนจบ · ค้างเกินนี้ = ยอมรับความเสี่ยง: แจ้งเตือนหยุด ไม่รั่ว)
// ขั้น 2 ขอรูปใหม่ (15 ธ.ค. 69 · คุณหลิงสั่งแจ้งเตือนถึงเครื่องคนขับ): เครื่องคนขับ + คิวของคนขับ "แยก collection"
//   ตัวตั้งเวลา rc-cron ที่ขึ้นอยู่ (มี rc-push.js รุ่นเดิมในตัว) อ่านเฉพาะ rc_push_outbox / rc_push_devices → ไม่เห็น ไม่ปิด ไม่ส่งของคนขับ (ไม่ต้องอัป Worker)
//   ของคนขับส่งทันทีหลัง commit จาก Pages เท่านั้น (ล้มชั่วคราว = ลองซ้ำ 1 ครั้ง) · ทางหลักคือแถบในแอปคนขับ (อ่านจาก rc_photos) ไม่พึ่งแจ้งเตือน
const KS = { box: 'rc_push_outbox', dev: 'rc_push_devices', drv: false };
const KD = { box: 'rc_push_dbox', dev: 'rc_push_ddev', drv: true };
const ms = function (v) { const n = Date.parse(v || ''); return Number.isFinite(n) ? n : 0; };
const iso = function (t) { return new Date(t).toISOString(); };
const te = new TextEncoder();
// Codex PUSH r13: จำกัดทั้ง host และ "รูปแบบ path" ของแต่ละผู้ให้บริการ (ไม่ใช่ POST ไป path ไหนก็ได้บน host ที่อนุญาต)
const HOST_OK = [
  { h: /^fcm\.googleapis\.com$/, p: /^\/(fcm\/send|wp)\/[A-Za-z0-9_:%-]{4,900}$/, q: null },
  { h: /^updates\.push\.services\.mozilla\.com$/, p: /^\/wpush\/v[12]\/[A-Za-z0-9_=%-]{4,900}$/, q: null },
  { h: /^([a-z0-9-]+\.)*push\.apple\.com$/, p: /^\/[A-Za-z0-9_=%-]{4,900}$/, q: null },
  { h: /^[a-z0-9-]+\.notify\.windows\.com$/, p: /^\/w\/$/, q: /^\?token=[A-Za-z0-9%_.=-]{4,900}$/ }];
const B64U = /^[A-Za-z0-9_-]+$/;
const LINE_RE = new RegExp('[\\r\\n\\t\\u2028\\u2029]+', 'g');
export function oneLine(s, n) { return String(s == null ? '' : s).replace(LINE_RE, ' ').trim().slice(0, n || 60); }

// ---------- base64url ----------
export function b64u(buf) { const a = buf instanceof Uint8Array ? buf : new Uint8Array(buf); let s = ''; for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
export function unb64u(s) { if (typeof s !== 'string' || !B64U.test(s)) throw new Error('b64u'); const t = s.replace(/-/g, '+').replace(/_/g, '/'); const b = atob(t + '==='.slice((t.length + 3) % 4)); const a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }
function cat(...xs) { let n = 0; for (const a of xs) n += a.length; const o = new Uint8Array(n); let p = 0; for (const a of xs) { o.set(a, p); p += a.length; } return o; }

// ---------- ปลายทาง + กุญแจเครื่อง ----------
export function endpointOk(u) {
  if (typeof u !== 'string' || u.length < 20 || u.length > 1000) return false;
  let x; try { x = new URL(u); } catch (e) { return false; }
  if (x.protocol !== 'https:' || x.port || x.username || x.password || x.hash) return false;
  return HOST_OK.some(function (o) { return o.h.test(x.hostname) && o.p.test(x.pathname) && (o.q ? o.q.test(x.search) : x.search === ''); });
}
export function subKeysOk(p256dh, auth) {
  try { const p = unb64u(p256dh), a = unb64u(auth); return p.length === 65 && p[0] === 4 && a.length === 16; } catch (e) { return false; }
}

// ---------- กุญแจ VAPID ----------
// คืน { priv: CryptoKey, pub: base64url(65 ไบต์) } · ผิดรูป/ไม่ตั้ง = null (ไม่ส่ง · ไม่โยน)
export async function vapidKeys(env) {
  const raw = env && env.RC_VAPID_JWK;
  if (typeof raw !== 'string' || raw.length < 50 || raw.length > 1000) return null;
  try {
    const j = JSON.parse(raw);
    if (!j || j.kty !== 'EC' || j.crv !== 'P-256' || typeof j.x !== 'string' || typeof j.y !== 'string' || typeof j.d !== 'string') return null;
    const x = unb64u(j.x), y = unb64u(j.y);
    if (x.length !== 32 || y.length !== 32 || unb64u(j.d).length !== 32) return null;
    const priv = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: j.x, y: j.y, d: j.d, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    return { priv: priv, pub: b64u(cat(new Uint8Array([4]), x, y)) };
  } catch (e) { return null; }
}
export async function vapidAuth(keys, endpoint, sub, nowMs) {
  const aud = new URL(endpoint).origin;
  const h = b64u(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const p = b64u(te.encode(JSON.stringify({ aud: aud, exp: Math.floor((nowMs || Date.now()) / 1000) + 12 * 3600, sub: sub })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.priv, te.encode(h + '.' + p));
  return 'vapid t=' + h + '.' + p + '.' + b64u(sig) + ', k=' + keys.pub;
}
function subjectOf(env) { const u = env && env.RC_APP_URL; if (typeof u === 'string' && /^https:\/\/[^\s]{4,300}$/.test(u)) { try { return new URL(u).origin; } catch (e) {} } return 'mailto:rc-push@example.com'; }

// ---------- เข้ารหัส (RFC 8291 aes128gcm · record เดียว) ----------
async function hmac(key, data) { const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); return new Uint8Array(await crypto.subtle.sign('HMAC', k, data)); }
export async function encrypt(p256dh, auth, text, test) {
  const ua = unb64u(p256dh), sec = unb64u(auth);
  const eph = test && test.eph ? test.eph : await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
  const prkKey = await hmac(sec, shared);
  const ikm = await hmac(prkKey, cat(te.encode('WebPush: info\0'), ua, asPub, new Uint8Array([1])));
  const salt = test && test.salt ? test.salt : crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(te.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, cat(te.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);
  const plain = cat(te.encode(text), new Uint8Array([2]));   // record สุดท้าย ไม่เติม padding
  const k = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, k, plain));
  const rs = 4096, head = new Uint8Array(21); head.set(salt, 0); new DataView(head.buffer).setUint32(16, rs); head[20] = asPub.length;
  return cat(head, asPub, ct);
}

// ส่ง 1 เครื่อง → { ok } | { gone } (เลิกส่งเครื่องนี้) | { retry } | { bad }
export async function sendOne(env, keys, dev, text, nowMs) {
  if (!endpointOk(dev.endpoint) || !subKeysOk(dev.p256dh, dev.auth)) return { gone: true, code: 'bad_sub' };
  let r, body;
  // Codex PUSH r4/r5: กุญแจเครื่องไม่ใช่จุดบนเส้นโค้ง = bad_key (ไม่ลองซ้ำ) · ขั้นเข้ารหัสอื่นล้ม = ลองใหม่ได้ (enc)
  try { await crypto.subtle.importKey('raw', unb64u(dev.p256dh), { name: 'ECDH', namedCurve: 'P-256' }, false, []); } catch (e) { return { bad: true, code: 'bad_key' }; }
  try { body = await encrypt(dev.p256dh, dev.auth, text); } catch (e) { return { retry: true, code: 'enc' }; }
  try {
    const ac = new AbortController(), t = setTimeout(function () { ac.abort(); }, PUSH.TIMEOUT);
    try {
      r = await fetch(dev.endpoint, { method: 'POST', redirect: 'manual', signal: ac.signal, headers: { Authorization: await vapidAuth(keys, dev.endpoint, subjectOf(env), nowMs), TTL: String(PUSH.TTL), Urgency: 'high', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream' }, body: body });
    } finally { clearTimeout(t); }
  } catch (e) { return { retry: true, code: 'net' }; }
  if (r.status >= 200 && r.status < 300) return { ok: true };
  if (r.status === 404 || r.status === 410) return { gone: true, code: 'http_' + r.status };
  if (r.status === 403) return { bad: true, code: 'http_403' };             // Codex PUSH r2: 403 อาจเป็นปัญหาฝั่งระบบ (กุญแจ/ลายเซ็น) → ไม่ปิดเครื่อง · เปลี่ยนกุญแจ = หน้าเว็บเห็นกุญแจไม่ตรงแล้วสมัครใหม่เอง
  if (r.status === 429 || r.status >= 500) return { retry: true, code: 'http_' + r.status };
  return { bad: true, code: 'http_' + r.status };
}

// ---------- คิว ----------
// aud = ส่งถึงใคร (10 ธ.ค. 69 คุณหลิงเลือก): 'staff' = เจ้าของ + แอดมิน (ลงงานใหม่) · ไม่ระบุ/ค่าอื่น/คิวเก่า = เจ้าของเท่านั้น (ขอเข้าแอป · งานรอใส่ราคา)
// เขียนในธุรกรรมของเหตุการณ์ · id ต้องคงที่ต่อเหตุการณ์ (ส่งซ้ำ = mustNotExist ชน → ใช้ร่วมกับ outbox Telegram ที่ id คงที่แบบเดียวกัน)
export function pushEnq(id, o, nowIso) {
  if (!/^[A-Za-z0-9_-]{4,80}$/.test(id)) throw new Error('push id');
  return wSet('rc_push_outbox/' + id, { kind: o.kind, title: oneLine(o.title, 60), body: oneLine(o.body, 140), tag: oneLine(o.tag || id, 40), url: '/rc/', aud: o.aud === 'staff' ? 'staff' : 'owner', only_emp: o.only_emp || null, only_dev: o.only_dev || null,
    created_at: nowIso, at: nowIso, status: 'pending', tries: 0, done: [], lease_id: null, lease_until: null }, { mustNotExist: true });
}
// คิวแจ้งเตือนถึงคนขับคนเดียว (only_emp บังคับ) · เขียนในธุรกรรมของเหตุการณ์ · id คงที่ต่อเหตุการณ์
export function pushEnqDrv(id, o, nowIso) {
  if (!/^[A-Za-z0-9_-]{4,80}$/.test(id)) throw new Error('push id');
  if (typeof o.only_emp !== 'string' || !/^[A-Za-z0-9_-]{8,80}$/.test(o.only_emp)) throw new Error('push emp');
  return wSet(KD.box + '/' + id, { kind: o.kind, title: oneLine(o.title, 60), body: oneLine(o.body, 140), tag: oneLine(o.tag || id, 40), url: '/rc/', aud: 'driver', only_emp: o.only_emp, only_dev: o.only_dev || null,
    created_at: nowIso, at: nowIso, status: 'pending', tries: 0, done: [], lease_id: null, lease_until: null }, { mustNotExist: true });
}
// เครื่องยังส่งได้ไหม: session ของเครื่องยังใช้ได้ (ไม่ยกเลิก · อนุมัติแล้ว · ไม่หมดอายุ) + พนักงานเป็นเจ้าของ active
function devAlive(d, s, e, nowMs, drv) {
  return !!(d && s && e && s.emp_id === d.emp_id && s.revoked === false && s.pending_approval === false && (s.expires_ms || ms(s.expires_at)) > nowMs && e.status === 'active' && (e.role === 'owner' || e.role === 'admin' || (drv === true && e.role === 'driver')));
}
// เครื่องที่ส่งได้ ณ ตอนนี้ (อ่านในธุรกรรม) · คืน { live: [{ id, endpoint, p256dh, auth, sid }], stale: [เครื่องที่ล็อกอินหมดสิทธิ์แล้ว] }
// Codex PUSH r1 ข้อ 7: เครื่องที่ session/พนักงานหมดสิทธิ์ → ผู้เรียกปิดทิ้ง (active:false) ไม่ให้กินที่ 50 รายการ
async function liveDevices(env, tx, nowMs, onlyEmp, onlyDev, aud, K) {
  K = K || KS;
  if (K.drv && !onlyEmp) return { live: [], stale: [] };   // คิวคนขับต้องระบุคน
  const devs = K.drv ? await tQuery(env, tx, K.dev, { emp_id: onlyEmp, active: true }, PUSH.DRV_OWN_MAX + 5, { upTo: true }) : await tQuery(env, tx, K.dev, { active: true }, PUSH.DEV_MAX, { upTo: true });
  if (!devs.length) return { live: [], stale: [] };
  const paths = [];
  devs.forEach(function (d) { paths.push('rc_sessions/' + d.sid, 'rc_employees/' + d.emp_id); });
  const g = await tGet(env, tx, Array.from(new Set(paths.filter(function (p) { return /^rc_(sessions|employees)\/[A-Za-z0-9_-]{8,80}$/.test(p); }))));
  const okDev = function (d) { return devAlive(d, g['rc_sessions/' + d.sid], g['rc_employees/' + d.emp_id], nowMs, K.drv); };
  const live = [], stale = [];
  devs.forEach(function (d) {
    if (!okDev(d)) { stale.push(d); return; }
    if (!K.drv && aud !== 'staff' && g['rc_employees/' + d.emp_id].role !== 'owner') return;   // เรื่องของเจ้าของ: เครื่องแอดมินไม่ได้รับ (บทบาทอ่านสดในธุรกรรมนี้ · ไม่ปิดเครื่อง)
    if (onlyEmp && d.emp_id !== onlyEmp) return;
    if (onlyDev && d._id !== onlyDev) return;
    live.push({ id: d._id, endpoint: d.endpoint, p256dh: d.p256dh, auth: d.auth, sid: d.sid, tok: typeof d.tok === 'string' ? d.tok : '' });
  });
  return { live: live, stale: stale };
}
// ส่ง 1 รายการในคิว (จอง lease ก่อน · บันทึกผลได้เฉพาะ lease ที่ยังตรง) · คืนสถานะ
export async function pushDeliver(env, keys, id, nowMs0, K) {
  K = K || KS;
  const path = K.box + '/' + id, lid = randomHex(12);
  const t0 = Date.now(), clock = function () { return (nowMs0 || Date.now()) + (Date.now() - t0); };
  const claim = await withTx5(env, async function (tx) {
    const d = (await tGet(env, tx, [path]))[path];
    if (!d || d.status === 'sent' || d.status === 'partial' || d.status === 'dead') return { writes: [], result: null };
    const now = clock();
    if (d.status === 'sending' && ms(d.lease_until) > now) return { writes: [], result: null };
    if (now - ms(d.created_at) > PUSH.MAX_AGE || (d.tries || 0) >= PUSH.MAX_TRIES) return { writes: [wPatch(path, { status: 'dead', dead_at: iso(now), lease_id: null, lease_until: null }, { updateTime: d._updateTime })], result: 'dead' };
    const done = Array.isArray(d.done) ? d.done : [];
    const L = await liveDevices(env, tx, now, d.only_emp || null, d.only_dev || null, d.aud, K);
    const offW = L.stale.map(function (x) { return wPatch(K.dev + '/' + x._id, { active: false, off_at: iso(now), off_reason: 'session' }, { updateTime: x._updateTime }); });
    const skip = Array.isArray(d.skip) ? d.skip : [];   // Codex PUSH r3: เครื่องที่ผู้ให้บริการปฏิเสธ (403/อื่น ๆ) ไม่ส่งซ้ำในรอบลองใหม่
    const devs = L.live.filter(function (x) { return done.indexOf(x.id) < 0 && skip.indexOf(x.id) < 0; });
    if (!devs.length) return { writes: offW.concat([wPatch(path, { status: skip.length ? 'partial' : 'sent', sent_at: iso(now), n: done.length, lease_id: null, lease_until: null }, { updateTime: d._updateTime })]), result: skip.length ? 'partial' : 'sent' };   // Codex PUSH r5: คืนสถานะที่บันทึกจริง
    return { writes: offW.concat([wPatch(path, { status: 'sending', lease_id: lid, lease_until: iso(now + PUSH.LEASE), tries: (d.tries || 0) + 1, last_try: iso(now) }, { updateTime: d._updateTime })]),
      result: { devs: devs, text: JSON.stringify({ title: String(d.title || ''), body: String(d.body || ''), tag: String(d.tag || id), url: '/rc/' }) } };
  });
  if (!claim || typeof claim === 'string') return claim || 'skip';   // 'dead' | 'sent' | 'partial' (ไม่เหลือเครื่องให้ส่ง)
  const okIds = [], gone = [], badIds = [], codes = [];
  let retry = false;
  for (const dv of claim.devs) {
    if (Date.now() - t0 > PUSH.BUDGET) { retry = true; codes.push('budget'); break; }   // เหลือไว้รอบหน้า (lease ยังไม่หมด)
    // Codex PUSH r13/r14: ใส่ "รหัสรอบการเปิด" (tok · สุ่มใหม่ทุกครั้งที่กดเปิด) ในข้อความ → service worker แสดงเนื้อหาเฉพาะเมื่อตรงกับรอบที่เปิดอยู่ในเบราว์เซอร์นั้น (endpoint เดิมแต่คนละรอบ/คนละล็อกอิน = ไม่ตรง)
    const r = await sendOne(env, keys, dv, JSON.stringify(Object.assign(JSON.parse(claim.text), { dev: dv.tok })), clock());
    if (r.ok) okIds.push(dv.id); else if (r.gone) gone.push(dv); else if (r.retry) retry = true; else badIds.push(dv.id);
    if (!r.ok) codes.push(r.code);
  }
  const fin0 = await withTx5(env, async function (tx) {   // คืนสถานะสะสมของคิว (รวมรอบก่อน) ถ้าบันทึกได้
    const d = (await tGet(env, tx, [path]))[path];
    const w = [];
    // เครื่องที่ผู้ให้บริการบอกว่าเลิกใช้ → ปิดเครื่องนั้น (ไม่ขึ้นกับ lease) · Codex PUSH r1 ข้อ 4: ปิดเฉพาะเมื่อยังเป็นการสมัครชุดเดียวกับที่ส่ง (ปลายทาง+กุญแจ+sid ตรง) — สมัครใหม่ระหว่างส่ง = ไม่ปิด
    if (gone.length) {
      const gd = await tGet(env, tx, gone.map(function (x) { return K.dev + '/' + x.id; }));
      gone.forEach(function (x) { const g = gd[K.dev + '/' + x.id]; if (g && g.active === true && g.endpoint === x.endpoint && g.p256dh === x.p256dh && g.auth === x.auth && g.sid === x.sid) w.push(wPatch(K.dev + '/' + x.id, { active: false, off_at: iso(clock()), off_reason: 'gone' }, { updateTime: g._updateTime })); });
    }
    if (d && d.status === 'sending' && d.lease_id === lid) {
      const done = (Array.isArray(d.done) ? d.done : []).concat(okIds), skip = (Array.isArray(d.skip) ? d.skip : []).concat(badIds, gone.map(function (x) { return x.id; }));
      // จบรอบโดยมีเครื่องที่ไม่ได้รับ (ถูกปฏิเสธ/เลิกใช้) = status 'partial' (ไม่ใช่ 'sent') ให้เห็นในฐาน · ไม่ลองซ้ำเครื่องนั้น · Codex PUSH r4: เครื่อง 410 เก็บใน skip ด้วย (รอบลองใหม่ยังรู้ว่ามีเครื่องไม่ได้รับ)
      const fin = skip.length ? 'partial' : 'sent';
      w.push(wPatch(path, retry ? { status: 'failed', done: done, skip: skip, lease_id: null, lease_until: null, err: codes.slice(0, 5).join(',') }
        : { status: fin, sent_at: iso(clock()), done: done, skip: skip, n: done.length, lease_id: null, lease_until: null, err: codes.length ? codes.slice(0, 5).join(',') : null }, { updateTime: d._updateTime }));
    }
    // Codex PUSH r6: lease ยังเป็นของรอบนี้ = คืนสิ่งที่บันทึก (retry/partial/sent) · ไม่ใช่ = 'lost' (ทั้งกรณีส่งสำเร็จและกรณีต้องลองใหม่)
    if (!(d && d.status === 'sending' && d.lease_id === lid)) return { writes: w, result: 'lost' };
    return { writes: w, result: retry ? 'retry' : ((Array.isArray(d.skip) && d.skip.length) || badIds.length || gone.length ? 'partial' : 'sent') };
  });
  // Codex PUSH r5: คืนเฉพาะสถานะที่บันทึกได้จริง · lease ถูกคนอื่นเอาไป (บันทึกไม่ได้) = 'lost' (ไม่นับว่าส่งแล้ว)
  return fin0 || 'lost';
}
// ส่งทันทีหลัง commit (Pages) · ไม่มีกุญแจ = ไม่ทำอะไร (cron ส่งแทนถ้ามีกุญแจ) · ไม่โยน
export async function pushKick(env, ids) {
  try {
    const keys = await vapidKeys(env); if (!keys) return { disabled: true };
    const out = {};
    for (const raw of (ids || []).slice(0, 5)) {
      const drv = typeof raw === 'string' && raw.slice(0, 2) === 'd:', id = drv ? raw.slice(2) : raw;
      let r; try { r = await pushDeliver(env, keys, id, undefined, drv ? KD : KS); } catch (e) { r = 'error'; }
      if (drv && (r === 'retry' || r === 'error')) {   // คิวคนขับไม่มี cron เก็บตก → รอสั้น ๆ แล้วลองอีกครั้งเดียว
        await new Promise(function (res) { setTimeout(res, PUSH.DRV_RETRY_MS); });
        try { r = await pushDeliver(env, keys, id, undefined, KD); } catch (e) { r = 'error'; }
      }
      out[raw] = r;
    }
    return out;
  } catch (e) { return { error: true }; }
}
// cron ทุก 5 นาที: เก็บตกคิวที่ยังไม่ส่ง (แบบเดียวกับ outbox Telegram)
export async function pushSweep(env, nowMs, dl, late) {
  nowMs = nowMs || Date.now();
  const s0 = Date.now();   // Codex PUSH r16: เวลาที่ใช้ไปในรอบนี้บวกเข้ากับ nowMs ทุกรายการ (lease ของรายการท้าย ๆ ไม่ล้า)
  const keys = await vapidKeys(env);
  if (!keys) return { disabled: true };
  const out = { sent: 0, retry: 0, dead: 0, none: 0, skipped: 0 };
  const cands = await withTx5(env, async function (tx) {
    const cur = await cursorRead(env, tx, 'push'), next = {}, per = [];
    for (const st of ['pending', 'failed', 'sending']) per.push(await scan(env, tx, 'rc_push_outbox', st, PUSH.PAGE[st], cur, next));
    return { writes: [], result: { cur: cur, next: next, list: interleave(per, cur.rot).map(function (d) { return { id: d._id, k: 'rc_push_outbox.' + d.status }; }) } };
  });
  const P = progress(cands.cur, cands.next, cands.list);
  for (const c of cands.list) {
    if (late && late(dl)) { out.partial = out.stopped = true; break; }
    P.start(c);
    let r; try { r = await pushDeliver(env, keys, c.id, nowMs + (Date.now() - s0)); } catch (e) { r = 'error'; }
    if (r === 'sent') out.sent++; else if (r === 'partial') { out.sent++; out.part = (out.part || 0) + 1; } else if (r === 'retry' || r === 'error') out.retry++; else if (r === 'dead') out.dead++; else if (r === 'none') out.none++; else out.skipped++;
  }
  if (out.retry) out.partial = true;
  await cursorSave(env, 'push', Object.assign(P.cursor(), { rot: ((cands.cur.rot | 0) + 1) % 1e6 }));
  return out;
}

// ---------- คำสั่งเจ้าของ (/api/rc/<คำสั่ง>) ----------
function pushUser(ctx) { const r = ctx.actor && ctx.actor.role; if (r !== 'owner' && r !== 'admin' && r !== 'driver') throw new Reject('forbidden', 'บทบาทนี้เปิดแจ้งเตือนไม่ได้'); return isStaff(ctx.actor) ? KS : KD; }
async function devId(endpoint) { return 'pd_' + (await sha256hex('rc_push|' + endpoint)).slice(0, 40); }
// เครื่องนี้ (เอกสารปัจจุบัน) เปิดอยู่ให้ "ล็อกอินอื่น" ที่ยังมีสิทธิ์ไหม (ใช้ตอนสมัคร + push-info)
async function heldByOther(ctx, cur, K) {
  if (!(cur && cur.active === true && !(cur.emp_id === ctx.actor.emp && cur.sid === ctx.actor.sid))) return false;
  const sp = 'rc_sessions/' + cur.sid, ep = 'rc_employees/' + cur.emp_id;
  const od = /^rc_sessions\/[A-Za-z0-9_-]{8,80}$/.test(sp) && /^rc_employees\/[A-Za-z0-9_-]{8,80}$/.test(ep) ? await tGet(ctx.env, ctx.tx, [sp, ep]) : {};
  return devAlive(cur, od[sp], od[ep], Date.now(), K.drv);
}
// อีกทะเบียน (เจ้าของ/แอดมิน ↔ คนขับ) ถือ endpoint นี้อยู่ไหม: เปิดให้ล็อกอินอื่นที่ยังใช้ได้ หรืออยู่ในช่วงจองของล็อกอินอื่น (อ่านในธุรกรรม = ชนกันถ้าแก้พร้อมกัน)
async function otherBusy(ctx, id, K) {
  const KO = K.drv ? KS : KD, op = KO.dev + '/' + id, od = (await tGet(ctx.env, ctx.tx, [op]))[op];
  if (!od) return false;
  if (od.hold_sid && od.hold_sid !== ctx.actor.sid && ms(od.hold_until) > Date.now()) return true;
  // Codex r2 ข้อ 3: ข้ามทะเบียนไม่ดูบทบาท — ล็อกอินที่เปิดไว้ยังใช้ได้ (แม้บทบาทเปลี่ยนไปแล้ว) = ยังถือมือถือเครื่องนี้อยู่
  return heldByOther(ctx, od, { drv: true });
}
export const PUSH_COMMANDS = Object.create(null);
// สถานะ: ตั้งกุญแจแล้วไหม + กุญแจสาธารณะ (ให้เบราว์เซอร์สมัคร) + เครื่องนี้ลงทะเบียนอยู่ไหม (ส่ง endpoint ของเครื่องตัวเองมาเทียบ)
PUSH_COMMANDS['push-info'] = {
  readOnly: true, allow: ['endpoint'], noCfg: true,
  paths: function () { return []; },
  run: async function (ctx, b) {
    const K = pushUser(ctx);
    const keys = await vapidKeys(ctx.env);
    let mine = false, busy = false, tok = null;
    if (b.endpoint !== undefined) {
      if (!endpointOk(b.endpoint)) throw new Reject('field', 'ปลายทางแจ้งเตือนไม่ถูกต้อง');
      const p = K.dev + '/' + await devId(b.endpoint), d = (await tGet(ctx.env, ctx.tx, [p]))[p];
      mine = !!(d && d.active === true && d.emp_id === ctx.actor.emp && d.sid === ctx.actor.sid);
      if (mine && typeof d.tok === 'string') tok = d.tok;
      busy = !mine && (await heldByOther(ctx, d, K) || await otherBusy(ctx, await devId(b.endpoint), K));   // Codex PUSH r5: หน้าเว็บถามก่อนยกเลิกการสมัครเก่า (ยังเป็นของล็อกอินอื่นที่มีสิทธิ์ = ห้ามยกเลิก)
    }
    return { writes: [], result: { configured: !!keys, key: keys ? keys.pub : null, mine: mine, busy: busy, dev: tok } };
  }
};
// เปิด/ปิดเตือนเครื่องนี้ · ผูกกับ session ที่กด (ออก/ถูกยกเลิกเครื่อง = หยุดส่งเอง) · ต่อเจ้าของ active ได้ ≤ 5 เครื่อง (เกิน = ปิดเครื่องเก่าสุด)
PUSH_COMMANDS['push-sub'] = {
  allow: ['opId', 'op', 'endpoint', 'p256dh', 'auth', 'hold'], noCfg: true,
  paths: function () { return []; },
  run: async function (ctx, b) {
    const K = pushUser(ctx);
    if (b.op !== 'add' && b.op !== 'del' && b.op !== 'hold') throw new Reject('field', 'คำสั่งไม่ถูกต้อง');
    if (b.hold !== undefined && (b.op === 'del' || typeof b.hold !== 'string' || !/^[0-9a-f]{16,64}$/.test(b.hold))) throw new Reject('field', 'รหัสการจองไม่ถูกต้อง');
    if (!endpointOk(b.endpoint)) throw new Reject('field', 'ปลายทางแจ้งเตือนไม่ถูกต้อง (รองรับเฉพาะ Apple / Google / Mozilla / Microsoft)');
    const id = await devId(b.endpoint), p = K.dev + '/' + id;
    const cur = (await tGet(ctx.env, ctx.tx, [p]))[p];
    // Codex PUSH r16–r17: ก่อนยกเลิกการสมัครเก่าในเบราว์เซอร์ (กุญแจเปลี่ยน / ปิดค้าง) → "จอง" endpoint ให้ล็อกอินนี้ในธุรกรรมเดียวกับการตรวจ
    // ยังเป็นของล็อกอินอื่นที่มีสิทธิ์ / อยู่ในช่วงจองของล็อกอินอื่น = busy (ไม่จอง ไม่ยกเลิก) · จองแล้ว ล็อกอินอื่นสมัครทับไม่ได้จนหมดช่วงจอง (add ข้อ hold_sid ด้านล่าง)
    if (b.op === 'hold') {
      if (b.p256dh !== undefined || b.auth !== undefined) throw new Reject('field', 'ส่งช่องที่ไม่อนุญาต');
      if (await heldByOther(ctx, cur, K) || await otherBusy(ctx, id, K)) return { writes: [], result: { held: false, busy: true } };
      if (cur && cur.hold_sid && cur.hold_sid !== ctx.actor.sid && ms(cur.hold_until) > Date.now()) return { writes: [], result: { held: false, busy: true } };
      // Codex PUSH r19: ล็อกอินเดียวกันจองซ้อนระหว่างที่การจองเดิมยังไม่หมดเวลา (อีกแท็บ) = ไม่ออกรหัสใหม่ทับ → แท็บแรกยกเลิกได้โดยไม่มีใครสมัครแทรก
      // ส่งรหัสเดิมมา (แท็บเดิมลองยกเลิกซ้ำ) = ใช้การจองเดิมต่อ (ไม่ต่อเวลา ไม่ออกรหัสใหม่)
      if (cur && cur.hold_sid === ctx.actor.sid && cur.hold_op && ms(cur.hold_until) > Date.now()) return { writes: [], result: b.hold === cur.hold_op ? { held: true, busy: false, op: cur.hold_op } : { held: false, busy: false, pending: true } };
      // Codex PUSH r18–r19: จำกัดการจองต่อเจ้าของ ≤ HOLD_MAX ต่อช่วง HOLD · ตัวนับเก็บในเอกสาร ph_<emp> (อ่าน+เขียนในธุรกรรมเดียว = นับครบทุกครั้ง ไม่พึ่ง query ที่อ่านได้จำกัด)
      const hq = K.dev + '/ph_' + ctx.actor.emp, hd = (await tGet(ctx.env, ctx.tx, [hq]))[hq];
      const nowH = Date.now(), recent = (hd && Array.isArray(hd.holds) ? hd.holds : []).filter(function (t) { return typeof t === 'string' && ms(t) > nowH; });
      if (recent.length >= PUSH.HOLD_MAX) throw new Reject('limit', 'ขอยกเลิกการสมัครเดิมถี่เกินไป — รอ 10 นาทีแล้วลองใหม่');
      // Codex PUSH r18: รหัสการจองครั้งนี้ (hold_op) — ระหว่างจอง แม้ล็อกอินเดียวกัน (แท็บอื่น/คำขอเก่า) ก็สมัคร endpoint นี้ไม่ได้ ถ้าไม่มีรหัสนี้
      const hop = randomHex(12), until = iso(nowH + PUSH.HOLD);
      const hp = { hold_sid: ctx.actor.sid, hold_emp: ctx.actor.emp, hold_op: hop, hold_until: until };
      if (cur && cur.active === true) Object.assign(hp, { active: false, off_at: ctx.now, off_reason: 'hold' });   // ของล็อกอินนี้เอง หรือของล็อกอินที่หมดสิทธิ์แล้ว = ปิดก่อนยกเลิก
      return { writes: [wSet(hq, { kind: 'hold_quota', holds: recent.concat([until]), at: ctx.now }, hd ? { updateTime: hd._updateTime } : { mustNotExist: true }),
        cur ? wPatch(p, hp, { updateTime: cur._updateTime }) : wSet(p, Object.assign({ endpoint: b.endpoint, active: false, created_at: ctx.now, kind: 'hold' }, hp), { mustNotExist: true })], result: { held: true, busy: false, op: hop } };
    }
    if (b.op === 'del') {
      if (b.p256dh !== undefined || b.auth !== undefined) throw new Reject('field', 'ส่งช่องที่ไม่อนุญาต');
      if (!cur || cur.active !== true || cur.emp_id !== ctx.actor.emp || cur.sid !== ctx.actor.sid) return { writes: [], result: { off: false } };   // Codex PUSH r2: ปิดได้เฉพาะล็อกอินที่เปิดไว้
      // Codex PUSH r10: ปิด + "จอง" endpoint นี้ไว้ให้ล็อกอินที่ปิด PUSH.HOLD (ล็อกอินอื่นสมัครทับไม่ได้) → เบราว์เซอร์ยกเลิก subscription ในช่วงนี้ได้โดยไม่ไปตัดของใคร
      return { writes: [wPatch(p, { active: false, off_at: ctx.now, off_reason: 'owner', hold_sid: ctx.actor.sid, hold_until: iso(Date.now() + PUSH.HOLD) }, { updateTime: cur._updateTime })], result: { off: true } };
    }
    if (!subKeysOk(b.p256dh, b.auth)) throw new Reject('field', 'กุญแจเครื่องไม่ถูกต้อง');
    // Codex PUSH r4: ต้องเป็นจุดบนเส้นโค้ง P-256 จริง (รูปแบบถูกแต่จุดผิด = เข้ารหัสไม่ได้ตอนส่ง)
    try { await crypto.subtle.importKey('raw', unb64u(b.p256dh), { name: 'ECDH', namedCurve: 'P-256' }, false, []); } catch (e) { throw new Reject('field', 'กุญแจเครื่องไม่ถูกต้อง'); }
    if (!(await vapidKeys(ctx.env))) throw new Reject('state', 'ระบบยังไม่ได้ตั้งรหัสแจ้งเตือน (RC_VAPID_JWK) — แจ้งห้อง Code');
    const w = [];
    // Codex PUSH r2: มือถือนี้ผูกกับล็อกอินอื่นที่ยังใช้ได้ = ไม่ให้ยึด (ล็อกอินเดิมออก/ถูกยกเลิก/หมดอายุแล้ว = ยึดได้ เช่น ออกแล้วอีกคนเข้าในมือถือเครื่องเดิม)
    if (await heldByOther(ctx, cur, K)) throw new Reject('state', 'มือถือนี้เปิดแจ้งเตือนให้ล็อกอินอื่นอยู่ — ให้ล็อกอินนั้นกดปิดก่อน');
    if (await otherBusy(ctx, id, K)) throw new Reject('state', 'มือถือนี้เปิดแจ้งเตือนให้ล็อกอินอื่นอยู่ — ให้ล็อกอินนั้นกดปิดก่อน');
    if (cur && cur.hold_sid && cur.hold_sid !== ctx.actor.sid && ms(cur.hold_until) > Date.now()) throw new Reject('state', 'มือถือนี้เพิ่งปิดแจ้งเตือน — รอสักครู่แล้วลองใหม่');   // Codex PUSH r10: ช่วงจองหลังกดปิด
    if (cur && cur.hold_sid === ctx.actor.sid && cur.hold_op && ms(cur.hold_until) > Date.now() && b.hold !== cur.hold_op) throw new Reject('state', 'มือถือนี้กำลังยกเลิกการสมัครเดิมอยู่ — รอสักครู่แล้วลองใหม่');   // Codex PUSH r18: จองด้วย op hold = ต้องมีรหัสการจองนั้น
    // ตัวนับต่อเจ้าของ (อ่าน+เขียนในธุรกรรมเดียว) → สมัครพร้อมกัน 2 คำขอ = ชนกัน ลองใหม่ทีละคำขอ (query อย่างเดียวกันเอกสารใหม่แทรกไม่ได้)
    const qp = K.dev + '/pq_' + ctx.actor.emp, qd = (await tGet(ctx.env, ctx.tx, [qp]))[qp];
    w.push(wSet(qp, { emp_id: ctx.actor.emp, at: ctx.now, kind: 'quota' }, qd ? { updateTime: qd._updateTime } : { mustNotExist: true }));
    // Codex PUSH r3: เพดานรวมทุกคน (ตัวส่งอ่านได้ ≤ DEV_MAX) — เต็ม = ไม่รับเครื่องใหม่ (เครื่องเดิมสมัครซ้ำได้)
    // Codex PUSH r5: เพิ่มเครื่องใหม่ทุกคำขอ (ทุกเจ้าของ) ต้องอ่าน+เขียนตัวล็อกกลาง pq__all ในธุรกรรมเดียว → นับ+เพิ่มทีละคำขอทั้งระบบ
    if (!(cur && cur.active === true)) { const gp = K.dev + '/pq__all', gq = (await tGet(ctx.env, ctx.tx, [gp]))[gp]; w.push(wSet(gp, { at: ctx.now, kind: 'quota' }, gq ? { updateTime: gq._updateTime } : { mustNotExist: true })); }
    if (!(cur && cur.active === true)) { const cap = K.drv ? PUSH.DDEV_MAX : PUSH.DEV_MAX, all = await tQuery(ctx.env, ctx.tx, K.dev, { active: true }, cap, { upTo: true }); if (all.length >= cap - 5) throw new Reject('limit', 'เครื่องรับแจ้งเตือนเต็มแล้ว — ปิดเครื่องที่ไม่ใช้ก่อน'); }
    const mineAll = (await tQuery(ctx.env, ctx.tx, K.dev, { emp_id: ctx.actor.emp, active: true }, 20, { upTo: true })).filter(function (d) { return d._id !== id; })
      .sort(function (x, y) { return ms(x.created_at) - ms(y.created_at); });
    while (mineAll.length >= (K.drv ? PUSH.DRV_OWN_MAX : PUSH.OWN_DEV_MAX)) { const o = mineAll.shift(); w.push(wPatch(K.dev + '/' + o._id, { active: false, off_at: ctx.now, off_reason: 'limit' }, { updateTime: o._updateTime })); }
    const tok = randomHex(12);   // Codex PUSH r14: รหัสรอบการเปิด — ใหม่ทุกครั้ง (สมัคร endpoint เดิมซ้ำ/ย้ายล็อกอิน = รหัสใหม่ ข้อความค้างของรอบเก่าไม่ตรง)
    w.push(wSet(p, { tok: tok, emp_id: ctx.actor.emp, sid: ctx.actor.sid, endpoint: b.endpoint, p256dh: b.p256dh, auth: b.auth, active: true, created_at: ctx.now, off_at: null, off_reason: null }, cur ? { updateTime: cur._updateTime } : { mustNotExist: true }));
    return { writes: w, result: { on: true, dev: tok } };
  }
};
// ส่งทดสอบ: เข้าคิวเฉพาะเครื่องของเจ้าของที่กด (ไม่เด้งเครื่องคนอื่น) แล้วส่งทันทีหลัง commit
// Codex PUSH r1 ข้อ 8: ส่งเครื่องที่กดเท่านั้น (ส่ง endpoint ของเครื่องนี้มา · ต้องเป็นเครื่องของเจ้าของคนนี้ + ล็อกอินนี้ที่เปิดอยู่)
PUSH_COMMANDS['push-test'] = {
  allow: ['opId', 'endpoint'], noCfg: true, after: 'push_kick',
  paths: function () { return []; },
  run: async function (ctx, b) {
    const K = pushUser(ctx);
    if (!endpointOk(b.endpoint)) throw new Reject('field', 'ปลายทางแจ้งเตือนไม่ถูกต้อง');
    const did = await devId(b.endpoint), p = K.dev + '/' + did, d = (await tGet(ctx.env, ctx.tx, [p]))[p];
    if (!d || d.active !== true || d.emp_id !== ctx.actor.emp || d.sid !== ctx.actor.sid) throw new Reject('state', 'เครื่องนี้ยังไม่ได้เปิดแจ้งเตือน');
    const id = 'test_' + ctx.opHash.slice(0, 32);
    const t = { kind: 'test', title: '🔔 ทดสอบแจ้งเตือน', body: 'แอปค่าเที่ยวเด้งเตือนเครื่องนี้ได้แล้ว', tag: 'rc-test', aud: 'staff', only_emp: ctx.actor.emp, only_dev: did };
    if (K.drv) return { writes: [pushEnqDrv(id, t, ctx.now)], result: { queued: true, push_ids: ['d:' + id] } };
    return { writes: [pushEnq(id, t, ctx.now)], result: { queued: true, push_ids: [id] } };
  }
};