// tha-inbox.js — "ส่งข้อมูล" (แอดมินหน้างานอัปรูป/PDF) + "กล่องข้อมูลเข้า" ของเจ้าของ (24 ธ.ค. 69)
// ข้อมูลกำกับอยู่ที่ tha_inbox/{id} — เขียนผ่านไฟล์นี้เท่านั้น (กฎ Firestore: หน้าเว็บอ่านอย่างเดียว) → ประวัติแก้ไขปลอม/ลบไม่ได้
// ตัวไฟล์อยู่ที่ Storage tha-in/{id}/{ชื่อไฟล์} — เครื่องอัปตรง กฎ Storage เทียบกับรายชื่อไฟล์ (ct) ที่จองไว้ที่นี่
// ลำดับ: create (st 'up') → เครื่องอัปไฟล์ → finish (ตรวจว่าไฟล์ครบจริง → st 'new' + แจ้ง Telegram) · ไม่มีคำสั่งลบ
// ตรวจไฟล์ด้วยบัตรของผู้ส่งเอง (ไม่ใช้ service account) → ไม่ต้องขยายสิทธิ์ Storage ของเซิร์ฟเวอร์ (ตอนนี้อ่านได้แค่ rc/)
// Telegram: ไม่มีรูป ไม่มีหมายเหตุ (หมายเหตุอาจมีเลขบัญชี)
import { tgSend } from './tha-auth.js';
import { tGet, wSet, wPatch, withTx5, Reject, stableJson } from './rc-store.js';
import { STAFF_TAGS, inboxNew } from './tha-push.js';

export const IB = { FILES: 20, SIZE: 15 * 1024 * 1024, PLATES: 10, HIST: 60, EXP: 24 * 3600e3, BULK: 100 };
export const KINDS = { truck: 'ข้อมูลรถ', trip: 'ข้อมูลวิ่งงาน', bank: 'เลขบัญชี', other: 'อื่นๆ' };
const EXT = { jpg: 'image/jpeg', heic: 'image/heic', pdf: 'application/pdf' };
const STAFF_NAMES = { tasangkhom: 'ท่าสังคม', t_887985269080bcbe: 'น้ำก่ำ' };
const BUCKET = 'thanasetsiri2546-20cb6.firebasestorage.app';
const FIELDS = ['kind', 'other', 'tag', 'tag_name', 'plates', 'd1', 'd2', 'sup', 'note'];
const LABEL = { kind: 'ประเภท', other: 'ระบุ', tag: 'งาน', plates: 'ทะเบียน', d1: 'วิ่งตั้งแต่', d2: 'วิ่งถึง', sup: 'ท่าทราย', note: 'หมายเหตุ' };
const LONGNUM = /[0-9๐-๙](?:[^0-9๐-๙A-Za-zก-ฮ]*[0-9๐-๙]){7,}/;   // เลขยาว 8 หลักขึ้นไป (เลขบัญชี)
const hide = function (s) { return String(s).replace(new RegExp(LONGNUM.source, 'g'), '•••'); };
const sha = async function (s) { const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return Array.from(new Uint8Array(h)).map(function (x) { return x.toString(16).padStart(2, '0'); }).join(''); };
const noNum = function (kind, s, name) { if (kind === 'bank' && LONGNUM.test(s)) throw new Reject('field', 'ไม่ต้องพิมพ์เลขบัญชีใน' + name + ' ส่งเป็นรูปอย่างเดียว'); };
const pathOf = function (id) { if (typeof id !== 'string' || !/^[0-9a-f]{24}$/.test(id)) throw new Reject('field', 'รหัสรายการผิดรูป'); return 'tha_inbox/' + id; };
const monthOf = function (ms) { return new Date(ms + 7 * 3600e3).toISOString().slice(0, 7); };

