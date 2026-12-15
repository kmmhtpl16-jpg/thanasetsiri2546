// rc-photos.js — ช่องอัปรูป + ผูกรูปกับงาน/จุดแวะ/น้ำมัน (แบบข้อ 5 Storage rules · 13.14) · ขั้น B2f 26 พ.ย. 69
//
// ลำดับ: เครื่องขอช่อง (photo-slot) → ได้ path + ชนิดไฟล์ + หมดอายุ 30 นาที → อัปตรงเข้า Firebase Storage (rules ตรวจช่อง)
//        → ส่ง path ไปกับคำสั่งงาน/น้ำมัน → ตัวกลางตรวจช่อง + ตรวจว่ามีไฟล์จริงใน Storage → ผูก (status 'bound') ในธุรกรรมเดียวกับงาน
// สถานะช่อง: pending (รออัป) · stale (หมดเวลาอัปแล้ว — ไฟล์อาจมีหรือไม่มี B5 ตรวจ) · bound (ผูกกับแถวแล้ว)
//            · cancelled (ปิดใช้งานคน/ยกเลิกเครื่อง B2e) · orphan / expired (B5 เก็บกวาด)
// path ในงาน = แบบเดิมของ Supabase "<emp>/<ปปปป-ดด>/<เวลา13หลัก>-<6ตัว>.<นามสกุล>" · path ใน Storage = "rc/" + path ในงาน
import { Reject, tGet, tQuery, wSet, wPatch, withTx5 } from './rc-store.js';
import { storageToken } from './tha-auth.js';

export const SLOT_TTL = 30 * 60e3;
export const SLOT_PENDING_MAX = 40;     // ช่องรออัปต่อคนพร้อมกัน (เพดานให้ cancelSlots ของ B2e อ่านครบ)
export const SLOT_DAY_MAX = 60;         // ช่องต่อคนต่อวัน (แบบข้อ 5)
export const FILE_MAX = 2 * 1024 * 1024;
const EXT = { jpg: 'image/jpeg', webp: 'image/webp', png: 'image/png' };
const PHOTO_RE = /^([0-9a-f-]{36})\/(\d{4}-\d{2})\/(\d{13}-(?:[a-z0-9]{6}(?:-swap)?|fixbill))\.(jpg|webp|png)$/;   // รวมชื่อรูปเดิมที่ย้ายมา (B6)
const isoAt = function (t) { return new Date(t).toISOString(); };
const bkk = function (ms) { return new Date(ms + 7 * 3600e3).toISOString(); };
function bucket(env) { return env.RC_BUCKET || 'thanasetsiri2546-20cb6.firebasestorage.app'; }

function randId(nowMs) {
  const al = 'abcdefghijklmnopqrstuvwxyz0123456789'; const a = new Uint8Array(6); crypto.getRandomValues(a);
  return String(nowMs).padStart(13, '0') + '-' + Array.from(a).map(function (x) { return al[x % al.length]; }).join('');
}

// ข้อมูลไฟล์ใน Storage (อ่านอย่างเดียว) · ไม่มีไฟล์ = null · อย่างอื่นผิดพลาด = โยน error (ไม่เดาว่าไม่มี)
export async function storageMeta(env, path) {
  const at = await storageToken(env);
  const r = await fetch('https://storage.googleapis.com/storage/v1/b/' + encodeURIComponent(bucket(env)) + '/o/' + encodeURIComponent(path), { signal: AbortSignal.timeout(20e3), headers: { Authorization: 'Bearer ' + at } });   // หมดเวลา = โยน (ผู้เรียกถือว่าไม่รู้)
  if (r.status === 404) return null;
  if (r.status !== 200) throw new Error('storage meta ' + r.status);
  const j = await r.json();
  if (!j || typeof j !== 'object' || j.name !== path) throw new Error('storage meta bad body');
  if (!/^\d{1,20}$/.test(String(j.generation || ''))) throw new Error('storage meta no generation');
  return { size: Number(j.size), contentType: String(j.contentType || ''), generation: String(j.generation), md5: md5hex(j.md5Hash) };
}

