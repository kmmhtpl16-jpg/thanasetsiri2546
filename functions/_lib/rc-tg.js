// rc-tg.js — การ์ด "ปิดงานแล้ว รอใส่ราคา" + ปุ่มยืนยันราคาในแชท Telegram (ขั้น B5b · 26 พ.ย. 69)
// แบบข้อ 8 + 13.11 (webhook): ตรวจหัว secret · ผูก Telegram user id กับ rc_employees (เจ้าของ active ณ ตอนกด) · ปุ่มใช้ได้ครั้งเดียว
//   · คิดเงินผ่านคำสั่ง job-price ตัวเดิม (rc-jobs.js → rc-day/rc-money) ในธุรกรรมเดียวกับการปิดปุ่ม
// เทียบของเดิม (Supabase tg_job_ask / guess_rate / tg_confirm_price / tg_hook):
//   · ปุ่มยืนยันมีเฉพาะงานที่ "เดาราคาได้ชัด": ชื่องานว่าง · มีกม. · มีสินค้า · งานเก่าที่ใส่ราคาแล้วประเภท+สินค้าเดียวกัน กม.ห่าง ≤ 3 มีชื่องานแบบเดียว
//     และชื่อนั้นมีในสมุดราคา หน่วย "เที่ยว" · อย่างอื่น = การ์ดมีแต่ปุ่มเปิดแอป
//   · ต่างจากเดิม: ข้อมูลงานเก่าเกินเพดานอ่าน = ไม่เดา (ไม่เสนอราคาจากข้อมูลไม่ครบ) · ข้อความธรรมดา ไม่ใช้ HTML · ยังไม่แนบรูป (ตามต่อ)
//   · ปุ่มเก็บภาพงานตอนส่งการ์ด (ประเภท/สินค้า/ปลายทาง/ชื่องาน/กม./รถ/วัน) → งานถูกแก้หลังส่งการ์ด = ปุ่มใช้ไม่ได้ ให้เปิดแอป
//   · ไม่แก้สมุดราคาจากการกดปุ่ม (ราคาเท่าในสมุดอยู่แล้ว · เดิมแค่ขยับวันที่) — แก้สมุดทำในแอปทางเดียว
import { withTx5, tGet, tQuery, wSet, wPatch, Reject } from './rc-store.js';
import { COMMANDS as JOB_COMMANDS, CFG_PATHS, bkkDate, DESTS as JOB_DESTS, JOB_TYPES } from './rc-jobs.js';
import { isCompanyTruck } from './rc-money.js';
import { randomHex } from './tha-auth.js';
import { scan, cursorRead, cursorSave, progress } from './rc-scan.js';
import { pushEnq } from './rc-push.js';   // 3 ธ.ค. 69: การ์ดรอราคา = เด้งมือถือเจ้าของด้วย (ไม่มีเงินบนจอล็อก)   // C2 r3: เดิม rc-cron.js (ตัดวง import)

const MIN = 60e3, DAY = 24 * 60 * MIN;
export const TG = { CARD_MAX_AGE: DAY, CARD_PAGE: 30, KM_NEAR_T: 30, HIST_MAX: 500, CONFIRM_TTL: 3 * DAY };
const ID_RE = /^[0-9a-f-]{36}$/, CID_RE = /^[0-9a-f]{24}$/;
const ms = function (v) { const n = Date.parse(v || ''); return Number.isFinite(n) ? n : 0; };
const iso = function (t) { return new Date(t).toISOString(); };
function oneLine(s, n) { return String(s == null ? '' : s).replace(/[\r\n\t\u2028\u2029]+/g, ' ').trim().slice(0, n || 60); }
function thDate(d) { const p = String(d).split('-'); return Number(p[2]) + '/' + Number(p[1]) + '/' + (Number(p[0]) + 543); }
function baht(st) { return (st / 100).toLocaleString('th-TH', { maximumFractionDigits: 2 }); }
const trim = function (s) { return String(s == null ? '' : s).trim(); };