function str(v, max, name, need) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') throw new Reject('field', name + 'ผิดรูป');
  v = v.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim();
  if (v.length > max) throw new Reject('field', name + 'ยาวเกิน ' + max + ' ตัวอักษร');
  if (need && !v) throw new Reject('field', 'ยังไม่ได้ใส่' + name);
  return v;
}
function day(v, name) {
  if (typeof v !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(v)) throw new Reject('field', 'ยังไม่ได้เลือก' + name);
  const d = new Date(v + 'T00:00:00Z');
  if (isNaN(d) || d.toISOString().slice(0, 10) !== v) throw new Reject('field', name + 'ไม่มีจริง');
  return v;
}
// ตรวจ + จัดรูปช่องที่กรอก (ใช้ทั้งส่งใหม่และแก้) · บังคับแค่ประเภท — งาน/ทะเบียน/วันที่/ท่า ไม่บังคับ (1 ชุดมีหลายงานหลายท่าได้ แยกจากรูปทีหลัง)
export function clean(b, role) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Reject('field', 'ข้อมูลผิดรูป');
  const o = { kind: b.kind };
  if (typeof o.kind !== 'string' || !Object.prototype.hasOwnProperty.call(KINDS, o.kind)) throw new Reject('field', 'ยังไม่ได้เลือกประเภทข้อมูล');
  o.other = o.kind === 'other' ? str(b.other, 60, 'ประเภท (อื่นๆ ระบุ)', true) : '';
  o.tag = str(b.tag, 40, 'งาน', false);
  if (o.tag && role === 'staff' && STAFF_TAGS.indexOf(o.tag) < 0) throw new Reject('field', 'งานนี้ไม่เปิดให้พนักงานส่ง');
  if (o.tag && !/^(tasangkhom|t_[0-9a-f]{16})$/.test(o.tag)) throw new Reject('field', 'งานผิดรูป');
  o.tag_name = !o.tag ? '' : (STAFF_NAMES[o.tag] || str(b.tag_name, 40, 'ชื่องาน', true));
  if (!Array.isArray(b.plates) || b.plates.length > IB.PLATES) throw new Reject('field', 'ทะเบียนรถเลือกได้ไม่เกิน ' + IB.PLATES + ' คัน');
  o.plates = b.plates.map(function (p) {
    p = str(p, 20, 'ทะเบียนรถ', true);
    if (!/^[0-9A-Za-zก-๙][0-9A-Za-zก-๙ .\/-]{1,19}$/.test(p)) throw new Reject('field', 'ทะเบียนรถผิดรูป: ' + p);
    return p;
  }).filter(function (p, i, a) { return a.indexOf(p) === i; });
  o.d1 = ''; o.d2 = ''; o.sup = '';
  if (o.kind === 'trip') o.sup = str(b.sup, 40, 'ท่าทราย', false);
  if (o.kind === 'trip' && (b.d1 || b.d2)) {   // ใส่วันที่ = ต้องครบทั้งคู่
    o.d1 = day(b.d1, 'วันที่วิ่ง (จาก)'); o.d2 = day(b.d2, 'วันที่วิ่ง (ถึง)');
    if (o.d2 > new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10)) throw new Reject('field', 'วันที่วิ่งยังมาไม่ถึง');   // เทียบวันไทย
    if (o.d1 > o.d2) throw new Reject('field', 'วันที่วิ่ง: วันเริ่มอยู่หลังวันสุดท้าย');
    if (Date.parse(o.d2) - Date.parse(o.d1) > 62 * 86400e3) throw new Reject('field', 'ช่วงวันที่วิ่งยาวเกิน 2 เดือน');
  }
  o.note = str(b.note, 300, 'หมายเหตุ', false);
  // ข้อความในรายการ พนักงานอ่านได้ (กฎซ่อนทีละช่องไม่ได้) → เลขบัญชีต้องอยู่ในรูปเท่านั้น
  noNum(o.kind, o.note, 'หมายเหตุ'); noNum(o.kind, o.tag_name, 'ชื่องาน'); o.plates.forEach(function (x) { noNum(o.kind, x, 'ช่องทะเบียน'); });
  return o;
}
function cleanFiles(list, bank) {
  if (!Array.isArray(list) || !list.length) throw new Reject('field', 'ยังไม่ได้เลือกรูปหรือไฟล์');
  if (list.length > IB.FILES) throw new Reject('field', 'ส่งได้ครั้งละไม่เกิน ' + IB.FILES + ' ไฟล์');
  return list.map(function (f, i) {
    if (!f || typeof f !== 'object' || typeof f.ext !== 'string' || !Object.prototype.hasOwnProperty.call(EXT, f.ext)) throw new Reject('field', 'ชนิดไฟล์ไม่รองรับ (รับรูปกับ PDF)');
    if (!Number.isInteger(f.size) || f.size < 1 || f.size > IB.SIZE) throw new Reject('field', 'ไฟล์ใหญ่เกิน 15 MB');
    return { f: String(i + 1).padStart(2, '0') + '.' + f.ext, ct: EXT[f.ext], size: f.size, name: bank ? '' : str(f.name, 120, 'ชื่อไฟล์', false) };   // เลขบัญชี: ไม่เก็บชื่อไฟล์เดิม
  });
}
function mine(d, me) { if (!d || (me.role !== 'admin' && d.uid !== me.uid)) throw new Reject('none', 'ไม่พบรายการนี้'); return d; }
function addHist(d, h) {
  const L = Array.isArray(d.hist) ? d.hist : [];
  if (L.length >= IB.HIST) throw new Reject('limit', 'รายการนี้แก้ครบ ' + IB.HIST + ' ครั้งแล้ว ติดต่อเจ้าของ');   // ไม่ตัดประวัติเก่าทิ้ง
  return L.concat([h]);
}