// 16 ไบต์แรกของไฟล์ — ใช้ตรวจลายเซ็นเบื้องต้น (ไม่ถอดรหัสภาพเต็ม · ไม่ยืนยันว่าเป็นภาพสมบูรณ์)
// อ่านเฉพาะรุ่น (generation) เดียวกับที่ตรวจขนาด/ชนิดแล้ว · อ่านก้อนข้อมูลจาก stream จนครบ 16 ไบต์แล้ว cancel (ก้อนที่ได้อาจใหญ่กว่า 16 ไบต์ตามที่ปลายทางส่ง · ไฟล์ ≤ 2 MB ตามที่ตรวจ metadata แล้ว)
export async function storageHead(env, path, generation, size) {
  const at = await storageToken(env);
  const r = await fetch('https://storage.googleapis.com/storage/v1/b/' + encodeURIComponent(bucket(env)) + '/o/' + encodeURIComponent(path) + '?alt=media&generation=' + encodeURIComponent(generation), { headers: { Authorization: 'Bearer ' + at, Range: 'bytes=0-15' } });
  if (r.status !== 200 && r.status !== 206) throw new Error('storage head ' + r.status);
  if (r.status === 206) {
    const m = /^bytes 0-(\d+)\/(\d+)$/.exec(r.headers.get('Content-Range') || '');
    if (!m || Number(m[1]) > 15 || Number(m[2]) !== size) throw new Error('storage head bad range');
  }
  const out = new Uint8Array(16); let n = 0;
  if (r.body) {
    const rd = r.body.getReader();
    // อ่านทีละก้อนจนได้ 16 ไบต์แล้วหยุดทันที (ก้อนแรกอาจใหญ่กว่า 16 ไบต์ได้ตามที่ปลายทางส่ง แต่ไม่อ่านก้อนถัดไป)
    while (n < 16) { const x = await rd.read(); if (x.done) break; const c = x.value.subarray(0, 16 - n); out.set(c, n); n += c.length; }
    try { await rd.cancel(); } catch (e) {}
  }
  return out.slice(0, n);
}
export function magicOk(type, b) {
  const at = function (i, arr) { return arr.every(function (x, k) { return b[i + k] === x; }); };
  if (type === 'image/jpeg') return b.length >= 3 && at(0, [0xff, 0xd8, 0xff]);
  if (type === 'image/png') return b.length >= 8 && at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (type === 'image/webp') return b.length >= 12 && at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50]);
  return false;
}

// ---------- กันรูปซ้ำ (15 ธ.ค. 69 · คุณหลิงเลือก "ทำทั้ง 2 อย่าง") ----------
// md5 = Storage คิดให้เอง (เครื่องปลอมไม่ได้) → ซ้ำเป๊ะ · dh = dHash 64 บิตที่เครื่องคิดก่อนอัป (ตัวช่วย ไม่ใช่หลักฐาน) → รูปเดิมที่ถูกย่อ/บีบอัดซ้ำ
// ดัชนีต่อเดือน rc_photo_ix/<ปปปป-ดด> { e: { <id รูป>: "md5|dh|tbl|row" } } (ตัวกลางอ่าน/เขียนเท่านั้น · กฎ Firestore ไม่มี = ห้ามหน้าเว็บ)
// ผูกรูปใหม่ (หลัง commit) → เทียบกับดัชนีเดือนนี้ + เดือนก่อน → เจอ = ติดธง dup_on/dup บน rc_photos (เจ้าของ/แอดมินอ่านได้อยู่แล้ว) · ไม่บล็อกคนขับ