// ---------- เดาราคา (แบบ guess_rate เดิม) ----------
// คืน { label, price_st, unit, n } หรือ null · อ่านในธุรกรรม tx
export async function guessRate(env, tx, j, trucks, book) {
  if (trim(j.label) !== '') return null;
  if (!Number.isSafeInteger(j.km_t) || j.km_t <= 0) return null;
  const mat = trim(j.material); if (!mat) return null;
  let hist;
  try { hist = await tQuery(env, tx, 'rc_jobs', { job_type: j.job_type, material: j.material, priced: true }, TG.HIST_MAX); }
  catch (e) { if (e instanceof Reject && e.code === 'limit') return null; throw e; }   // ข้อมูลไม่ครบ = ไม่เดา
  const labels = {};
  hist.forEach(function (o) {
    if (o._id === j.id || o.void || o.flat_trip === true) return;
    if (isCompanyTruck(trucks, o.truck_id)) return;
    if (trim(o.material) !== mat || !Number.isSafeInteger(o.km_t) || o.km_t <= 0 || Math.abs(o.km_t - j.km_t) > TG.KM_NEAR_T) return;
    const l = trim(o.label); if (!l) return;
    labels[l] = (labels[l] || 0) + 1;
  });
  const keys = Object.keys(labels); if (keys.length !== 1) return null;
  const r = (book || []).find(function (x) { return x && x.job_type === j.job_type && trim(x.label) === keys[0]; });
  if (!r || !Number.isSafeInteger(r.price_st) || r.price_st <= 0) return null;
  return { label: r.label, price_st: r.price_st, unit: r.unit || 'เที่ยว', n: labels[keys[0]], rate_id: r.id || null };
}
// ภาพงานที่ปุ่มผูกไว้: ทุกช่องที่ใช้เดาราคาและคิดเงิน (งานเปลี่ยน = ปุ่มใช้ไม่ได้ · แก้แล้วแก้กลับเป็นค่าเดิม = ราคาที่เสนอยังถูก)
const SNAP_KEYS = ['job_type', 'material', 'dest', 'label', 'km_t', 'truck_id', 'job_date', 'emp_id', 'status', 'priced', 'void', 'pay_mode', 'days', 'qty_milli', 'nights', 'night_rate_st', 'wait_pay_st', 'stops_pay_st', 'flat_trip', 'rate_snap', 'price_st'];
function snapOf(j) { return JSON.stringify(SNAP_KEYS.map(function (k) { const v = j[k]; return v === undefined ? null : v; })); }
// ปุ่มยืนยันมีเฉพาะงานที่ยอดจริง = ราคาบนปุ่ม (ไม่มีค่าจุดแวะ/ค้างคืน/ค่ารอ)
const zero = function (v) { return v === null || v === undefined || v === 0; };
function plainTrip(j) { return zero(j.nights) && zero(j.wait_pay_st) && zero(j.stops_pay_st); }