export async function create(env, b, me, now) {
  const p = pathOf(b.id), o = clean(b, me.role), files = cleanFiles(b.files, o.kind === 'bank'), sender = str(b.sender, 40, 'ชื่อผู้ส่ง', true);
  noNum(o.kind, sender, 'ชื่อผู้ส่ง');
  const sig = await sha(stableJson({ o: o, files: files, sender: sender }));   // เก็บเป็นแฮช (ไม่ทิ้งข้อความเดิมไว้ในเอกสาร)
  return withTx5(env, async function (tx) {
    const d = (await tGet(env, tx, [p]))[p];
    if (d && d.uid === me.uid && d.st === 'drop') throw new Reject('state', 'รายการนี้ยกเลิกไปแล้ว');
    if (d) {   // ส่งซ้ำ (เน็ตหลุดก่อนได้คำตอบ) = ต่อของเดิม · ต่ออายุช่องอัป
      if (d.uid !== me.uid || d.sig !== sig) throw new Reject('conflict', 'รหัสรายการนี้ถูกใช้แล้ว');
      return { writes: d.st === 'up' ? [wPatch(p, { exp_ms: now + IB.EXP }, { updateTime: d._updateTime })] : [], result: { files: d.files.map(function (f) { return f.f; }), done: d.st !== 'up', tg: d.tg === 1 } };
    }
    const ct = {}, sz = {}; files.forEach(function (f) { ct[f.f] = f.ct; sz[f.f] = f.size; });   // กฎ Storage เทียบชนิด + ขนาด
    const at = new Date(now).toISOString();
    const doc = Object.assign({}, o, { uid: me.uid, role: me.role, sender: sender, files: files, ct: ct, sz: sz, sec: o.kind === 'bank', n: files.length, st: 'up', why: '', at: at, m: monthOf(now), exp_ms: now + IB.EXP, sig: sig, tg: 0, tg_ms: 0, chk_ms: 0, hist: [] });
    return { writes: [wSet(p, doc, { mustNotExist: true })], result: { files: files.map(function (f) { return f.f; }), done: false } };
  });
}