// ทำ "หลังบันทึกคำสั่งสำเร็จแล้ว" (dupAfter) ในธุรกรรมแยก — ดัชนีพัง/เต็ม/ชนกัน = แค่ไม่มีป้าย งานคนขับไม่สะดุด (Codex r1 ข้อ 1–2)
// ดัชนีรายเดือน rc_photo_ix/<YYYY-MM ตามเวลาผูก (เวลาไทย)> · e = { <id รูป>: "md5|dh|tbl|row" } · เต็ม IX_MAX = หยุดเพิ่ม (ยังเทียบได้)
// 1 รายการ ≈ 120 ไบต์ → 4,000 รายการ ≈ 0.5 MB (เพดาน Firestore 1 MiB) · ใช้จริง ~900 รูป/เดือน
// ข้อจำกัดที่ยอมรับ: ดัชนีเดือนไหนเต็ม รูปหลังจากนั้นเทียบได้แค่กับรูปที่อยู่ในดัชนีแล้ว (คู่ใหม่-ใหม่จะไม่เจอ)
export const DUP = { DH_MAX: 6, WITH_MAX: 5, IX_MAX: 4000, ITEMS_MAX: 40 };
const DH_RE = /^[0-9a-f]{16}$/, MD5_RE = /^[0-9a-f]{32}$/;
function md5hex(b64) {
  if (typeof b64 !== 'string' || !/^[A-Za-z0-9+/]{22}==$/.test(b64)) return null;
  const bin = atob(b64); let h = '';
  for (let i = 0; i < bin.length; i++) h += bin.charCodeAt(i).toString(16).padStart(2, '0');
  return h.length === 32 ? h : null;
}
export function hamming(a, b) {
  let n = 0;
  for (let i = 0; i < 16; i += 4) { let x = parseInt(a.slice(i, i + 4), 16) ^ parseInt(b.slice(i, i + 4), 16); while (x) { n += x & 1; x >>= 1; } }
  return n;
}
export function ymPrev(ym) { const y = +ym.slice(0, 4), m = +ym.slice(5, 7); return m === 1 ? (y - 1) + '-12' : y + '-' + String(m - 1).padStart(2, '0'); }
export function ymOf(nowMs) { return new Date(nowMs + 7 * 3600 * 1000).toISOString().slice(0, 7); }
// หาคู่ซ้ำของรูปหนึ่งใบ: same = ไฟล์เดียวกัน (md5) · similar = ลายนิ้วมือต่าง ≤ DH_MAX บิต
// คล้ายกันในงาน/รายการเดียวกัน = ไม่นับ (รูปเริ่ม-จบมักคล้าย) · กรองก่อนนับ WITH_MAX (Codex r1 ข้อ 3)
export function dupFind(ixs, it) {
  const out = [];
  ixs.forEach(function (e) {
    Object.keys(e).forEach(function (k) {
      if (k === it.id) return;
      const v = String(e[k]).split('|');
      let kind = null;
      if (it.md5 && v[0] === it.md5) kind = 'same';
      else if (it.dh && DH_RE.test(v[1] || '') && hamming(it.dh, v[1]) <= DUP.DH_MAX) kind = 'similar';
      if (!kind) return;
      if (kind === 'similar' && v[2] === it.tbl && v[3] === it.row) return;
      out.push({ id: k, kind: kind, tbl: v[2] || null, row: v[3] || null });
    });
  });
  // ไฟล์ซ้ำเป๊ะขึ้นก่อน แล้วค่อยคล้าย (Codex r2) · เก็บไม่เกิน WITH_MAX
  return out.filter(function (x) { return x.kind === 'same'; }).concat(out.filter(function (x) { return x.kind !== 'same'; })).slice(0, DUP.WITH_MAX);
}
const ROW_COL = { jobs: 'rc_jobs', fuel: 'rc_fuel', job_stops: 'rc_job_stops' };
// หลัง commit: เทียบ + ติดธง + เพิ่มลงดัชนี ในธุรกรรมใหม่ (ชนกัน = withTx5 ลองใหม่เอง) · ล้มทุกแบบ = เงียบ คืน false
export async function dupAfter(env, items, nowMs) {
  try {
    const list = (items || []).filter(function (x) { return x && typeof x.id === 'string' && typeof x.path === 'string' && ROW_COL[x.tbl] && typeof x.row === 'string' && typeof x.field === 'string' && typeof x.photo === 'string'; }).slice(0, DUP.ITEMS_MAX);
    if (!list.length) return true;
    const ym = ymOf(nowMs), ixp = 'rc_photo_ix/' + ym, ixq = 'rc_photo_ix/' + ymPrev(ym), at = new Date(nowMs).toISOString();
    await withTx5(env, async function (tx) {
      const rows = list.map(function (x) { return ROW_COL[x.tbl] + '/' + x.row; });
      const d = await tGet(env, tx, [ixp, ixq].concat(list.map(function (x) { return x.path; }), rows));
      const cur = d[ixp], prev = d[ixq];
      const e = Object.assign({}, cur && cur.e && typeof cur.e === 'object' ? cur.e : {});
      const pe = prev && prev.e && typeof prev.e === 'object' ? prev.e : {};
      const writes = [];
      let added = 0;
      list.forEach(function (it, i) {
        const doc = d[it.path], rw = d[rows[i]];
        // รูปต้องยังอยู่ในช่องรูปของรายการจริง (ถูกเปลี่ยนรูปออกก่อนถึงคิวนี้ = ข้าม · Codex r2)
        if (!rw || !Array.isArray(rw[it.field]) || rw[it.field].indexOf(it.photo) < 0) return;
        // รูปต้องยังผูกอยู่กับรายการเดิม (ระหว่างนี้ถูกเปลี่ยนรูป = ข้าม) · มีอยู่ในดัชนีแล้ว = ทำไปแล้ว (ส่งซ้ำ)
        if (!doc || doc.status !== 'bound' || doc.tbl !== it.tbl || doc.row_id !== it.row || Object.prototype.hasOwnProperty.call(e, it.id)) return;
        const md5 = MD5_RE.test(doc.md5 || '') ? doc.md5 : null, dh = DH_RE.test(doc.dh || '') ? doc.dh : null;
        const found = dupFind([e, pe], { id: it.id, md5: md5, dh: dh, tbl: it.tbl, row: it.row });
        if (found.length && doc.dup_on === undefined) writes.push(wPatch(it.path, { dup_on: true, dup: { with: found, at: at } }, { updateTime: doc._updateTime }));
        if (Object.keys(e).length < DUP.IX_MAX) { e[it.id] = [md5 || '', dh || '', it.tbl, it.row].join('|'); added++; }
      });
      if (added) writes.push(wSet(ixp, { ym: ym, e: e, n: Object.keys(e).length }, cur ? { updateTime: cur._updateTime } : { mustNotExist: true }));
      return { writes: writes, result: null };
    });
    return true;
  } catch (e) { return false; }
}

