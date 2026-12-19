// rc-fuel.js — คำสั่งน้ำมันของระบบรุ่งชัย (ขั้น B2c · 26 พ.ย. 69)
// กติกาเดิม (backup schema.sql): fuel_insert (staff หรือของตัวเอง) · fuel_update_own (ของตัวเอง เฉพาะวันนี้) · fuel_staff_all
//   fuel_guard_edit (คนขับแก้ได้แค่ทะเบียนรถกับหมายเหตุ) · fuel_check_odo (เพิ่มใบใหม่: เลขไมล์ห้ามน้อยกว่าครั้งก่อนของคันนี้)
//   prev_odo = เลขไมล์มากสุดของคันเดียวกันที่น้อยกว่าใบนี้ · dist = odo − prev_odo (ถ้ามากกว่า) · liters = round(amount/ราคาต่อลิตร, 2)
//   fuel_source_guess (ไม่ระบุแหล่ง → เดา) · ไม่มีนโยบายให้คนขับลบ → ยกเลิกได้เฉพาะ staff
// ระบบใหม่ (แบบข้อ 13.8): ทุกคำสั่งล็อกเอกสาร rc_fuel_chain/{รถ} (อ่าน+เขียนทุกครั้ง) แล้วไล่ prev_odo/dist ใหม่ทั้งคัน
//   ในธุรกรรมเดียว เขียนเฉพาะใบที่ค่าเปลี่ยนจริง · ใบที่ยกเลิกไม่นับในสาย · เลขไมล์กระโดดไปข้างหน้าผิดปกติ = เตือน (ไม่ตีกลับ)
import * as M from './rc-money.js';
import { Reject, tGet, tQuery, wSet, wLog, diff } from './rc-store.js';
import { isStaff, isOwner } from './rc-auth.js';
import * as N from './rc-notify.js';
import { bkkDate, addDays, validDate, str, coord, nonNegInt, photos, reqId, reason, CFG_PATHS, strip, staffPhotoDirs, bindPhotosDirs, photosKeep, photosWas, photosWasNeed } from './rc-jobs.js';

const TRUCK_LIMIT = 500;            // เพดานอ่าน: เอกสารน้ำมันต่อคัน (รวมที่ยกเลิก) ที่อ่านได้ในธุรกรรมเดียว — เกิน = ปฏิเสธ ไม่คิดจากข้อมูลไม่ครบ
const TRUCK_MAX = 400;              // เพดานเพิ่ม/ย้ายเข้า (รวมที่ยกเลิก) < เพดานอ่าน · งบเขียนแย่สุด = 400 ใบ + ประวัติ 3 + ล็อก 2 + op 1 < 450
                                    // ข้อมูลจริง ~26 ใบ/เดือน/คัน → ~15 เดือน · ก่อนถึง: "ปิดงวด" รายการเก่ากว่า 12 เดือน (แบบข้อ 13.8 · งาน B5/B6)
const JUMP_WARN = 3000;             // ระยะต่อครั้งเกินนี้ (กม.) = เตือนเลขไมล์กระโดด (บั๊กเดิม: ลงเลขไมล์ผิด ระยะ ~140,000)
const SOURCES = ['pump', 'tank'];

function cfgOf(docs) {
  const t = docs['rc_config/trucks'], s = docs['rc_config/settings'];
  if (!t || !Array.isArray(t.items) || !s || !s.values) throw new Error('config missing');
  return { trucks: t.items, settings: s.values };
}
function truckOk(cfg, id) {
  if (typeof id !== 'string') throw new Reject('field', 'ต้องเลือกรถ');
  const t = cfg.trucks.find(function (x) { return x.id === id; });
  if (!t || t.active !== true) throw new Reject('field', 'ไม่พบรถคันนี้หรือปิดใช้แล้ว');
  return id;
}
function moneyIn(v, lo, hi, name) { const n = nonNegInt(v, hi, name); if (n === undefined) return undefined; if (n < lo) throw new Reject('field', name + ' ต้องมากกว่า ' + lo); return n; }
function fuelOrReject(doc, id) { if (!doc) throw new Reject('not_found', 'ไม่พบรายการน้ำมัน'); const f = Object.assign({}, doc); f.id = id; Object.defineProperty(f, '_updateTime', { value: doc._updateTime, enumerable: false }); return f; }
function litersC(f) { return M.fuelLitersCenti((f.amount_st / 100).toFixed(2), (f.price_per_l_st / 100).toFixed(2)); }