// ไฟล์อยู่ใน Storage จริงไหม — ถามด้วยบัตรของผู้ส่ง (กฎ Storage ให้ผู้ส่งดูไฟล์ตัวเองได้ระหว่างยังส่งไม่จบ)
async function fileOk(token, id, f) {
  const r = await fetch('https://firebasestorage.googleapis.com/v0/b/' + encodeURIComponent(BUCKET) + '/o/' + encodeURIComponent('tha-in/' + id + '/' + f.f), { headers: { Authorization: 'Firebase ' + token }, signal: AbortSignal.timeout(8e3) });
  if (r.status === 404) return false;
  if (r.status !== 200) throw new Error('storage ' + r.status);
  const j = await r.json();
  return Number(j.size) === f.size && j.contentType === f.ct;
}
export async function finish(env, b, me, now, token) {
  const p = pathOf(b.id);
  const d0 = await withTx5(env, async function (tx) { return { writes: [], result: mine((await tGet(env, tx, [p]))[p], me) }; });
  if (d0.uid !== me.uid) throw new Reject('none', 'ไม่พบรายการนี้');
  if (d0.st === 'drop') throw new Reject('state', 'รายการนี้ยกเลิกไปแล้ว');
  if (d0.st === 'up') {
    const miss = [];
    // เลขบัญชี: กฎ Storage ปิดอ่านตั้งแต่เริ่มอัป → เปิดช่องให้ตรวจ (สูงสุด 40 วิ) เฉพาะรายการที่ยังส่งไม่จบ แล้วปิดทุกกรณี
    const gate = function (ms) { return withTx5(env, async function (tx) {
      const d = (await tGet(env, tx, [p]))[p];
      return { writes: d && d.st === 'up' ? [wPatch(p, { chk_ms: ms }, { updateTime: d._updateTime })] : [], result: null };
    }); };
    if (d0.sec) await gate(now + 40e3);
    try {
      for (let i = 0; i < d0.files.length; i += 5) {   // ทีละ 5 (เพดานต่อพร้อมกันของ Cloudflare) · 20 ไฟล์ × 8 วิ = ไม่เกิน 32 วิ < เครื่องรอ 45 วิ
        const part = d0.files.slice(i, i + 5), ok = await Promise.all(part.map(function (f) { return fileOk(token, b.id, f); }));
        ok.forEach(function (x, k) { if (!x) miss.push(part[k].f); });
      }
    } finally {
      if (d0.sec) { try { await gate(0); } catch (e) {} }   // ปิดไม่สำเร็จ = หมดอายุเองใน 40 วิ
    }
    if (miss.length) return { done: false, missing: miss };
  }
  const got = await withTx5(env, async function (tx) {
    const d = mine((await tGet(env, tx, [p]))[p], me);
    if (d.st === 'drop') throw new Reject('state', 'รายการนี้ยกเลิกไปแล้ว');
    const w = {};
    if (d.st === 'up') { w.st = 'new'; w.chk_ms = 0; w.at = new Date(now).toISOString(); w.m = monthOf(now); }
    const claim = d.tg !== 1 && now - d.tg_ms > 30e3;   // กันแจ้งซ้ำเมื่อเรียกซ้อน · ครั้งก่อนตายกลางทาง = ส่งใหม่ได้หลัง 30 วิ
    if (claim) w.tg_ms = now;
    return { writes: Object.keys(w).length ? [wPatch(p, w, { updateTime: d._updateTime })] : [], result: { d: claim ? d : null, tg: d.tg === 1 } };
  });
  let sent = got.tg;   // tg = แจ้งถึงกลุ่มแล้วจริง (คำขออื่นกำลังแจ้งอยู่ = ยังไม่นับ)
  if (got.d) {   // ส่งครั้งเดียว ไม่ลองซ้ำทันที (คำตอบหาย ≠ ส่งไม่ถึง) · ไม่ผ่าน = เครื่องผู้ส่งเรียก finish ซ้ำทีหลัง
    sent = await tgSend(env, tgText(got.d));
    if (sent) { try { await withTx5(env, async function () { return { writes: [wPatch(p, { tg: 1 }, { mustExist: true })], result: null }; }); } catch (e) {} }
  }
  return { done: true, tg: sent };
}

// เด้งถึงเครื่องเจ้าของ: ผู้ส่งเรียกหลัง finish ผ่าน (แยกคำขอ เพราะ finish 20 ไฟล์ใช้โควตาคำขอย่อยของ Cloudflare เกือบเต็ม) · ข้อความมาจากฐานเท่านั้น
export async function ping(env, b, me) {
  return inboxNew(env, pathOf(b.id), b.id, function (d) {
    if (!d || d.uid !== me.uid) throw new Reject('none', 'ไม่พบรายการนี้');
    if (d.st === 'up' || d.st === 'drop') throw new Reject('state', 'รายการนี้ยังส่งไม่เสร็จ');
    return d.role !== 'staff' ? { none: true } : d.st !== 'new' ? { dup: true } : null;   // เจ้าของส่งเอง/จัดการไปแล้ว = ไม่เด้ง
  }, function (d) { return KINDS[d.kind] + ' · ' + fileCount(d.files) + ' ไฟล์ · ส่งโดย ' + hide(d.sender); });
}
const fileCount = function (L) { const pdf = L.filter(function (f) { return f.ct === 'application/pdf'; }).length, img = L.length - pdf; return [img ? 'รูป ' + img : '', pdf ? 'PDF ' + pdf : ''].filter(Boolean).join(' · '); };

