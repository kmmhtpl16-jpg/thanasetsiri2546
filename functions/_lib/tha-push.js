// tha-push.js — แจ้งเตือนเด้งมือถือของโปรแกรมท่าทราย (11 ธ.ค. 69 คุณหลิงขอ: จ่ายรถร่วมแล้วให้เด้ง เพื่อให้แอดมินแชร์สลิปต่อ)
// ใช้ตัวเข้ารหัส/ตัวส่ง/กุญแจ (RC_VAPID_JWK) ชุดเดียวกับแอปค่าเที่ยว แต่เก็บรายชื่อเครื่องแยก: tha_push/devices (กฎ Firestore ไม่เปิดให้ใครอ่าน/เขียนจากหน้าเว็บ)
// เครื่องที่รับ: ต้องเปิดโดย admin และเลขรุ่น PIN (pv) ตรงกับปัจจุบัน → เปลี่ยน PIN แล้วเครื่องเดิมหยุดรับจนกว่าจะเข้าด้วย PIN ใหม่
// ข้อความ: ชื่อผู้รับ + งวด เท่านั้น · ไม่มียอดเงิน เลขบัญชี PIN
import { txGet, fv, sha256hex } from './tha-auth.js';
import { docData, wSet, wPatch, withTx5, Reject } from './rc-store.js';
import { vapidKeys, sendOne, endpointOk, subKeysOk, oneLine } from './rc-push.js';

export const TP = { MAX: 12, AGE: 15 * 60e3, LEASE: 60e3 };
const DEV = 'tha_push/devices', AUTH = 'tha_auth/admin';
const sid = async function (ep) { return (await sha256hex('tha_push|' + ep)).slice(0, 40); };
function listOf(doc) { const d = docData(doc); return { list: d && Array.isArray(d.list) ? d.list : [], ut: d ? d._updateTime : null }; }
function save(list, ut) { return wSet(DEV, { list: list, at: new Date().toISOString() }, ut ? { updateTime: ut } : { mustNotExist: true }); }