// อ่านล็อก + ใบน้ำมันทุกใบของคัน (ในธุรกรรม)
async function loadTruck(ctx, truck) {
  await tGet(ctx.env, ctx.tx, ['rc_fuel_chain/' + truck]);
  ctx.forig = ctx.forig || {};
  return (await tQuery(ctx.env, ctx.tx, 'rc_fuel', { truck_id: truck }, TRUCK_LIMIT)).map(function (d) {
    const f = Object.assign({}, d); f.id = d._id;
    const o = Object.assign({}, d); o.id = d._id; Object.defineProperty(o, '_updateTime', { value: d._updateTime, enumerable: false });
    ctx.forig[f.id] = o; return f;
  });
}
// ไล่สายทั้งคัน → writes ของใบที่ค่าเปลี่ยน + ล็อก · rows = ทุกใบของคันหลังแก้ในหน่วยความจำ · touched = ใบที่คำสั่งแก้เอง (เขียนเสมอ)
function chainWrites(ctx, truck, rows, touched, logs) {
  const live = rows.filter(function (f) { return !M.isVoid(f) && f.truck_id === truck; });
  const ch = M.fuelChain(live.map(function (f) { return { id: f.id, truck_id: f.truck_id, odo: f.odo }; }));
  const writes = [], autoCh = {};
  rows.forEach(function (f) {
    if (f.truck_id !== truck) return;
    const c = ch[f.id] || { prev_odo: null, dist: null };   // ใบที่ยกเลิก: ไม่อยู่ในสาย
    const after = Object.assign({}, f, { prev_odo: c.prev_odo, dist: c.dist, liters_c: litersC(f), ym: f.fuel_date.slice(0, 7) });
    const prev = ctx.forig[f.id];
    const isTouched = touched.indexOf(f.id) >= 0;
    if (!prev) {   // ใบใหม่
      after.updated_at = ctx.now;
      writes.push(wSet('rc_fuel/' + f.id, strip(after), { mustNotExist: true }));
      logs.push({ tbl: 'fuel', action: 'add', row: f.id, changed: null, snap: strip(after) });
      return;
    }
    const d = diff(prev, after, ['id', 'updated_at']);
    if (!Object.keys(d).length) return;
    after.updated_at = ctx.now;
    writes.push(wSet('rc_fuel/' + f.id, strip(after), { updateTime: prev._updateTime }));
    if (isTouched) logs.push({ tbl: 'fuel', action: (logs.actionFor && logs.actionFor[f.id]) || 'edit', row: f.id, changed: d, snap: null });
    else autoCh[f.id] = { prev_odo: d.prev_odo || null, dist: d.dist || null, liters_c: d.liters_c || null, ym: d.ym || null };
  });
  // ใบอื่นที่ระบบไล่สายให้อัตโนมัติ = ประวัติ 1 รายการต่อคัน (ใบไหน เปลี่ยนจากอะไรเป็นอะไร) · คุมงบเขียนให้อยู่ในเพดาน
  if (Object.keys(autoCh).length) logs.push({ tbl: 'fuel_chain', action: 'edit', row: truck, changed: autoCh, snap: null });
  writes.push(wSet('rc_fuel_chain/' + truck, { at: ctx.now, n: live.length, total: rows.filter(function (f) { return f.truck_id === truck; }).length }));
  return { writes: writes, chain: ch };
}
function logWrites(ctx, logs) { return logs.map(function (l, i) { return wLog(ctx.opHash.slice(0, 24) + '_f' + i, l.tbl, l.action, l.row, ctx.actor.emp, l.changed, l.snap, ctx.now); }); }
function jumpWarn(chain, id) { const c = chain[id]; return c && c.dist !== null && c.dist > JUMP_WARN ? 'ระยะจากครั้งก่อน ' + c.dist + ' กม. สูงผิดปกติ ตรวจเลขไมล์อีกครั้ง' : null; }

