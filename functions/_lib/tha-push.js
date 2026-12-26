// tha-push.js — แจ้งเตือนเด้งของโปรแกรมท่าทราย (11 ธ.ค. 69 คุณหลิงขอ: จ่ายรถร่วมแล้วเด้งถึงแอดมินที่ท่าทันที เพื่อแชร์สลิปต่อ)
// ใช้ตัวเข้ารหัส/กุญแจ (RC_VAPID_JWK) ชุดเดียวกับแอปค่าเที่ยว แต่เก็บรายชื่อเครื่องแยก: tha_push/devices (กฎ Firestore ไม่เปิดให้ใครอ่าน/เขียนจากหน้าเว็บ)
// เครื่องที่รับ: จำบทบาทที่เข้าใช้ล่าสุด (admin/staff) + เลขรุ่น PIN (pv) ของบทบาทนั้นต้องตรงกับปัจจุบัน → เปลี่ยน PIN แล้วเครื่องเดิมหยุดรับจนกว่าจะเข้าด้วย PIN ใหม่
// staff ได้เฉพาะแท็กที่กฎเปิดให้อ่าน (STAFF_TAGS ต้องตรงกับ thaStaffTag() ใน firestore.rules และ FRX_STAFF_TAGS ใน index.html) · admin ได้ทุกแท็ก
// ข้อความ: ชื่อผู้รับ · ยอดโอน · แท็ก/งวด — ไม่มีเลขบัญชี ไม่มี PIN
import { txGet, fv, sha256hex, accessToken, docName } from './tha-auth.js';
import { docData, wSet, wPatch, withTx5, Reject } from './rc-store.js';
import { vapidKeys, vapidAuth, encrypt, endpointOk, subKeysOk, unb64u, oneLine } from './rc-push.js';

// AGE: หน้าเว็บของเจ้าของจำใบที่ยังแจ้งไม่สำเร็จไว้แล้วส่งต่อเอง (มือถือดับจอ/เน็ตหลุด) · TTL: เครื่องที่ปิดอยู่ เด้งตามเมื่อเปิดภายใน 3 วัน
export const TP = { MAX: 12, AGE: 12 * 3600e3, LEASE: 60e3, TTL: 3 * 86400, TIMEOUT: 10e3 };
export const PORT_TAG = 'tasangkhom', STAFF_TAGS = [PORT_TAG, 't_887985269080bcbe'];
const DEV = 'tha_push/devices', AUTH = { admin: 'tha_auth/admin', staff: 'tha_auth/staff' };
const sid = async function (ep) { return (await sha256hex('tha_push|' + ep)).slice(0, 40); };
// อ่านเฉพาะช่องที่ใช้จากใบจ่าย/แท็ก (docData ของรุ่งชัยไม่รับเลขทศนิยม แต่ใบจ่ายท่าทรายมียอดเป็นทศนิยม)
function pick(doc, path) { let f = (doc && doc.fields) || {}, v = null; for (let i = 0; i < path.length; i++) { v = f && f[path[i]]; f = v && v.mapValue && v.mapValue.fields; } if (!v) return ''; return 'stringValue' in v ? v.stringValue : 'integerValue' in v ? Number(v.integerValue) : 'doubleValue' in v ? Number(v.doubleValue) : ''; }
const roleOf = function (d) { return d.role === 'staff' ? 'staff' : 'admin'; };
function listOf(doc) { const d = docData(doc); return { list: d && Array.isArray(d.list) ? d.list : [], ut: d ? d._updateTime : null }; }
function save(list, ut) { return wSet(DEV, { list: list, at: new Date().toISOString() }, ut ? { updateTime: ut } : { mustNotExist: true }); }
// เครื่องที่ยังใช้ได้ = pv ตรงกับ PIN ปัจจุบันของบทบาทที่จำไว้
function live(g) { const v = { admin: fv(g[AUTH.admin], 'ver'), staff: fv(g[AUTH.staff], 'ver') }; return function (d) { return Number.isInteger(d.pv) && d.pv === v[roleOf(d)]; }; }