export const PHOTO_COMMANDS = {};
// ขอช่องอัปรูป 1 ช่อง (ทุกบทบาท · ช่องอยู่ในโฟลเดอร์ของคนขอเท่านั้น)
PHOTO_COMMANDS['photo-slot'] = {
  allow: ['opId', 'ext', 'dh'],
  noCfg: true,
  paths: function (b, t) { return ['rc_photo_quota/' + t.emp + '_' + bkk(Date.now()).slice(0, 10)]; },
  run: async function (ctx, b) {
    const a = ctx.actor;
    if (typeof b.ext !== 'string' || !Object.prototype.hasOwnProperty.call(EXT, b.ext)) throw new Reject('field', 'ชนิดรูปต้องเป็น jpg / webp / png');
    if (b.dh !== undefined && !(typeof b.dh === 'string' && DH_RE.test(b.dh))) throw new Reject('field', 'ลายนิ้วมือรูปไม่ถูกต้อง');
    const day = bkk(ctx.nowMs).slice(0, 10), qp = 'rc_photo_quota/' + a.emp + '_' + day;
    let q = ctx.docs[qp];
    if (!q) { const d = await tGet(ctx.env, ctx.tx, [qp]); q = d[qp]; }   // วันเปลี่ยนระหว่าง paths กับธุรกรรม
    const used = q && Number.isSafeInteger(q.n) ? q.n : 0;
    if (used >= SLOT_DAY_MAX) throw new Reject('limit', 'วันนี้ขอช่องรูปครบ ' + SLOT_DAY_MAX + ' รูปแล้ว');
    const writes = [];
    // ช่องที่หมดเวลาอัป → stale (ไม่นับเป็นช่องรอ) · ช่องรอที่ยังไม่หมดเวลา ≤ 40
    const pend = await tQuery(ctx.env, ctx.tx, 'rc_photos', { emp_id: a.emp, status: 'pending' }, 60);
    let live = 0;
    pend.forEach(function (p) {
      if (Number.isSafeInteger(p.expires_ms) && p.expires_ms > ctx.nowMs) { live++; return; }
      const o = Object.assign({}, p); o.status = 'stale'; o.stale_at = ctx.now; writes.push(wSet('rc_photos/' + p._id, o, { updateTime: p._updateTime }));
    });
    if (live >= SLOT_PENDING_MAX) throw new Reject('limit', 'มีช่องรูปที่ยังไม่ได้อัปค้างอยู่ ' + live + ' ช่อง รอให้หมดเวลาก่อน (30 นาที)');
    const id = randId(ctx.nowMs), ym = bkk(ctx.nowMs).slice(0, 7), file = id + '.' + b.ext;
    const photo = a.emp + '/' + ym + '/' + file;
    const slot = { emp_id: a.emp, sid: a.sid, path: 'rc/' + photo, photo: photo, content_type: EXT[b.ext], status: 'pending',
      created_at: ctx.now, expires_at: isoAt(ctx.nowMs + SLOT_TTL), expires_ms: ctx.nowMs + SLOT_TTL,
      tbl: null, row_id: null, field: null, bound_at: null, size: null, deg: 0, replaced_by: null, hidden: false, dh: b.dh || null };
    writes.push(wSet('rc_photos/' + id, slot, { mustNotExist: true }));
    writes.push(wSet(qp, { emp_id: a.emp, day: day, n: used + 1, at: ctx.now }, q ? { updateTime: q._updateTime } : { mustNotExist: true }));
    return { writes: writes, result: { photo: photo, upload_path: slot.path, content_type: slot.content_type, expires_at: slot.expires_at } };
  }
};