// ---------- สร้างการ์ด (เรียกจาก cron ทุก 5 นาที) ----------
// งานที่ปิดแล้ว ยังไม่มีราคา ไม่ใช่รถบริษัท ปิดไม่เกิน 1 วัน และยังไม่มีการ์ด → การ์ด + ปุ่ม (ถ้าเดาได้) ลง outbox ในธุรกรรมเดียว
export async function cardSweep(env, nowMs, dl, late) {
  nowMs = nowMs || Date.now();
  const out = { cards: 0, buttons: 0, skipped: 0 };
  // อ่านทีละหน้าแบบหมุนเวียน (cursor ใน rc_config/cursor_card) · ทุกงานในหน้าได้พิจารณา · งานเก่า/ยกเลิก/มีการ์ดแล้ว = พิจารณาแล้วข้าม
  const pg = await withTx5(env, async function (tx) {
    const cur = await cursorRead(env, tx, 'card'), next = {};
    const L = await scan(env, tx, 'rc_jobs', 'done', TG.CARD_PAGE, cur, next, { priced: false });
    const have = L.length ? await tGet(env, tx, L.map(function (j) { return 'rc_tg_cards/' + j._id; })) : {};
    return { writes: [], result: { cur: cur, next: next, list: L.map(function (j) { return { id: j._id, k: 'rc_jobs.done', want: !j.void && ms(j.end_at || j.closed_at) > nowMs - TG.CARD_MAX_AGE && !have['rc_tg_cards/' + j._id] }; }) } };
  });
  const P = progress(pg.cur, pg.next, pg.list);
  for (const x of pg.list) {
    if (late && late(dl)) { out.partial = out.stopped = true; break; }
    P.start(x);
    if (!x.want) continue;
    const id = x.id;
    try {
      const r = await withTx5(env, async function (tx) {
        const jp = 'rc_jobs/' + id, cp = 'rc_tg_cards/' + id;
        const docs = await tGet(env, tx, [jp, cp, 'rc_config/trucks', 'rc_config/rate_book']);
        const j = docs[jp];
        if (docs[cp] || !j || j.void || j.status !== 'done' || j.priced) return { writes: [], result: null };
        const job = Object.assign({}, j, { id: id });
        const trucks = (docs['rc_config/trucks'] || {}).items || [];
        if (isCompanyTruck(trucks, j.truck_id)) return { writes: [wSet(cp, { job_id: id, at: iso(nowMs), skipped: 'company' }, { mustNotExist: true })], result: 'skip' };
        const e = (await tGet(env, tx, ['rc_employees/' + j.emp_id]))['rc_employees/' + j.emp_id];
        const t = trucks.find(function (x) { return x.id === j.truck_id; });
        const g = await guessRate(env, tx, job, trucks, (docs['rc_config/rate_book'] || {}).items);
        let text = '🧾 ปิดงานแล้ว รอใส่ราคา · ' + oneLine(j.job_type) + (trim(j.material) ? ' ' + oneLine(j.material) : '') + (trim(j.dest) ? ' → ' + oneLine(j.dest) : '') + '\n' +
          oneLine(e ? (e.nickname || e.name) : '–') + ' · ' + oneLine(t ? t.plate : '–') + ' · ' + thDate(j.job_date) + (j.km_t > 0 ? ' · ' + (j.km_t / 10).toFixed(1) + ' กม.' : '');
        const kb = [], writes = [];
        let cid = null;
        if (g && g.unit === 'เที่ยว' && plainTrip(j)) {
          cid = randomHex(12);
          text += '\n💡 งานเดิม: ' + oneLine(g.label, 80) + ' · ' + baht(g.price_st) + ' บาท/เที่ยว (จับคู่ ' + g.n + ' ใบ)';
          kb.push([{ text: '✅ ยืนยัน ' + baht(g.price_st) + ' บาท', callback_data: 'c:' + cid }]);
          writes.push(wSet('rc_tg_confirm/' + cid, { job_id: id, label: g.label, price_st: g.price_st, unit: 'เที่ยว', rate_id: g.rate_id, snap: snapOf(job), at: iso(nowMs), expires_at: iso(nowMs + TG.CONFIRM_TTL), used_at: null, used_by: null, open: true }, { mustNotExist: true }));
        } else if (g && g.unit === 'เที่ยว') text += '\n💡 งานเดิม: ' + oneLine(g.label, 80) + ' · ' + baht(g.price_st) + ' บาท/เที่ยว — งานนี้มีค่าจุดแวะ/ค้างคืน/ค่ารอ ใส่ราคาในแอป';
        else if (g) text += '\n💡 งานเดิม: ' + oneLine(g.label, 80) + ' · ' + baht(g.price_st) + ' บาท/' + oneLine(g.unit, 10) + ' — ต้องกรอกจำนวนในแอป';
        else text += '\n❓ งานแบบใหม่ — ตั้งชื่องานและใส่ราคาในแอป';
        if (/^https:\/\/[^\s]{4,300}$/.test(env.RC_APP_URL || '')) kb.push([{ text: cid ? 'เปิดแอปใส่เอง' : 'เปิดแอปใส่ราคา', url: env.RC_APP_URL }]);
        writes.push(wSet(cp, { job_id: id, at: iso(nowMs), cid: cid }, { mustNotExist: true }));
        writes.push(pushEnq('job_' + id.replace(/-/g, ''), { kind: 'job', title: '🧾 งานรอใส่ราคา', body: oneLine(e ? (e.nickname || e.name) : '–', 40) + ' · ' + (JOB_TYPES.indexOf(j.job_type) >= 0 ? j.job_type : 'งาน') + (JOB_DESTS.indexOf(j.dest) >= 0 ? ' → ' + j.dest : ''), tag: 'job_' + id.slice(0, 8) }, iso(nowMs)));   // Codex PUSH r1 ข้อ 2: เฉพาะช่องที่เลือกจากรายการ (ไม่มีวัสดุที่พิมพ์เอง · ไม่มีเงิน)
        writes.push(wSet('rc_tg_outbox/card_' + id, { text: text, kb: kb.length ? JSON.stringify({ inline_keyboard: kb }) : null, at: iso(nowMs), created_at: iso(nowMs), status: 'pending', by: null, tries: 0, job_id: id }, { mustNotExist: true }));
        return { writes: writes, result: cid ? 'button' : 'card' };
      });
      if (r === 'button') { out.cards++; out.buttons++; } else if (r === 'card') out.cards++; else out.skipped++;
    } catch (e) { out.failed = (out.failed || 0) + 1; out.partial = true; }
  }
  await cursorSave(env, 'card', P.cursor());
  return out;
}