import { bindPhotos, assertDistinct } from './rc-photos.js';
export const FUEL_COMMANDS = {};

FUEL_COMMANDS['fuel-add'] = {
  allow: ['opId', 'truck_id', 'fuel_date', 'amount_st', 'price_per_l_st', 'odo', 'source', 'note', 'lat', 'lng', 'photos_receipt', 'photos_odo'],
  paths: function () { return CFG_PATHS; },
  run: async function (ctx, b) {
    const a = ctx.actor, cfg = cfgOf(ctx.docs), today = bkkDate(ctx.nowMs);
    const truck = truckOk(cfg, b.truck_id);
    const date = b.fuel_date === undefined ? today : b.fuel_date;
    if (!validDate(date) || date > today) throw new Reject('field', 'วันที่เติมไม่ถูกต้อง');
    if (!isStaff(a) && date < addDays(today, -3)) throw new Reject('field', 'ลงย้อนหลังได้ไม่เกิน 3 วัน');
    if (isStaff(a) && date < addDays(today, -400)) throw new Reject('field', 'วันที่เก่าเกินไป');
    const amount = moneyIn(b.amount_st, 1, 10000000, 'จำนวนเงิน'), price = moneyIn(b.price_per_l_st, 1, 100000, 'ราคาต่อลิตร'), odo = nonNegInt(b.odo, 9999999, 'เลขไมล์');
    if (amount === undefined || price === undefined || odo === undefined) throw new Reject('field', 'ต้องใส่จำนวนเงิน ราคาต่อลิตร และเลขไมล์');
    if (b.source !== undefined && b.source !== null && SOURCES.indexOf(b.source) < 0) throw new Reject('field', 'แหล่งเติมไม่ถูกต้อง');
    const rows = await loadTruck(ctx, truck);
    if (rows.length >= TRUCK_MAX) throw new Reject('limit', 'รถคันนี้มีรายการน้ำมันครบเพดาน ' + TRUCK_MAX + ' ใบแล้ว ติดต่อเจ้าของ');
    const err = M.fuelOdoError(rows.map(function (f) { return { id: f.id, truck_id: f.truck_id, odo: f.odo, void: f.void || null }; }), { id: '-', truck_id: truck, odo: odo });
    if (err) throw new Reject('odo', err);
    const id = crypto.randomUUID();
    const row = {
      id: id, emp_id: a.emp, truck_id: truck, fuel_date: date, amount_st: amount, price_per_l_st: price, odo: odo,
      source: M.fuelSourceGuess({ source: b.source == null ? null : b.source, price_per_l: (price / 100).toFixed(2), note: b.note || '' }, cfg.settings),
      note: str(b.note, 500, 'หมายเหตุ') ?? '', lat: coord(b.lat, -90, 90, 'lat') ?? null, lng: coord(b.lng, -180, 180, 'lng') ?? null,
      photos_receipt: photos(b.photos_receipt, a.emp, 'ใบเสร็จ') || [], photos_odo: photos(b.photos_odo, a.emp, 'เลขไมล์') || [],
      void: null, created_at: ctx.now, created_by: a.emp
    };
    rows.push(row);
    const logs = [];
    const cw = chainWrites(ctx, truck, rows, [id], logs);
    const c = cw.chain[id];
    const pw = [];
    assertDistinct([row.photos_receipt, row.photos_odo]);
    await bindPhotos(ctx, a.emp, row.photos_receipt, [], 'fuel', id, 'photos_receipt', pw);
    await bindPhotos(ctx, a.emp, row.photos_odo, [], 'fuel', id, 'photos_odo', pw);
    // แจ้งเติมน้ำมัน (แบบ tg_new_fuel): รายการซ้ำ = คนเดียว รถเดียว เลขไมล์+ยอดเท่ากัน ภายใน 30 นาที · ลิตรต่ำผิดปกติ
    const dup = rows.filter(function (f) { return f.id !== id && !f.void && f.emp_id === a.emp && f.odo === odo && f.amount_st === amount && Date.parse(f.created_at) > ctx.nowMs - 30 * 60e3; }).sort(function (x, y) { return Date.parse(y.created_at) - Date.parse(x.created_at); })[0];
    const dupAt = dup ? new Date(Date.parse(dup.created_at) + 7 * 3600e3).toISOString().slice(11, 16) : null;
    const nf = N.newFuel(ctx, row, ctx.docs['rc_employees/' + a.emp], litersC(row), c.dist, dupAt, N.minLitersC(cfg.settings), jumpWarn(cw.chain, id));
    if (nf) pw.push(nf);   // รายการปกติ = ไม่ส่ง Telegram
    return { writes: cw.writes.concat(logWrites(ctx, logs), pw), result: { fuel_id: id, liters_c: litersC(row), prev_odo: c.prev_odo, dist: c.dist, warn: jumpWarn(cw.chain, id) } };
  }
};