export async function info(env, endpoint, role) {
  const keys = await vapidKeys(env);
  if (!keys) return { configured: false };
  if (endpoint === undefined) return { configured: true, key: keys.pub, on: false };
  if (!endpointOk(endpoint)) throw new Reject('field', 'เครื่องนี้รับแจ้งเตือนไม่ได้');
  const id = await sid(endpoint);
  return withTx5(env, async function (tx) {
    const g = await txGet(env, tx, [DEV, AUTH.admin, AUTH.staff]), ok = live(g);
    return { writes: [], result: { configured: true, key: keys.pub, on: listOf(g[DEV]).list.some(function (d) { return d.id === id && roleOf(d) === role && ok(d); }) } };
  });
}
export async function on(env, b, pv, role) {
  if (!endpointOk(b.endpoint) || !subKeysOk(b.p256dh, b.auth)) throw new Reject('field', 'เครื่องนี้รับแจ้งเตือนไม่ได้');
  if (!(await vapidKeys(env))) throw new Reject('state', 'ระบบยังไม่ได้ตั้งรหัสแจ้งเตือน');
  const id = await sid(b.endpoint);
  return withTx5(env, async function (tx) {
    const g = await txGet(env, tx, [DEV, AUTH.admin, AUTH.staff]), L = listOf(g[DEV]), ok = live(g);
    if (fv(g[AUTH[role]], 'ver') !== pv) throw new Reject('state', 'PIN เพิ่งเปลี่ยน — เข้าใหม่อีกครั้ง');
    const list = L.list.filter(function (d) { return d.id !== id && ok(d); });   // เครื่องของ PIN รุ่นเก่า = ตัดทิ้ง
    if (list.length >= TP.MAX) throw new Reject('limit', 'เครื่องรับแจ้งเตือนเต็มแล้ว (' + TP.MAX + ' เครื่อง) — ปิดเครื่องที่ไม่ใช้ก่อน');
    list.push({ id: id, endpoint: b.endpoint, p256dh: b.p256dh, auth: b.auth, pv: pv, role: role, at: new Date().toISOString() });
    return { writes: [save(list, L.ut)], result: { on: true } };
  });
}
export async function off(env, endpoint) {
  if (!endpointOk(endpoint)) throw new Reject('field', 'เครื่องนี้รับแจ้งเตือนไม่ได้');
  return drop(env, [{ id: await sid(endpoint) }]);
}
// ตัดเครื่องออก · มีช่อง auth มาด้วย = ตัดเฉพาะเมื่อยังเป็นการสมัครชุดเดิม (สมัครใหม่ระหว่างส่ง = ไม่ตัด)
async function drop(env, xs) {
  return withTx5(env, async function (tx) {
    const L = listOf((await txGet(env, tx, [DEV]))[DEV]);
    const list = L.list.filter(function (d) { return !xs.some(function (x) { return x.id === d.id && (x.auth === undefined || (x.auth === d.auth && x.p256dh === d.p256dh)); }); });
    return { writes: list.length === L.list.length ? [] : [save(list, L.ut)], result: { on: false } };
  });
}
// ส่ง 1 เครื่อง (เหมือน sendOne ของแอปค่าเที่ยว แต่อายุข้อความยาวกว่า — คอมท่าปิดข้ามคืน เช้าเปิดมาแล้วเด้งตาม)
async function post(keys, dev, text) {
  if (!endpointOk(dev.endpoint) || !subKeysOk(dev.p256dh, dev.auth)) return 'gone';
  let r, body;
  try { await crypto.subtle.importKey('raw', unb64u(dev.p256dh), { name: 'ECDH', namedCurve: 'P-256' }, false, []); } catch (e) { return 'bad'; }
  try {
    body = await encrypt(dev.p256dh, dev.auth, text);
    const ac = new AbortController(), t = setTimeout(function () { ac.abort(); }, TP.TIMEOUT);
    try {
      r = await fetch(dev.endpoint, { method: 'POST', redirect: 'manual', signal: ac.signal, headers: { Authorization: await vapidAuth(keys, dev.endpoint, 'https://thanasetsiri2546.pages.dev', Date.now()), TTL: String(TP.TTL), Urgency: 'high', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream' }, body: body });
    } finally { clearTimeout(t); }
  } catch (e) { return 'retry'; }
  if (r.status >= 200 && r.status < 300) return 'ok';
  if (r.status === 404 || r.status === 410) return 'gone';
  return r.status === 429 || r.status >= 500 ? 'retry' : 'bad';
}
// fail = ล่มชั่วคราว (เรียกซ้ำแล้วส่งใหม่ได้) · end = เครื่องที่จบแล้ว (ถึงแล้ว/เลิกใช้/ปลายทางไม่รับ) ไม่ต้องส่งอีก
async function send(env, devs, msg) {
  const keys = await vapidKeys(env); if (!keys) return { sent: 0, fail: devs.length, bad: 0, end: [] };
  const text = JSON.stringify(msg);
  const rs = await Promise.all(devs.map(async function (d) {
    const r = await post(keys, d, text); if (r !== 'retry') return r;
    await new Promise(function (s) { setTimeout(s, 1500); }); return post(keys, d, text);
  }));
  const gone = devs.filter(function (d, i) { return rs[i] === 'gone'; });
  if (gone.length) { try { await drop(env, gone); } catch (e) {} }
  const n = function (k) { return rs.filter(function (r) { return r === k; }).length; };
  return { sent: n('ok'), fail: n('retry'), bad: n('gone') + n('bad'), end: devs.filter(function (d, i) { return rs[i] !== 'retry'; }).map(function (d) { return d.id; }) };
}
export async function test(env, endpoint, role) {
  if (!endpointOk(endpoint)) throw new Reject('field', 'เครื่องนี้รับแจ้งเตือนไม่ได้');
  const id = await sid(endpoint);
  const d = await withTx5(env, async function (tx) {
    const g = await txGet(env, tx, [DEV, AUTH.admin, AUTH.staff]), ok = live(g);
    return { writes: [], result: listOf(g[DEV]).list.find(function (x) { return x.id === id && roleOf(x) === role && ok(x); }) || null };
  });
  if (!d) throw new Reject('state', 'เครื่องนี้ยังไม่ได้เปิดแจ้งเตือน');
  const r = await send(env, [d], { title: '🔔 ทดสอบแจ้งเตือน', body: 'โปรแกรมท่าทรายเด้งเตือนเครื่องนี้ได้แล้ว', tag: 'tha-test', id: '' });
  return { sent: r.sent };
}
// จ่ายรถร่วมสำเร็จ: ข้อความมาจากใบจ่ายในฐานเท่านั้น (ไม่เชื่อข้อความจากหน้าเว็บ) · ใบเดียวเครื่องละครั้ง (จอง 60 วิ → จดเครื่องที่จบแล้ว → เรียกซ้ำ = ส่งเฉพาะเครื่องที่ยังไม่ถึง)
export function idOk(id) { return typeof id === 'string' && id.length >= 1 && id.length <= 200 && !/[\/\u0000-\u001f\u007f]/.test(id) && !/^\.{1,2}$/.test(id) && !/^__.*__$/.test(id); }
export function baht(x) { const s = (Math.round((Number(x) || 0) * 100) / 100).toFixed(2).split('.'); return s[0].replace(/\B(?=(\d{3})+$)/g, ',') + '.' + s[1]; }
// ช่องข้อความไหนมีคนพิมพ์เลขบัญชีปนมา (ชื่อ/แท็ก/งวด) = ตัดเลขยาวออก (ทะเบียนรถ 6 หลักยังอยู่)
function noAcct(x) { return String(x || '').replace(/[0-9๐-๙](?:[^0-9๐-๙ก-ฮA-Za-z()]{0,3}[0-9๐-๙]){8,}/g, '').replace(/\s+/g, ' ').trim(); }
export function paidText(po, tagShort) {
  const a = po.acct && typeof po.acct === 'object' ? po.acct : {}, k = po.calc && typeof po.calc === 'object' ? po.calc : {}, seq = Number(po.seq) || 0;
  const where = [oneLine(noAcct(tagShort), 30), oneLine(noAcct(po.per || po.docNo), 40), po.per && seq > 0 ? 'ครั้งที่ ' + seq : ''].filter(Boolean).join(' · ');
  return { title: '✅ จ่ายรถร่วมแล้ว พร้อมแชร์สลิป', body: (oneLine(noAcct(a.acctName) || noAcct(po.owner), 60) || '–') + ' · ' + baht(Number(k.real) > 0 ? k.real : k.net) + ' บาท\n' + where };
}
// งานที่พนักงานไม่มีสิทธิ์เห็น: ข้อความกลาง ไม่มีชื่อ/ยอด/งาน (เครื่องเจ้าของอาจถูกพนักงานใช้ต่อ แล้วข้อความที่ค้างส่งเด้งทีหลัง)
const PRIVATE_MSG = { title: '✅ จ่ายรถร่วมแล้ว', body: 'เปิดโปรแกรมเพื่อดูรายการ' };
export async function paid(env, id) {
  if (!idOk(id)) throw new Reject('field', 'เลขใบจ่ายไม่ถูกต้อง');
  const p = 'fr_payouts/' + id, mark = 'tha_push/s_' + (await sha256hex('paid|' + id)).slice(0, 40);
  if (!(await vapidKeys(env))) throw new Reject('state', 'ระบบยังไม่ได้ตั้งรหัสแจ้งเตือน');
  const x = await withTx5(env, async function (tx) {
    const g = await txGet(env, tx, [p, mark, DEV, AUTH.admin, AUTH.staff]), d = g[p], mk = docData(g[mark]);
    if (!d) return { writes: [], result: { missing: true } };
    if (mk && mk.st === 'done') return { writes: [], result: { dup: true } };
    if (mk && mk.st === 'run' && Date.now() - Date.parse(mk.at) < TP.LEASE) return { writes: [], result: { wait: true } };
    // เวลาที่ฐานบันทึกใบจ่ายจริง (ไม่พึ่งนาฬิกามือถือ)
    const age = Date.now() - Date.parse(d.createTime || ''); if (!(age < TP.AGE)) return { writes: [], result: { old: true } };
    const po = { tag: pick(d, ['tag']), owner: pick(d, ['owner']), per: pick(d, ['per']), docNo: pick(d, ['docNo']), seq: pick(d, ['seq']), acct: { acctName: pick(d, ['acct', 'acctName']) }, calc: { net: pick(d, ['calc', 'net']), real: pick(d, ['calc', 'real']) } }, tag = String(po.tag), end = mk && Array.isArray(mk.end) ? mk.end : [], ok = live(g);
    const devs = listOf(g[DEV]).list.filter(function (v) { return ok(v) && end.indexOf(v.id) < 0 && (roleOf(v) === 'admin' || STAFF_TAGS.indexOf(tag) >= 0); });
    if (!devs.length) return { writes: [], result: end.length ? { dup: true } : { none: true } };
    let short = 'ท่าสังคม';
    if (tag !== PORT_TAG && STAFF_TAGS.indexOf(tag) >= 0) { short = ''; if (idOk(tag)) { const t = (await txGet(env, tx, ['fr_tags/' + tag]))['fr_tags/' + tag]; short = pick(t, ['short']) || pick(t, ['name']); } }
    const at = new Date().toISOString();
    return { writes: [wSet(mark, { st: 'run', at: at, end: end }, mk ? { updateTime: mk._updateTime } : { mustNotExist: true })], result: { devs: devs, at: at, end: end, msg: STAFF_TAGS.indexOf(tag) >= 0 ? paidText(po, short) : PRIVATE_MSG } };
  });
  if (!x.devs) return Object.assign({ sent: 0 }, x);
  const r = await send(env, x.devs, { title: x.msg.title, body: x.msg.body, tag: 'paid_' + mark.slice(-40), id: id });
  try { await withTx5(env, async function (tx) { const m = docData((await txGet(env, tx, [mark]))[mark]); return { writes: m && m.at === x.at ? [wPatch(mark, { st: r.fail ? 'part' : 'done', end: x.end.concat(r.end) }, { updateTime: m._updateTime })] : [], result: null }; }); } catch (e) {}
  return { sent: r.sent, fail: r.fail, bad: r.bad };
}

// แนบสลิปเงินเดือน/รายการเบิก (26 ธ.ค. 69 คุณหลิงขอ): เด้งทุกเครื่องที่เปิดไว้ (เจ้าของ + แอดมิน) · ข้อความบอกแค่จำนวนใบกับวันที่ ไม่มีชื่อ/ยอด
// ids = สลิปที่แนบติดกัน 1 ชุด (หน้าเว็บส่งชุดเดิมซ้ำเมื่อยังไม่สำเร็จ) · อ่านเฉพาะช่องที่ใช้ ไม่ดึงรูป
export const SLIP_MAX = 20;
export function slipText(L) {
  const be = function (y) { return String((Number(y) + 543) % 100).padStart(2, '0'); }, MM = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const w = L.map(function (x) {
    let m = /^cyc_(\d{4})-(0[1-9]|1[0-2])_(1-15|16-end)$/.exec(x.cycle); if (m) return 'จ่ายงวด ' + (m[3] === '1-15' ? '1–15' : '16–สิ้นเดือน') + ' ' + MM[+m[2] - 1] + ' ' + be(m[1]);
    m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(x.date); return m ? 'รายการเบิก ' + m[3] + '/' + m[2] + '/' + be(m[1]) : '';
  }).filter(function (x, i, a) { return x && a.indexOf(x) === i; }).sort();
  return { title: '🧾 มีสลิปเงินเดือนใหม่ ' + L.length + ' ใบ', body: (w.length ? w.slice(0, 3).join(' · ') + (w.length > 3 ? ' และอื่น ๆ' : '') + '\n' : '') + 'แตะเพื่อเปิดดูและส่งต่อ' };
}
async function slipHeads(env, ids) {
  const root = docName(env, '').slice(0, -1), r = await fetch('https://firestore.googleapis.com/v1/' + root + ':batchGet', { method: 'POST', signal: AbortSignal.timeout(TP.TIMEOUT), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (await accessToken(env)) },
    body: JSON.stringify({ documents: ids.map(function (x) { return docName(env, 'wd_slips/' + x); }), mask: { fieldPaths: ['date', 'month', 'cycle'] } }) });
  const j = r.status === 200 ? await r.json() : null; if (!Array.isArray(j)) throw new Error('slips ' + r.status);
  const seen = {}, out = [];
  j.forEach(function (x) { const n = (x.found && x.found.name) || x.missing || '', id = ids.find(function (y) { return n === docName(env, 'wd_slips/' + y); }); if (!id || seen[id]) throw new Error('slips bad'); seen[id] = 1; if (x.found) out.push(x.found); });
  if (ids.some(function (x) { return !seen[x]; })) throw new Error('slips incomplete');
  return out;
}
export async function wdSlip(env, ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > SLIP_MAX || !ids.every(function (x) { return typeof x === 'string' && /^[A-Za-z0-9]{10,40}$/.test(x); })) throw new Reject('field', 'เลขสลิปไม่ถูกต้อง');
  ids = ids.filter(function (x, i) { return ids.indexOf(x) === i; }).sort();
  if (!(await vapidKeys(env))) throw new Reject('state', 'ระบบยังไม่ได้ตั้งรหัสแจ้งเตือน');
  const all = await slipHeads(env, ids); if (!all.length) return { sent: 0, missing: true };
  const docs = all.filter(function (d) { return Date.now() - Date.parse(d.createTime || '') < TP.AGE; }); if (!docs.length) return { sent: 0, old: true };
  const L = docs.map(function (d) { return { date: pick(d, ['date']) + '', month: pick(d, ['month']) + '', cycle: pick(d, ['cycle']) + '' }; }), msg = slipText(L), mon = L.map(function (x) { return x.month; }).sort().pop();
  const mark = 'tha_push/w_' + (await sha256hex('wdslip|' + ids.join(','))).slice(0, 40);
  const x = await withTx5(env, async function (tx) {
    const g = await txGet(env, tx, [mark, DEV, AUTH.admin, AUTH.staff]), mk = docData(g[mark]);
    if (mk && mk.st === 'done') return { writes: [], result: { dup: true } };
    if (mk && mk.st === 'run' && Date.now() - Date.parse(mk.at) < TP.LEASE) return { writes: [], result: { wait: true } };
    const end = mk && Array.isArray(mk.end) ? mk.end : [], ok = live(g), devs = listOf(g[DEV]).list.filter(function (v) { return ok(v) && end.indexOf(v.id) < 0; });
    if (!devs.length) return { writes: [], result: end.length ? { dup: true } : { none: true } };
    const at = new Date().toISOString();
    return { writes: [wSet(mark, { st: 'run', at: at, end: end }, mk ? { updateTime: mk._updateTime } : { mustNotExist: true })], result: { devs: devs, at: at, end: end } };
  });
  if (!x.devs) return Object.assign({ sent: 0 }, x);
  const r = await send(env, x.devs, { title: msg.title, body: msg.body, tag: 'wdslip_' + mark.slice(-40), id: 'wdslip:' + (/^\d{4}-\d{2}$/.test(mon) ? mon : '') });
  try { await withTx5(env, async function (tx) { const m = docData((await txGet(env, tx, [mark]))[mark]); return { writes: m && m.at === x.at ? [wPatch(mark, { st: r.fail ? 'part' : 'done', end: x.end.concat(r.end) }, { updateTime: m._updateTime })] : [], result: null }; }); } catch (e) {}
  return { sent: r.sent, fail: r.fail, bad: r.bad };
}

// ข้อมูลใหม่จากแอดมินหน้างาน (24 ธ.ค. 69 คุณหลิงขอ): เด้งเฉพาะเครื่องที่เข้าด้วยบทบาทเจ้าของ · d = รายการในฐาน (ผู้เรียกตรวจสิทธิ์แล้ว) · รายการเดียวเครื่องละครั้ง (วิธีเดียวกับ paid)
export async function inboxNew(env, p, id, check, textOf) {
  if (!(await vapidKeys(env))) return { sent: 0, none: true };
  const mark = 'tha_push/i_' + (await sha256hex('inbox|' + id)).slice(0, 40);
  const x = await withTx5(env, async function (tx) {
    const g = await txGet(env, tx, [p, mark, DEV, AUTH.admin, AUTH.staff]), d = docData(g[p]), mk = docData(g[mark]);
    const no = check(d); if (no) return { writes: [], result: no };
    if (mk && mk.st === 'done') return { writes: [], result: { dup: true } };
    if (mk && mk.st === 'run' && Date.now() - Date.parse(mk.at) < TP.LEASE) return { writes: [], result: { wait: true } };
    if (!(Date.now() - Date.parse(d.at) < TP.AGE)) return { writes: [], result: { old: true } };
    const end = mk && Array.isArray(mk.end) ? mk.end : [], ok = live(g);
    const devs = listOf(g[DEV]).list.filter(function (v) { return ok(v) && roleOf(v) === 'admin' && end.indexOf(v.id) < 0; });
    if (!devs.length) return { writes: [], result: end.length ? { dup: true } : { none: true } };
    const at = new Date().toISOString();
    return { writes: [wSet(mark, { st: 'run', at: at, end: end }, mk ? { updateTime: mk._updateTime } : { mustNotExist: true })], result: { devs: devs, at: at, end: end, body: textOf(d) } };
  });
  if (!x.devs) return Object.assign({ sent: 0 }, x);
  const r = await send(env, x.devs, { title: '📥 ข้อมูลใหม่จากแอดมิน', body: x.body, tag: 'inbox_' + id, id: 'inbox:' + id });
  try { await withTx5(env, async function (tx) { const m = docData((await txGet(env, tx, [mark]))[mark]); return { writes: m && m.at === x.at ? [wPatch(mark, { st: r.fail ? 'part' : 'done', end: x.end.concat(r.end) }, { updateTime: m._updateTime })] : [], result: null }; }); } catch (e) {}
  return { sent: r.sent, fail: r.fail, bad: r.bad };
}