export async function info(env, endpoint) {
  const keys = await vapidKeys(env);
  if (!keys) return { configured: false };
  if (endpoint === undefined) return { configured: true, key: keys.pub, on: false };
  if (!endpointOk(endpoint)) throw new Reject('field', 'เครื่องนี้รับแจ้งเตือนไม่ได้');
  const id = await sid(endpoint);
  return withTx5(env, async function (tx) {
    const g = await txGet(env, tx, [DEV, AUTH]), L = listOf(g[DEV]), ver = fv(g[AUTH], 'ver');
    return { writes: [], result: { configured: true, key: keys.pub, on: L.list.some(function (d) { return d.id === id && d.pv === ver; }) } };
  });
}
export async function on(env, b, pv) {
  if (!endpointOk(b.endpoint) || !subKeysOk(b.p256dh, b.auth)) throw new Reject('field', 'เครื่องนี้รับแจ้งเตือนไม่ได้');
  if (!(await vapidKeys(env))) throw new Reject('state', 'ระบบยังไม่ได้ตั้งรหัสแจ้งเตือน');
  const id = await sid(b.endpoint);
  return withTx5(env, async function (tx) {
    const g = await txGet(env, tx, [DEV, AUTH]), L = listOf(g[DEV]);
    if (fv(g[AUTH], 'ver') !== pv) throw new Reject('state', 'PIN เพิ่งเปลี่ยน — เข้าใหม่อีกครั้ง');
    const list = L.list.filter(function (d) { return d.id !== id && d.pv === pv; });   // เครื่องของ PIN รุ่นเก่า = ตัดทิ้ง
    if (list.length >= TP.MAX) throw new Reject('limit', 'เครื่องรับแจ้งเตือนเต็มแล้ว (' + TP.MAX + ' เครื่อง) — ปิดเครื่องที่ไม่ใช้ก่อน');
    list.push({ id: id, endpoint: b.endpoint, p256dh: b.p256dh, auth: b.auth, pv: pv, at: new Date().toISOString() });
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
async function send(env, devs, msg) {
  const keys = await vapidKeys(env); if (!keys) return { sent: 0, fail: devs.length };
  const text = JSON.stringify(msg);
  const rs = await Promise.all(devs.map(async function (d) {
    let r = await sendOne(env, keys, d, text, Date.now());
    if (r.retry) { await new Promise(function (s) { setTimeout(s, 1500); }); r = await sendOne(env, keys, d, text, Date.now()); }
    return r;
  }));
  const gone = devs.filter(function (d, i) { return rs[i].gone; });
  if (gone.length) { try { await drop(env, gone); } catch (e) {} }
  const ok = rs.filter(function (r) { return r.ok; }).length;
  return { sent: ok, fail: devs.length - ok };
}
export async function test(env, endpoint) {
  if (!endpointOk(endpoint)) throw new Reject('field', 'เครื่องนี้รับแจ้งเตือนไม่ได้');
  const id = await sid(endpoint);
  const d = await withTx5(env, async function (tx) {
    const g = await txGet(env, tx, [DEV, AUTH]), ver = fv(g[AUTH], 'ver');
    return { writes: [], result: listOf(g[DEV]).list.find(function (x) { return x.id === id && x.pv === ver; }) || null };
  });
  if (!d) throw new Reject('state', 'เครื่องนี้ยังไม่ได้เปิดแจ้งเตือน');
  return send(env, [d], { title: '🔔 ทดสอบแจ้งเตือน', body: 'โปรแกรมท่าทรายเด้งเตือนเครื่องนี้ได้แล้ว', tag: 'tha-test', id: '' });
}
// จ่ายรถร่วมสำเร็จ: ข้อความมาจากใบจ่ายในฐานเท่านั้น (ไม่เชื่อข้อความจากหน้าเว็บ) · ใบเดียวแจ้งครั้งเดียว (จอง 60 วิ → ส่งเสร็จจึงปิด · หยุดกลางทาง/ส่งไม่ถึงสักเครื่อง = หน้าเว็บเรียกซ้ำแล้วส่งใหม่ได้) · ใบเก่ากว่า 15 นาที = ไม่แจ้ง
export function idOk(id) { return typeof id === 'string' && id.length >= 1 && id.length <= 200 && !/[\/\u0000-\u001f\u007f]/.test(id) && !/^\.{1,2}$/.test(id) && !/^__.*__$/.test(id); }
export async function paid(env, id) {
  if (!idOk(id)) throw new Reject('field', 'เลขใบจ่ายไม่ถูกต้อง');
  const p = 'fr_payouts/' + id, mark = 'tha_push/s_' + (await sha256hex('paid|' + id)).slice(0, 40);
  if (!(await vapidKeys(env))) throw new Reject('state', 'ระบบยังไม่ได้ตั้งรหัสแจ้งเตือน');
  const x = await withTx5(env, async function (tx) {
    const g = await txGet(env, tx, [p, mark, DEV, AUTH]), d = g[p], mk = docData(g[mark]);
    if (!d) throw new Reject('missing', 'ไม่พบใบจ่าย');
    if (mk && mk.st === 'done') return { writes: [], result: { dup: true } };
    if (mk && mk.st === 'run' && Date.now() - Date.parse(mk.at) < TP.LEASE) return { writes: [], result: { wait: true } };
    // เวลาที่ฐานบันทึกใบจ่ายจริง (ไม่พึ่งนาฬิกามือถือ)
    const age = Date.now() - Date.parse(d.createTime || ''); if (!(age < TP.AGE)) return { writes: [], result: { old: true } };
    const ver = fv(g[AUTH], 'ver'), devs = listOf(g[DEV]).list.filter(function (v) { return v.pv === ver; });
    const seq = Number(fv(d, 'seq')) || 0, at = new Date().toISOString();
    if (!devs.length) return { writes: [], result: { none: true } };
    return { writes: [wSet(mark, { st: 'run', at: at }, mk ? { updateTime: mk._updateTime } : { mustNotExist: true })],
      result: { devs: devs, at: at, owner: oneLine(fv(d, 'owner'), 60), per: oneLine(fv(d, 'per') || fv(d, 'docNo'), 40), seq: seq } };
  });
  if (!x.devs) return Object.assign({ sent: 0 }, x);
  const r = await send(env, x.devs, { title: '✅ จ่ายรถร่วมแล้ว: ' + (x.owner || '–'), body: (x.per ? x.per + (x.seq > 1 ? ' · ครั้งที่ ' + x.seq : '') + ' · ' : '') + 'แตะเพื่อส่งสลิปให้รถร่วม', tag: 'paid_' + mark.slice(-40), id: id });
  try { await withTx5(env, async function (tx) { const m = docData((await txGet(env, tx, [mark]))[mark]); return { writes: m && m.at === x.at ? [wPatch(mark, { st: r.sent ? 'done' : 'fail', n: r.sent }, { updateTime: m._updateTime })] : [], result: null }; }); } catch (e) {}
  return r;
}