// จำองศาที่หมุนดู (0/90/180/270) ใน rc_photos.deg — ไม่แก้ไฟล์รูป (บีบอัดซ้ำแล้วตัวเลขในบิลเบลอ · แบบแอปเดิม photo_rot)
//   เจ้าของ/แอดมิน = ทุกรูป · คนขับ = เฉพาะรูปในโฟลเดอร์ตัวเอง (แบบแอปเดิม) · ข้อมูลเงินไม่เกี่ยว
PHOTO_COMMANDS['photo-rot'] = {
  allow: ['opId', 'photo', 'deg', 'at'],
  noCfg: true,
  paths: function (b) { const m = PHOTO_RE.exec(typeof b.photo === 'string' ? b.photo : ''); if (!m) throw new Reject('field', 'รูปไม่ถูกต้อง'); return ['rc_photos/' + m[3]]; },
  run: async function (ctx, b) {
    const a = ctx.actor, m = PHOTO_RE.exec(b.photo), id = m[3];
    if ([0, 90, 180, 270].indexOf(b.deg) < 0) throw new Reject('field', 'องศาต้องเป็น 0 / 90 / 180 / 270');
    if (!(a.role === 'owner' || a.role === 'admin' || (a.role === 'driver' && m[1] === a.emp))) throw new Reject('forbidden', 'หมุนได้เฉพาะรูปของตัวเอง');
    const s = ctx.docs['rc_photos/' + id];
    if (!s || s.photo !== b.photo || s.emp_id !== m[1]) throw new Reject('not_found', 'ไม่พบรูปนี้');
    // at = เวลากดในเครื่อง (ไม่บังคับ) · คำสั่งเก่าจากเครื่องเดียวกันที่ส่งซ้ำ/ลองใหม่มาถึงทีหลัง ห้ามทับค่าที่ใหม่กว่า (เทียบเฉพาะเครื่องเดียวกัน เวลาเครื่องต่างกันไม่เกี่ยว)
    const at = b.at === undefined ? null : b.at;
    if (at !== null && !(Number.isSafeInteger(at) && at > 0)) throw new Reject('field', 'เวลาไม่ถูกต้อง');
    if (at !== null && s.rot_sid === a.sid && Number.isSafeInteger(s.rot_ms) && at <= s.rot_ms) return { writes: [], result: { deg: s.deg, stale: true } };
    if (s.deg === b.deg && at === null) return { writes: [], result: { deg: b.deg } };   // มี at = บันทึกเวลาเสมอ (กันคำสั่งเก่าที่มาทีหลังทับ แม้องศาเท่าเดิม)
    // แก้เฉพาะช่องหมุน (updateMask) · กันเขียนชนด้วย updateTime ของเอกสารที่อ่าน (ไม่มี = ต้องมีเอกสารอยู่)
    return { writes: [wPatch('rc_photos/' + id, { deg: b.deg, rot_by: a.emp, rot_at: ctx.now, rot_sid: a.sid || null, rot_ms: at }, s._updateTime ? { updateTime: s._updateTime } : { mustExist: true })], result: { deg: b.deg } };
  }
};