const EDIT_DRIVER = ['truck_id', 'note', 'lat', 'lng', 'photos_receipt', 'photos_odo'];   // fuel_guard_edit: ห้ามเฉพาะเงิน/ราคา/เลขไมล์/แหล่ง/วันที่/คน
const EDIT_STAFF = ['truck_id', 'note', 'fuel_date', 'amount_st', 'price_per_l_st', 'odo', 'source', 'lat', 'lng', 'photos_receipt', 'photos_odo'];
FUEL_COMMANDS['fuel-edit'] = {
  allow: ['opId', 'fuel_id', 'photos_was'].concat(EDIT_STAFF),
  paths: function (b) { return CFG_PATHS.concat(['rc_fuel/' + reqId(b.fuel_id, 'รายการ')]); },
  run: async function (ctx, b) {
    const a = ctx.actor, cfg = cfgOf(ctx.docs), today = bkkDate(ctx.nowMs);
    const f0 = fuelOrReject(ctx.docs['rc_fuel/' + b.fuel_id], b.fuel_id);
    if (M.isVoid(f0)) throw new Reject('state', 'รายการนี้ถูกยกเลิกแล้ว');
    const fields = Object.keys(b).filter(function (k) { return k !== 'opId' && k !== 'fuel_id'; });
    if (!fields.length) throw new Reject('field', 'ไม่มีอะไรให้แก้');
    if (!isStaff(a)) {
      if (f0.emp_id !== a.emp) throw new Reject('forbidden', 'รายการนี้ไม่ใช่ของคุณ');
      if (f0.fuel_date !== today) throw new Reject('forbidden', 'แก้ได้เฉพาะรายการของวันนี้');
      const bad = fields.filter(function (k) { return EDIT_DRIVER.indexOf(k) < 0; });
      if (bad.length) throw new Reject('field', 'คนขับแก้ได้แค่ทะเบียนรถกับหมายเหตุ ส่วนจำนวนเงิน ราคาต่อลิตร เลขไมล์ และแหล่งเติม ต้องให้เจ้าของแก้');
    }
    if (b.photos_was !== undefined && !isStaff(a)) throw new Reject('field', 'แก้ช่องนี้ไม่ได้: photos_was');
    if (isStaff(a)) photosWasNeed(b, ['photos_receipt', 'photos_odo']);
    photosWas(b.photos_was, f0, ['photos_receipt', 'photos_odo']);
    const f = Object.assign({}, f0);
    if ('truck_id' in b) f.truck_id = truckOk(cfg, b.truck_id);
    if ('note' in b) f.note = str(b.note, 500, 'หมายเหตุ') ?? '';
    if ('fuel_date' in b) { if (!validDate(b.fuel_date) || b.fuel_date > today || b.fuel_date < addDays(today, -400)) throw new Reject('field', 'วันที่เติมไม่ถูกต้อง'); f.fuel_date = b.fuel_date; }
    if ('amount_st' in b) f.amount_st = moneyIn(b.amount_st, 1, 10000000, 'จำนวนเงิน');
    if ('price_per_l_st' in b) f.price_per_l_st = moneyIn(b.price_per_l_st, 1, 100000, 'ราคาต่อลิตร');
    if ('odo' in b) f.odo = nonNegInt(b.odo, 9999999, 'เลขไมล์');
    if ('source' in b) { if (SOURCES.indexOf(b.source) < 0) throw new Reject('field', 'แหล่งเติมไม่ถูกต้อง'); f.source = b.source; }
    if ('lat' in b) f.lat = coord(b.lat, -90, 90, 'lat'); if ('lng' in b) f.lng = coord(b.lng, -180, 180, 'lng');
    const pdirs = staffPhotoDirs(a, f0.emp_id);   // เจ้าของ/แอดมินเปลี่ยนรูปด้วยรูปที่ตัวเองถ่ายได้ (แบบแอปเดิม)
    if ('photos_receipt' in b) f.photos_receipt = photosKeep(b.photos_receipt, pdirs, f0.photos_receipt, 'ใบเสร็จ');
    if ('photos_odo' in b) f.photos_odo = photosKeep(b.photos_odo, pdirs, f0.photos_odo, 'เลขไมล์');
    // ไล่สายคันเดิม (+ คันใหม่ถ้าย้ายรถ) ในธุรกรรมเดียว
    const trucks = f.truck_id === f0.truck_id ? [f0.truck_id] : [f0.truck_id, f.truck_id];
    const all = {}; for (const t of trucks) all[t] = await loadTruck(ctx, t);
    if (trucks.length > 1 && all[f.truck_id].length >= TRUCK_MAX) throw new Reject('limit', 'รถปลายทางมีรายการน้ำมันครบเพดานแล้ว');
    const merged = [];
    trucks.forEach(function (t) { all[t].forEach(function (x) { if (x.id !== f.id) merged.push(x); }); });
    merged.push(f);
    let writes = [], chain = {}; const logs = [];
    trucks.forEach(function (t) { const cw = chainWrites(ctx, t, merged.filter(function (x) { return x.truck_id === t; }), [f.id], logs); writes = writes.concat(cw.writes); Object.assign(chain, cw.chain); });
    if (!writes.some(function (w) { return w.update && w.update.name.endsWith('/rc_fuel/' + f.id); })) throw new Reject('field', 'ไม่มีอะไรเปลี่ยน');
    const c = chain[f.id] || {};
    const pw = [];
    assertDistinct([f.photos_receipt, f.photos_odo], [f0.photos_receipt, f0.photos_odo]);
    if ('photos_receipt' in b) await bindPhotosDirs(ctx, pdirs, f.photos_receipt, f0.photos_receipt, 'fuel', f.id, 'photos_receipt', pw);
    if ('photos_odo' in b) await bindPhotosDirs(ctx, pdirs, f.photos_odo, f0.photos_odo, 'fuel', f.id, 'photos_odo', pw);
    // แจ้งแก้รายการเติมน้ำมัน (แบบ tg_fix_fuel) — เฉพาะช่องที่มีผลกับเงิน/การเทียบ
    const drv = f0.emp_id === a.emp ? ctx.docs['rc_employees/' + a.emp] : (await tGet(ctx.env, ctx.tx, ['rc_employees/' + f0.emp_id]))['rc_employees/' + f0.emp_id];
    const nw = N.editFuel(ctx, f0, f, drv, litersC(f), N.minLitersC(cfg.settings)); if (nw) pw.push(nw);
    return { writes: writes.concat(logWrites(ctx, logs), pw), result: { fuel_id: f.id, liters_c: litersC(f), prev_odo: c.prev_odo ?? null, dist: c.dist ?? null, warn: jumpWarn(chain, f.id) } };
  }
};