const E = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
const M = function (s) { return E(hide(s)); };   // ปิดเลขยาวก่อนออก Telegram
const be = function (d) { const x = d.split('-'); return Number(x[2]) + '/' + Number(x[1]) + '/' + (Number(x[0]) + 543); };
export function tgText(d) {
  const pdf = d.files.filter(function (f) { return f.ct === 'application/pdf'; }).length, img = d.files.length - pdf;
  const L = ['📥 <b>ข้อมูลเข้าใหม่: ' + E(KINDS[d.kind]) + (d.other ? ' (' + M(d.other) + ')' : '') + '</b>'];
  const a = [M(d.tag_name), d.plates.map(M).join(', ')].filter(Boolean);
  if (a.length) L.push('🚛 ' + a.join(' · '));
  const t = [d.d1 ? 'วิ่ง ' + (d.d1 === d.d2 ? be(d.d1) : be(d.d1) + ' – ' + be(d.d2)) : '', d.sup ? 'ท่า' + M(d.sup) : ''].filter(Boolean);
  if (t.length) L.push('📅 ' + t.join(' · '));
  L.push('📎 ' + [img ? 'รูป ' + img : '', pdf ? 'PDF ' + pdf : ''].filter(Boolean).join(' · ') + ' ไฟล์ · ส่งโดย ' + M(d.sender));
  return L.join('\n');
}

export async function edit(env, b, me, now) {
  const own = me.role === 'admin', p = pathOf(b.id), o0 = clean(own ? b : Object.assign({}, b, { tag: '', plates: [], d1: '', d2: '', sup: '' }), me.role), who = str(b.sender, 40, 'ชื่อผู้แก้', true); noNum(o0.kind, who, 'ชื่อผู้แก้');
  return withTx5(env, async function (tx) {
    const d = mine((await tGet(env, tx, [p]))[p], me);
    // พนักงานแก้ได้แค่ประเภท/ระบุ/หมายเหตุ — งาน ทะเบียน วันที่ ท่า เป็นของที่เจ้าของเติม คงค่าเดิมเสมอ แม้เปลี่ยนประเภท
    const o = own ? o0 : Object.assign({}, o0, { tag: d.tag, tag_name: d.tag_name, plates: d.plates, d1: d.d1, d2: d.d2, sup: d.sup });
    if (d.st === 'up' || d.st === 'drop') throw new Reject('state', 'รายการนี้ยังส่งไม่เสร็จ แก้ไม่ได้');
    if (me.role !== 'admin' && d.st === 'done') throw new Reject('state', 'เจ้าของถอดข้อมูลรายการนี้แล้ว แก้ไม่ได้ — ถ้าผิดให้แจ้งเจ้าของ');
    // พนักงานเปลี่ยน "เลขบัญชี" เป็นประเภทอื่นไม่ได้ (ไม่งั้นรูปบัญชีจะเปิดดูได้)
    if (me.role !== 'admin' && d.kind === 'bank' && o.kind !== 'bank') throw new Reject('state', 'รายการเลขบัญชี เปลี่ยนประเภทได้เฉพาะเจ้าของ');
    if (d.sec || o.kind === 'bank') [['หมายเหตุ', o.note], ['ช่องระบุ', o.other], ['ชื่อท่า', o.sup], ['ชื่องาน', o.tag_name], ['ชื่อผู้แก้', who]].concat(o.plates.map(function (x) { return ['ช่องทะเบียน', x]; })).forEach(function (x) { noNum('bank', x[1], x[0]); });   // เคยเป็นเลขบัญชี = กติกาเดิมตลอดไป
    const ch = [], w = {}, T = function (v) { return Array.isArray(v) ? v.join(', ') : String(v === undefined ? '' : v); };
    FIELDS.forEach(function (k) {
      if (T(d[k]) === T(o[k])) return;
      w[k] = o[k];
      if (k === 'tag' && T(d.tag_name) !== T(o.tag_name)) return;   // ชื่องานเปลี่ยน = ลงประวัติเป็นชื่อ · ชื่อเหมือนแต่คนละงาน = ลงรหัส
      ch.push(k === 'kind' ? { k: LABEL.kind, a: KINDS[d.kind], b: KINDS[o.kind] } : { k: k === 'tag_name' ? LABEL.tag : LABEL[k], a: T(d[k]), b: T(o[k]) });
    });
    if (o.kind === 'bank' && !d.sec) { w.sec = true; w.sender = hide(d.sender); w.why = hide(d.why || ''); w.files = d.files.map(function (f) { return Object.assign({}, f, { name: '' }); }); }   // เคยเป็นเลขบัญชีแล้ว = พนักงานเปิดรูปไม่ได้ตลอดไป แม้เปลี่ยนประเภทกลับ
    if (!Object.keys(w).length) return { writes: [], result: { same: true } };
    w.hist = addHist(d, { at: new Date(now).toISOString(), who: who, role: me.role, act: 'edit', ch: ch });
    // เป็นเลขบัญชี: ปิดเลขยาวในประวัติด้วย (พนักงานอ่านประวัติได้)
    if (d.sec || w.sec) w.hist = w.hist.map(function (h) { return Object.assign({}, h, { who: hide(h.who), ch: (h.ch || []).map(function (c) { return { k: c.k, a: hide(c.a), b: hide(c.b) }; }) }); });
    return { writes: [wPatch(p, w, { updateTime: d._updateTime })], result: { same: false } };
  });
}