// เจ้าของ/แอดมินกด "ไม่ซ้ำ ปล่อยผ่าน" → ปิดธง (เก็บว่าใคร/เมื่อไหร่) · ไม่แตะงาน/เงิน
PHOTO_COMMANDS['photo-dup-ok'] = {
  allow: ['opId', 'photo'],
  noCfg: true,
  paths: function (b) { const m = PHOTO_RE.exec(typeof b.photo === 'string' ? b.photo : ''); if (!m) throw new Reject('field', 'รูปไม่ถูกต้อง'); return ['rc_photos/' + m[3]]; },
  run: async function (ctx, b) {
    const a = ctx.actor, id = PHOTO_RE.exec(b.photo)[3];
    if (!(a.role === 'owner' || a.role === 'admin')) throw new Reject('forbidden', 'เฉพาะเจ้าของ/แอดมิน');
    const s = ctx.docs['rc_photos/' + id];
    if (!s || s.photo !== b.photo) throw new Reject('not_found', 'ไม่พบรูปนี้');
    if (s.dup_on !== true) return { writes: [], result: { ok: true, already: true } };
    return { writes: [wPatch('rc_photos/' + id, { dup_on: false, dup_ok_by: a.emp, dup_ok_at: ctx.now }, { updateTime: s._updateTime })], result: { ok: true } };
  }
};

