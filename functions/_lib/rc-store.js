// rc-store.js — อ่าน/เขียน Firestore ของข้อมูลรุ่งชัย (rc_*) ผ่าน REST ด้วย service account (ขั้น B2a · 26 พ.ย. 69)
// ใช้ธุรกรรมของ tha-auth.js (txBegin/txGet/commit/rollback) แต่แปลงข้อมูลครบทุกชนิด (map/array/null/timestamp)
// กติกาตัวเลข: เงิน/ลิตร/กม. เก็บเป็นจำนวนเต็มเสมอ (integerValue) · ทศนิยมใช้ได้เฉพาะพิกัด (ช่องชื่อ *_lat/*_lng/lat/lng)
import { txBegin, txGet, commit, rollback, docName, sha256hex, accessToken } from './tha-auth.js';   // C2 r10: accessToken เดิมโหลดด้วย import() (ตัวรวมไม่รับ import())

const FS = 'https://firestore.googleapis.com/v1/projects/thanasetsiri2546-20cb6/databases/(default)/documents';
const DOUBLE_OK = /(^|_)(lat|lng)$/;

// ---------- แปลงค่า ----------
export function enc(v, key) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error('ค่าไม่ใช่ตัวเลขจริง: ' + key);
    if (Number.isInteger(v)) { if (!Number.isSafeInteger(v)) throw new Error('ตัวเลขใหญ่เกิน: ' + key); return { integerValue: String(v) }; }
    if (!DOUBLE_OK.test(String(key || ''))) throw new Error('ช่อง ' + key + ' ต้องเป็นจำนวนเต็ม (เงิน/ลิตร/กม. เก็บเป็นหน่วยย่อย)');
    return { doubleValue: v };
  }
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(function (x) { return enc(x, key); }) } };
  // ประวัติแก้ไข { ช่อง: { from, to } }: from/to ใช้กติกาชนิดของ "ช่อง" ต้นทาง (เช่น พิกัดเป็นทศนิยมได้)
  if (typeof v === 'object') { const f = {}; Object.keys(v).forEach(function (k) { f[k] = enc(v[k], (k === 'from' || k === 'to') ? key : k); }); return { mapValue: { fields: f } }; }
  throw new Error('ชนิดข้อมูลไม่รองรับ: ' + key);
}
// ถอดแบบเข้ม: ชนิดที่ไม่รู้จัก = error · double ได้เฉพาะช่องพิกัด (กันข้อมูลเงินผิดชนิดหลุดเข้ามา)
export function dec(x, key) {
  if (!x || typeof x !== 'object') throw new Error('ค่าผิดรูป: ' + key);
  if ('nullValue' in x) return null;
  if ('booleanValue' in x) return x.booleanValue;
  if ('integerValue' in x) { const n = Number(x.integerValue); if (!Number.isSafeInteger(n)) throw new Error('ตัวเลขใหญ่เกิน: ' + key); return n; }
  if ('doubleValue' in x) { const n = Number(x.doubleValue); if (!Number.isFinite(n) || !DOUBLE_OK.test(String(key || ''))) throw new Error('ทศนิยมในช่องที่ต้องเป็นจำนวนเต็ม: ' + key); return n; }
  if ('stringValue' in x) return x.stringValue;
  if ('timestampValue' in x) return normIso(x.timestampValue, key);
  if ('arrayValue' in x) return (x.arrayValue.values || []).map(function (v) { return dec(v, key); });
  if ('mapValue' in x) { const mf = x.mapValue.fields || {}, o = {}; Object.keys(mf).forEach(function (k) { o[k] = dec(mf[k], (k === 'from' || k === 'to') ? key : k); }); return o; }
  throw new Error('ชนิดข้อมูลไม่รองรับ: ' + key);
}
// เวลา → ISO UTC มิลลิวินาที 3 หลักเสมอ (เทียบลำดับแบบสตริงได้ถูก)
export function normIso(v, key) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,9})?Z$/.exec(String(v));
  if (!m) throw new Error('เวลาผิดรูป: ' + key);
  const ms = Date.parse(v); if (!Number.isFinite(ms)) throw new Error('เวลาผิดรูป: ' + key);
  const out = new Date(ms).toISOString();
  if (out.slice(0, 19) !== m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':' + m[6]) throw new Error('วันเวลาไม่มีจริง: ' + key);   // เช่น 30 ก.พ.
  return out;
}
export function decFields(f) { const o = {}; Object.keys(f || {}).forEach(function (k) { o[k] = dec(f[k], k); }); return o; }
export function encFields(o) { const f = {}; Object.keys(o).forEach(function (k) { if (k[0] !== '_') f[k] = enc(o[k], k); }); return f; }
// เอกสาร REST → object (+ _path, _updateTime) · ไม่มี = null
export function docData(doc) {
  if (!doc) return null;
  const o = decFields(doc.fields || {});
  Object.defineProperty(o, '_updateTime', { value: doc.updateTime, enumerable: false });
  return o;
}

