// rc-config.js — คำสั่งแก้ค่าตั้งแบบรายการ (ขั้น B4d · 26 พ.ย. 69): รถ · สินค้า · สมุดราคางาน · วันลา
// สิทธิ์ (แบบข้อ 11.3 · คำถาม 11.3): แอดมินแก้ได้ยกเว้นเรื่องเงิน → ธงรถบริษัท (มีผลกับค่าเที่ยว/เบี้ยเลี้ยง) · สมุดราคา · วันลา = เจ้าของเท่านั้น
//   แอดมินแก้อะไร = แจ้ง Telegram (rc_tg_outbox) ทุกครั้ง · ทุกการแก้ลง rc_edit_log · เขียนแบบตรวจ updateTime (สองคนแก้พร้อมกัน = ทำทีละอัน)
import { Reject, wSet, wPatch, wLog, stableJson, tQuery, tGet } from './rc-store.js';
import { isStaff, isOwner } from './rc-auth.js';
import { str, destVal, CFG_PATHS } from './rc-jobs.js';

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const JOB_TYPES = ['ทั่วไป', 'ส่งสินค้า', 'รับสินค้า', 'อื่นๆ'];
function staffOnly(a) { if (!isStaff(a)) throw new Reject('forbidden', 'เฉพาะเจ้าของ/แอดมิน'); }
function ownerOnly(a) { if (!isOwner(a)) throw new Reject('forbidden', 'เฉพาะเจ้าของ'); }
function opt(doc) { return doc ? { updateTime: doc._updateTime } : { mustNotExist: true }; }
function items(doc) { return doc && Array.isArray(doc.items) ? doc.items.map(function (x) { return typeof x === 'object' && x ? Object.assign({}, x) : x; }) : []; }
function tg(ctx, text) { return wSet('rc_tg_outbox/cfg_' + ctx.opHash.slice(0, 28), { text: text, at: ctx.now, status: 'pending', by: ctx.actor.emp }, { mustNotExist: true }); }
function adminNote(ctx, what) { return ctx.actor.role === 'admin' ? [tg(ctx, '⚙️ แอดมิน ' + (ctx.actor.name || '') + ' แก้' + what + ' ในแอปรุ่งชัย')] : []; }

export const CONFIG_COMMANDS = {};

// รถ: เพิ่ม/แก้ทะเบียน ขนาด เปิด-ปิดใช้ · ธงรถบริษัท = เจ้าของเท่านั้น · ไม่ลบจริง (งานเก่าอ้างถึง) → ปิดใช้แทน
// ราคาของวันที่คิดไปแล้วใช้รายชื่อรถบริษัทที่ตรึงในเอกสารวัน (rc_days.rates_st.co) — เปลี่ยนธงวันนี้ไม่ย้อนแก้วันเก่า
CONFIG_COMMANDS['truck-set'] = {
  allow: ['opId', 'id', 'plate', 'size', 'active', 'company'],
  paths: function () { return CFG_PATHS.concat(['rc_config/driver_trucks']); },
  run: async function (ctx, b) {
    staffOnly(ctx.actor);
    if ('company' in b && !isOwner(ctx.actor)) throw new Reject('forbidden', 'ธงรถบริษัทมีผลกับค่าเที่ยว แก้ได้เฉพาะเจ้าของ');
    const tdoc = ctx.docs['rc_config/trucks'], list = items(tdoc);
    const isNew = b.id === undefined;
    if (!isNew && (typeof b.id !== 'string' || !ID_RE.test(b.id))) throw new Reject('field', 'ไม่มีรถ');
    const i = isNew ? -1 : list.findIndex(function (t) { return t.id === b.id; });
    if (!isNew && i < 0) throw new Reject('not_found', 'ไม่พบรถคันนี้');
    const before = isNew ? null : Object.assign({}, list[i]);
    const t = isNew ? { id: crypto.randomUUID(), plate: '', size: '', active: true, company: false } : list[i];
    if ('plate' in b) { const p = str(b.plate, 20, 'ทะเบียน'); if (!p) throw new Reject('field', 'ต้องใส่ทะเบียน'); t.plate = p; }
    if (isNew && !t.plate) throw new Reject('field', 'ต้องใส่ทะเบียน');
    if ('size' in b) t.size = str(b.size, 30, 'ขนาด') || '';
    // เปิด/ปิดใช้ไม่มีผลกับเงิน: รายชื่อรถบริษัทที่ใช้คิดราคา = ธง company อย่างเดียว (rc-jobs dayRates) และวันที่คิดแล้วใช้ค่าที่ตรึงใน rc_days — ปิดใช้แค่กันเลือกรถในงานใหม่
    if ('active' in b) { if (typeof b.active !== 'boolean') throw new Reject('field', 'สถานะรถผิด'); t.active = b.active; }
    if ('company' in b) { if (typeof b.company !== 'boolean') throw new Reject('field', 'ธงรถบริษัทผิด'); t.company = b.company; }
    const norm = function (p) { return String(p).replace(/[\s-]/g, ''); };
    if (t.active && list.some(function (x) { return x.id !== t.id && x.active !== false && norm(x.plate) === norm(t.plate); })) throw new Reject('field', 'ทะเบียนซ้ำกับรถที่ใช้งานอยู่');
    if (isNew) { if (list.length >= 100) throw new Reject('limit', 'รถครบ 100 คันแล้ว'); list.push(t); }
    if (!isNew && stableJson(before) === stableJson(t)) throw new Reject('field', 'ไม่มีอะไรเปลี่ยน');
    const drv = list.map(function (x) { return { id: x.id, plate: x.plate, active: x.active !== false }; });   // ฉบับคนขับ (ไม่มีธงเงิน)
    return { writes: [
      wSet('rc_config/trucks', { items: list, updated_at: ctx.now }, opt(tdoc)),
      wSet('rc_config/driver_trucks', { items: drv, updated_at: ctx.now }),
      wLog(ctx.opHash.slice(0, 24) + '_t', 'trucks', isNew ? 'add' : 'edit', t.id, ctx.actor.emp, isNew ? null : { from: before, to: t }, isNew ? t : null, ctx.now)
    ].concat(adminNote(ctx, 'รถ ' + t.plate)), result: { id: t.id } };
  }
};