// ผูกรูปที่ "เพิ่มใหม่" ในช่องรูปของแถว (งาน/จุดแวะ/น้ำมัน) · รูปเดิมที่มีอยู่แล้วไม่ตรวจซ้ำ · รูปที่เอาออกคงสถานะ bound (ประวัติยังอ้างได้)
//   list = รายการใหม่ (ผ่าน photos() แล้ว: รูปแบบ + โฟลเดอร์เจ้าของแถว) · old = รายการเดิม · owner = emp ของแถว
//   เงื่อนไข: ช่องมีจริง · เป็นของ owner · path ตรง · สถานะ pending/stale (ยังไม่ผูก) หรือ bound กับแถวเดียวกันนี้
//             · มีไฟล์จริงใน Storage ขนาด ≤ 2 MB ชนิดตรงกับช่อง
// รูปหนึ่งรูปอยู่ได้ช่องเดียวของแถวเดียว (ตรวจรายการ "หลังแก้" ทุกช่องของแถว)
// before = ช่องเดิมของแถว (ไม่บังคับ): รูปที่ซ้ำหลายช่องอยู่แล้วก่อนแก้ (ข้อมูลเดิมที่ย้ายมา B6: 9 งาน + 1 ใบน้ำมัน) = ยกเว้น · ซ้ำใหม่ = ปฏิเสธ
export function assertDistinct(lists, before) {
  const cnt = function (ls) { const m = {}; ls.forEach(function (l) { (l || []).forEach(function (p) { m[p] = (m[p] || 0) + 1; }); }); return m; };
  const now = cnt(lists), old = before ? cnt(before) : {};
  if (Object.keys(now).some(function (p) { return now[p] > 1 && now[p] > (old[p] || 1); })) throw new Reject('field', 'มีรูปซ้ำในหลายช่อง');
}
export async function bindPhotos(ctx, owner, list, old, tbl, rowId, field, writes) {
  if (!Array.isArray(list) || !list.length) return 0;
  if (new Set(list).size !== list.length) throw new Reject('field', 'มีรูปซ้ำในรายการ');
  const prev = Array.isArray(old) ? old : [];
  const add = list.filter(function (p) { return prev.indexOf(p) < 0; });
  if (!add.length) return 0;
  const ids = add.map(function (p) { const m = PHOTO_RE.exec(p); if (!m || m[1] !== owner) throw new Reject('field', 'รูปต้องอยู่ในโฟลเดอร์ของคนทำงาน'); return m[3]; });
  // รูปเดียวกันห้ามอยู่หลายช่องในคำสั่งเดียว (กันเขียนเอกสารช่องซ้ำใน commit เดียว)
  if (!ctx._photoSeen) Object.defineProperty(ctx, '_photoSeen', { value: new Set(), enumerable: false });
  ids.forEach(function (id) { if (ctx._photoSeen.has(id)) throw new Reject('field', 'มีรูปซ้ำในหลายช่อง'); ctx._photoSeen.add(id); });
  const paths = ids.map(function (id) { return 'rc_photos/' + id; });
  const docs = await tGet(ctx.env, ctx.tx, paths);
  let n = 0;
  for (let i = 0; i < add.length; i++) {
    const s = docs[paths[i]];
    if (!s || s.emp_id !== owner || s.path !== 'rc/' + add[i] || s.photo !== add[i]) throw new Reject('field', 'ไม่พบช่องอัปของรูปนี้ ขอช่องใหม่แล้วอัปอีกครั้ง');
    if (s.status === 'bound') {
      if (s.tbl !== tbl || s.row_id !== rowId) throw new Reject('field', 'รูปนี้ผูกกับรายการอื่นแล้ว');
      if (s.field !== field) { writes.push(wSet(paths[i], Object.assign({}, s, { field: field }), { updateTime: s._updateTime })); n++; }
      continue;
    }
    if (s.status !== 'pending' && s.status !== 'stale') throw new Reject('field', 'ช่องอัปของรูปนี้ถูกยกเลิกแล้ว ขอช่องใหม่');
    // เครื่องที่ขอช่องต้องยังไม่ถูกยกเลิก (ยกเลิกเครื่อง/ปิดใช้งานคน = รูปที่ค้างจากเครื่องนั้นผูกไม่ได้อีก ทั้ง pending และ stale)
    const sp = 'rc_sessions/' + s.sid, sd = typeof s.sid === 'string' ? (await tGet(ctx.env, ctx.tx, [sp]))[sp] : null;
    if (!sd || sd.emp_id !== owner || sd.revoked !== false || sd.pending_approval !== false || !(Number.isSafeInteger(sd.expires_ms) ? sd.expires_ms > ctx.nowMs : Date.parse(sd.expires_at || '') > ctx.nowMs))
      throw new Reject('field', 'เครื่องที่อัปรูปนี้ถูกยกเลิกหรือหมดอายุแล้ว ถ่ายใหม่อีกครั้ง');
    const meta = await storageMeta(ctx.env, s.path);
    if (!meta) throw new Reject('state', 'รูปยังอัปไม่เสร็จ ลองใหม่อีกครั้ง');
    if (!(meta.size > 0 && meta.size <= FILE_MAX) || meta.contentType !== s.content_type) throw new Reject('field', 'ไฟล์รูปไม่ถูกต้อง (ขนาด/ชนิด) ขอช่องใหม่แล้วอัปอีกครั้ง');
    if (!magicOk(s.content_type, await storageHead(ctx.env, s.path, meta.generation, meta.size))) throw new Reject('field', 'ไฟล์นี้ไม่ใช่รูปภาพ ขอช่องใหม่แล้วอัปอีกครั้ง');   // ตรวจลายเซ็นเบื้องต้น (ไม่ถอดรหัสภาพเต็ม)
    // กันรูปซ้ำ: จดคิวไว้ ตัวกลางทำหลัง commit (dupAfter) — ไม่อ่าน/เขียนดัชนีในธุรกรรมของงาน
    if (!ctx._dupQ) Object.defineProperty(ctx, '_dupQ', { value: [], enumerable: false });
    ctx._dupQ.push({ id: ids[i], path: paths[i], tbl: tbl, row: rowId, field: field, photo: add[i] });
    writes.push(wSet(paths[i], Object.assign({}, s, { status: 'bound', tbl: tbl, row_id: rowId, field: field, bound_at: ctx.now, size: meta.size, generation: meta.generation, md5: meta.md5 }), { updateTime: s._updateTime }));
    n++;
  }
  return n;
}