const ST = { new: 'ใหม่', done: 'ถอดแล้ว', issue: 'มีปัญหา' };
export async function status(env, b, me, now) {
  if (me.role !== 'admin') throw new Reject('role', 'เฉพาะเจ้าของ');
  if (typeof b.st !== 'string' || !Object.prototype.hasOwnProperty.call(ST, b.st)) throw new Reject('field', 'สถานะผิดรูป');
  if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > IB.BULK) throw new Reject('field', 'เลือกได้ครั้งละ 1–' + IB.BULK + ' รายการ');
  const ps = b.ids.map(pathOf).filter(function (x, i, a) { return a.indexOf(x) === i; }), why = b.st === 'issue' ? str(b.why, 200, 'ว่ามีปัญหาอะไร', true) : '';
  return withTx5(env, async function (tx) {
    const g = await tGet(env, tx, ps), W = [];
    ps.forEach(function (p) {
      const d = mine(g[p], me);
      if (d.st === 'up' || d.st === 'drop') throw new Reject('state', 'มีรายการที่ยังส่งไม่เสร็จ');
      const y = d.sec ? hide(why) : why;   // เหตุผลพนักงานอ่านได้
      if (d.st === b.st && d.why === y) return;
      W.push(wPatch(p, { st: b.st, why: y, hist: addHist(d, { at: new Date(now).toISOString(), who: 'เจ้าของ', role: me.role, act: 'status', ch: [{ k: 'สถานะ', a: ST[d.st], b: ST[b.st] + (y ? ': ' + y : '') }] }) }, { updateTime: d._updateTime }));
    });
    return { writes: W, result: { n: W.length } };
  });
}
// ยกเลิกรายการที่ยังส่งไม่จบ (ข้อมูลยังอยู่ เจ้าของเห็นว่าเคยเริ่มส่ง)
export async function drop(env, b, me, now) {
  const p = pathOf(b.id);
  return withTx5(env, async function (tx) {
    const d = (await tGet(env, tx, [p]))[p];
    // ยังไม่มีรายการ (ยกเลิกแซงหน้าการจอง) = จำรหัสว่าใช้ไม่ได้แล้ว คำขอจองที่ตามมาจะไม่ผ่าน
    if (!d) return { writes: [wSet(p, { uid: me.uid, st: 'drop', at: new Date(now).toISOString(), m: monthOf(now), hist: [] }, { mustNotExist: true })], result: { none: true } };
    if (d.uid !== me.uid) throw new Reject('none', 'ไม่พบรายการนี้');
    if (d.st === 'drop') return { writes: [], result: {} };
    if (d.st !== 'up') throw new Reject('sent', 'รายการนี้ส่งถึงเจ้าของแล้ว ยกเลิกไม่ได้');
    return { writes: [wPatch(p, { st: 'drop', hist: addHist(d, { at: new Date(now).toISOString(), who: d.sender, role: me.role, act: 'drop', ch: [] }) }, { updateTime: d._updateTime })], result: {} };
  });
}