// สินค้า: รายการชื่อที่คนขับกดเลือก (ทั้งรายการ · เรียงตามที่ส่ง)
CONFIG_COMMANDS['materials-set'] = {
  allow: ['opId', 'items'],
  paths: function () { return ['rc_config/materials']; },
  noCfg: true,
  run: async function (ctx, b) {
    staffOnly(ctx.actor);
    if (!Array.isArray(b.items) || b.items.length > 50) throw new Reject('field', 'รายการสินค้าต้องไม่เกิน 50 ชื่อ');
    const out = [];
    b.items.forEach(function (x) { const s = str(x, 40, 'ชื่อสินค้า'); if (!s) throw new Reject('field', 'ชื่อสินค้าว่าง'); if (out.indexOf(s) >= 0) throw new Reject('field', 'ชื่อสินค้าซ้ำ: ' + s); out.push(s); });
    const doc = ctx.docs['rc_config/materials'], before = items(doc);
    if (stableJson(before) === stableJson(out)) throw new Reject('field', 'ไม่มีอะไรเปลี่ยน');
    return { writes: [wSet('rc_config/materials', { items: out, updated_at: ctx.now }, opt(doc)),
      wLog(ctx.opHash.slice(0, 24) + '_m', 'materials', 'edit', 'materials', ctx.actor.emp, { from: before, to: out }, null, ctx.now)].concat(adminNote(ctx, 'รายการสินค้า')), result: { n: out.length } };
  }
};