// ---------- เขียน ----------
// set ทั้งเอกสาร (ทับทุกช่อง) · opts: mustNotExist / mustExist / updateTime (กันเขียนทับค่าที่เปลี่ยนไปแล้ว)
export function wSet(path, obj, opts) {
  const w = { update: { name: docName(null, path), fields: encFields(obj) } };
  if (opts && opts.mustNotExist) w.currentDocument = { exists: false };
  else if (opts && opts.updateTime) w.currentDocument = { updateTime: opts.updateTime };
  else if (opts && opts.mustExist) w.currentDocument = { exists: true };
  return w;
}
// เขียนเฉพาะช่องที่ระบุ (ช่องอื่นคงเดิม)
export function wPatch(path, obj, opts) {
  const w = wSet(path, obj, opts);
  w.updateMask = { fieldPaths: Object.keys(obj).filter(function (k) { return k[0] !== '_'; }).map(quoteField) };
  return w;
}
function quoteField(k) { return /^[A-Za-z_][A-Za-z_0-9]*$/.test(k) ? k : '`' + k.replace(/`/g, '\\`') + '`'; }

// ---------- อ่าน ----------
export async function tGet(env, tx, paths) {
  const raw = await txGet(env, tx, paths);
  const out = {}; Object.keys(raw).forEach(function (p) { out[p] = docData(raw[p]); });
  return out;
}
// คิวรีในธุรกรรม: where field == value (หลายเงื่อนไข AND) · limit บังคับ (กันอ่านไม่จบ)
// opts.upTo = true: งานเก็บกวาดที่ทำทีละชุด — คืนแค่ limit รายการแรก ไม่โยนเมื่อมีมากกว่า (ห้ามใช้กับงานที่ต้องคิดจากข้อมูลครบ)
export async function tQuery(env, tx, collection, eqs, limit, opts) {
  if (!tx) throw new Error('tQuery ต้องอยู่ในธุรกรรม');
  if (!/^rc_[a-z_]+$/.test(collection)) throw new Error('collection ไม่อนุญาต');
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error('limit ผิด');
  if (!isPlain(eqs) || !Object.keys(eqs).length) throw new Error('ต้องมีเงื่อนไข');
  Object.keys(eqs).forEach(function (k) {
    if (!/^[a-z_][a-z0-9_]*$/.test(k)) throw new Error('ชื่อช่องเงื่อนไขผิด');
    const v = eqs[k]; if (!(typeof v === 'string' || typeof v === 'boolean' || Number.isSafeInteger(v))) throw new Error('ค่าเงื่อนไขต้องเป็นค่าเดี่ยว');
  });
  const at = await accessToken(env);
  const filters = Object.keys(eqs).map(function (f) { return { fieldFilter: { field: { fieldPath: quoteField(f) }, op: 'EQUAL', value: enc(eqs[f], f) } }; });
  const where = filters.length === 1 ? filters[0] : { compositeFilter: { op: 'AND', filters: filters } };
  const body = { structuredQuery: { from: [{ collectionId: collection }], where: where, limit: limit + 1 } };
  if (opts && opts.upTo === true) {   // งานเก็บกวาด: เรียงตามชื่อเอกสาร + เริ่มหลังเอกสาร opts.after (ไม่ต้องสร้าง index เพิ่ม)
    body.structuredQuery.orderBy = [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }];
    if (opts.after) { if (!/^[A-Za-z0-9_-]{1,200}$/.test(opts.after)) throw new Error('cursor ผิดรูป'); body.structuredQuery.startAt = { values: [{ referenceValue: FS.split('/v1/')[1] + '/' + collection + '/' + opts.after }], before: false }; }
  }
  if (tx) body.transaction = tx;
  const r = await fetch(FS + ':runQuery', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + at }, body: JSON.stringify(body) });
  if (r.status === 409 || r.status === 429 || r.status >= 500) throw new Error('ABORTED');
  const j = await r.json().catch(function () { return null; });
  if (j && !Array.isArray(j) && j.error && j.error.status === 'ABORTED') throw new Error('ABORTED');
  if (Array.isArray(j) && j.some(function (x) { return x.error && x.error.status === 'ABORTED'; })) throw new Error('ABORTED');
  if (Array.isArray(j) && j.some(function (x) { return x.error; })) throw new Error('query error');
  if (r.status !== 200 || !Array.isArray(j)) throw new Error('query ' + r.status);
  const docs = j.filter(function (x) { return x.document; }).map(function (x) {
    const d = docData(x.document); Object.defineProperty(d, '_id', { value: x.document.name.split('/').pop(), enumerable: false }); return d;
  });
  if (docs.length > limit && opts && opts.upTo === true) { docs.length = limit; docs.more = true; return docs; }
  if (docs.length > limit) throw new Reject('limit', 'ข้อมูลเกินเพดานที่ระบบอ่านได้ในครั้งเดียว ติดต่อเจ้าของ');   // ไม่คิดจากข้อมูลไม่ครบ
  return docs;
}

// ---------- ธุรกรรม ----------
export function isPlain(v) { if (v === null || typeof v !== 'object' || Array.isArray(v)) return false; const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; }
export class Reject extends Error { constructor(code, msg, extra) { super(msg); this.code = code; this.extra = extra || null; } }
// ลองใหม่เมื่อชน (สูงสุด 5 ครั้ง ตามแบบข้อ 13.6) · Reject = ไม่ลองใหม่ ตอบผู้ใช้ทันที
// fn(tx) อ่านทุกอย่างในธุรกรรม แล้ว "คืน" { writes: [...], result } — wrapper เป็นคน commit เอง (ผู้เรียกลืม commit ไม่ได้)
//   writes ว่าง = ไม่มีอะไรต้องเขียน (ปล่อยธุรกรรม) · ห้าม fn เรียก commit เอง
export async function withTx5(env, fn) {
  for (let i = 0; i < 5; i++) {
    let tx = null, done = false;
    try {
      tx = await txBegin(env);
      const r = await fn(tx);
      if (!r || !Array.isArray(r.writes) || !('result' in r)) throw new Error('withTx5: fn ต้องคืน { writes, result }');
      if (r.writes.length > 450) throw new Reject('limit', 'รายการที่ต้องแก้พร้อมกันมากเกินไป ติดต่อเจ้าของ');
      if (r.writes.length) await commit(env, tx, r.writes); else await rollback(env, tx);
      done = true;
      return r.result;
    }
    catch (e) {
      if (tx && !done) { try { await rollback(env, tx); } catch (x) {} }   // rollback ล้ม ไม่กลบ error เดิม
      if (e instanceof Reject) throw e;
      const aborted = /ABORTED|tx begin (409|429|5\d\d)/.test(String(e && e.message));
      if (!aborted) throw e;
      if (i === 4) throw new Reject('retry', 'มีคนแก้ข้อมูลเดียวกันพร้อมกัน ลองใหม่อีกครั้ง');
      await new Promise(function (s) { setTimeout(s, 40 + Math.floor(Math.random() * 120 * (i + 1))); });
    }
  }
}
// (ไม่ export commit — ให้ withTx5 เป็นคน commit ที่เดียว)

// ---------- กันส่งซ้ำ (แบบข้อ 13.4) ----------
export async function opPath(uid, cmd, opId) {
  if (typeof opId !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(opId)) throw new Reject('bad_op', 'opId ผิดรูป');
  return 'rc_ops/' + (await sha256hex(uid + '|' + cmd + '|' + opId));
}
export async function payloadHash(payload) { return sha256hex(stableJson(payload)); }
// JSON แบบเรียงคีย์ · รับเฉพาะค่าที่เป็น JSON ล้วน (undefined/ฟังก์ชัน/Date/NaN = error) — hash เฉพาะ payload ที่ผ่านตรวจรูปแล้ว
export function stableJson(v) {
  if (v === undefined || typeof v === 'function' || typeof v === 'symbol' || typeof v === 'bigint' || v instanceof Date) throw new Error('payload ไม่ใช่ JSON ล้วน');
  if (typeof v === 'number' && !Number.isFinite(v)) throw new Error('payload มีตัวเลขไม่จริง');
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) if (!(i in v)) throw new Error('payload มี array เว้นช่อง'); return '[' + v.map(stableJson).join(',') + ']'; }
  if (!isPlain(v)) throw new Error('payload ไม่ใช่ object ธรรมดา');
  return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + stableJson(v[k]); }).join(',') + '}';
}
// ใช้ในธุรกรรม: เอกสาร op ที่อ่านมาแล้ว → ผลเดิม (ส่งซ้ำ) / Reject (opId ชน payload ต่าง) / null (ทำใหม่)
export function opReplay(opDoc, uid, cmd, ph) {
  if (!opDoc) return null;
  if (opDoc.uid !== uid || opDoc.cmd !== cmd || opDoc.payload_hash !== ph) throw new Reject('op_conflict', 'opId นี้ถูกใช้กับคำสั่งอื่นแล้ว');
  return { replay: true, result: opDoc.result };
}
export function wOp(path, uid, cmd, ph, result, now) {
  return wSet(path, { uid: uid, cmd: cmd, payload_hash: ph, result: result, at: now }, { mustNotExist: true });
}

// ---------- ประวัติแก้ไข (แบบ edit_log เดิม: add/edit/del/restore + changed {ช่อง:{from,to}}) ----------
export function diff(before, after, skip) {
  const ch = {}; const keys = new Set(Object.keys(before || {}).concat(Object.keys(after || {})));
  keys.forEach(function (k) {
    if (k[0] === '_' || (skip && skip.indexOf(k) >= 0)) return;
    const a = before ? before[k] : undefined, b = after ? after[k] : undefined;
    if (stableJson(a === undefined ? null : a) !== stableJson(b === undefined ? null : b)) ch[k] = { from: a === undefined ? null : a, to: b === undefined ? null : b };
  });
  return ch;
}
export function wLog(id, tbl, action, rowId, byEmp, changed, snapshot, now) {
  return wSet('rc_edit_log/' + id, { tbl: tbl, action: action, row_id: rowId, by_emp: byEmp, changed: changed || null, snapshot: snapshot || null, at: now }, { mustNotExist: true });
}