// ---------- webhook ----------
// ตรวจ secret แบบเวลาคงที่ · secret ต้องยาว ≥ 32 ตัว (ไม่ตั้ง = ปิด webhook)
export function secretOk(env, got) {
  const want = String(env.RC_TG_HOOK_SECRET || '');
  if (want.length < 32 || typeof got !== 'string' || got.length !== want.length) return false;
  let x = 0; for (let i = 0; i < want.length; i++) x |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return x === 0;
}
// full = true: คืน { status, desc } (desc = คำอธิบายข้อผิดพลาดของ Telegram ตัดสั้น ใช้แยกสาเหตุ · ไม่มีค่าลับ)
async function tgApi(env, method, body, full) {
  const tok = env.RC_TG_TOKEN || ''; if (!tok) return null;
  try {
    const r = await fetch('https://api.telegram.org/bot' + tok + '/' + method, { method: 'POST', signal: AbortSignal.timeout(10e3), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!full) return r.status;
    let d = ''; try { const j = await r.json(); d = String(j && j.description || '').slice(0, 120); } catch (e) {}
    return { status: r.status, desc: d };
  } catch (e) { return null; }
}
// กดปุ่มยืนยันราคา: ธุรกรรมเดียว = ตรวจคนกด + ปุ่ม + งาน → job-price → ปิดปุ่ม
// คืน { ok, stale, msg, name }
export async function confirmPrice(env, cid, tgUser, nowMs) {
  if (!CID_RE.test(cid) || !Number.isSafeInteger(tgUser) || tgUser <= 0) return { ok: false, msg: 'ข้อมูลปุ่มไม่ถูกต้อง' };
  nowMs = nowMs || Date.now();
  return withTx5(env, async function (tx) {
    const now = iso(nowMs);
    const fz = (await tGet(env, tx, ['rc_config/freeze']))['rc_config/freeze'];
    if (fz && fz.on === true) return { writes: [], result: { ok: false, msg: '⛔ ระบบปิดรับข้อมูลชั่วคราว' } };   // สวิตช์กลาง (ถอยกลับ)
    // 1) คนกด: Telegram user id ผูกกับเจ้าของ 1 คนพอดี · active · role owner ณ ตอนกด
    const emps = await tQuery(env, tx, 'rc_employees', { tg_user_id: tgUser }, 3);
    if (emps.length !== 1 || emps[0].status !== 'active' || emps[0].role !== 'owner') return { writes: [], result: { ok: false, msg: '⛔ คุณไม่มีสิทธิ์ใส่ค่าเที่ยว (เฉพาะเจ้าของเท่านั้น)' } };
    const owner = emps[0], ownerId = owner._id;
    const lk = (await tGet(env, tx, ['rc_tg_links/' + tgUser]))['rc_tg_links/' + tgUser];
    if (!lk || lk.emp_id !== ownerId) return { writes: [], result: { ok: false, msg: '⛔ คุณไม่มีสิทธิ์ใส่ค่าเที่ยว (เฉพาะเจ้าของเท่านั้น)' } };
    // 2) ปุ่ม
    const cp = 'rc_tg_confirm/' + cid, c = (await tGet(env, tx, [cp]))[cp];
    if (!c) return { writes: [], result: { ok: false, msg: 'ไม่พบรายการนี้' } };
    if (c.used_at) return { writes: [], result: { ok: false, stale: true, msg: 'ปุ่มนี้ใช้ไปแล้ว หรือมีข้อความใหม่กว่ามาแทน' } };
    const close = function (why) { return wPatch(cp, { used_at: now, used_by: tgUser, used_emp: ownerId, used_result: why }, { updateTime: c._updateTime }); };
    if (!ID_RE.test(String(c.job_id)) || !Number.isSafeInteger(c.price_st) || c.price_st <= 0 || c.unit !== 'เที่ยว') return { writes: [close('bad')], result: { ok: false, msg: 'ปุ่มนี้ใช้ไม่ได้ — เปิดแอปใส่ราคา' } };
    // 3) งาน: ต้องยังเป็นงานเดียวกับตอนส่งการ์ด
    const jp = 'rc_jobs/' + c.job_id;
    const op = 'rc_tg_outbox/card_' + c.job_id;
    const docs = await tGet(env, tx, CFG_PATHS.concat([jp, 'rc_config/rate_book', op]));
    const j = docs[jp];
    const ob = docs[op], card = ob && Number.isSafeInteger(ob.message_id) ? { card_text: String(ob.text || ''), card_mid: ob.message_id, closed_now: true } : { closed_now: true };
    // ปิดปุ่ม + คิวแก้การ์ด (ข้อความที่จะแก้เก็บในเอกสารปุ่ม · ส่งไม่สำเร็จ cron ลองใหม่) ในธุรกรรมเดียว
    const fin = function (why, res, more) {
      const ed = card.card_mid ? { edit_state: 'pending', edit_text: (card.card_text.slice(0, 3500) + '\n' + noteOf(res, nowMs)).slice(0, 4000), edit_mid: card.card_mid, edit_tries: 0 } : { edit_state: null };
      return { writes: (more || []).concat([wPatch(cp, Object.assign({ used_at: now, used_by: tgUser, used_emp: ownerId, used_result: why, open: false }, ed), { updateTime: c._updateTime })]), result: Object.assign(res, { closed_now: true, edit: !!card.card_mid, cid: cid }) };
    };
    if (ms(c.expires_at) <= nowMs) return fin('expired', { ok: false, stale: true, msg: 'ปุ่มนี้หมดอายุแล้ว — เปิดแอปใส่ราคา' });
    if (!j) return fin('gone', { ok: false, stale: true, msg: 'ไม่พบงานนี้แล้ว' });
    if (j.void) return fin('void', { ok: false, stale: true, msg: 'งานนี้ถูกยกเลิกแล้ว' });
    if (j.priced) return fin('priced', { ok: false, stale: true, msg: 'งานนี้ใส่ราคาไปแล้ว ' + baht(j.price_st | 0) + ' บาท' });
    if (snapOf(j) !== c.snap) return fin('changed', { ok: false, stale: true, msg: 'งานถูกแก้หลังส่งการ์ด — เปิดแอปใส่ราคา' });
    const rb = ((docs['rc_config/rate_book'] || {}).items || []).find(function (x) { return x && x.id === c.rate_id; });
    if (!rb || rb.price_st !== c.price_st || (rb.unit || 'เที่ยว') !== 'เที่ยว' || rb.label !== c.label || rb.job_type !== j.job_type) return fin('rate_changed', { ok: false, stale: true, msg: 'ราคาในสมุดเปลี่ยนหลังส่งการ์ด — เปิดแอปใส่ราคา' });
    // 4) คิดเงินผ่าน job-price ตัวเดิม (ตรวจเจ้าของ · งานปิดแล้ว · คิดทั้งวันใหม่ · ประวัติแก้ไข)
    const cmd = JOB_COMMANDS['job-price'];
    const t = docs['rc_config/trucks'], s = docs['rc_config/settings'];
    if (!t || !Array.isArray(t.items) || !s || !s.values) throw new Error('config missing');
    const actor = { emp: ownerId, sid: null, uid: 'rc_' + ownerId, role: 'owner', name: owner.name, via: 'telegram' };
    const ctx = { env: env, tx: tx, actor: actor, now: now, nowMs: nowMs, docs: docs, opHash: 'tgc' + cid, cfg: { trucks: t.items, settings: s.values } };
    const r = await cmd.run(ctx, { job_id: c.job_id, price_st: c.price_st, pay_mode: 'เที่ยว', days: 1, qty_milli: null, label: c.label });
    return fin('ok', { ok: true, name: owner.nickname || owner.name, total_st: r.result.total_st, msg: '✅ ยืนยัน ' + baht(c.price_st) + ' บาท เรียบร้อย' }, r.writes);
  });
}
// รับ update จาก Telegram (หลังตรวจ secret แล้ว) · ตอบ Telegram เองหลัง commit · ไม่โยน
export async function handleUpdate(env, u, nowMs) {
  const cq = u && typeof u === 'object' ? u.callback_query : null;
  if (!cq || typeof cq !== 'object') return { ignored: true };
  const data = typeof cq.data === 'string' ? cq.data : '', from = cq.from && Number(cq.from.id);
  if (!/^c:[0-9a-f]{24}$/.test(data)) { await tgApi(env, 'answerCallbackQuery', { callback_query_id: String(cq.id || ''), text: 'ปุ่มนี้ใช้กับระบบใหม่ไม่ได้ — เปิดแอป' }); return { ignored: true }; }
  let res;
  try { res = await confirmPrice(env, data.slice(2), from, nowMs); }
  catch (e) { res = { ok: false, msg: (e instanceof Reject ? 'ใส่ราคาไม่ได้: ' + oneLine(e.message, 120) : 'ระบบขัดข้อง ลองใหม่อีกครั้ง') }; }
  await tgApi(env, 'answerCallbackQuery', { callback_query_id: String(cq.id || ''), text: oneLine(res.msg, 190), show_alert: !res.ok && !res.stale });
  // แก้การ์ดเฉพาะคำขอที่ปิดปุ่มในธุรกรรมนี้ (คำขอที่แพ้ = ไม่แตะ) · ใช้ข้อความ/เลขข้อความ/แชทที่ระบบเก็บเอง ไม่ใช้ค่าจาก update
  if (res.closed_now && res.edit) await editCard(env, res.cid);
  return res;
}
// ---------- ปิดการ์ดเมื่อใส่ราคาในแอป / ยกเลิกงาน / ปุ่มหมดอายุ (แบบ tg_job_cards + tg_job_note เดิม) ----------
// ปุ่มที่ยังเปิด (open=true) ทุกใบ: งานมีราคาแล้ว = "✅ ใส่ราคาแล้ว X บาท โดย Y" · ยกเลิก/หาย = "🗑️ งานนี้ถูกยกเลิกแล้ว" · หมดอายุ = "⏱️ ปุ่มหมดอายุ"
// ปิดปุ่ม + คิวแก้การ์ดในธุรกรรมเดียว (ใช้ editCard ตัวเดียวกับตอนกดปุ่ม) · การ์ดที่ไม่มีปุ่มยืนยัน = ไม่แตะ (มีแค่ลิงก์เปิดแอป)
export async function cardCloseSweep(env, nowMs, dl, late) {
  nowMs = nowMs || Date.now();
  const out = { closed: 0 };
  // อ่านทีละหน้า 50 แบบหมุนเวียน (cursor_card_close) · ทุกรายการในหน้าได้พิจารณา
  const pg = await withTx5(env, async function (tx) {
    const cur = await cursorRead(env, tx, 'card_close'), next = {}, key = 'rc_tg_confirm.open';
    const after = typeof cur[key] === 'string' ? cur[key] : '';
    const L = await tQuery(env, tx, 'rc_tg_confirm', { open: true }, 50, { upTo: true, after: after || undefined });
    next[key] = L.more ? L[L.length - 1]._id : '';
    return { writes: [], result: { cur: cur, next: next, list: L.map(function (d) { return { id: d._id, k: key, job: d.job_id }; }) } };
  });
  const P = progress(pg.cur, pg.next, pg.list);
  for (const x of pg.list) {
    if (late && late(dl)) { out.partial = out.stopped = true; break; }
    P.start(x);
    if (!ID_RE.test(String(x.job)) || !CID_RE.test(x.id)) continue;
    const r = await withTx5(env, async function (tx) {
      const cp = 'rc_tg_confirm/' + x.id, jp = 'rc_jobs/' + x.job, op = 'rc_tg_outbox/card_' + x.job;
      const d = await tGet(env, tx, [cp, jp, op]), c = d[cp], j = d[jp], ob = d[op];
      if (!c || c.open !== true || c.used_at) return { writes: [], result: null };
      let note = null, why = null;
      if (!j || j.void) { note = '🗑️ งานนี้ถูกยกเลิกแล้ว'; why = 'void'; }
      else if (j.priced) {
        const e = j.priced_by ? (await tGet(env, tx, ['rc_employees/' + j.priced_by]))['rc_employees/' + j.priced_by] : null;
        note = '✅ ใส่ราคาแล้ว ' + baht(Number.isSafeInteger(j.price_st) ? j.price_st : 0) + ' บาท/' + oneLine(j.pay_mode || 'เที่ยว', 10) + (e ? ' โดย ' + oneLine(e.nickname || e.name, 40) : '');
        why = 'app_priced';
      } else if (ms(c.expires_at) <= nowMs) { note = '⏱️ ปุ่มหมดอายุ — เปิดแอปใส่ราคา'; why = 'expired'; }
      if (!note) return { writes: [], result: null };
      if (ob && !Number.isSafeInteger(ob.message_id) && ob.status !== 'dead') return { writes: [], result: 'wait' };   // การ์ดยังส่งไม่ถึง = รอรอบหน้า (ปิดพร้อมแก้การ์ดได้)
      const hm = new Date(nowMs + 7 * 3600e3).toISOString().slice(11, 16);
      const ed = ob && Number.isSafeInteger(ob.message_id) ? { edit_state: 'pending', edit_text: (String(ob.text || '').slice(0, 3500) + '\n' + note + ' · ' + hm).slice(0, 4000), edit_mid: ob.message_id, edit_tries: 0 } : { edit_state: null };
      return { writes: [wPatch(cp, Object.assign({ used_at: iso(nowMs), used_by: 0, used_result: why, open: false }, ed), { updateTime: c._updateTime })], result: ed.edit_state ? 'edit' : 'closed' };
    });
    if (r === 'wait') out.waiting = (out.waiting || 0) + 1;
    else if (r) { out.closed++; if (r === 'edit') await editCard(env, x.id); }
  }
  await cursorSave(env, 'card_close', P.cursor());
  return out;
}
function noteOf(res, nowMs) {
  const hhmm = new Date((nowMs || Date.now()) + 7 * 3600e3).toISOString().slice(11, 16);
  return res.ok ? '✅ ยืนยันแล้ว โดย ' + oneLine(res.name, 40) + ' · ' + hhmm : '↪️ ' + oneLine(res.msg, 120);
}
// แก้การ์ดตามคิวในเอกสารปุ่ม
// จองก่อนส่ง (lease 2 นาที + lease id · ครบ 5 ครั้งแล้ว = dead ไม่ส่ง) · บันทึกผลได้เฉพาะ lease ที่ยังตรง
// ผล: 200 = done · 400 ที่ Telegram บอกว่า "ไม่มีอะไรเปลี่ยน" = done · "ไม่พบข้อความ/แก้ไม่ได้" = gone · 400 อื่น/403 = bad (หยุด · เก็บรหัสไว้ตรวจ) · อื่น ๆ = pending ให้ cron ลองใหม่
const EDIT_MAX = 5, EDIT_LEASE = 2 * MIN;
// เวลาล้มถาวรล่าสุดของการแก้การ์ด (bad/dead) เก็บเอกสารเดียว → ตรวจ "ล้มใน 24 ชม." ด้วยการอ่าน 1 ครั้ง ไม่พลาดเพราะเพดานค้น
function failMark(t, cid) { return wSet('rc_config/card_edit_fail', { last_at: iso(t), last_cid: String(cid) }); }
export async function editCard(env, cid, nowMs) {
  if (!CID_RE.test(String(cid))) return null;
  const p = 'rc_tg_confirm/' + cid, lid = randomHex(8), t = function () { return (nowMs || Date.now()) + 0; };
  const c = await withTx5(env, async function (tx) {
    const d = (await tGet(env, tx, [p]))[p];
    if (!d || d.edit_state !== 'pending') return { writes: [], result: null };
    if (ms(d.edit_lease_until) > t()) return { writes: [], result: null };   // อีกตัวกำลังส่งอยู่
    if ((d.edit_tries | 0) >= EDIT_MAX) return { writes: [wPatch(p, { edit_state: 'dead', edit_at: iso(t()) }, { updateTime: d._updateTime }), failMark(t(), cid)], result: null };
    return { writes: [wPatch(p, { edit_tries: (d.edit_tries | 0) + 1, edit_at: iso(t()), edit_lease: lid, edit_lease_until: iso(t() + EDIT_LEASE) }, { updateTime: d._updateTime })], result: { text: String(d.edit_text || ''), mid: d.edit_mid } };
  });
  if (!c) return null;
  if (!Number.isSafeInteger(c.mid) || !env.RC_TG_CHAT) return finishEdit(env, p, lid, 'bad', 0, 'no_target');
  const r = await tgApi(env, 'editMessageText', { chat_id: env.RC_TG_CHAT, message_id: c.mid, text: c.text, disable_web_page_preview: true, reply_markup: { inline_keyboard: [] } }, true);
  const st = r && r.status, d = r && r.desc || '';
  let next = 'pending', code = 'http_' + (st || 0);
  if (st === 200) next = 'done';
  else if (st === 400 && /not modified/i.test(d)) { next = 'done'; code = 'not_modified'; }
  else if (st === 400 && /(message to edit not found|message can't be edited|MESSAGE_ID_INVALID)/i.test(d)) { next = 'gone'; code = 'not_found'; }
  else if (st === 400 || st === 403) next = 'bad';
  return finishEdit(env, p, lid, next, st || 0, code);
}
async function finishEdit(env, p, lid, next, st, code) {
  await withTx5(env, async function (tx) {
    const d = (await tGet(env, tx, [p]))[p];
    if (!d || d.edit_state !== 'pending' || d.edit_lease !== lid) return { writes: [], result: null };   // lease ถูกอีกตัวเอาไปแล้ว = ไม่ทับผล
    const w = [wPatch(p, { edit_state: next, edit_http: st, edit_code: code, edit_lease: null, edit_lease_until: null }, { updateTime: d._updateTime })];
    if (next === 'bad') w.push(failMark(Date.now(), p.split('/')[1]));
    return { writes: w, result: null };
  });
  return next;
}
// cron: ลองแก้การ์ดที่ค้าง · อ่านทีละหน้าแบบหมุนเวียน (cursor rc_config/cursor_card_edit) · รายการที่ปิดยังไม่ถึง 1 นาที = พิจารณาแล้วข้าม (กลับมาเมื่อวนรอบ)
export async function editSweep(env, nowMs, dl, late) {
  nowMs = nowMs || Date.now();
  const out = { done: 0, left: 0 };
  const pg = await withTx5(env, async function (tx) {
    const cur = await cursorRead(env, tx, 'card_edit'), next = {}, key = 'rc_tg_confirm.edit_pending';
    const after = typeof cur[key] === 'string' ? cur[key] : '';
    const L = await tQuery(env, tx, 'rc_tg_confirm', { edit_state: 'pending' }, 20, { upTo: true, after: after || undefined });
    next[key] = L.more ? L[L.length - 1]._id : '';
    return { writes: [], result: { cur: cur, next: next, list: L.map(function (d) { return { id: d._id, k: key, due: ms(d.used_at) < nowMs - MIN }; }) } };
  });
  const P = progress(pg.cur, pg.next, pg.list);
  for (const x of pg.list) {
    if (late && late(dl)) { out.partial = out.stopped = true; break; }
    P.start(x);
    if (!x.due) continue;
    const r = await editCard(env, x.id, nowMs);
    if (r === 'pending') { out.left++; out.partial = true; } else if (r === 'bad') { out.partial = true; } else if (r) out.done++;
  }
  await cursorSave(env, 'card_edit', P.cursor());
  // การ์ดที่แก้ไม่สำเร็จถาวร (bad/dead) ใน 24 ชม. = ยังเป็นปัญหาค้าง → นับไว้ + สุขภาพงาน partial ทุกรอบจนพ้น 24 ชม. (สรุป 17:00 แจ้ง)
  const fm = await withTx5(env, async function (tx) { return { writes: [], result: (await tGet(env, tx, ['rc_config/card_edit_fail']))['rc_config/card_edit_fail'] || null }; });
  if (fm && ms(fm.last_at) > nowMs - DAY) { out.stuck = true; out.partial = true; }
  return out;
}