// สมุดราคางาน (เดิม job_rates): ราคาแนะนำต่อ ประเภท+ชื่องาน (ไม่ซ้ำ) — ใช้ช่วยเจ้าของตอนใส่ราคา ไม่คิดเงินอัตโนมัติ · เจ้าของเท่านั้น
CONFIG_COMMANDS['rate-set'] = {
  allow: ['opId', 'op', 'id', 'job_type', 'label', 'price_st', 'unit', 'material', 'dest', 'detail'],
  paths: function () { return ['rc_config/rate_book']; },
  noCfg: true,
  run: async function (ctx, b) {
    ownerOnly(ctx.actor);
    if (['add', 'edit', 'del'].indexOf(b.op) < 0) throw new Reject('field', 'op ต้องเป็น add/edit/del');
    const doc = ctx.docs['rc_config/rate_book'], list = items(doc);
    let i = -1, before = null, r;
    if (b.op !== 'add') { if (typeof b.id !== 'string' || !ID_RE.test(b.id)) throw new Reject('field', 'ไม่มีรายการ'); i = list.findIndex(function (x) { return x.id === b.id; }); if (i < 0) throw new Reject('not_found', 'ไม่พบรายการราคา'); before = Object.assign({}, list[i]); }
    if (b.op === 'del') { list.splice(i, 1); }
    else {
      r = b.op === 'add' ? { id: crypto.randomUUID() } : list[i];
      if (b.op === 'add' || 'job_type' in b) { if (JOB_TYPES.indexOf(b.job_type) < 0) throw new Reject('field', 'ประเภทงานไม่ถูกต้อง'); r.job_type = b.job_type; }
      if (b.op === 'add' || 'label' in b) { const l = str(b.label, 120, 'ชื่องาน'); if (!l) throw new Reject('field', 'ต้องใส่ชื่องาน'); r.label = l; }
      if (b.op === 'add' || 'price_st' in b) { if (!Number.isSafeInteger(b.price_st) || b.price_st < 0 || b.price_st > 100000000) throw new Reject('field', 'ราคาต้องเป็นจำนวนเต็มสตางค์ 0–1,000,000 บาท'); r.price_st = b.price_st; }
      if ('unit' in b) { if (['เที่ยว', 'วัน', 'คิว'].indexOf(b.unit) < 0) throw new Reject('field', 'หน่วยต้องเป็น เที่ยว/วัน/คิว'); r.unit = b.unit; } else if (b.op === 'add') r.unit = 'เที่ยว';
      ['material', 'detail'].forEach(function (k) { if (k in b) r[k] = str(b[k], k === 'detail' ? 200 : 120, k) || null; });
      if ('dest' in b) r.dest = destVal(b.dest);   // หมวดเดียวกับงาน (โรงงาน/ส่งลูกค้า/ว่าง) — 2 ธ.ค. 69
      r.updated_at = ctx.now; r.updated_by = ctx.actor.emp;
      if (list.some(function (x) { return x.id !== r.id && x.job_type === r.job_type && x.label === r.label; })) throw new Reject('field', 'มีราคาของ ' + r.job_type + ' "' + r.label + '" อยู่แล้ว');
      if (b.op === 'add') { if (list.length >= 500) throw new Reject('limit', 'สมุดราคาครบ 500 รายการ'); list.push(r); }
    }
    if (new TextEncoder().encode(stableJson(list)).length > 700000) throw new Reject('limit', 'สมุดราคาใหญ่เกินขนาดที่เก็บได้ ลบรายการเก่าที่ไม่ใช้ก่อน');   // เผื่อจากเพดาน 1 MiB
    return { writes: [wSet('rc_config/rate_book', { items: list, updated_at: ctx.now }, opt(doc)),
      wLog(ctx.opHash.slice(0, 24) + '_r', 'rate_book', b.op === 'del' ? 'del' : b.op === 'add' ? 'add' : 'edit', b.op === 'add' ? r.id : b.id, ctx.actor.emp, before ? { from: before, to: r || null } : null, b.op === 'add' ? r : null, ctx.now)],
      result: { id: b.op === 'add' ? r.id : b.id } };
  }
};