// ยกเลิก (แทนการลบ) — staff เท่านั้น (เดิมไม่มีนโยบายให้คนขับลบ) · คืน — เจ้าของเท่านั้น (เลขไมล์ต้องไม่ชนสาย → ไล่สายใหม่)
FUEL_COMMANDS['fuel-void'] = {
  allow: ['opId', 'fuel_id', 'reason'],
  paths: function (b) { return CFG_PATHS.concat(['rc_fuel/' + reqId(b.fuel_id, 'รายการ')]); },
  run: async function (ctx, b) {
    if (!isStaff(ctx.actor)) throw new Reject('forbidden', 'ยกเลิกรายการน้ำมันได้เฉพาะเจ้าของ/แอดมิน');
    const f0 = fuelOrReject(ctx.docs['rc_fuel/' + b.fuel_id], b.fuel_id), why = reason(b.reason);
    if (M.isVoid(f0)) throw new Reject('state', 'รายการนี้ถูกยกเลิกไปแล้ว');
    const rows = await loadTruck(ctx, f0.truck_id);
    const f = Object.assign({}, f0, { void: { at: ctx.now, by: ctx.actor.emp, reason: why } });
    const list = rows.map(function (x) { return x.id === f.id ? f : x; });
    const logs = []; logs.actionFor = {}; logs.actionFor[f.id] = 'del';
    const cw = chainWrites(ctx, f0.truck_id, list, [f.id], logs);
    return { writes: cw.writes.concat(logWrites(ctx, logs)), result: { fuel_id: f.id } };
  }
};
FUEL_COMMANDS['fuel-unvoid'] = {
  allow: ['opId', 'fuel_id'],
  paths: function (b) { return CFG_PATHS.concat(['rc_fuel/' + reqId(b.fuel_id, 'รายการ')]); },
  run: async function (ctx, b) {
    if (!isOwner(ctx.actor)) throw new Reject('forbidden', 'คืนรายการได้เฉพาะเจ้าของ');
    const f0 = fuelOrReject(ctx.docs['rc_fuel/' + b.fuel_id], b.fuel_id);
    if (!M.isVoid(f0)) throw new Reject('state', 'รายการนี้ไม่ได้ถูกยกเลิก');
    if (!cfgOf(ctx.docs).trucks.some(function (t) { return t.id === f0.truck_id; })) throw new Reject('field', 'ไม่พบรถของรายการนี้');   // รถปิดใช้แล้วคืนรายการเก่าได้
    const rows = await loadTruck(ctx, f0.truck_id);
    const f = Object.assign({}, f0, { void: null });
    const list = rows.map(function (x) { return x.id === f.id ? f : x; });
    const logs = []; logs.actionFor = {}; logs.actionFor[f.id] = 'restore';
    const cw = chainWrites(ctx, f0.truck_id, list, [f.id], logs);
    return { writes: cw.writes.concat(logWrites(ctx, logs)), result: { fuel_id: f.id, warn: jumpWarn(cw.chain, f.id) } };
  }
};
// เครื่องมือเจ้าของ: ไล่สายใหม่ทั้งคัน (ธุรกรรมเดียว เขียนเฉพาะใบที่ค่าเปลี่ยน · รันซ้ำได้ผลเดิม)
FUEL_COMMANDS['fuel-rechain'] = {
  allow: ['opId', 'truck_id'],
  paths: function () { return CFG_PATHS; },
  run: async function (ctx, b) {
    if (!isOwner(ctx.actor)) throw new Reject('forbidden', 'เฉพาะเจ้าของ');
    if (typeof b.truck_id !== 'string' || !cfgOf(ctx.docs).trucks.some(function (t) { return t.id === b.truck_id; })) throw new Reject('field', 'ไม่พบรถคันนี้');
    const rows = await loadTruck(ctx, b.truck_id);
    const logs = [];
    const cw = chainWrites(ctx, b.truck_id, rows, [], logs);
    const changed = cw.writes.length - 1;
    return { writes: cw.writes.concat(logWrites(ctx, logs)), result: { truck_id: b.truck_id, rows: rows.length, changed: changed } };
  }
};