// ผูก Telegram user id กับเจ้าของ (ใช้กดปุ่มยืนยันราคาในแชท) — เจ้าของเท่านั้น · ผูกได้เฉพาะคนที่เป็นเจ้าของ · 1 id = 1 คน · null = ยกเลิกการผูก
CONFIG_COMMANDS['tg-link-set'] = {
  allow: ['opId', 'emp_id', 'tg_user_id'],
  paths: function (b) { return typeof b.emp_id === 'string' && ID_RE.test(b.emp_id) ? ['rc_employees/' + b.emp_id] : []; },
  noCfg: true,
  run: async function (ctx, b) {
    ownerOnly(ctx.actor);
    if (typeof b.emp_id !== 'string' || !ID_RE.test(b.emp_id)) throw new Reject('field', 'ไม่มีพนักงาน');
    const e = ctx.docs['rc_employees/' + b.emp_id]; if (!e) throw new Reject('not_found', 'ไม่พบพนักงาน');
    const id = b.tg_user_id;
    if (id !== null && (!Number.isSafeInteger(id) || id <= 0 || id > 1e15)) throw new Reject('field', 'Telegram user id ต้องเป็นตัวเลขบวก');
    if (id !== null && (e.role !== 'owner' || e.status !== 'active')) throw new Reject('field', 'ผูก Telegram ได้เฉพาะเจ้าของที่ใช้งานอยู่');
    if ((e.tg_user_id ?? null) === id) throw new Reject('field', 'ไม่มีอะไรเปลี่ยน');
    // เอกสารจอง rc_tg_links/<id> = เจ้าของ 1 คนต่อ id (ธุรกรรมเขียนแบบมีเงื่อนไข → ผูกพร้อมกันได้คนเดียว)
    const old = e.tg_user_id ?? null, lw = [];
    if (id !== null) {
      const lp = 'rc_tg_links/' + id, l = (await tGet(ctx.env, ctx.tx, [lp]))[lp];
      if (l && l.emp_id && l.emp_id !== b.emp_id) throw new Reject('field', 'Telegram id นี้ผูกกับคนอื่นอยู่แล้ว');
      const dup = await tQuery(ctx.env, ctx.tx, 'rc_employees', { tg_user_id: id }, 3); if (dup.some(function (x) { return x._id !== b.emp_id; })) throw new Reject('field', 'Telegram id นี้ผูกกับคนอื่นอยู่แล้ว');
      lw.push(wSet(lp, { emp_id: b.emp_id, at: ctx.now, by: ctx.actor.emp }, opt(l)));
    }
    if (old !== null) { const op2 = 'rc_tg_links/' + old, l0 = (await tGet(ctx.env, ctx.tx, [op2]))[op2]; if (l0 && l0.emp_id === b.emp_id) lw.push(wSet(op2, { emp_id: null, at: ctx.now, by: ctx.actor.emp }, opt(l0))); }
    return { writes: lw.concat([wPatch('rc_employees/' + b.emp_id, { tg_user_id: id, tg_linked_at: ctx.now, tg_linked_by: ctx.actor.emp }, opt(e)),
      wLog(ctx.opHash.slice(0, 24) + '_t', 'employees', 'edit', b.emp_id, ctx.actor.emp, { tg_user_id: { from: old, to: id } }, null, ctx.now)]), result: { emp_id: b.emp_id, linked: id !== null } };
  }
};

// วันลา (หักเบี้ยเลี้ยง) ต่อคนต่อเดือน — เจ้าของเท่านั้น · 0 = ลบ
CONFIG_COMMANDS['absence-set'] = {
  allow: ['opId', 'emp_id', 'ym', 'days'],
  paths: function (b) { return ['rc_config/absences'].concat(typeof b.emp_id === 'string' && ID_RE.test(b.emp_id) ? ['rc_employees/' + b.emp_id] : []); },
  noCfg: true,
  run: async function (ctx, b) {
    ownerOnly(ctx.actor);
    if (typeof b.emp_id !== 'string' || !ID_RE.test(b.emp_id) || !ctx.docs['rc_employees/' + b.emp_id]) throw new Reject('field', 'ไม่พบพนักงาน');
    if (typeof b.ym !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(b.ym)) throw new Reject('field', 'เดือนต้องเป็น YYYY-MM');
    const dim = new Date(Date.UTC(+b.ym.slice(0, 4), +b.ym.slice(5, 7), 0)).getUTCDate();   // จำนวนวันจริงของเดือน (รวมปีอธิกสุรทิน)
    if (!Number.isSafeInteger(b.days) || b.days < 0 || b.days > dim) throw new Reject('field', 'วันลา 0–' + dim + ' (เดือนนี้มี ' + dim + ' วัน)');
    const doc = ctx.docs['rc_config/absences'], list = items(doc);
    const i = list.findIndex(function (a) { return a.emp_id === b.emp_id && a.ym === b.ym; });
    const before = i >= 0 ? list[i].days : 0;
    if (before === b.days) throw new Reject('field', 'ไม่มีอะไรเปลี่ยน');
    if (b.days === 0) list.splice(i, 1); else if (i >= 0) list[i] = { emp_id: b.emp_id, ym: b.ym, days: b.days }; else list.push({ emp_id: b.emp_id, ym: b.ym, days: b.days });
    if (list.length > 2000) throw new Reject('limit', 'รายการวันลาเกินเพดาน');
    return { writes: [wSet('rc_config/absences', { items: list, updated_at: ctx.now }, opt(doc)),
      wLog(ctx.opHash.slice(0, 24) + '_a', 'absences', 'edit', b.emp_id + ':' + b.ym, ctx.actor.emp, { days: { from: before, to: b.days } }, null, ctx.now)], result: { emp_id: b.emp_id, ym: b.ym, days: b.days } };
  }
};
