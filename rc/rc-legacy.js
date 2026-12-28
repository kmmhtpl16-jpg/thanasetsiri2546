(function(){
"use strict";
/* ===== ชั้นเชื่อมระบบใหม่ (9 ธ.ค. 69 · คุณหลิง: "ฉันต้องการหน้าจอแบบเดิม!") =====
   หน้าจอเจ้าของ/แอดมินทั้งหมดด้านล่างคือโค้ดแอปเดิม (ไม่แก้หน้าตา)
   ส่วนนี้แทน "ทางเข้าออกข้อมูล" ของแอปเดิม:
   - อ่าน: Firestore (สิทธิ์ตาม rules ระบบใหม่) → แปลงกลับเป็นแถวแบบฐานข้อมูลเดิม → rowJob/rowFuel… เดิม
   - เขียน: ไม่เขียนฐานข้อมูลตรง · เทียบแถวที่เปลี่ยน (SNAP เดิม) แล้วส่งเป็นคำสั่งตัวกลาง (RC.send) ตัวกลางตรวจสิทธิ์/คิดเงินเอง
   - รูป: RC.photoUrl / RC.addPhoto (ช่องอัปของระบบใหม่) */
var LG = { refUrl: {}, d: {}, ready: null, unsub: [], dirty: false, gen: 0 };
var LG_LOADED_KEYS = ['emp', 'cfg', 'jobs', 'fuel', 'stops', 'rot'];
function lgCmp(a, b) { a = String(a == null ? '' : a); b = String(b == null ? '' : b); return a < b ? -1 : a > b ? 1 : 0; }   // เรียงแบบฐานข้อมูลเดิม (order=… ทีละตัวอักษร)
// เงิน → สตางค์ · ค่าว่าง/ไม่ใช่ตัวเลข = หยุดบันทึก (ไม่แปลงเป็น 0 เงียบ ๆ) · empty0 = ช่องที่ว่างได้ (เช่น ค่ารอ ค่าจุดแวะ)
function lgSt(v, empty0) { if ((v === null || v === undefined || v === '') && empty0) return 0; var n = typeof v === 'number' ? v : (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v) ? Number(v) : NaN); if (!isFinite(n)) throw new Error('ตัวเลขเงินไม่ถูกต้อง (' + String(v).slice(0, 20) + ')'); return Math.round(n * 100); }
function lgDocs(s) { return s.docs.map(function (d) { var o = d.data(); o.id = d.id; return o; }); }
function lgCfg(k) { return (LG.d.cfg && LG.d.cfg[k]) || {}; }
var LG_CFG_DOCS = ['trucks', 'materials', 'places', 'settings', 'rate_book', 'calendar', 'month_confirm', 'absences'];
// ตัวรับข้อมูลสด (listener) · ทุกชุดมีรุ่น (gen) — ชุดเก่าที่ปิดไปแล้วเขียนข้อมูลไม่ได้อีก (กันข้อมูลค้างส่งมาทับ)
// serverOnly = ใช้หลังบันทึกไม่ผ่าน: พักข้อมูลไว้ก่อน รอ snapshot ที่ยืนยันจากเซิร์ฟเวอร์ครบทุกชุด แล้วค่อยสลับเข้าหน้าจอทีเดียว
function lgListen(onFirst, onFail, serverOnly) {
  var gen = ++LG.gen, db = RC.db(), seen = {}, done = false, T = { cfg: {} };
  var MO = serverOnly ? { includeMetadataChanges: true } : {};   // รอเซิร์ฟเวอร์: ต้องได้ callback ตอน cache → ยืนยันจากเซิร์ฟเวอร์ แม้ข้อมูลเหมือนเดิม
  if (!serverOnly) LG.d.cfg = {};
  var D = function () { return done || !serverOnly ? LG.d : T; };
  var fire = function (k) {
    seen[k] = 1;
    if (!LG_LOADED_KEYS.every(function (x) { return seen[x]; })) return;
    if (!done) { done = true; if (serverOnly) { LG_LOADED_KEYS.forEach(function (x) { LG.d[x] = T[x]; }); } if (onFirst) { var f = onFirst; onFirst = null; f(); } }
    else lgChanged();
  };
  var err = function (k) { return function (e) { if (gen !== LG.gen) return; toast('อ่านข้อมูลไม่ได้ (' + k + ') ' + ((e && e.code) || ''), 6000); if (!done && onFail) { onFirst = null; var f = onFail; onFail = null; f(e); } }; };
  // รับ snapshot: ชุดเก่า (gen ไม่ตรง) = ทิ้ง · โหมดรอเซิร์ฟเวอร์ = ไม่ใช้ cache จนกว่าทุกชุดยืนยันจากเซิร์ฟเวอร์ครบ · หลังพร้อมแล้วรับทุก snapshot ตามลำดับของ listener
  var take = function (s) { if (gen !== LG.gen) return false; return !(serverOnly && !done && s.metadata && s.metadata.fromCache); };
  var cfgN = 0, cfgSeen = {};   // นับเอกสารตั้งค่าที่ได้ครั้งแรก
  LG_CFG_DOCS.forEach(function (k) {
    LG.unsub.push(db.collection('rc_config').doc(k).onSnapshot(MO, function (s) {
      if (!take(s)) return;
      D().cfg[k] = s.exists ? s.data() : {};
      if (!cfgSeen[k]) { cfgSeen[k] = 1; if (++cfgN === LG_CFG_DOCS.length) fire('cfg'); } else if (seen.cfg) fire('cfg');
    }, err('ตั้งค่า ' + k)));
  });
  var col = function (name, k, th) {
    LG.unsub.push(db.collection(name).onSnapshot(MO, function (s) { if (!take(s)) return; D()[k] = lgDocs(s); fire(k); }, err(th)));
  };
  col('rc_employees', 'emp', 'พนักงาน'); col('rc_jobs', 'jobs', 'งาน'); col('rc_fuel', 'fuel', 'น้ำมัน'); col('rc_job_stops', 'stops', 'จุดแวะ');
  LG.unsub.push(db.collection('rc_photos').where('req_on', '==', true).onSnapshot(MO, function (s) { if (gen !== LG.gen) return; reqTake(lgDocs(s)); },
    function () { if (gen !== LG.gen) return; reqTake([]); toast('อ่านรายการขอรูปใหม่ไม่ได้ — กล่องรอคนขับส่งจะไม่ขึ้นจนกว่ารีเฟรชหน้า', 6000); }));
  LG.unsub.push(db.collection('rc_photos').where('ai_on', '==', true).onSnapshot(MO, function (s) { if (gen !== LG.gen) return; aiTake(lgDocs(s)); },
    function () { if (gen !== LG.gen) return; aiTake([]); toast('อ่านป้าย AI ไม่ได้ — ป้าย 🤖 จะไม่ขึ้นจนกว่ารีเฟรชหน้า', 6000); }));   // 15 ธ.ค. 69 ขั้น 3 AI อ่านรูป
  LG.unsub.push(db.collection('rc_photos').where('dup_on', '==', true).onSnapshot(MO, function (s) { if (gen !== LG.gen) return; dupTake(lgDocs(s)); },
    function () { if (gen !== LG.gen) return; dupTake([]); toast('อ่านคำเตือนรูปซ้ำไม่ได้ — ป้ายรูปซ้ำจะไม่ขึ้นจนกว่ารีเฟรชหน้า', 6000); }));
  LG.unsub.push(db.collection('rc_photos').where('deg', 'in', [90, 180, 270]).onSnapshot(MO, function (s) { if (!take(s)) return; D().rot = lgDocs(s); fire('rot'); },
    function (e) { if (gen !== LG.gen) return; if (serverOnly && !done) return err('มุมหมุนรูป')(e);   // โหมดรอเซิร์ฟเวอร์: ต้องได้ครบ ไม่งั้นล้ม
      if (!seen.rot) { D().rot = (LG.d.rot || []).slice(); fire('rot'); } toast('อ่านมุมหมุนรูปไม่ได้ — รูปอาจแสดงไม่หมุน (รีเฟรชหน้าเพื่อลองใหม่)', 6000); }));
}
/* ข้อมูลเปลี่ยนจากที่อื่น (คนขับปิดงาน/ตัวกลางคิดราคา) → โหลดเข้า DB ใหม่ · วาดใหม่เมื่อไม่ได้กรอกอะไรค้างอยู่ */
var LG_T = null;
function lgBusyUi() {
  var a = document.activeElement;
  if (a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) return true;
  var v = document.querySelector('.view:not(.hidden)');
  var dr = v && v.querySelector('[data-draft]');   /* พิมพ์/เลือกราคาค้างไว้ในการ์ดรอใส่ราคา (26 ธ.ค. 69) = ไม่วาดทับ จนพ้น 3 นาทีหลังแตะล่าสุด */
  if (dr && Date.now() - (+dr.getAttribute('data-draft') || 0) < 180000) return true;
  return !!(v && v.querySelector('.jobedit:not(.hidden)')) || !!document.querySelector('#lb.on, #ask.on') ||   /* กล่องดูรูป/กล่องถามเปิดอยู่ (เดิม #lbBox:not(.hidden) = จริงตลอด → ข้อมูลใหม่ไม่วาดจนกด F5 · แก้ 16 ธ.ค. 69) */
    LG_SYNCING || LG_CMDN > 0;
}
function lgChanged() {
  if (LG_T) clearTimeout(LG_T);
  LG_T = setTimeout(function () {
    LG_T = null;
    if (lgBusyUi()) { LG.dirty = true; return; }
    LG.dirty = false; bootstrap().then(function () { buildTabs(); render(); });
  }, 300);
}
setInterval(function () { if (LG.dirty && !LG_T && !lgBusyUi()) lgChanged(); }, 1500);
document.addEventListener('focusout', function () { if (LG.dirty) setTimeout(function () { if (LG.dirty && !lgBusyUi()) lgChanged(); }, 800); });
/* เวลาเริ่มงาน (10 ธ.ค. 69) — ระบบใหม่ไม่มีช่อง start_at (งานที่ย้ายมาเท่านั้นที่มี) ใช้เวลาที่เปิดงาน created_at แทน
   Why: rowJob สร้างต้นทางเฉพาะแถวที่มี start_at → งานใหม่ทุกใบขึ้น "ไม่มีพิกัดต้นทาง" ทั้งที่มีพิกัด แก้พิกัดแล้วแถบเหลืองก็ไม่หาย */
function lgStartAt(j) { return j.start_at || (j.start_lat != null || (!j.migrated && (j.job_type === 'ส่งสินค้า' || j.job_type === 'รับสินค้า' || j.job_type === 'อื่นๆ')) ? j.created_at : null) || null; }
/* แปลงเอกสารระบบใหม่ → แถวแบบตารางเดิม (ลำดับเดียวกับ Promise.all ของ bootstrap เดิม) */
function lgRows() {
  var d = LG.d, num2 = function (st) { return st == null ? null : st / 100; };
  var emps = (d.emp || []).map(function (e) { return { id: e.id, name: e.name, nickname: e.nickname || null, role: e.role, active: e.status === 'active', left_at: e.left_at || null, pay_via: e.pay_via || 'rc', start_date: e.start_date || null, phone: null, line_user_id: null }; })
    .sort(function (a, b) { return lgCmp(a.name, b.name); });
  var trucks = (lgCfg('trucks').items || []).map(function (t) { return { id: t.id, plate: t.plate, size: t.size || '', active: t.active !== false, company: !!t.company, driver_id: t.driver_id || null, trailer: t.trailer || '' }; })
    .sort(function (a, b) { return lgCmp(a.plate, b.plate); });
  var mats = (lgCfg('materials').items || []).map(function (m) { return { name: m }; });
  var rates = (lgCfg('rate_book').items || []).map(function (r) { return { id: r.id, job_type: r.job_type, label: r.label, price: num2(r.price_st) || 0, unit: r.unit || 'เที่ยว', material: r.material || null, dest: r.dest || null, detail: r.detail || null, updated_at: r.updated_at || null }; })
    .sort(function (a, b) { return lgCmp(a.label, b.label); });
  var live = function (x) { return !x.void; };
  var jobs = (d.jobs || []).filter(live).map(function (j) {
    return { id: j.id, no: j.no || null, emp_id: j.emp_id, job_date: j.job_date, job_type: j.job_type, truck_id: j.truck_id || null, material: j.material || null, dest: j.dest || null, label: j.label || '', note: j.note || '', bill_no: j.bill_no || null,
      start_lat: j.start_lat, start_lng: j.start_lng, end_lat: j.end_lat, end_lng: j.end_lng, photos_start: j.photos_start || [], photos_end: j.photos_end || [],
      status: j.status, km: (j.km_t || 0) / 10, road_km: j.road_km_t == null ? null : j.road_km_t / 10, road_src: j.road_src || null, road_at: j.road_at || null,
      nights: j.nights || 0, night_rate: num2(j.night_rate_st), qty: j.qty_milli == null ? null : j.qty_milli / 1000, stops_pay: num2(j.stops_pay_st) || 0, wait_pay: num2(j.wait_pay_st) || 0,
      price: num2(j.price_st) || 0, pay_mode: j.pay_mode || 'เที่ยว', days: j.days || 1, priced: j.priced === true, priced_at: j.priced_at || null, priced_by: j.priced_by || null, flat_trip: j.flat_trip === true,
      cost_owner: j.cost_owner || null, created_at: j.created_at, updated_at: j.updated_at, start_at: lgStartAt(j), end_at: j.end_at || null,
      src: j.src || null, src_ref: j.src_ref || null, auto_recv: j.auto_recv === true, return_of: j.return_of || null, incomplete: j.incomplete === true, incomplete_reason: j.incomplete_reason || null,
      wait_at: j.wait_at || null, wait_from: j.wait_from || null, wait_place: j.wait_place || null, wait_lat: j.wait_lat, wait_lng: j.wait_lng, wait_flag: j.wait_flag || null, hold_at: j.hold_at || null, hold_lat: j.hold_lat, hold_lng: j.hold_lng, hold_sleep: j.hold_sleep || null, hold_ok: j.hold_ok || null,
      total_pay: j.total_u == null ? null : j.total_u / 100000 };
  }).sort(function (a, b) { return lgCmp(b.created_at || '', a.created_at || ''); });
  var fuel = (d.fuel || []).filter(live).map(function (f) {
    return { id: f.id, fuel_date: f.fuel_date, emp_id: f.emp_id, truck_id: f.truck_id, amount: num2(f.amount_st) || 0, price_per_l: num2(f.price_per_l_st) || 0, liters: f.liters_c == null ? 0 : f.liters_c / 100,
      odo: f.odo, prev_odo: f.prev_odo || 0, note: f.note || '', source: f.source, lat: f.lat, lng: f.lng, created_at: f.created_at, photos_receipt: f.photos_receipt || [], photos_odo: f.photos_odo || [] };
  }).sort(function (a, b) { return lgCmp(b.created_at || '', a.created_at || ''); });
  var abs = (lgCfg('absences').items || []).map(function (x) { return { emp_id: x.emp_id, ym: x.ym, days: x.days }; });
  var vals = lgCfg('settings').values || {}, sets = Object.keys(vals).map(function (k) { return { key: k, value: vals[k] }; });
  var rot = (d.rot || []).map(function (p) { return { path: p.photo, deg: p.deg }; });
  var stops = (d.stops || []).filter(live).map(function (s) { return { id: s.id, job_id: s.job_id, seq: s.seq, lat: s.lat, lng: s.lng, material: s.material || null, note: s.note || null, pay: num2(s.pay_st) || 0, at: s.at || null, photos: s.photos || [] }; })
    .sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); });
  var places = (lgCfg('places').items || []).map(function (p) { return { id: p.id, name: p.name, lat: p.lat, lng: p.lng, radius_m: p.radius_m, open_t: p.open_t || null, close_t: p.close_t || null }; })
    .sort(function (a, b) { return lgCmp(a.name, b.name); });
  var cal = lgCfg('calendar'), marks = (cal.holidays || []).map(function (dd) { return { id: 'h_' + dd, d: dd, emp_id: null, kind: 'holiday' }; })
    .concat((cal.work || []).map(function (w) { return { id: 'w_' + w.emp_id + '_' + w.d, d: w.d, emp_id: w.emp_id, kind: 'work' }; }));
  var mconf = (lgCfg('month_confirm').items || []).map(function (m) { return { ym: m.ym, confirmed_at: m.confirmed_at, by_emp: m.by_emp }; });
  var pump = fuel.filter(function (f) { return f.source !== 'tank' && f.price_per_l > 0; }).sort(function (a, b) { return lgCmp(b.fuel_date + b.created_at, a.fuel_date + a.created_at); })[0];
  var flat = pump ? [{ price: pump.price_per_l, fuel_date: pump.fuel_date }] : [];
  return [emps, trucks, mats, rates, jobs, fuel, abs, sets, rot, stops, [], places, marks, mconf, flat, []];
}
/* ===== เขียน: SNAP เดิม → คำสั่งตัวกลาง ===== */
var LG_SYNCING = false;
var LG_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function lgOld(t, id) { var s = SNAP[rowKey(t, { id: id })]; return s ? JSON.parse(s) : null; }
function lgDiff(o, n) { var k = {}; Object.keys(n).forEach(function (f) { if (JSON.stringify(o ? o[f] : undefined) !== JSON.stringify(n[f])) k[f] = 1; }); return k; }
function lgHas(k, list) { return list.some(function (f) { return k[f]; }); }
var LG_DEL = {};   // 'job:<id>' ที่ผู้ใช้กดลบจริง
function lgDelMark(t, id) { LG_DEL[t + ':' + id] = 1; }
function lgLive(t, id) { var L = { job: LG.d.jobs, fuel: LG.d.fuel, stop: LG.d.stops }[t]; return !!(L && L.some(function (x) { return x.id === id && !x.void; })); }
function lgPlan() {
  var cmds = [], warn = [];
  var push = function (c, b, label) { cmds.push([c, b, label]); };
  var who = function (id) { var e = (DB.emp || []).filter(function (x) { return x.id === id; })[0]; return e ? (e.nick || e.nickname || e.name || '') : ''; };
  var tagJ = function (r, id) { if (!r) return ''; return ' [งาน ' + [r.job_date, who(r.emp_id), r.label || r.dest || r.material || ''].filter(Boolean).join(' ') + ' #' + String(id || r.id || '').slice(0, 6) + ']'; };
  var jobRow = function (id) { var r = (DB.job || []).filter(function (x) { return x.id === id; })[0]; return r ? TOROW.job(r) : lgOld('job', id); };
  var tagS = function (r, id) {   // จุดแวะ: ลำดับในงาน + สินค้า + ค่าจุด + เลขจุด (แยกหลายจุดในงานเดียวกันได้)
    if (!r) return ''; var all = (DB.stop || []).filter(function (x) { return (x.job || x.job_id) === r.job_id; }).sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); }), i = all.map(function (x) { return x.id; }).indexOf(id);
    var d = ['จุดแวะ' + (i >= 0 ? ' ที่ ' + (i + 1) : ''), r.material || '', r.pay != null ? 'ค่าจุด ' + r.pay + ' บาท' : '', '#' + String(id || '').slice(0, 6)].filter(Boolean).join(' ');
    return tagJ(jobRow(r.job_id), r.job_id).replace('[งาน ', '[' + d + ' · ของงาน ');
  };
  var tagF = function (r, id) { if (!r) return ''; return ' [น้ำมัน ' + [r.fuel_date, who(r.emp_id), r.amount != null ? r.amount + ' บาท' : ''].filter(Boolean).join(' ') + ' #' + String(id || r.id || '').slice(0, 6) + ']'; };
  // พนักงาน
  DB.emp.forEach(function (e) {
    var o = lgOld('emp', e.id), n = TOROW.emp(e); if (o && JSON.stringify(o) === JSON.stringify(n)) return;
    if (!o) { push('emp-add', { name: n.name, nickname: n.nickname, role: n.role, pay_via: n.pay_via }, 'เพิ่มพนักงาน ' + n.name); return; }
    var k = lgDiff(o, n), b = { emp_id: e.id };
    if (k.name) b.name = n.name; if (k.nickname) b.nickname = n.nickname; if (k.role) b.role = n.role; if (k.pay_via) b.pay_via = n.pay_via;
    if (k.active || k.left_at) b.status = n.active ? 'active' : 'left';
    if (Object.keys(b).length > 1) push('emp-set', b, 'แก้พนักงาน ' + n.name);
    if (k.phone || k.line_user_id) warn.push('เบอร์โทร/LINE ของพนักงาน (ระบบใหม่ไม่เก็บ)');
  });
  Object.keys(SNAP).forEach(function (key) { if (key.indexOf('emp:') === 0 && !DB.emp.some(function (e) { return e.id === key.slice(4); })) { if (!LG_DEL[key]) { warn.push('รายการหายจากหน้าจอโดยไม่ได้กดลบ'); return; } var o = lgOld('emp', key.slice(4)); if (o && o.active) push('emp-set', { emp_id: key.slice(4), status: 'left' }, 'ปิดใช้งานพนักงาน ' + (o.name || '')); } });
  // รถ
  DB.truck.forEach(function (t) {
    var o = lgOld('truck', t.id), n = TOROW.truck(t); if (o && JSON.stringify(o) === JSON.stringify(n)) return;
    if (o && !LG_UUID.test(String(t.id))) { warn.push('รายการที่เพิ่งเพิ่มยังไม่ได้เลขจากระบบ — กดรีเฟรชหน้าแล้วแก้อีกครั้ง'); return; }
    var k = lgDiff(o, n), b = o ? { id: t.id } : {};
    ['plate', 'size', 'active', 'company', 'trailer', 'driver_id'].forEach(function (f) { if (!o || k[f]) b[f] = n[f]; });   // driver_id = คนขับประจำ (18 ธ.ค. 69)
    if (Object.keys(b).length > (o ? 1 : 0)) push('truck-set', b, 'รถ ' + n.plate);
  });
  if (SNAP._mats !== JSON.stringify(DB.mats)) push('materials-set', { items: DB.mats.slice() }, 'รายการสินค้า');
  // สมุดราคา
  var rateIds = {};
  DB.rate.forEach(function (r) {
    rateIds[r.id] = 1;
    var o = lgOld('rate', r.id), n = TOROW.rate(r); if (o && JSON.stringify(o) === JSON.stringify(n)) return;
    if (o && !LG_UUID.test(String(r.id))) { warn.push('รายการที่เพิ่งเพิ่มยังไม่ได้เลขจากระบบ — กดรีเฟรชหน้าแล้วแก้อีกครั้ง'); return; }
    var b = { op: o ? 'edit' : 'add', job_type: n.job_type, label: n.label, price_st: lgSt(n.price), unit: n.unit, material: n.material, dest: n.dest, detail: n.detail };
    if (o) b.id = r.id;
    push('rate-set', b, 'สมุดราคา ' + n.label);
  });
  Object.keys(SNAP).forEach(function (key) { if (key.indexOf('rate:') === 0 && !rateIds[key.slice(5)] && !LG_UUID.test(key.slice(5))) { warn.push('รายการที่เพิ่งเพิ่มยังไม่ได้เลขจากระบบ — กดรีเฟรชหน้าแล้วแก้อีกครั้ง'); return; } if (key.indexOf('rate:') === 0 && !rateIds[key.slice(5)]) { if (!LG_DEL[key]) { warn.push('รายการหายจากหน้าจอโดยไม่ได้กดลบ'); return; } push('rate-set', { op: 'del', id: key.slice(5) }, 'ลบจากสมุดราคา'); } });
  Object.keys(SNAP).forEach(function (key) { if (key.indexOf('truck:') === 0 && !DB.truck.some(function (t) { return t.id === key.slice(6); })) warn.push('ลบรถ (ระบบใหม่ใช้ปิดใช้งานแทน)'); });
  // งาน
  var jobIds = {};
  DB.job.forEach(function (j) {
    jobIds[j.id] = 1;
    var o = lgOld('job', j.id), n = TOROW.job(j); if (o && JSON.stringify(o) === JSON.stringify(n)) return;
    if (!o) { warn.push('เพิ่มงานจากหน้าเจ้าของ (ให้คนขับเปิดงานในแอป)'); return; }
    var k = lgDiff(o, n), e = { job_id: j.id };
    var priceK = ['price', 'priced', 'pay_mode', 'days', 'qty', 'night_rate', 'wait_pay'], pricing = lgHas(k, priceK) && n.priced;
    if (k.job_date) e.job_date = n.job_date; if (k.truck_id) e.truck_id = n.truck_id; if (k.job_type) e.job_type = n.job_type;
    if (k.material) e.material = n.material; if (k.bill_no) e.bill_no = n.bill_no; if (k.dest) e.dest = n.dest || null; if (k.note) e.note = n.note;
    if (k.label && !pricing) e.label = n.label;
    if (k.nights && !pricing) e.nights = n.nights;
    if (k.km) e.km_t = Math.round((n.km || 0) * 10);
    ['start_lat', 'start_lng', 'end_lat', 'end_lng'].forEach(function (f) { if (k[f]) e[f] = n[f]; });
    if (k.cost_owner) e.cost_owner = n.cost_owner || null;   // 🏭 รุ่งชัย ⇄ ท่าทราย (เจ้าของ)
    if (k.photos_start) e.photos_start = n.photos_start; if (k.photos_end) e.photos_end = n.photos_end;
    if (k.photos_start || k.photos_end) { e.photos_was = {}; if (k.photos_start) e.photos_was.photos_start = o.photos_start || []; if (k.photos_end) e.photos_was.photos_end = o.photos_end || []; }   // รูปเดิมที่หน้าจอเห็น
    if (k.status || k.incomplete || k.src || k.return_of || k.wait_at || k.wait_flag) warn.push('สถานะงาน');
    if (Object.keys(e).length > 1) push('job-edit', e, 'แก้งาน' + tagJ(n, j.id));
    if (lgHas(k, priceK) || (pricing && k.label)) {
      if (!n.priced) { if (o.priced) push('job-unprice', { job_id: j.id }, 'ลบราคา' + tagJ(n, j.id)); }
      else {   // คืน/ค่ารอที่จอนี้ไม่ได้แก้ = ไม่ส่ง (26 ธ.ค. 69: เครื่องอื่นเพิ่งยืนยันค้างคืน จอที่เปิดค้างไว้ต้องไม่ทับเป็น 0)
        var pb = { job_id: j.id, price_st: lgSt(n.price), pay_mode: n.pay_mode, days: n.days || 1, qty_milli: n.qty == null ? null : Math.round(n.qty * 1000), label: n.label || '' };
        if (k.nights) pb.nights = n.nights || 0; if (k.night_rate) pb.night_rate_st = n.night_rate == null ? null : lgSt(n.night_rate); if (k.wait_pay) pb.wait_pay_st = lgSt(n.wait_pay, true);
        push('job-price', pb, 'ใส่ราคา ' + n.price + ' บาท' + tagJ(n, j.id));
      }
    }
  });
  Object.keys(SNAP).forEach(function (key) { if (key.indexOf('job:') !== 0 || jobIds[key.slice(4)] || !lgLive('job', key.slice(4))) return; if (!LG_DEL[key]) { warn.push('รายการหายจากหน้าจอโดยไม่ได้กดลบ'); return; } push('job-void', { job_id: key.slice(4), reason: LG_DEL_WHY || 'เจ้าของ/แอดมินลบงาน' }, 'ลบงาน' + tagJ(lgOld('job', key.slice(4)), key.slice(4))); });
  // จุดแวะ
  var stopIds = {};
  (DB.stop || []).forEach(function (s) {
    stopIds[s.id] = 1;
    var o = lgOld('stop', s.id), n = TOROW.stop(s); if (o && JSON.stringify(o) === JSON.stringify(n)) return;
    // จุดแวะใหม่ที่ยังไม่ได้ใส่ค่าแวะ (pay 0) = ไม่ส่ง pay_st → ระบบใส่ค่าแวะตามตั้งค่าให้ (เหมือนที่จอโชว์) · 18 ธ.ค. 69 เดิมส่ง 0 ไป ยอดคนขับขาดค่าแวะ
    if (!o) { var sa = { job_id: n.job_id, lat: n.lat, lng: n.lng, material: n.material, note: n.note, photos: n.photos }; if ((+n.pay || 0) > 0) sa.pay_st = lgSt(n.pay, true); push('stop-add', sa, 'เพิ่มจุดแวะ' + tagS(n, s.id)); return; }
    if (!LG_UUID.test(String(s.id))) { warn.push('จุดแวะที่เพิ่งเพิ่ม' + tagS(n, s.id) + ' ยังไม่ได้เลขจากระบบ — กดรีเฟรชหน้าแล้วแก้อีกครั้ง'); return; }
    var k = lgDiff(o, n), b = { stop_id: s.id };
    ['lat', 'lng', 'material', 'note', 'photos'].forEach(function (f) { if (k[f]) b[f] = n[f]; }); if (k.photos) b.photos_was = { photos: o.photos || [] }; if (k.pay) b.pay_st = lgSt(n.pay, true);
    if (Object.keys(b).length > 1) push('stop-edit', b, 'แก้จุดแวะ' + tagS(n, s.id));
  });
  Object.keys(SNAP).forEach(function (key) { if (key.indexOf('stop:') !== 0 || stopIds[key.slice(5)]) return; if (!LG_UUID.test(key.slice(5))) { warn.push('รายการที่เพิ่งเพิ่มยังไม่ได้เลขจากระบบ — กดรีเฟรชหน้าแล้วแก้อีกครั้ง'); return; } if (!lgLive('stop', key.slice(5))) return; if (!LG_DEL[key]) { warn.push('รายการหายจากหน้าจอโดยไม่ได้กดลบ'); return; } push('stop-void', { stop_id: key.slice(5), reason: 'เจ้าของ/แอดมินลบจุดแวะ' }, 'ลบจุดแวะ' + tagS(lgOld('stop', key.slice(5)), key.slice(5))); });
  // น้ำมัน
  var fuelIds = {};
  DB.fuel.forEach(function (f) {
    fuelIds[f.id] = 1;
    var o = lgOld('fuel', f.id), n = TOROW.fuel(f); if (o && JSON.stringify(o) === JSON.stringify(n)) return;
    if (!o) { warn.push('เพิ่มรายการน้ำมันจากหน้าเจ้าของ'); return; }
    var k = lgDiff(o, n), b = { fuel_id: f.id };
    if (k.fuel_date) b.fuel_date = n.fuel_date; if (k.truck_id) b.truck_id = n.truck_id; if (k.amount) b.amount_st = lgSt(n.amount); if (k.price_per_l) b.price_per_l_st = lgSt(n.price_per_l);
    if (k.odo) b.odo = n.odo; if (k.source) b.source = n.source; if (k.note) b.note = n.note; if (k.lat) b.lat = n.lat; if (k.lng) b.lng = n.lng;
    if (k.photos_receipt) b.photos_receipt = n.photos_receipt; if (k.photos_odo) b.photos_odo = n.photos_odo;
    if (k.photos_receipt || k.photos_odo) { b.photos_was = {}; if (k.photos_receipt) b.photos_was.photos_receipt = o.photos_receipt || []; if (k.photos_odo) b.photos_was.photos_odo = o.photos_odo || []; }
    if (k.emp_id) warn.push('เปลี่ยนคนเติมน้ำมัน');
    if (Object.keys(b).length > 1) push('fuel-edit', b, 'แก้รายการน้ำมัน' + tagF(n, f.id));
  });
  Object.keys(SNAP).forEach(function (key) { if (key.indexOf('fuel:') !== 0 || fuelIds[key.slice(5)] || !lgLive('fuel', key.slice(5))) return; if (!LG_DEL[key]) { warn.push('รายการหายจากหน้าจอโดยไม่ได้กดลบ'); return; } push('fuel-void', { fuel_id: key.slice(5), reason: 'เจ้าของ/แอดมินลบรายการน้ำมัน' }, 'ลบรายการน้ำมัน' + tagF(lgOld('fuel', key.slice(5)), key.slice(5))); });
  // วันขาด
  if (SNAP._absent !== JSON.stringify(DB.absent)) {
    var oa = JSON.parse(SNAP._absent || '{}');
    Object.keys(DB.absent).forEach(function (emp) { Object.keys(DB.absent[emp] || {}).forEach(function (ym) { if (!oa[emp] || oa[emp][ym] !== DB.absent[emp][ym]) push('absence-set', { emp_id: emp, ym: ym, days: DB.absent[emp][ym] }, 'วันขาด'); }); });
  }
  // หมุนรูป
  if (SNAP._rot !== JSON.stringify(DB.rot || {})) {
    var orot = JSON.parse(SNAP._rot || '{}'), nrot = DB.rot || {};
    Object.keys(Object.assign({}, orot, nrot)).forEach(function (p) { if ((orot[p] || 0) !== (nrot[p] || 0)) push('photo-rot', { photo: p, deg: nrot[p] || 0, at: Date.now() }, 'หมุนรูป'); });
  }
  // ค่าตั้ง
  if (SNAP._set !== JSON.stringify([DB.set, DB.lastTruck, DB.sizes])) {
    var os = JSON.parse(SNAP._set)[0] || {}, ns = DB.set, M = { allow: 'allowance_per_month', deduct: 'deduct_per_absent_day', night: 'night_rate_default', fuelPrice: 'fuel_price_default', general: 'general_day_rate', genTrip: 'general_trip_rate', stopRate: 'stop_rate', tankPrice: 'tank_price', imgq: 'image_quality', rv2: 'rate_v2' };
    Object.keys(M).forEach(function (f) { if (JSON.stringify(os[f]) !== JSON.stringify(ns[f])) push('settings-set', { key: M[f], value: ns[f] }, 'ตั้งค่า'); });
    var osz = JSON.parse(SNAP._set)[2]; if (JSON.stringify(osz) !== JSON.stringify(DB.sizes)) push('settings-set', { key: 'truck_sizes', value: DB.sizes }, 'ขนาดรถ');
  }
  // ป้ายซ้ำกันในชุด (เช่น ลบสองจุดที่ข้อมูลเหมือนกัน) = ต่อท้ายรหัสเต็มของรายการ ให้แยกได้แน่นอน
  var cnt = {}; cmds.forEach(function (c) { cnt[c[2]] = (cnt[c[2]] || 0) + 1; });
  cmds.forEach(function (c, i) { if (cnt[c[2]] > 1) { var b = c[1] || {}, id = [b.stop_id || b.job_id || b.fuel_id || b.id || b.emp_id || b.photo || '', b.key || '', b.ym || ''].filter(Boolean).join(' '); c[2] += ' (รหัสเต็ม ' + (id || JSON.stringify(b).slice(0, 80)) + ' · ลำดับที่ ' + (i + 1) + ' ในชุด)'; } });
  return { cmds: cmds, warn: warn };
}
var LG_DEL_WHY = null;
function lgLock(msg, btns) {
  var d = document.getElementById('lgLock');
  if (!d) { d = document.createElement('div'); d.id = 'lgLock'; d.setAttribute('role', 'alertdialog'); d.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(255,255,255,.72);display:flex;align-items:center;justify-content:center;padding:20px'; document.body.appendChild(d); }
  d.innerHTML = '<div style="background:#fff;border:1px solid #ccc;border-radius:12px;padding:16px 18px;max-width:420px;box-shadow:0 6px 24px rgba(0,0,0,.15);font-size:15px;line-height:1.5"><div class="lgmsg"></div><div class="lgbtn" style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap"></div></div>';
  d.querySelector('.lgmsg').textContent = msg;
  (btns || []).forEach(function (b) { var x = document.createElement('button'); x.className = 'btn'; x.textContent = b[0]; x.onclick = b[1]; d.querySelector('.lgbtn').appendChild(x); });
  d.style.display = 'flex'; LG_LOCKED = true;
  Array.prototype.forEach.call(document.body.children, function (c) { if (c !== d && !c.hasAttribute('data-lg-inert')) { c.setAttribute('data-lg-inert', c.inert ? '1' : '0'); c.inert = true; } });
  try { if (document.activeElement && !d.contains(document.activeElement)) document.activeElement.blur(); } catch (e) {}
  var b0 = d.querySelector('button'); if (b0) b0.focus();
}
function lgUnlock() {
  var d = document.getElementById('lgLock'); if (d) d.style.display = 'none'; LG_LOCKED = false;
  Array.prototype.forEach.call(document.querySelectorAll('[data-lg-inert]'), function (c) { c.inert = c.getAttribute('data-lg-inert') === '1'; c.removeAttribute('data-lg-inert'); });
}
var LG_LOCKED = false;
['keydown', 'keypress', 'input', 'change', 'click', 'submit', 'paste', 'drop'].forEach(function (ev) {
  document.addEventListener(ev, function (e) { if (!LG_LOCKED) return; var d = document.getElementById('lgLock'); if (d && d.contains(e.target)) return; e.stopImmediatePropagation(); e.preventDefault(); }, true);
});
function lgReloadBtn() { return ['รีเฟรชหน้า', function () { location.reload(); }]; }
/* ชุดบันทึกหลายรายการ = จดไว้ในเครื่อง (อยู่รอดแม้ปิดหน้า) จนกว่าจะสำเร็จครบ หรือผู้ใช้กดรับทราบ
   เปิดหน้าใหม่แล้วพบชุดค้าง = บังคับรับทราบว่ารายการไหนยืนยันว่าบันทึกแล้ว + ให้ตรวจราคาหลังดึงข้อมูลล่าสุด */
var LG_BK = 'lg_batch_v1';
function lgBatchGet() { try { return JSON.parse(localStorage.getItem(LG_BK) || 'null'); } catch (e) { return null; } }
function lgBatchSet(b) {   // คืน true = จดแล้ว (อ่านกลับตรงกัน)
  try { if (b) { var v = JSON.stringify(b); localStorage.setItem(LG_BK, v); return localStorage.getItem(LG_BK) === v; } localStorage.removeItem(LG_BK); return true; } catch (e) { return false; }
}
function lgBatchMsg() {
  var b = lgBatchGet(); if (!b || !b.labels) return null;
  var left = b.labels.filter(function (x, i) { return i >= (b.done || []).length; });
  return 'ครั้งก่อนหน้านี้ถูกปิด/ขัดจังหวะระหว่างบันทึกชุด: ' + b.labels.join(', ') + ' · ยืนยันแล้วว่าบันทึก: ' + ((b.done || []).join(', ') || 'ยังไม่มี') + (left.length ? ' · ยังไม่แน่ใจ (อาจบันทึกแล้วหรือถูกทิ้ง): ' + left.join(', ') : '');
}
function lgSync() {
  if (LG_SYNCING) { SYNC_AGAIN = true; return; }
  var p, planSnap, oldSnap = SNAP;
  try { p = lgPlan(); } catch (e) { LG_DEL = {}; toast('ยังไม่ได้บันทึก — ' + (e.message || e), 7000); lgRevert(); return; }
  if (p.warn.length) {   // มีส่วนที่ระบบใหม่ทำไม่ได้ = ไม่บันทึกทั้งชุด แล้วดึงข้อมูลจริงกลับ (ไม่ให้บันทึกครึ่ง ๆ)
    LG_DEL = {}; toast('ยังไม่ได้บันทึก — ทำในระบบใหม่ไม่ได้: ' + p.warn.filter(function (x, i, a) { return a.indexOf(x) === i; }).join(' · '), 8000); lgRevert(); return;
  }
  // ลำดับส่ง: แก้ไข/เพิ่มทั้งหมดก่อน → การลบ (งาน/จุดแวะ/น้ำมัน) ท้ายสุด · ล้มช่วงแก้ไข = ยังไม่ลบอะไร · การลบแต่ละรายการ = ผู้ใช้กดลบเองทีละรายการ
  // ลบงาน + เพิ่มจุดแวะ ในชุดเดียว (ย้ายงานเป็นจุดแวะ) = ไม่ส่ง เพราะทำทีเดียวในระบบใหม่ไม่ได้ (ปุ่มนี้ปิดที่หน้าจอแล้ว)
  if (p.cmds.some(function (c) { return c[0] === 'job-void'; }) && p.cmds.some(function (c) { return c[0] === 'stop-add'; })) { LG_DEL = {}; toast('ยังไม่ได้บันทึก — ย้ายงานมาเป็นจุดแวะ ยังทำในระบบใหม่ไม่ได้', 8000); lgRevert(); return; }
  var grp = function (c) { return (c[0] === 'job-void' || c[0] === 'stop-void' || c[0] === 'fuel-void') ? 1 : 0; };
  p.cmds = p.cmds.map(function (c, i) { return [grp(c), i, c]; }).sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; }).map(function (x) { return x[2]; });
  takeSnapshot(); planSnap = SNAP; SNAP = oldSnap;   // สภาพที่แผนนี้จะทำให้เป็น
  LG_DEL = {};   // เครื่องหมายลบของชุดนี้ใช้แล้ว · ลบระหว่างส่ง = เก็บไว้ให้ชุดถัดไป
  if (!p.cmds.length) { SNAP = planSnap; syncBadge('ok'); return; }
  var bat = p.cmds.length > 1 ? { at: Date.now(), labels: p.cmds.map(function (c) { return c[2]; }), done: [] } : null;
  if (bat && !lgBatchSet(bat)) { toast('ยังไม่ได้บันทึก — เครื่องนี้จดรายการชุดนี้ไว้ไม่ได้ (ที่เก็บข้อมูลเต็ม/โหมดส่วนตัว?) ลองบันทึกทีละรายการ หรือปิดโหมดส่วนตัว', 9000); lgRevert(); return; }
  var outs;
  try { outs = RC.sendMany(p.cmds.length, function (ids) { return p.cmds.map(function (c, k) { return { cmd: c[0], body: c[1], label: c[2], after: k ? k - 1 : undefined }; }); }); }
  catch (e) { lgBatchSet(null); toast('ยังไม่ได้บันทึก — ' + (e.message || e), 8000); lgRevert(); return; }
  outs.forEach(function (o) { Promise.resolve(o.done).catch(function () {}); });   // ตัวท้ายโซ่ที่ถูกทิ้ง = รับไว้ ไม่ให้เป็น error ลอย
  LG_SYNCING = true; syncBadge('busy'); lgLock('กำลังบันทึก…');
  var slow = setTimeout(function () { if (LG_SYNCING) lgLock('ยังส่งไม่ถึงระบบ (เน็ตช้า/หลุด?) — รายการเก็บในเครื่องนี้แล้ว จะส่งต่อเองเมื่อเน็ตกลับ · ปิดหน้าแล้วเปิดใหม่ได้ ระบบจะส่งรายการค้างก่อนให้แก้ต่อ'); }, 8000);
  var done = [], fail = null, k = 0;
  var finish = function () {
    clearTimeout(slow); LG_DEL_WHY = null; if (!fail) LG_SYNCING = false;
    if (fail) {
      LG_DEL = {}; SYNC_AGAIN = false;
      var msg = 'บันทึกไม่ผ่าน: ' + fail + (done.length ? ' · บันทึกแล้ว (มีผลแล้ว): ' + done.join(', ') + ' · ที่เหลือยกเลิก ต้องแก้ใหม่' : ' · ยังไม่มีอะไรถูกบันทึก');
      if (!done.length) lgBatchSet(null);   // ไม่มีอะไรมีผล = ไม่ต้องเตือนซ้ำ
      toast(msg, 9000); LG_SYNCING = true; lgRevert(done.length ? msg : null); return;
    }
    lgBatchSet(null); SNAP = planSnap;
    if (p.cmds.some(function (c) { return c[0] === 'stop-add' || c[0] === 'emp-add' || (c[0] === 'truck-set' && !(c[1] && c[1].id)) || (c[0] === 'rate-set' && c[1] && c[1].op === 'add'); })) {
      var again = SYNC_AGAIN; SYNC_AGAIN = false; LG_SYNCING = true; lgLock('บันทึกแล้ว — กำลังดึงเลขรายการใหม่จากระบบ…');
      lgRefetch().then(function () { return bootstrap(); }).then(function () {
        again = again || SYNC_AGAIN; SYNC_AGAIN = false; LG_DEL = {};   // ทุกอย่างที่แก้ระหว่างล็อกอ้างเลขชั่วคราว = ทิ้ง แจ้งให้แก้ใหม่
        LG_SYNCING = false; buildTabs(); render(); syncBadge('ok'); lgUnlock();
        if (LG.dirty) setTimeout(lgChanged, 0);   // ข้อมูลที่มาใหม่ระหว่างดึง = วาดซ้ำตามปกติ
        toast('บันทึกแล้ว' + (again ? ' — ส่วนที่แก้ระหว่างกำลังบันทึกยังไม่ได้บันทึก กรุณาแก้อีกครั้ง' : ''), again ? 8000 : 3000);
      }, function () { syncBadge('bad'); lgLock('บันทึกแล้ว แต่ดึงข้อมูลล่าสุดจากระบบไม่ได้ (เน็ต?) — กดรีเฟรชหน้าก่อนแก้ต่อ', [lgReloadBtn()]); });
      return;
    }
    syncBadge('ok'); lgUnlock();
    if (LG.dirty && !SYNC_AGAIN) lgChanged();   // ข้อมูลที่เปลี่ยนระหว่างล็อก
    if (SYNC_AGAIN) { SYNC_AGAIN = false; lgSync(); }   // แก้เพิ่มระหว่างส่ง = เทียบกับสภาพที่บันทึกแล้ว ส่งต่อ
  };
  var next = function () {
    if (k >= outs.length) return finish();
    var o = outs[k], c = p.cmds[k]; k++;
    var bad = function (why) { fail = c[2] + ': ' + why; try { RC.dropFailed(o.opId); } catch (e) {} finish(); };   // ทิ้งตัวที่ล้ม + ตัวหลังในโซ่
    return Promise.resolve(o.done).then(function (x) {
      if (x && x.ok === false) return bad(x.error || x.code || 'ไม่ผ่าน');
      done.push(c[2]); if (bat) { bat.done = done.slice(); lgBatchSet(bat); } return next();
    }, function (e) { bad((e && (e.error || e.message)) || 'ไม่ผ่าน'); });
  };
  next();
}
/* ไม่ผ่าน/ทำไม่ได้ = อ่านข้อมูลจากระบบ (ไม่ใช้ของในเครื่อง) แล้ววาดใหม่ */
function lgRefetch() {
  // ปิดตัวรับข้อมูลชุดเดิมทั้งหมด (ข้อมูลค้างของชุดเก่าทิ้งหมด) แล้วเปิดใหม่ รอข้อมูลยืนยันจากเซิร์ฟเวอร์ครบทุกชุด
  LG.unsub.forEach(function (u) { try { u(); } catch (e) {} }); LG.unsub = [];
  return new Promise(function (res, rej) {
    var stop = function () { LG.gen++; LG.unsub.forEach(function (u) { try { u(); } catch (e) {} }); LG.unsub = []; };
    var to = setTimeout(function () { stop(); rej(new Error('หมดเวลา')); }, 25000);
    lgListen(function () { clearTimeout(to); res(); }, function (e) { clearTimeout(to); stop(); rej(e); }, true);
  });
}
function lgRevert(ack) {
  LG_SYNCING = true; syncBadge('busy'); lgLock('กำลังดึงข้อมูลล่าสุดจากระบบ…');
  lgRefetch().then(function () { return bootstrap(); }).then(function () { buildTabs(); render(); syncBadge('bad');
    if (ack) lgLock(ack + ' — ดึงข้อมูลจากระบบมาแล้ว กรุณาเปิดรายการนี้ตรวจอีกครั้ง (โดยเฉพาะราคา) แล้วแก้ส่วนที่ยังไม่ได้บันทึก', [['รับทราบ', function () { lgBatchSet(null); LG_SYNCING = false; lgUnlock(); }]]); else { LG_SYNCING = false; lgUnlock(); } },
    function () { syncBadge('bad'); lgLock('ดึงข้อมูลล่าสุดจากระบบไม่ได้ (เน็ต?) — กดรีเฟรชหน้าก่อนแก้ต่อ', [lgReloadBtn()]); });   // คงล็อก (LG_SYNCING ค้าง) จนรีเฟรช
}
/* รายการค้างในคิวของเครื่อง (จากครั้งก่อน/ปิดหน้ากลางคัน) → ส่งให้หมดก่อนแก้ต่อ · ที่ไม่ผ่าน = แสดงชื่อ ให้กดทิ้งแล้วดึงข้อมูลจริง */
var LG_QW = false;
function lgQueueGuard(boot) {
  if (LG_SYNCING && !LG_QW) return;
  var q = RC.queueState();
  if (q.fail.length) {
    LG_QW = true; LG_SYNCING = true; syncBadge('bad');
    lgLock('มีรายการบันทึกไม่ผ่าน: ' + q.fail.map(function (x) { return x.label + (x.err && x.err.error ? ' (' + x.err.error + ')' : ''); }).join(' · ') + ' — รายการต่อเนื่องจะไม่ถูกส่ง',
      [['ทิ้งรายการที่ไม่ผ่าน แล้วดึงข้อมูลล่าสุด', function () { RC.queueState().fail.forEach(function (x) { try { RC.dropFailed(x.opId); } catch (e) {} }); lgLock('กำลังทิ้งรายการ…'); setTimeout(lgQueueGuard, 800); }], lgReloadBtn()]);
    return;
  }
  if (q.wait > 0 && (boot || LG_QW)) { LG_QW = true; LG_SYNCING = true; syncBadge('busy'); lgLock('กำลังส่งรายการที่ค้างจากครั้งก่อน ' + q.wait + ' รายการ… (รอเน็ต)'); setTimeout(lgQueueGuard, 1000); return; }
  if (LG_QW && !q.wait) { LG_QW = false; lgRevert(lgBatchMsg()); return; }
  if (boot && lgBatchGet()) lgRevert(lgBatchMsg());   // ชุดค้างจากครั้งก่อน (คิวว่างแล้ว) = บังคับรับทราบ
}
/* ===== 16 ธ.ค. 69 คุณหลิง: "เปิดหน้าแอปมา วันนี้มีวิ่งงาน แต่ขึ้น 0 ต้องกด F5" =====
   ต้นเหตุ: เปิดแอปใหม่ = โชว์ข้อมูลที่จำในเครื่อง (cache) ก่อน · ถ้าตัวรับข้อมูลสดไม่ได้ของใหม่มา หน้าจอค้างของเก่า
   แก้: เปิดแอป / กลับมาหลังพัก ≥5 นาที = ถามงานเมื่อวาน–วันนี้จากเซิร์ฟเวอร์ตรง ๆ เทียบกับในเครื่อง
        ไม่ตรง = ดึงใหม่ทั้งชุด (lgRefetch ตัวเดียวกับหลังบันทึก) · เช็กไม่ได้ = ป้ายเตือน + ปุ่มโหลดใหม่
   ไม่เขียนข้อมูลใด ๆ · ระหว่างบันทึก/กำลังกรอก = รอจนว่าง */
var LG_FR = { on: false, busy: false, hidAt: 0, tries: 0, seq: 0 };
function lgStable(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(lgStable).join(',') + ']';
  return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + lgStable(v[k]); }).join(',') + '}';
}
function lgFreshPill(state) {
  var d = document.getElementById('lgFresh');
  if (!state) { if (d) d.style.display = 'none'; return; }
  if (!d) {
    d = document.createElement('div'); d.id = 'lgFresh'; d.setAttribute('role', 'status');
    d.style.cssText = 'position:fixed;left:0;right:0;margin:0 auto;width:max-content;bottom:calc(14px + env(safe-area-inset-bottom));z-index:9998;max-width:92vw;background:#fff;border:1px solid #d9cfbf;border-radius:999px;padding:7px 14px;font-size:14px;line-height:1.4;box-shadow:0 4px 16px rgba(0,0,0,.12);display:flex;align-items:center;gap:10px';
    document.body.appendChild(d);
  }
  d.style.display = 'flex'; d.innerHTML = '';
  var t = document.createElement('span');
  t.textContent = state === 'busy' ? '⏳ กำลังเช็กข้อมูลล่าสุด…' : '⚠️ เช็กข้อมูลล่าสุดไม่ได้ (เน็ต?) — ตัวเลขอาจยังไม่ใช่ล่าสุด';
  d.appendChild(t);
  if (state === 'fail') {
    var b = document.createElement('button'); b.type = 'button'; b.className = 'btn sm'; b.textContent = 'โหลดใหม่';
    b.onclick = function () { location.reload(); }; d.appendChild(b);
  }
}
function lgFreshCheck() {
  if (!LG_FR.on || LG_FR.busy) return;
  if (LG_SYNCING || LG_CMDN > 0 || LG_LOCKED || lgBusyUi()) {   // กำลังบันทึก/กรอก = รอ (สูงสุด ~1 นาที)
    if (++LG_FR.tries <= 30) setTimeout(lgFreshCheck, 2000); else { LG_FR.tries = 0; lgFreshPill('fail'); }
    return;
  }
  LG_FR.tries = 0; LG_FR.busy = true; var my = ++LG_FR.seq; lgFreshPill('busy');
  var to = today(), from = shift(to, -1), gen = LG.gen, q;
  try { q = RC.db().collection('rc_jobs').where('job_date', '>=', from).where('job_date', '<=', to).get({ source: 'server' }); }
  catch (e) { q = Promise.reject(e); }   // เริ่มถามไม่ได้ = ป้ายเตือน (ไม่ค้าง busy)
  var tmo = new Promise(function (res, rej) { setTimeout(function () { rej(new Error('หมดเวลา')); }, 12000); });
  var end = function (pill) { if (my !== LG_FR.seq) return; LG_FR.busy = false; lgFreshPill(pill); };
  var later = function () { end(''); setTimeout(lgFreshCheck, 2000); };   // ระหว่างถาม เริ่มกรอก/บันทึก = ถามใหม่ตอนว่าง (ไม่ถือว่าตัวบันทึกดึงให้แล้ว)
  Promise.race([q, tmo]).then(function (s) {
    if (my !== LG_FR.seq) return;
    if (gen !== LG.gen) return end('');   // ระหว่างถาม มีการดึงใหม่ทั้งชุดไปแล้ว (เช่น หลังบันทึก) = ใช้ของนั้น
    var srv = {}, loc = {}, same;
    try {
    s.docs.forEach(function (d) { var o = {}, x = d.data(); Object.keys(x).forEach(function (k) { if (k !== 'id') o[k] = x[k]; }); srv[d.id] = lgStable(o); });
    (LG.d.jobs || []).forEach(function (j) { var jd = String(j.job_date || ''); if (jd >= from && jd <= to) { var o = {}; Object.keys(j).forEach(function (k) { if (k !== 'id') o[k] = j[k]; }); loc[j.id] = lgStable(o); } });
    var ks = Object.keys(srv);
    same = ks.length === Object.keys(loc).length && ks.every(function (k) { return loc[k] === srv[k]; });
    } catch (e) { return end('fail'); }
    if (same) return end('');
    if (LG_SYNCING || LG_CMDN > 0 || LG_LOCKED || lgBusyUi()) return later();
    LG_SYNCING = true; syncBadge('busy'); lgLock('มีข้อมูลใหม่ในระบบ — กำลังดึงข้อมูลล่าสุด…');
    return lgRefetch().then(function () { return bootstrap(); }).then(function () {
      var drew = false;
      try { buildTabs(); render(); syncBadge('ok'); drew = true; } catch (e) {}
      LG_SYNCING = false; lgUnlock(); end(drew ? '' : 'fail');   // วาดพัง = ปลดล็อก + ป้ายเตือนปุ่มโหลดใหม่
      if (LG.dirty) setTimeout(lgChanged, 0);
    }, function () {   // ตัวรับข้อมูลถูกปิดไปแล้ว = ต้องรีเฟรช (แบบเดียวกับหลังบันทึก)
      end(''); syncBadge('bad'); lgLock('ดึงข้อมูลล่าสุดจากระบบไม่ได้ (เน็ต?) — กดรีเฟรชหน้า', [lgReloadBtn()]);
    });
  }, function () { end('fail'); });
}
function lgFreshOn() {
  if (LG_FR.on) return; LG_FR.on = true;
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { LG_FR.hidAt = Date.now(); return; }
    if (LG_FR.hidAt && Date.now() - LG_FR.hidAt >= 5 * 60 * 1000) { LG_FR.hidAt = 0; lgFreshCheck(); }
  });
  window.addEventListener('pageshow', function (e) { if (e.persisted) lgFreshCheck(); });   // กลับจากหน้าอื่นด้วยปุ่มย้อน (หน้าที่เก็บไว้)
  setTimeout(lgFreshCheck, 800);   // เปิดแอป: ให้คิวค้าง (lgQueueGuard) เริ่มก่อน
}
/* รูปที่เพิ่งถ่าย (data:) → ช่องรูปของระบบใหม่ (คิวอัปเอง) → ใช้ "@photo:id" ในคำสั่ง */
/* ลิงก์รูป: รูปที่เพิ่งถ่ายในเครื่อง (@photo:…) ใช้รูปในเครื่อง · รูปบนคลาวด์ขอผ่าน rc-core */
function lgSignOne(path) { if (!path) return Promise.resolve(null); if (LG.refUrl[path]) return Promise.resolve(LG.refUrl[path]); return RC.photoUrl(path).then(function (u) { return u || null; }, function () { return null; }); }
function lgRowOf(tbl, id) { return ((tbl === 'jobs' ? LG.d.jobs : LG.d.fuel) || []).filter(function (x) { return x.id === id; })[0] || null; }
var LG_PF = { jobs: ['photos_start', 'photos_end'], fuel: ['photos_receipt', 'photos_odo'] };
/* เปลี่ยนรูป (รูปใหม่ขึ้นเป็นรูปแรก ตามแอปเดิม v41) / เอารูปออก → job-edit / fuel-edit ทั้งช่อง */
function lgPhotoSet(body, hide) {
  var tbl = body.p_tbl, f = body.p_field, row = lgRowOf(tbl, body.p_id);
  if (!LG_PF[tbl] || LG_PF[tbl].indexOf(f) < 0) return Promise.resolve({ ok: false, msg: 'ระบุช่องรูปไม่ถูกต้อง' });
  if (!row || row.void) return Promise.resolve({ ok: false, msg: tbl === 'jobs' ? 'ไม่พบงานนี้ (อาจถูกลบไปแล้ว)' : 'ไม่พบรายการเติมน้ำมันนี้' });
  var arr = (row[f] || []).slice(), out;
  if (hide) { if (arr.indexOf(body.p_path) < 0) return Promise.resolve({ ok: false, msg: 'รูปนี้ไม่อยู่ในรายการแล้ว ดึงข้อมูลล่าสุดก่อน' }); out = arr.filter(function (x) { return x !== body.p_path; }); }
  else if (body.p_old) { if (arr.indexOf(body.p_old) < 0) return Promise.resolve({ ok: false, msg: 'รูปเดิมถูกเปลี่ยนไปแล้ว ดึงข้อมูลล่าสุดก่อนแล้วลองใหม่' }); out = [body.p_new].concat(arr.filter(function (x) { return x !== body.p_old; })); }
  else { if (arr.length >= 3) return Promise.resolve({ ok: false, msg: 'ช่องนี้มีรูปครบ 3 รูปแล้ว ให้เลือกเปลี่ยนแทนรูปเดิม' }); out = [body.p_new].concat(arr); }
  var c = {}; c[tbl === 'jobs' ? 'job_id' : 'fuel_id'] = body.p_id; c[f] = out; c.photos_was = {}; c.photos_was[f] = (row[f] || []).slice();
  return lgCmd(tbl === 'jobs' ? 'job-edit' : 'fuel-edit', c, hide ? 'ลบรูป' : 'เปลี่ยนรูป').then(function () { return { ok: true, photos: out, msg: hide ? 'ลบรูปออกจากงานแล้ว' : 'เปลี่ยนรูปแล้ว' }; },
    function (e) { return { ok: false, msg: (hide ? 'ลบรูปไม่สำเร็จ — ' : 'เปลี่ยนรูปไม่สำเร็จ — ') + e.message }; });
}
/* จุดแวะ: เพิ่มรูปบิล (ต่อท้ายรูปเดิม) → stop-edit ทันที พร้อมรูปเดิมที่เห็น (photos_was) · สำเร็จ = อัปเดตแถวในหน้าจอ + สภาพที่บันทึกแล้ว (SNAP) ของจุดนี้ */
function lgStopPhotoAdd(t, files) {
  var row = (LG.d.stops || []).filter(function (x) { return x.id === t.id; })[0];
  if (!row || row.void) return Promise.resolve({ ok: false, msg: 'ไม่พบจุดแวะนี้ในระบบ (อาจถูกลบ หรือยังไม่ได้บันทึก) — บันทึก/รีเฟรชก่อนแล้วลองใหม่' });
  var was = (row.photos || []).slice();
  if (JSON.stringify(was) !== JSON.stringify(t._p || [])) return Promise.resolve({ ok: false, msg: 'รูปจุดแวะนี้เพิ่งเปลี่ยน — ปิดหน้าแก้ไขแล้วเปิดใหม่ก่อน' });
  if (was.length + files.length > 12) return Promise.resolve({ ok: false, msg: 'จุดแวะหนึ่งมีรูปได้ไม่เกิน 12 รูป (ตอนนี้มี ' + was.length + ' รูป)' });
  // ถือล็อกเองตลอดทั้งขั้น (นับเป็นคำสั่งค้าง 1 รายการ) — ปล่อยเมื่อปรับหน้าจอเสร็จทุกทาง
  LG_CMDN++; lgLock('กำลังเก็บรูป…');
  var held = true, release = function () { if (held) { held = false; lgCmdEnd(); } };
  var ids = [], urls = [];
  var drop = function () { ids.forEach(function (id) { try { RC.dropPhoto(id); } catch (e) {} }); };
  return files.reduce(function (p, f) { return p.then(function (refs) { return RC.addPhoto(f).then(function (x) { ids.push(x.id); LG.refUrl[x.ref] = x.url; urls.push(x.url); return refs.concat([x.ref]); }); }); }, Promise.resolve([]))
    .then(function (refs) {
      var out = was.concat(refs);
      return Promise.resolve().then(function () { return lgCmd('stop-edit', { stop_id: t.id, photos: out, photos_was: { photos: was } }, 'เพิ่มรูปจุดแวะ'); }).then(function () {
        // ไม่เดาว่าแถวไหนเป็นผลของคำสั่งนี้: ดึงข้อมูลยืนยันจากเซิร์ฟเวอร์ใหม่ทั้งชุด แล้วใช้รายชื่อรูปของจุดนี้ "ตามที่ระบบมีจริง" (ใหม่สุด)
        // บันทึกแล้ว — ปรับหน้าจอไม่สำเร็จทางไหนก็ตาม = คงล็อก ให้รีเฟรช (ไม่ปล่อยให้แก้ต่อจากข้อมูลที่ยืนยันไม่ได้)
        var stuck = function (why) {
          held = false; LG_CMDN = Math.max(0, LG_CMDN - 1); LG_SYNCING = true; try { syncBadge('bad'); } catch (e) {}
          lgLock('เพิ่มรูปแล้ว แต่' + why + ' — กดรีเฟรชหน้าก่อนแก้ต่อ', [lgReloadBtn()]);
          return { ok: true, msg: 'เพิ่มรูปแล้ว — รีเฟรชหน้าก่อนแก้ต่อ' };
        };
        return Promise.resolve().then(function () { return lgRefetch(); }).then(function () {
          var r2 = (LG.d.stops || []).filter(function (x) { return x.id === t.id; })[0];
          if (!r2 || r2.void) return stuck('จุดแวะนี้ถูกลบ/เปลี่ยนจากที่อื่นระหว่างบันทึก');
          var real = (r2.photos || []).slice();
          // ลิงก์รูปทีละตำแหน่งตาม path จริง (ไม่ใช้รูปในเครื่องแทน) · ตัวไหนขอลิงก์ไม่ได้ = ไม่แสดง (นับจากรายการจริง)
          return Promise.resolve(real.map(function (p) { return signFill([p])[0] || null; })).then(function (us) {
            t._p = real; t.shots = us.filter(Boolean);
            var k = rowKey('stop', t); if (SNAP[k]) { var o = JSON.parse(SNAP[k]); o.photos = real.slice(); SNAP[k] = JSON.stringify(o); }
            release();
            return { ok: true, msg: 'เพิ่มรูปบิลจุดแวะแล้ว ' + refs.length + ' รูป' + (us.some(function (u) { return !u; }) ? ' (บางรูปยังเปิดดูไม่ได้ ลองใหม่ภายหลัง)' : '') };
          });
        }).catch(function () { return stuck('ดึงข้อมูลล่าสุดจากระบบไม่ได้ (เน็ต?)'); });
      }, function (e) {
        // ทิ้งรูปเฉพาะเมื่อแน่ใจว่าคำสั่งไม่ถูกบันทึก (ตัวกลางปฏิเสธ/ยกเลิกจากคิว) · ออกจากระบบกลางคัน = ไม่ทิ้ง
        if (!e || e.code !== 'signedout') drop();
        release(); return { ok: false, msg: 'เพิ่มรูปไม่สำเร็จ — ' + ((e && e.message) || e || 'เกิดข้อผิดพลาด') };
      });
    }, function (e) { drop(); release(); return { ok: false, msg: 'เก็บรูปไม่สำเร็จ — ' + ((e && e.message) || e) }; });
}
/* ประวัติรูปที่ถูกเปลี่ยน/เอาออก = จากประวัติแก้ไข (ช่องรูปที่หายไป) */
function lgPhotoHist(rowId) {
  return RC.db().collection('rc_edit_log').where('row_id', '==', rowId).get().then(function (s) {
    var out = [];
    lgDocs(s).forEach(function (l) {
      var ch = l.changed || {};
      ['photos_start', 'photos_end', 'photos_receipt', 'photos_odo'].forEach(function (f) {
        var c = ch[f]; if (!c || !Array.isArray(c.from)) return;
        var to = Array.isArray(c.to) ? c.to : [], added = to.some(function (x) { return c.from.indexOf(x) < 0; });
        c.from.filter(function (x) { return to.indexOf(x) < 0; }).forEach(function (old) { out.push({ id: l.id + f + old, field: f, old_path: old, kind: added ? 'swap' : 'hide', by_emp: l.by_emp, at: l.at, note: null }); });
      });
    });
    return out.sort(function (a, b) { return lgCmp(b.at, a.at); }).slice(0, 30);
  });
}
function lgUpload(dataUrl) {
  var blob = dataUrlToBlob(dataUrl);
  return RC.addPhoto(new File([blob], 'shot.jpg', { type: blob.type || 'image/jpeg' })).then(function (x) { LG.refUrl[x.ref] = x.url; return x.ref; });
}
/* คำสั่งเดียว รอผล · ไม่ผ่าน = ทิ้งจากคิว (ไม่ค้างส่งซ้ำ) แล้วโยน error ข้อความไทยจากตัวกลาง */
var LG_CMDN = 0;
function lgCmdEnd() { if (--LG_CMDN === 0 && !LG_SYNCING) { lgUnlock(); if (LG.dirty) setTimeout(lgChanged, 0); } }
function lgCmd(cmd, body, label) {
  var r; try { r = RC.send(cmd, body, label || cmd); } catch (e) { return Promise.reject(e); }
  if (++LG_CMDN === 1 && !LG_LOCKED) lgLock('กำลังบันทึก…');
  var t = setTimeout(function () { if (LG_CMDN && LG_LOCKED) lgLock('ยังส่งไม่ถึงระบบ (เน็ตช้า/หลุด?) — รายการเก็บในเครื่องนี้แล้ว จะส่งต่อเองเมื่อเน็ตกลับ'); }, 8000);
  var end = function () { clearTimeout(t); lgCmdEnd(); };
  return Promise.resolve(r.done).then(function (x) { end();
    if (x && x.ok === false) { try { RC.dropFailed(r.opId); } catch (e) {} var er = new Error(x.error || x.code || 'ไม่ผ่าน'); er.code = x.code || 'rejected'; throw er; }
    return x;
  }, function (e) { end(); try { RC.dropFailed(r.opId); } catch (e2) {} var er = new Error((e && (e.error || e.message)) || 'ไม่ผ่าน'); er.code = (e && e.code) || 'rejected'; throw er; });
}
/* ตัวกลางตอบว่าบันทึกแล้ว แต่ข้อมูลใหม่จากฐานตามมาทีหลังนิดหนึ่ง — รอให้ถึงก่อนวาดจอ ไม่งั้นจอค้างค่าเก่า (10 ธ.ค. 69) · ไม่เกิน 6 วิ */
function lgSeen(test) {
  return new Promise(function (res) {
    var t0 = Date.now();
    (function again() { var ok = false; try { ok = test(); } catch (e) {} if (ok || Date.now() - t0 > 6000) return res(ok); setTimeout(again, 120); })();
  });
}
var LG_NOT_YET = 'ปุ่มนี้ยังใช้ในระบบใหม่ไม่ได้ (กำลังเพิ่ม)';
function lgQ(path, k) { var m = new RegExp('[?&]' + k + '=([^&]*)').exec(path); return m ? decodeURIComponent(m[1]) : null; }
/* ทางอ่าน/เขียนตรงของแอปเดิม (นอกจาก save) → อ่าน Firestore / คำสั่งตัวกลาง */
function lgRest(path, opt) {
  var m = ((opt && opt.method) || 'GET').toUpperCase(), body = (opt && opt.body) || {};
  var base = path.split('?')[0];
  if (m === 'GET' && base === 'edit_log' && lgQ(path, 'action') === 'eq.del') {   // งานที่ถูกลบ = งาน/น้ำมันที่ยกเลิกในระบบใหม่
    var rows = [];
    (LG.d.jobs || []).filter(function (j) { return j.void; }).forEach(function (j) { rows.push({ id: 'void:jobs:' + j.id, tbl: 'jobs', row_id: j.id, action: 'del', by_emp: j.void.by || null, at: j.void.at,
      snapshot: { label: j.label, job_type: j.job_type, truck_id: j.truck_id, priced: j.priced, price: (j.price_st || 0) / 100, emp_id: j.emp_id, job_date: j.job_date } }); });
    (LG.d.fuel || []).filter(function (f) { return f.void; }).forEach(function (f) { rows.push({ id: 'void:fuel:' + f.id, tbl: 'fuel', row_id: f.id, action: 'del', by_emp: f.void.by || null, at: f.void.at,
      snapshot: { truck_id: f.truck_id, amount: (f.amount_st || 0) / 100, emp_id: f.emp_id, fuel_date: f.fuel_date } }); });
    return Promise.resolve(rows.sort(function (a, b) { return lgCmp(b.at, a.at); }).slice(0, 50));
  }
  if (m === 'GET' && base === 'edit_log') {
    var id = (lgQ(path, 'row_id') || '').replace(/^eq\./, '');
    if (!id) return Promise.resolve([]);
    return RC.db().collection('rc_edit_log').where('row_id', '==', id).get().then(function (s) {
      return lgDocs(s).map(function (l) { return { id: l.id, tbl: l.tbl, row_id: l.row_id, action: l.action, by_emp: l.by_emp, changed: l.changed, snapshot: l.snapshot, at: l.at }; })
        .sort(function (a, b) { return lgCmp(b.at, a.at); }).slice(0, 50);
    });
  }
  if (m === 'GET' && base === 'jobs') {   // ระยะตามถนนล่าสุดของงานบนจอ
    var ids = ((/id=in\.\(([^)]*)\)/.exec(path) || [])[1] || '').split(',');
    return Promise.resolve((LG.d.jobs || []).filter(function (j) { return ids.indexOf(j.id) >= 0; }).map(function (j) { return { id: j.id, road_km: j.road_km_t == null ? null : j.road_km_t / 10, start_lat: j.start_lat, start_lng: j.start_lng, end_lat: j.end_lat, end_lng: j.end_lng }; }));
  }
  if (m === 'GET' && base === 'photo_swap') return lgPhotoHist((lgQ(path, 'row_id') || '').replace(/^eq\./, ''));
  if (m === 'GET') return Promise.resolve([]);
  if (base === 'rpc/swap_photo') return lgPhotoSet(body, false);
  if (base === 'rpc/hide_photo') return lgPhotoSet(body, true);
  if (base === 'rpc/set_card_photo') return Promise.resolve({ ok: true });   // การ์ด Telegram ระบบใหม่ทำที่ตัวกลาง
  if (base === 'rpc/restore_deleted') {
    var lg = String(body.p_log || '').split(':');
    if (lg[0] !== 'void') return Promise.reject(new Error('กู้คืนรายการนี้ไม่ได้'));
    return lg[1] === 'jobs' ? lgCmd('job-unvoid', { job_id: lg[2] }, 'กู้คืนงาน') : lgCmd('fuel-unvoid', { fuel_id: lg[2] }, 'กู้คืนรายการน้ำมัน');
  }
  if (base === 'rpc/req_fix') {   // ระบบใหม่: เจ้าของ/แอดมินแก้พิกัดได้เลย (ไม่ต้องรออนุมัติ)
    var lat = Number(body.p_lat), lng = Number(body.p_lng), w = body.p_which;
    var c = w === 'stop' ? lgCmd('stop-edit', { stop_id: body.p_stop, lat: lat, lng: lng }, 'แก้พิกัดจุดแวะ')
      : w === 'start' ? lgCmd('job-edit', { job_id: body.p_job, start_lat: lat, start_lng: lng }, 'แก้พิกัดต้นทาง')
      : w === 'end' ? lgCmd('job-edit', { job_id: body.p_job, end_lat: lat, end_lng: lng }, 'แก้พิกัดปลายทาง')
      : Promise.reject(new Error('เลือกจุดที่จะแก้ก่อน'));
    var near = function (x, y) { return x != null && y != null && Math.abs(x - y) < 1e-5; };
    var seen = function () {   // ข้อมูลที่หน้านี้ถืออยู่ มีพิกัดใหม่แล้วหรือยัง
      var r = ((w === 'stop' ? LG.d.stops : LG.d.jobs) || []).filter(function (x) { return x.id === (w === 'stop' ? body.p_stop : body.p_job); })[0], k = w === 'stop' ? '' : w + '_';
      return !!r && near(r[k + 'lat'], lat) && near(r[k + 'lng'], lng);
    };
    return c.then(function () { return lgSeen(seen); }).then(function (s) { return { ok: true, applied: true, msg: s ? 'แก้พิกัดแล้ว' : 'แก้พิกัดแล้ว — ถ้าหน้าจอยังไม่เปลี่ยน ให้รีเฟรชหน้า' }; }, function (e) { return { ok: false, msg: 'แก้พิกัดไม่ได้ — ' + e.message }; });
  }
  if (base === 'day_marks') {   // วันหยุดบริษัท / มาทำงานรายคน
    if (m === 'DELETE') {
      var mid = (lgQ(path, 'id') || '').replace(/^eq\./, ''), hm = /^h_(\d{4}-\d\d-\d\d)$/.exec(mid), wm = /^w_(.+)_(\d{4}-\d\d-\d\d)$/.exec(mid);
      if (hm) return lgCmd('calendar-mark', { kind: 'holiday', d: hm[1], on: false }, 'วันหยุด');
      if (wm) return lgCmd('calendar-mark', { kind: 'work', d: wm[2], emp_id: wm[1], on: false }, 'วันมาทำงาน');
      return Promise.reject(new Error('ไม่พบรายการ'));
    }
    var mb = { kind: body.kind, d: body.d, on: true }; if (body.kind === 'work') mb.emp_id = body.emp_id;
    return lgCmd('calendar-mark', mb, body.kind === 'holiday' ? 'วันหยุด' : 'วันมาทำงาน').then(function () {
      return [{ id: body.kind === 'holiday' ? 'h_' + body.d : 'w_' + body.emp_id + '_' + body.d, d: body.d, emp_id: body.kind === 'work' ? body.emp_id : null, kind: body.kind }]; });
  }
  if (base === 'employees' && m === 'PATCH' && 'start_date' in body) {
    return lgCmd('emp-set', { emp_id: (lgQ(path, 'id') || '').replace(/^eq\./, ''), start_date: body.start_date || null }, 'วันเริ่มงาน').then(function () { return []; });
  }
  if (base === 'places') {   // สถานที่: เพิ่ม/แก้/ลบ → place-set (คืนแถวแบบเดิม ให้โค้ดเดิมอัปเดตจอ)
    var pid = (lgQ(path, 'id') || '').replace(/^eq\./, ''), cur = (lgCfg('places').items || []).filter(function (x) { return x && x.id === pid; })[0];
    var row = function (o) { return [{ id: o.id, name: o.name, lat: o.lat, lng: o.lng, radius_m: o.radius_m == null ? 1000 : o.radius_m, open_t: o.open_t || null, close_t: o.close_t || null }]; };
    var pe = function (e) { throw new Error(/มีอยู่แล้ว/.test(e.message) ? 'places_name_uq' : /เฉพาะ/.test(e.message) ? '[403]' : /พิกัด|รัศมี|เวลา|ชื่อ/.test(e.message) ? '23514' : e.message); };
    if (m === 'POST') return lgCmd('place-set', { op: 'add', name: body.name, lat: body.lat, lng: body.lng }, 'เพิ่มสถานที่').then(function (r) { return row({ id: r.id, name: String(body.name).trim(), lat: body.lat, lng: body.lng }); }, pe);
    if (!cur) return Promise.reject(new Error('[403]'));
    if (m === 'DELETE') return lgCmd('place-set', { op: 'del', id: pid }, 'ลบสถานที่').then(function () { return row(cur); }, pe);
    var pb = { op: 'edit', id: pid };
    ['name', 'lat', 'lng', 'radius_m', 'open_t', 'close_t'].forEach(function (k) { if (k in body) pb[k] = (k === 'open_t' || k === 'close_t') ? (body[k] ? String(body[k]).slice(0, 5) : null) : body[k]; });
    return lgCmd('place-set', pb, 'แก้สถานที่').then(function () { var o = Object.assign({}, cur); Object.keys(pb).forEach(function (k) { if (k !== 'op') o[k] = pb[k]; }); if ('name' in pb) o.name = String(pb.name).trim(); return row(o); }, pe);
  }
  if (base === 'month_confirm') {   // ยืนยันวันหยุด/วันลาของเดือน
    if (m === 'DELETE') return lgCmd('month-confirm', { ym: (lgQ(path, 'ym') || '').replace(/^eq\./, ''), on: false }, 'ยกเลิกยืนยันเดือน').then(function () { return []; });
    return lgCmd('month-confirm', { ym: body.ym, on: true }, 'ยืนยันเดือน').then(function () { return [{ ym: body.ym, by_emp: me.id, confirmed_at: new Date().toISOString() }]; });
  }
  return Promise.reject(new Error(LG_NOT_YET));
}
/* ตั้งค่า › เครื่อง · PIN · แจ้งเตือนเด้ง (10 ธ.ค. 69 รวมหน้าตั้งค่าเหลือหน้าเดียว): ใช้โค้ดชุดเดียวกับหน้าใหม่ (rc-owner.js) ฝังในหมวดนี้ */
var LG_SET_ON = false;
function lgSetLeave() { if (LG_SET_ON) { LG_SET_ON = false; if (window.RCOwner && RCOwner.embedLeave) RCOwner.embedLeave(); } }
function lgDevBlock() {
  var blk = $('devBlock'); if (!blk) return;
  var staff = isStaff(me), frz = $('frzBlock'), more = $('cfgMore'), can = !!(window.RCOwner && RCOwner.embed); blk.classList.toggle('hidden', !staff);
  if (frz) frz.classList.toggle('hidden', !(can && isOwner(me) && !PRV.on)); if (more) more.classList.toggle('hidden', !(can && staff && !PRV.on));
  if (!staff) return;
  var body = blk.querySelector('.scat-body'); if (!body) return;
  if (!body.dataset.lg) {
    body.dataset.lg = '1'; body.innerHTML = '<div id="devHost" class="rc-emb"></div>';
    var hs = blk.querySelector('.scat-head span:nth-child(2)'); if (hs) hs.textContent = 'เครื่อง · PIN · แจ้งเตือนเด้ง'; blk.setAttribute('data-t', 'เครื่อง · PIN · แจ้งเตือนเด้ง');
  }
  var host = $('devHost');
  if (PRV.on) { lgSetLeave(); host.innerHTML = '<p class="hint">โหมดลองดูหน้าจอ — ส่วนนี้ปิดไว้ (เป็นปุ่มจริงของเจ้าของ)</p>'; return; }
  if (!can) {   /* หน้าเว็บเก่าค้างในเครื่อง (ยังไม่มีไฟล์ชุดใหม่) → ไปหน้าสำรอง */
    host.innerHTML = '<a class="btn block" href="./?tab=set&legacy=0">📱 อนุมัติเครื่อง / ยกเลิกเครื่อง / ล้าง PIN / แจ้งเตือนเด้ง</a>'; return; }
  if (LG_SET_ON || tab !== 'set') return;   /* วาดหน้าตั้งค่าซ้ำ (เช่นหลังบันทึก) = ไม่แตะของที่เปิดค้างในหมวดนี้ */
  LG_SET_ON = true; RCOwner.embed({ dev: host, more: more, freeze: $('frzHost') }, toast);
}
/* กดแจ้งเตือนแล้วไปถึงเรื่องนั้น (10 ธ.ค. 69): รอใส่ราคา/ลงงานใหม่ = การ์ดงานนั้น · ขอเข้าแอป = หน้าตั้งค่าของ /rc/ · แค่พาไปดู ไม่แก้อะไรให้ */
var LG_HIT = null;
function lgHitOn(j) { return !!(LG_HIT && LG_HIT.id === j.id && Date.now() - LG_HIT.at < 60000); }
function lgSaving() { return LG_SYNCING || LG_CMDN > 0 || !!SYNC_TIMER; }
/* กำลังทำอะไรค้างบนจอไหม (แยกจาก lgBusyUi เพราะตัวนั้นเช็กกล่องรูปขยายผิดตัว = บอกว่าไม่ว่างตลอด → ไม่แตะในงานนี้) */
function lgNavBusy() {
  var v = document.querySelector('.view:not(.hidden)'), ask = document.activeElement;
  return PRV.on || lgSaving() || RC.nav.typing() || !!(LG_SET_ON && RCOwner.busy()) || !!(v && v.querySelector('.jobedit:not(.hidden)')) || $('lb').classList.contains('on') || !!(ask && /^(INPUT|SELECT|TEXTAREA)$/.test(ask.tagName));
}
/* ยังเป็นคนเดิมและยังเป็นเจ้าของ/แอดมินอยู่ (ออก/เปลี่ยนบทบาทระหว่างรอ = ไม่พาไป) */
function lgNavWho() { var w = PRV.on ? PRV.real : me; return !!(w && RC.me && RC.me.emp === w.id && RC.me.role === w.role && RC.me.role !== 'driver'); }
function lgNavCheck() {
  RC.nav.peek().then(function (t) {
    if (!t || !lgNavWho() || !RC.nav.claim(t)) return;
    var run = function () {
      if (!lgNavWho()) return;
      if (lgSaving()) { toast('กำลังบันทึกอยู่ รอสักครู่แล้วกดอีกครั้ง'); return false; }
      if (PRV.on) { RC.nav.save(t.tag).then(function () { location.reload(); }); return; }   /* อยู่ในโหมดลองดูหน้าจอคนขับ → โหลดใหม่ด้วยข้อมูลจริงก่อน */
      if (t.k === 'req') { if (isOwner(me)) { SETCAT = 'devBlock'; go('set'); if (LG_SET_ON) RCOwner.focusReq(t.id); } return; }
      lgNavJob(t, 0, tab);
    };
    if (t.k === 'req' && !isOwner(PRV.on ? PRV.real : me)) return;
    if (lgNavBusy()) RC.nav.bar(run); else run();
  });
}
function lgNavJob(t, n, from, fresh) {
  if (!lgNavWho()) return;
  if (LG_LOCKED) { setTimeout(function () { lgNavJob(t, Math.max(n, 1), from); }, 400); return; }   /* จอถูกบังอยู่ (กำลังดึงข้อมูล/บันทึก) → รอให้เสร็จก่อน ไม่ดึงซ้อน (Codex NAV r3) */
  if (n && !fresh && (tab !== from || lgNavBusy())) return;   /* ระหว่างรอข้อมูล ผู้ใช้ไปทำอย่างอื่นแล้ว = ไม่กระโดด */
  var L = DB.job.filter(function (j) { var id = String(j.id).replace(/-/g, ''); return (t.k === 'new' || t.k === 'slp') ? id === t.id : id.slice(0, 8) === t.id; });
  var W = isOwner(me) ? waiting() : [], j = L.filter(function (x) { return W.indexOf(x) >= 0; })[0], w = !!j;
  /* หาไม่เจอ หรืองานรอราคายังไม่ขึ้นคิว + มีข้อมูลใหม่จากระบบที่ยังไม่ขึ้นจอ → เอาเข้ามาก่อน (เจออยู่แล้ว = ไปเลย ไม่ต้องรอโหลดรูป) */
  if ((!L.length || (t.k === 'job' && !w && !fresh) || (t.k === 'slp' && !fresh && L[0] && !sleepWait(L[0]))) && LG.dirty && !lgSaving()) {
    LG.dirty = false;
    /* ข้อมูลชุดใหม่แทนชุดเดิมแล้ว ต้องวาดจอใหม่ทันทีเสมอ (ไม่งั้นปุ่มบนจอยังผูกกับงานชุดเก่า = กดบันทึกแล้วหาย) */
    lgLock('กำลังเปิดงานที่แจ้งเตือน…', [lgReloadBtn()]);   /* บังจอไว้: ดึงข้อมูลรวมลิงก์รูป (รอเน็ต) ถ้าปล่อยให้กรอกระหว่างนี้ ที่กรอกจะหาย (Codex NAV r2) */
    bootstrap().then(function () { lgUnlock(); buildTabs(); render(); lgNavJob(t, n, from, true); }, function () { lgUnlock(); LG.dirty = true; toast('ดึงข้อมูลล่าสุดไม่ได้ ลองกดแจ้งเตือนใหม่'); }); return;
  }
  if (!L.length) {   /* เพิ่งลงงาน ข้อมูลอาจยังมาไม่ถึงเครื่อง */
    if (n < 20) { if (!n) toast('กำลังเปิดงานที่แจ้งเตือน…'); setTimeout(function () { lgNavJob(t, n + 1, from); }, 500); }
    else toast('ไม่พบงานนี้ — อาจถูกลบไปแล้ว', 5000);
    return;
  }
  j = j || L[0];
  LG_HIT = { id: j.id, at: Date.now() };
  if (!w) $('dayPick').value = j.date;
  go(w ? 'wait' : 'today');
  RC.nav.scroll(function () { if (tab !== (w ? 'wait' : 'today') || lgNavBusy()) return null; var els = document.querySelectorAll('[data-job="' + j.id + '"]'); for (var i = 0; i < els.length; i++) if (els[i].offsetParent) return els[i]; return null; });
}
/* เข้าแอป: เครื่องที่ผูกไว้แล้วในระบบใหม่ (ล็อกอิน PIN ที่หน้าแอปหลัก) */
/* หน้ารอเข้าแอป (10 ธ.ค. 69 — เดิมจอว่างทั้งจอถ้าเข้าระบบค้าง): บอกว่ากำลังทำอะไร · นานเกิน 12 วิ = มีปุ่มเปิดใหม่ */
function lgWait() {
  var w = document.createElement('div'), p = document.createElement('p'), b = document.createElement('button');
  w.id = 'bootView'; w.className = 'login';
  var im = $('markImg'); if (im) { im = im.cloneNode(false); im.removeAttribute('id'); w.appendChild(im); }
  p.className = 'hint'; p.style.margin = '16px 0'; p.textContent = 'กำลังเข้าแอป…'; w.appendChild(p);
  b.className = 'btn primary big block hidden'; b.type = 'button'; b.textContent = 'เปิดใหม่';
  b.onclick = function () { b.disabled = true; p.textContent = 'กำลังเปิดใหม่…'; RC.restart(); }; w.appendChild(b);
  document.body.insertBefore(w, document.body.firstChild);
  var stop = RC.afterVisible(12, function () { p.textContent = 'เข้าแอปนานกว่าปกติ — กด "เปิดใหม่" ได้เลย ไม่ต้องล็อกอินใหม่ (จุดที่ ' + (RC.step || 0) + ')'; b.classList.remove('hidden'); });
  return function () { stop(); w.remove(); };
}
function lgBoot() {
  $('loginView').classList.add('hidden');
  var waitDone = lgWait();
  var back = function (why) { try { localStorage.removeItem('rc.staff'); if (why) sessionStorage.setItem('rc.why', why); sessionStorage.setItem('rc.legacyBack', String(Date.now())); } catch (e) {} location.replace('./?legacy=0'); };
  RC.on('signedout', function () { back(''); });
  RC.single(false).then(function (ok) {
    if (ok !== true) return back('');
    if (!RC.device()) return back('');
    return RC.enter().then(function (r) {
      if (!r || !r.ok || !RC.me || RC.me.role === 'driver') return back('');
      var e = RC.me; me = { id: e.emp, name: e.name, nickname: null, role: e.role };
      AUTH.token = 'rc'; AUTH.exp = Date.now() + 864e5;
      $('logoutBtn').onclick = function () { var b = $('logoutBtn'); if (!b.dataset.arm) { b.dataset.arm = '1'; setTimeout(function () { delete b.dataset.arm; }, 5000); toast('กดอีกครั้งเพื่อออก'); return; } RC.logout().then(function (x) { if (x && x.ok === false) toast(x.error, 7000); }); };
      try { localStorage.setItem("rc.staff", e.emp); } catch (x) {} waitDone(); enterApp(); setBusy(true);
      LG.ready = new Promise(function (res, rej) { lgListen(res, rej); });
      return LG.ready.then(bootstrap).then(function () { setBusy(false); enterApp(); if (/[?&]tab=set(?:&|$)/.test(location.search)) go('set'); lgQueueGuard(true); lgFreshOn(); RC.nav.watch(lgNavCheck); lgNavCheck(); RC.on('queue', function () { setTimeout(lgQueueGuard, 600); }); RC.on('failed', function () { setTimeout(lgQueueGuard, 600); }); RC.on('sent', function () { setTimeout(lgQueueGuard, 600); }); });   // เปิดหน้าแรกตามข้อมูลจริง (มีงานรอราคา = หน้ารอใส่ราคา) แบบแอปเดิม
    });
  }).catch(function () { back(''); });   // เข้าไม่ได้ทุกกรณี (รวม RC.enter ล้ม) = กลับหน้าใหม่
}


var SIZES=["6 ล้อ","10 ล้อ","พ่วง"];
var TYPES=["ทั่วไป","ส่งสินค้า","รับสินค้า","อื่นๆ"];
var TYPE_LABEL={"ทั่วไป":"ทำงานทั่วไป","ส่งสินค้า":"ส่งสินค้า","รับสินค้า":"รับสินค้า","อื่นๆ":"อื่นๆ"};
var TYPE_ICON ={"ทั่วไป":"🧰","ส่งสินค้า":"🚚","รับสินค้า":"⛏️","อื่นๆ":"📝"};
var TYPE_SUB  ={"ทั่วไป":"อยู่โรงงาน / งานจิปาถะ","ส่งสินค้า":"ออกไปส่งหน้างาน","รับสินค้า":"หิน หรือ ทราย","อื่นๆ":"ระบุตอนปิดงาน"};
var TYPE_PILL ={"ทั่วไป":"t1","ส่งสินค้า":"t2","รับสินค้า":"t3","อื่นๆ":"t4"};
var TWO_STEP  ={"ส่งสินค้า":1,"รับสินค้า":1};
var MATS=["หิน","ทราย"];
var DESTS=["โรงงาน","ส่งลูกค้า"];
var TH_MONTH=["มกราคม","กุมภาพันธ์","มีนาคม","เมษายน","พฤษภาคม","มิถุนายน","กรกฎาคม","สิงหาคม","กันยายน","ตุลาคม","พฤศจิกายน","ธันวาคม"];
var KEY="rc-truck-demo-v3";

function uid(p){ return p+"-"+Math.random().toString(36).slice(2,8); }
function pad(n){ return n<10?"0"+n:""+n; }
function today(){ var d=new Date(); return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate()); }
function shift(ds,n){ var d=new Date(ds+"T00:00:00"); d.setDate(d.getDate()+n); return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate()); }
function ym(d){ return d.slice(0,7); }
/* โหมดคิดเป็นคิวทำให้มีเศษสตางค์ (30 × 19.32 = 579.60)
   ถ้าปัดทุกบรรทัดเป็นจำนวนเต็ม ผลรวมของบรรทัดจะไม่เท่ากับยอดรวมท้ายใบสรุป
   ซึ่งบนใบที่คนขับเซ็นรับเงินจะดูเหมือนคิดผิด → โชว์สตางค์เฉพาะตอนที่มีจริง
   จำนวนเต็มยังหน้าตาเหมือนเดิมทุกประการ ไม่มี .00 ต่อท้าย */
function baht(n){
  var r=Math.round((n||0)*100)/100;
  return (Math.abs(r%1)>0.004)
    ? r.toLocaleString("th-TH",{minimumFractionDigits:2, maximumFractionDigits:2})
    : Math.round(r).toLocaleString("th-TH");
}
function clock(ts){ if(!ts) return "–"; var d=new Date(ts); return pad(d.getHours())+":"+pad(d.getMinutes()); }
function fmtDate(iso){ if(!iso) return "–"; var p=iso.split("-"); return p[2]+"/"+p[1]+"/"+(parseInt(p[0],10)+543); }
function fmtMonth(m){ var p=m.split("-"); return TH_MONTH[parseInt(p[1],10)-1]+" "+(parseInt(p[0],10)+543); }

function seed(){
  var E=[
    {id:"e1", name:"รุ่งชัย (เจ้าของ)", role:"owner",  line:"@owner"},
    {id:"e2", name:"สมชาย ทองดี",      role:"driver", line:"@somchai"},
    {id:"e3", name:"บุญมี ศรีสุข",       role:"driver", line:"@boonmee"},
    {id:"e4", name:"วิชัย พรมมา",       role:"driver", line:"@wichai"}
  ];
  var T=[
    {id:"t1", plate:"82-1234 อด", size:"10 ล้อ"},
    {id:"t2", plate:"83-5678 อด", size:"10 ล้อ"},
    {id:"t3", plate:"70-2345 อด", size:"พ่วง"},
    {id:"t4", plate:"81-9012 อด", size:"6 ล้อ"}
  ];
  var R=[
    r("ทั่วไป","ทำงานทั่วไป",300),
    r("รับสินค้า","วิ่งหิน 3/4 กุมภร–โรงงาน",300),
    r("รับสินค้า","วิ่งทราย ท่าทราย–โรงงาน",300),
    r("ส่งสินค้า","ส่งบล็อค โคกกลม",500),
    r("ส่งสินค้า","ส่งบล็อค ดอนม่วง + รับของกลับ",600),
    r("ส่งสินค้า","ส่งบล็อค กุดลิน",500),
    r("อื่นๆ","ขนเรือดูดทราย โรงงาน–ท่าทราย",200)
  ];
  var d0=today(), d1=shift(d0,-1), d2=shift(d0,-2);
  var J=[
    job(d0,"e2","t1","รับสินค้า","วิ่งหิน 3/4 กุมภร–โรงงาน","หิน","96100",300,17.687,102.185,17.712,102.240,12.4,"โรงงาน",0),
    job(d0,"e2","t1","ส่งสินค้า","ส่งบล็อค โคกกลม","","",500,17.712,102.240,17.760,102.310,18.1,"",0),
    job(d0,"e3","t3","ส่งสินค้า","","","",0,17.712,102.240,17.921,102.401,38.6,"",1),
    job(d0,"e4","t4","ทั่วไป","ทำงานทั่วไป","","",300,null,null,null,null,0,"",0),
    job(d1,"e2","t1","ส่งสินค้า","ส่งบล็อค ดอนม่วง + รับของกลับ","","",600,17.712,102.240,17.805,102.155,26.8,"",0),
    job(d1,"e3","t3","รับสินค้า","วิ่งทราย ท่าทราย–โรงงาน","ทราย","16094",300,17.640,102.120,17.712,102.240,21.6,"โรงงาน",0),
    job(d1,"e4","t4","ทั่วไป","ทำงานทั่วไป","","",300,null,null,null,null,0,"",0),
    job(d2,"e2","t2","ส่งสินค้า","ส่งบล็อค กุดลิน","","",500,17.712,102.240,17.690,102.330,15.2,"",0),
    job(d2,"e3","t3","อื่นๆ","ขนเรือดูดทราย โรงงาน–ท่าทราย","","",200,null,null,null,null,0,"",0)
  ];
  var F=[
    {id:uid("f"), date:d2, emp:"e2", truck:"t1", amount:3000, price:31.94, liters:93.93, odo:214500, prevOdo:0,
     note:"ปตท. น้ำโสม", shots:[], odoShots:[], lat:17.700, lng:102.200, at:Math.min(new Date(d2+"T09:10:00").getTime(), Date.now()-10800000)},
    {id:uid("f"), date:d1, emp:"e3", truck:"t3", amount:5000, price:31.94, liters:156.54, odo:308200, prevOdo:0,
     note:"บางจาก บ้านผือ", shots:[], odoShots:[], lat:17.680, lng:102.470, at:Math.min(new Date(d1+"T16:40:00").getTime(), Date.now()-7200000)}
  ];
  return {emp:E, truck:T, rate:R, job:J, stop:[], fuel:F, absent:{}, lastTruck:{}, rot:{}, mats:["หิน","ทราย","ลูกรัง","บล็อค"],
          set:{allow:3000, deduct:100, night:200, general:300, genTrip:50, stopRate:100, imgq:"ประหยัด", fuelPrice:31.94, tankPrice:36.30}, tg:{token:"", chat:"", log:[]}};
  function r(t,l,p){ return {id:uid("r"), type:t, label:l, price:p, at:"2026-08-01"}; }
}
function job(date,emp,truck,type,label,mat,bill,price,sla,sln,ela,eln,km,dest,nights){
  /* งานตัวอย่างต้องอยู่ในอดีตเสมอ งานที่คนขับบันทึกใหม่จึงลอยขึ้นบนสุด */
  var base=Math.min(new Date(date+"T08:30:00").getTime(), Date.now()-3600000);
  return {id:uid("j"), date:date, emp:emp, truck:truck, type:type, label:label,
    mat:mat, bill:bill, price:price, priced:price>0,
    start: sla==null?null:{lat:sla,lng:sln,at:base},
    end:   ela==null?null:{lat:ela,lng:eln,at:base+70*60000},
    km:km, dest:dest, nights:nights||0, shots:[], shotsEnd:[], note:"", status:"done", at:base};
}

var DB=load();

/* ============ ชั้นเชื่อม Supabase ============ */
/* =====================================================================
   ชั้นเชื่อม Supabase — แทนที่ localStorage ของเวอร์ชันเดโม่
   แนวคิด: DB ในหน่วยความจำยังหน้าตาเดิมทุกอย่าง หน้าจอทั้งหมดไม่ต้องแก้
           เปลี่ยนแค่ load() ให้ดึงจากคลาวด์ และ save() ให้ส่งเฉพาะแถวที่เปลี่ยน
   ===================================================================== */
var CFG = {
  url:    "about:blank#rc-old-system-off",
  key:    "",
  liffId: "",
  bucket: ""
};
var AUTH = { token:null, exp:0 };
var SNAP = {};          /* สำเนาแถวล่าสุดที่ตรงกับคลาวด์ ใช้หาว่าอะไรเปลี่ยน */
var SYNC_TIMER = null, SYNC_RUNNING = false, SYNC_AGAIN = false;

/* ---------- เครื่องมือพื้นฐาน ---------- */
function isUuid(s){ return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s||""); }
function num(v,d){ var n=parseFloat(v); return isNaN(n)?d:n; }
function iso(ts){ return ts? new Date(ts).toISOString() : null; }
function ms(s){ return s? Date.parse(s) : null; }

function sbHead(extra){
  var h={ apikey:CFG.key, "Content-Type":"application/json" };
  if(AUTH.token) h.Authorization="Bearer "+AUTH.token;
  if(extra) for(var k in extra) h[k]=extra[k];
  return h;
}
function rest(path,opt){
  opt=opt||{};
  if(PRV&&PRV.on && (opt.method||"GET").toUpperCase()!=="GET"){ prvWarn(); return Promise.reject(new Error("โหมดลองดูหน้าจอ — ไม่บันทึกขึ้นคลาวด์")); }
  return lgRest(path,opt);
}


/* ---------- แปลงแถวจากฐานข้อมูล → รูปแบบที่หน้าจอใช้ ---------- */
/* leftAt เก็บเป็น "สตริงดิบจากฐานข้อมูล" ไม่แปลงเป็น ms (v31 · 18 ก.ย. 2569)
   Why: TOROW.emp ส่งทุกช่องขึ้นทุกครั้งที่ upsert ถ้าแปลงไปกลับแล้วค่าไม่เหมือนเดิมเป๊ะ
        (ไมโครวินาทีหาย) ชั้นซิงก์จะเห็นว่า "เปลี่ยน" แล้วดันแถว employees ขึ้นทุกรอบ
        เครื่องคนขับไม่มีสิทธิ์แก้ employees → RLS ตีกลับ → **ซิงก์หยุดทั้งสาย** (กับดักข้อ 26)
   เก็บสตริงเดิมไว้ ค่าไปกลับเท่ากันเป๊ะ จึงไม่มีแถวผีถูกส่ง
   startDate (v39 วันเริ่มงาน) อ่านอย่างเดียว ไม่อยู่ใน TOROW.emp — เจ้าของแก้ผ่าน PATCH ตรง (data-emp-start)
   ถ้าใส่ใน TOROW แถวใหม่จะส่ง null ทับค่าเริ่มต้น (คอลัมน์ not null) แล้วซิงก์หยุดทั้งสาย */
function rowEmp(r){   return {id:r.id, name:r.name, nickname:r.nickname, role:r.role, line:r.line_user_id, active:r.active, phone:r.phone, leftAt:r.left_at||null, payVia:r.pay_via||"rc", startDate:r.start_date||null}; }
function rowTruck(r){ return {id:r.id, plate:r.plate, size:r.size, active:r.active, driver:r.driver_id||"", company:!!r.company, trailer:r.trailer||""}; }
function rowRate(r){  return {id:r.id, type:r.job_type, label:r.label, price:num(r.price,0), unit:r.unit||"เที่ยว", mat:r.material||"", dest:r.dest||"", at:r.updated_at, detail:r.detail||""}; }
function rowJob(r){
  return {id:r.id, no:r.no||"", date:r.job_date, emp:r.emp_id, truck:r.truck_id, type:r.job_type, label:r.label||"",
    mat:r.material||"", bill:r.bill_no||"", dest:r.dest||"",
    price:num(r.price,0), priced:!!r.priced, nights:r.nights||0, nightRate:r.night_rate==null?null:num(r.night_rate,0),
    km:num(r.km,0), roadKm:(r.road_km==null?null:num(r.road_km,0)), note:r.note||"", status:r.status,
    payMode:r.pay_mode||"เที่ยว", days:r.days||1, returnOf:r.return_of||null,
    qty:(r.qty==null?null:num(r.qty,0)), src:r.src||null, srcRef:r.src_ref||null,
    incomplete:!!r.incomplete, incompleteReason:r.incomplete_reason||"", flatTrip:!!r.flat_trip,
    waitAt:ms(r.wait_at), waitFrom:ms(r.wait_from), waitLat:(r.wait_lat==null?null:num(r.wait_lat,0)),
    waitLng:(r.wait_lng==null?null:num(r.wait_lng,0)), waitPlace:r.wait_place||null, waitFlag:r.wait_flag||"",
    waitPay:num(r.wait_pay,0), hold:ms(r.hold_at)||0, holdPin:(r.hold_lat!=null && r.hold_lng!=null)?{lat:num(r.hold_lat,0),lng:num(r.hold_lng,0)}:null, holdKey:r.hold_at||null, sleep:r.hold_sleep||"", sleepOk:r.hold_ok||"",   /* รอลงตอนเช้า (19 ธ.ค. 69) อ่านอย่างเดียว ไม่อยู่ใน TOROW */
    costOwner:(r.cost_owner==="rc"||r.cost_owner==="ts")?r.cost_owner:null,
    start: r.start_at? {lat:r.start_lat, lng:r.start_lng, at:ms(r.start_at)} : null,
    end:   r.end_at?   {lat:r.end_lat,   lng:r.end_lng,   at:ms(r.end_at)}   : null,
    at: ms(r.created_at),
    shots:[], shotsEnd:[], _ps:(r.photos_start||[]), _pe:(r.photos_end||[])};
}
function rowStop(r){
  return {id:r.id, job:r.job_id, seq:r.seq||0, lat:r.lat, lng:r.lng,
    mat:r.material||"", note:r.note||"", pay:num(r.pay,0), at:ms(r.at),
    shots:[], _p:(r.photos||[])};
}
function rowFuel(r){
  return {id:r.id, date:r.fuel_date, emp:r.emp_id, truck:r.truck_id,
    amount:num(r.amount,0), price:num(r.price_per_l,0), liters:num(r.liters,0),
    odo:r.odo, prevOdo:r.prev_odo||0, note:r.note||"", src:(r.source==="tank"?"tank":"pump"),
    lat:r.lat, lng:r.lng, at:ms(r.created_at),
    shots:[], odoShots:[], _pr:(r.photos_receipt||[]), _po:(r.photos_odo||[])};
}

/* ---------- แปลงกลับ: รูปแบบหน้าจอ → แถวสำหรับฐานข้อมูล ---------- */
/* ไม่ส่งช่องที่ฐานข้อมูลคำนวณเอง (liters, dist, prev_odo, total_pay) */
var TOROW = {
  emp: function(o){ return {name:o.name, nickname:o.nickname||null, role:o.role,
                            line_user_id:o.line||null, phone:o.phone||null, active:o.active!==false,
                            left_at:o.leftAt||null, pay_via:o.payVia||"rc"}; },
  truck: function(o){ return {plate:o.plate, size:o.size, active:o.active!==false, driver_id:o.driver||null, company:!!o.company, trailer:o.trailer||""}; },
  rate: function(o){ return {job_type:o.type, label:o.label, price:o.price, unit:o.unit||"เที่ยว", material:o.mat||null, dest:o.dest||null, detail:o.detail||null}; },
  job: function(o){ return {
      job_date:o.date, emp_id:o.emp, truck_id:o.truck||null, job_type:o.type, label:o.label||"",
      material:o.mat||null, bill_no:o.bill||null, dest:o.dest||null,
      price:o.price||0, priced:!!o.priced, nights:o.nights||0,
      night_rate:(o.nightRate==null?null:o.nightRate),
      km:o.km||0, note:o.note||"", status:o.status||"active",
      pay_mode:o.payMode||"เที่ยว", days:o.days||1, return_of:o.returnOf||null,
      qty:((o.qty==null||o.qty==="")?null:Number(o.qty)), src:o.src||null, src_ref:o.srcRef||null,
      incomplete:!!o.incomplete, incomplete_reason:o.incompleteReason||null, flat_trip:!!o.flatTrip,
      cost_owner:o.costOwner||null,
      /* v42 ค่ารอคิวโรงโม่ — ช่อง wait_* ฐานข้อมูลรับเฉพาะตอน INSERT (คนขับ) · wait_pay เฉพาะเจ้าของ (jobs_guard_money) */
      wait_at:o.waitAt?iso(o.waitAt):null, wait_from:o.waitFrom?iso(o.waitFrom):null,
      wait_lat:(o.waitLat==null?null:o.waitLat), wait_lng:(o.waitLng==null?null:o.waitLng),
      wait_place:o.waitPlace||null, wait_flag:o.waitFlag||null, wait_pay:o.waitPay||0,
      start_lat:o.start?o.start.lat:null, start_lng:o.start?o.start.lng:null, start_at:o.start?iso(o.start.at):null,
      end_lat:o.end?o.end.lat:null, end_lng:o.end?o.end.lng:null, end_at:o.end?iso(o.end.at):null,
      photos_start:o._ps||[], photos_end:o._pe||[] }; },
  stop: function(o){ return {
      job_id:o.job, seq:o.seq||0, lat:(o.lat==null?null:o.lat), lng:(o.lng==null?null:o.lng),
      material:o.mat||null, note:o.note||null, pay:(o.pay||0), photos:o._p||[] }; },
  fuel: function(o){ return {
      fuel_date:o.date, emp_id:o.emp, truck_id:o.truck,
      amount:o.amount, price_per_l:o.price, odo:o.odo, source:(o.src==="tank"?"tank":"pump"),
      note:o.note||"", lat:o.lat||null, lng:o.lng||null,
      photos_receipt:o._pr||[], photos_odo:o._po||[] }; }
};
var TABLE = { emp:"employees", truck:"trucks", rate:"job_rates", job:"jobs", stop:"job_stops", fuel:"fuel" };
var LISTS = ["emp","truck","rate","job","stop","fuel"];

/* ---------- ล็อกอินด้วย LINE ---------- */
function loginMsg(t,bad){
  var el=document.getElementById("loginState");
  if(el){ el.textContent=t||""; el.className="hint"+(bad?" bad":""); }
}
/* ---------- จำการล็อกอินไว้ในเครื่อง จะได้ไม่ต้องเข้า LINE ใหม่ทุกครั้ง ----------
   เก็บบัตรผ่านอายุ 12 ชม. ไว้ในเครื่องคนใช้เอง เปิดแอปครั้งต่อไปเข้าได้เลย
   หมดอายุเมื่อไหร่ค่อยไปขอใหม่จาก LINE แบบเงียบๆ ไม่ต้องกดอะไร */
var SESSION_KEY = "rc-trip-session";
function saveSession(){
  try{ localStorage.setItem(SESSION_KEY, JSON.stringify({token:AUTH.token, exp:AUTH.exp, me:me})); }catch(e){}
}
function loadSession(){
  try{
    var s=JSON.parse(localStorage.getItem(SESSION_KEY)||"null");
    /* เหลืออายุน้อยกว่า 5 นาที ถือว่าใช้ไม่ได้ กันหมดอายุกลางคัน */
    if(s && s.token && s.me && s.exp > Date.now()+300000) return s;
  }catch(e){}
  return null;
}
function clearSession(){ try{ localStorage.removeItem(SESSION_KEY); }catch(e){} }

/* LINE เด้งกลับมาพร้อม ?code=... ถ้าโหลดหน้าซ้ำโดยที่ code ยังค้างอยู่
   LIFF จะเอา code เดิมไปแลกอีกรอบแล้วขึ้น "invalid authorization code" */
function cleanUrl(){
  if(location.search && /[?&](code|state|liffRedirectUri|liffClientId)=/.test(location.search)){
    try{ history.replaceState({}, "", location.pathname); }catch(e){}
  }
}
var LIFF_RETRY="rc-liff-retry";
function liffReady(){
  return liff.init({liffId:CFG.liffId}).then(function(v){
    try{ sessionStorage.removeItem(LIFF_RETRY); }catch(e){}
    cleanUrl();
    return v;
  }).catch(function(e){
    var m=String((e&&e.message)||e);
    if(/authorization code|invalid_request/i.test(m) && location.search){
      var tried=null;
      try{ tried=sessionStorage.getItem(LIFF_RETRY); }catch(_){}
      if(!tried){
        try{ sessionStorage.setItem(LIFF_RETRY,"1"); }catch(_){}
        location.replace(location.pathname);   /* โหลดใหม่โดยตัด code เก่าทิ้ง */
        return new Promise(function(){});      /* ค้างไว้ เดี๋ยวหน้าใหม่ทำต่อเอง */
      }
    }
    throw e;
  });
}

/* LIFF เก็บบัตรประจำตัว (id_token) ไว้ก้อนเดียวตั้งแต่ตอนล็อกอินครั้งแรก แล้ว "ไม่ต่ออายุให้เอง"
   พอเลยเวลา LINE จะตีกลับว่า IdToken expired ทั้งที่ liff.isLoggedIn() ยังบอกว่าเข้าอยู่
   กดรีเฟรชกี่ครั้งก็ได้ใบเดิม ต้อง logout ออกจาก LIFF แล้วขอใหม่เท่านั้น */
var RELOGIN_FLAG="rc-liff-relogin";
function forceRelogin(why){
  var tried=null;
  try{ tried=sessionStorage.getItem(RELOGIN_FLAG); }catch(_){}
  if(tried){
    loginMsg((why||"บัตร LINE ใช้ไม่ได้")+" — กดปุ่ม \u201cเข้าสู่ระบบด้วย LINE\u201d อีกครั้ง",1);
    return;
  }
  try{ sessionStorage.setItem(RELOGIN_FLAG,"1"); }catch(_){}
  clearSession();
  loginMsg("บัตร LINE หมดอายุ กำลังขอใบใหม่ให้…");
  try{ if(liff.isLoggedIn && liff.isLoggedIn()) liff.logout(); }catch(_){}
  try{ liff.login(); }catch(_){ location.replace(location.pathname); }
}

/* กันไม่ให้กดสร้างงาน/เติมน้ำมันตอนข้อมูลยังมาไม่ครบ
   Why: ถ้าเปิดฟอร์มตอน DB.truck ยังว่าง ช่องเลือกรถจะโล่ง แล้วบันทึกไปเป็นงานไม่มีรถทั้งที่ขับจริง */
var BUSY=false;
function setBusy(v){
  BUSY=!!v;
  var el=$("busyBar"); if(el) el.classList.toggle("hidden", !BUSY);
}
function busyGuard(){
  if(BUSY){ toast("กำลังโหลดข้อมูล รอสักครู่แล้วลองใหม่"); return true; }
  return false;
}
/* เข้าแอปให้เห็นหน้าจอก่อน แล้วค่อยโหลดข้อมูลตามมา
   Why: บัตรผ่านยังไม่หมดอายุอยู่แล้ว ไม่มีเหตุผลให้คนขับนั่งมองหน้าขาวรอโหลด */
function enterWith(s){
  AUTH.token=s.token; AUTH.exp=s.exp; me=s.me;
  loginMsg("");
  enterApp();
  setBusy(true);
  return bootstrap().then(function(){
    setBusy(false);
    buildTabs(); render();
  });
}

/* silent=true คือพยายามเข้าเองตอนเปิดแอป ถ้ายังไม่เคยเข้า LINE ก็เงียบไว้รอกดปุ่ม */
function lineLogin(opts){
  opts = opts || {};
  loginMsg(opts.silent ? "กำลังเข้าสู่ระบบ…" : "กำลังเชื่อมกับ LINE…");
  if(typeof liff==="undefined"){ loginMsg("โหลดตัวเชื่อม LINE ไม่ได้ ลองเปิดใหม่อีกครั้ง",1); return; }
  liffReady().then(function(){
    if(!liff.isLoggedIn()){
      if(opts.silent){ loginMsg(""); return null; }
      liff.login(); return null;
    }
    var idt=liff.getIDToken();
    if(!idt){ forceRelogin("LINE ไม่ได้ส่งบัตรประจำตัวมา"); return null; }
    var dec=null; try{ dec=liff.getDecodedIDToken(); }catch(_){}
    if(dec && dec.exp && (dec.exp*1000) < (Date.now()+60000)){ forceRelogin("บัตร LINE หมดอายุ"); return null; }
    loginMsg("กำลังตรวจสิทธิ์…");
    return fetch(CFG.url+"/functions/v1/login",{
      method:"POST", headers:{"Content-Type":"application/json"},
      body: JSON.stringify({id_token:idt})
    }).then(function(r){ return r.json(); });
  }).then(function(res){
    if(!res) return null;
    if(!res.ok){
      var emsg=res.error||"เข้าสู่ระบบไม่สำเร็จ";
      var det=(res.detail&&(res.detail.error_description||res.detail.error))||"";
      if(/ปฏิเสธ token|expire/i.test(emsg+" "+det)){ forceRelogin("บัตร LINE ใช้ไม่ได้"); return null; }
      throw new Error(emsg+(det?" — "+det:""));
    }
    if(res.status==="pending"){
      loginMsg("บัญชีนี้ยังไม่ได้รับอนุญาต — แจ้งเจ้าของให้เปิดใช้งานให้ในหน้าตั้งค่า");
      return null;
    }
    AUTH.token=res.token; AUTH.exp=res.expires_at;
    me={id:res.employee.id, name:res.employee.name, nickname:res.employee.nickname, role:res.employee.role};
    saveSession();
    try{ sessionStorage.removeItem(RELOGIN_FLAG); }catch(_){}
    loginMsg("กำลังโหลดข้อมูล…");
    return bootstrap().then(function(){ loginMsg(""); enterApp(); });
  }).catch(function(e){
    clearSession();
    loginMsg("เข้าไม่ได้ — "+(e&&e.message?e.message:e),1);
  });
}

/* =====================================================================
   ผูกเครื่อง (v40 · 22 ต.ค. 2569) — ยืนยัน LINE ครั้งแรกครั้งเดียว แล้วจำเครื่อง
   Why: แอปบนหน้าจอ (PWA) พอบัตรผ่านหมดต้องเด้งไป LINE แล้ว LINE ไม่เด้งกลับเข้าแอป (iPhone ค้างใน Safari)
   คุณหลิงเคาะ: ไม่มี PIN · 1 คน = 1 เครื่อง · ไม่หมดอายุเอง · เปิดแอปทุกครั้งเซิร์ฟเวอร์เช็คว่าเครื่องยังไม่ถูกยกเลิก
   - เครื่องเก็บ "รหัสเครื่อง" สุ่ม 64 ตัวไว้ใน localStorage · เซิร์ฟเวอร์เก็บแค่ sha256
   - เปิดแอป → Edge Function `device` (action session) เช็คเครื่อง → ได้บัตรผ่าน 12 ชม. (ต่ออายุเองเงียบๆ)
   - บัตรผ่านมี claim dev → ฐานข้อมูลเช็คทุกคำขอ (app_emp_id) ยกเลิกปุ๊บใช้ไม่ได้ทันที
   - ผูกครั้งแรก: เปิดหน้า LINE (liff.line.me?pair=…) → หน้า LINE ขึ้นรหัส 6 ตัว → กรอกในแอป
     ถ้าหน้า LINE เปิดในที่เก็บข้อมูลเดียวกับแอป (Android บางรุ่น) ผูกให้เองไม่ต้องกรอก
   ===================================================================== */
var DEV_KEY="rc-device", DEV_PEND="rc-device-pending", DEV_PILOT="rc-bind-pilot", PAIR_SS="rc-pair";
var DEV_ON=false, DEV_CHECKED=0, DEV_MODE={mode:"off", legacy_off:false};
var DEV_MSG={
  off:"ระบบผูกเครื่องยังไม่เปิด — เข้าด้วย LINE แบบเดิมไปก่อน",
  not_open:"ช่วงนี้ยังทดลองเฉพาะเจ้าของกับแอดมิน — เข้าด้วย LINE แบบเดิมไปก่อน",
  pending:"บัญชีนี้ยังไม่ได้รับอนุญาต — แจ้งเจ้าของให้เปิดใช้งานให้ในหน้าตั้งค่า",
  pair_used:"รหัสนี้ใช้ไปแล้ว — กดยืนยัน LINE ใหม่อีกครั้ง",
  no_pair:"ยังไม่ได้ยืนยัน LINE หรือรหัสนี้ไม่ใช่ของเครื่องนี้ — กดยืนยัน LINE ใหม่",
  expired:"รหัสหมดอายุ (เกิน 5 นาที) — กดยืนยัน LINE ใหม่",
  locked:"กรอกรหัสผิดเกิน 5 ครั้ง — กดยืนยัน LINE ใหม่",
  line_rejected:"LINE ไม่ยืนยันตัวตน — ลองใหม่อีกครั้ง",
  revoked:"เครื่องนี้ถูกยกเลิกแล้ว — กดยืนยัน LINE เพื่อผูกเครื่องใหม่",
  unknown:"ไม่พบเครื่องนี้ในระบบ — กดยืนยัน LINE เพื่อผูกเครื่องใหม่",
  no_session:"บัตรผ่านหมดอายุ — ออกแล้วเข้าใหม่อีกครั้ง",
  revoked_relogin:"เจ้าของเพิ่งยกเลิกเครื่องของคุณ — กด “ออก” แล้วยืนยัน LINE ผูกเครื่องใหม่",
  bad_input:"ข้อมูลไม่ครบ ลองใหม่อีกครั้ง",
  server:"เซิร์ฟเวอร์ขัดข้อง ลองใหม่อีกครั้ง"
};
function devErr(r){ return DEV_MSG[(r&&r.error)||"server"] || ("ผูกเครื่องไม่สำเร็จ ("+String((r&&r.error)||"?").slice(0,30)+")"); }
function devGet(){ try{ var s=localStorage.getItem(DEV_KEY); return /^[0-9a-f]{64}$/.test(s||"") ? s : null; }catch(e){ return null; } }
function devSet(s){ try{ localStorage.setItem(DEV_KEY, s); }catch(e){} }
function devClear(){ try{ localStorage.removeItem(DEV_KEY); }catch(e){} }
function randHex(n){
  var a=new Uint8Array(n); crypto.getRandomValues(a);
  return Array.prototype.map.call(a, function(b){ return ("0"+b.toString(16)).slice(-2); }).join("");
}
/* คำขอผูกที่ค้างอยู่ (pair + รหัสเครื่องที่จะใช้) อายุ 10 นาที */
function devPendGet(){
  try{
    var p=JSON.parse(localStorage.getItem(DEV_PEND)||"null");
    if(p && /^[0-9a-f]{32}$/.test(p.pair||"") && /^[0-9a-f]{64}$/.test(p.secret||"") && p.at > Date.now()-600000) return p;
  }catch(e){}
  return null;
}
function devPendClear(){ try{ localStorage.removeItem(DEV_PEND); }catch(e){} }
/* ชื่อเครื่องไว้โชว์เจ้าของ/Telegram — บอกแค่ชนิดเครื่อง ไม่เก็บอะไรระบุตัวคน */
function devLabel(){
  var u=navigator.userAgent||"";
  var os=/iPhone/.test(u)?"iPhone":/iPad/.test(u)?"iPad":/Android/.test(u)?"Android":/Windows/.test(u)?"Windows":/Macintosh/.test(u)?"Mac":"เครื่องอื่น";
  var m=(os==="Android") ? u.match(/Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/|\))/) : null;
  var model=(m && m[1] && m[1]!=="K") ? " "+m[1].trim() : "";
  var app=(window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone ? " · แอปบนหน้าจอ" : "";
  return (os+model+app).slice(0,60);
}
function devApi(body, token){
  var h={"Content-Type":"application/json", apikey:CFG.key};
  if(token) h.Authorization="Bearer "+token;
  return fetch(CFG.url+"/functions/v1/device", {method:"POST", headers:h, body:JSON.stringify(body)})
    .then(function(r){ return r.json().catch(function(){ return {ok:false, error:"server"}; }); });
}
function devRetryBtn(on, fn){
  var b=$("devRetry"); b.classList.toggle("hidden", !on);
  b.onclick=function(){ b.classList.add("hidden"); fn(); };
}
/* เข้าแอปด้วยบัตรผ่านแบบผูกเครื่อง — ไม่เก็บลง rc-trip-session
   Why: เปิดแอปครั้งหน้าต้องถามเซิร์ฟเวอร์ทุกครั้ง (คุณหลิงเคาะ) ห้ามเข้าเองจากบัตรที่เก็บในเครื่อง */
function devEnter(r){
  DEV_ON=true; DEV_CHECKED=Date.now();
  clearSession();
  var e=r.employee||{};
  return enterWith({token:r.token, exp:r.expires_at, me:{id:e.id, name:e.name, nickname:e.nickname, role:e.role}})
    .catch(function(err){
      toast("โหลดข้อมูลไม่สำเร็จ — "+(err&&err.message?err.message:err));
    });
}
/* เปิดแอป: เครื่องนี้ผูกไว้แล้ว → ถามเซิร์ฟเวอร์ก่อนทุกครั้ง */
var DEV_SESS_BUSY=false;
function devSession(sec){
  if(DEV_SESS_BUSY) return;   /* focus + visibilitychange มาพร้อมกันได้ กันยิงซ้ำ */
  DEV_SESS_BUSY=true;
  loginMsg("กำลังเข้าสู่ระบบ…");
  devApi({action:"session", secret:sec}).then(function(r){
    DEV_SESS_BUSY=false;
    if(r && r.ok){ loginMsg(""); return devEnter(r); }
    var er=r&&r.error;
    if(er==="revoked" || er==="unknown"){
      devClear();
      loginMsg(devErr(r),1);
      return devModeCheck().then(legacyStart);
    }
    /* เจ้าของปิดระบบผูกเครื่อง / ถอยกลับเป็นช่วงทดลอง → ใช้ LINE แบบเดิม (ไม่ลบรหัสเครื่อง เปิดใหม่แล้วใช้ต่อได้) */
    if(er==="off" || er==="not_open"){ return devModeCheck().then(legacyStart); }
    loginMsg(devErr(r),1);
    devRetryBtn(true, function(){ devSession(sec); });
  }, function(){
    DEV_SESS_BUSY=false;
    loginMsg("ต่อเน็ตไม่ได้ — เช็คอินเทอร์เน็ตแล้วแตะ “ลองใหม่”",1);
    devRetryBtn(true, function(){ devSession(sec); });
  });
}
/* ระหว่างใช้แอป: บัตรใกล้หมด หรือกลับมาเปิดแอปหลังพักไว้นาน → ถามเซิร์ฟเวอร์ใหม่ */
function devRefresh(){ /* ระบบใหม่: เครื่อง/ล็อกอินอยู่ที่แอปหลัก (rc-core) */ }

document.addEventListener("visibilitychange", function(){ if(!document.hidden) devRefresh(false); });
setInterval(function(){ devRefresh(false); }, 300000);

/* สวิตช์จากเซิร์ฟเวอร์ — ตัดสินว่าจะโชว์ปุ่มผูกเครื่อง / ปุ่ม LINE แบบเดิม */
function devModeCheck(){
  return devApi({action:"mode"}).then(function(r){
    if(r && r.mode) DEV_MODE={mode:r.mode, legacy_off:!!r.legacy_off};
  }, function(){}).then(devPaintLogin);
}
/* ช่วงทดลอง ปุ่มผูกเครื่องโชว์เฉพาะเครื่องที่เปิดลิงก์ ?bind=1 (เจ้าของ+แอดมิน) — คนอื่นเห็นหน้าเดิมทุกอย่าง */
function devPilotFlag(){
  if(/[?&]bind=1\b/.test(location.search)){ try{ localStorage.setItem(DEV_PILOT,"1"); }catch(e){} return true; }
  try{ return localStorage.getItem(DEV_PILOT)==="1"; }catch(e){ return false; }
}
function devPaintLogin(){
  var show = DEV_MODE.mode==="all" || (DEV_MODE.mode==="pilot" && devPilotFlag());
  $("devBox").classList.toggle("hidden", !show);
  /* แอปบนหน้าจอ: ปุ่ม LINE แบบเดิมใช้ไม่ได้อยู่แล้ว (LINE ไม่เด้งกลับเข้าแอป) มีปุ่มผูกเครื่องก็ซ่อนไปเลย
     คุณหลิงขอ 23 ต.ค. 69 · แท็บเบราว์เซอร์ธรรมดา (เช่น คอม) ยังเห็นปุ่ม LINE เหมือนเดิม */
  var standalone=(window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone===true;
  $("lineBtn").classList.toggle("hidden", !!DEV_MODE.legacy_off || (show && standalone));
  $("devCodeBox").classList.toggle("hidden", !(show && devPendGet()));
}
/* ทางเดิม: บัตรผ่าน LINE ในเครื่อง → ถ้าไม่มีลองเข้า LINE เงียบๆ (ปิดทางเดิมแล้ว = ข้าม) */
function legacyStart(){
  if(DEV_MODE.legacy_off){ clearSession(); return; }
  var s=loadSession();
  if(s){
    enterWith(s).then(function(){
      /* บัตรเก่าออกก่อนเจ้าของกดยกเลิกเครื่องคนนี้ → ฐานข้อมูลไม่รู้จักแล้ว (ไม่เห็นแม้แต่ชื่อตัวเอง)
         ทิ้งบัตรแล้วเริ่มใหม่ = ต้องยืนยัน LINE ใหม่ */
      if(me && !DB.emp.some(function(e){ return e.id===me.id; })){ clearSession(); location.reload(); }
    }, function(err){
      /* 24 ต.ค. 69 — คุณหลิง: "ไม่ได้ใช้เกิน 30 นาที เปิดแอปแล้วเด้งไปหน้า LINE ก่อน"
         Why: พักแอปนาน มือถือปลุกแอปขึ้นมาใหม่ตอนเน็ตยังไม่พร้อม โหลดข้อมูลรอบแรกล้ม
              โค้ดเดิมโยนบัตรผ่านทิ้งทุกกรณี แล้วส่งไปหน้า LINE ทั้งที่บัตรยังใช้ได้อีกหลายวัน
         ทิ้งบัตรเฉพาะตอนคลาวด์บอกว่าบัตรใช้ไม่ได้จริง (401 / JWT) นอกนั้นลองโหลดใหม่ในแอป */
      var m=String((err&&err.message)||err||"");
      if(/^\[401\]|jwt|PGRST30/i.test(m)){ setBusy(false); clearSession(); lineLogin({silent:true}); return; }
      legacyRetry(s, 1);
    });
    return;
  }
  lineLogin({silent:true});
}
function legacyRetry(s, n){
  setBusy(true);
  setTimeout(function(){
    bootstrap().then(function(){ setBusy(false); buildTabs(); render(); }, function(err){
      var m=String((err&&err.message)||err||"");
      if(/^\[401\]|jwt|PGRST30/i.test(m)){ clearSession(); location.reload(); return; }
      if(n<3){ legacyRetry(s, n+1); return; }
      setBusy(false);
      toast("ต่อเน็ตไม่ได้ — เช็คอินเทอร์เน็ต แล้วดึงหน้าลงเพื่อโหลดใหม่", 6000);
    });
  }, 1500*n);
}
/* ปุ่ม "ยืนยัน LINE ผูกเครื่องนี้" */
function devStart(){ /* ระบบใหม่: เครื่อง/ล็อกอินอยู่ที่แอปหลัก (rc-core) */ }

/* กรอกรหัส 6 ตัว → ผูกเครื่อง */
function devBindCode(){
  var p=devPendGet();
  if(!p){ loginMsg("รหัสหมดเวลาแล้ว — กด “ยืนยัน LINE ผูกเครื่องนี้” ใหม่",1); return; }
  var code=($("devCode").value||"").replace(/\D/g,"");
  if(code.length!==6){ loginMsg("กรอกรหัสให้ครบ 6 ตัว",1); $("devCode").focus(); return; }
  var b=$("devCodeOk"); b.disabled=true; b.textContent="⏳ กำลังผูกเครื่อง…";
  devApi({action:"bind", pair:p.pair, code:code, secret:p.secret, label:devLabel()}).then(function(r){
    b.disabled=false; b.textContent="ผูกเครื่อง";
    if(r && r.ok){
      devSet(p.secret); devPendClear();
      $("devCodeBox").classList.add("hidden");
      loginMsg("");
      toast("ผูกเครื่องเรียบร้อย ครั้งต่อไปแตะไอคอนเข้าได้เลย", 4000);
      return devEnter(r);
    }
    if(r && r.error==="wrong_code"){
      loginMsg("รหัสไม่ถูก"+(r.left>0?" (กรอกได้อีก "+r.left+" ครั้ง)":" — กดยืนยัน LINE ใหม่"),1);
      return;
    }
    if(r && /^(expired|locked|pair_used)$/.test(r.error||"")) devPendClear();
    loginMsg(devErr(r),1);
  }, function(){
    b.disabled=false; b.textContent="ผูกเครื่อง";
    loginMsg("ต่อเน็ตไม่ได้ — ลองกดผูกเครื่องอีกครั้ง",1);
  });
}
/* หน้า LINE ที่เปิดจากปุ่มผูกเครื่อง — จำ pair ไว้ก่อน LIFF ตัด query ทิ้ง (เด้งไปล็อกอิน LINE แล้วกลับมาก็ยังอยู่) */
function pairCapture(){
  var q=location.search||"", m=q.match(/[?&]pair=([0-9a-f]{32})(?:&|$)/);
  if(!m){
    var st=q.match(/[?&]liff\.state=([^&]+)/);
    if(st){ try{ m=decodeURIComponent(st[1]).match(/[?&]pair=([0-9a-f]{32})(?:&|$)/); }catch(e){} }
  }
  if(m){ try{ sessionStorage.setItem(PAIR_SS, JSON.stringify({pair:m[1], at:Date.now()})); }catch(e){} }
  try{
    var s=JSON.parse(sessionStorage.getItem(PAIR_SS)||"null");
    if(s && /^[0-9a-f]{32}$/.test(s.pair||"") && s.at > Date.now()-600000) return s.pair;
  }catch(e){}
  return null;
}
function pairPage(pair){
  $("lineBtn").classList.add("hidden");
  loginMsg("กำลังยืนยันตัวตนกับ LINE…");
  if(typeof liff==="undefined"){ loginMsg("โหลดตัวเชื่อม LINE ไม่ได้ ลองเปิดใหม่อีกครั้ง",1); return; }
  liffReady().then(function(){
    if(!liff.isLoggedIn()){ liff.login(); return null; }
    var idt=liff.getIDToken();
    if(!idt){ forceRelogin("LINE ไม่ได้ส่งบัตรประจำตัวมา"); return null; }
    var dec=null; try{ dec=liff.getDecodedIDToken(); }catch(_){}
    if(dec && dec.exp && (dec.exp*1000) < (Date.now()+60000)){ forceRelogin("บัตร LINE หมดอายุ"); return null; }
    return devApi({action:"confirm", id_token:idt, pair:pair});
  }).then(function(r){
    if(!r) return;
    if(r.error==="line_rejected"){ forceRelogin("บัตร LINE ใช้ไม่ได้"); return; }
    try{ sessionStorage.removeItem(PAIR_SS); sessionStorage.removeItem(RELOGIN_FLAG); }catch(e){}
    if(/[?&]pair=/.test(location.search)){ try{ history.replaceState({}, "", location.pathname); }catch(e){} }
    if(!r.ok){ loginMsg(devErr(r),1); return; }
    /* หน้า LINE นี้ใช้ที่เก็บข้อมูลเดียวกับแอป (คำขอค้างตรงกัน) → ผูกให้เลยไม่ต้องกรอก */
    var p=devPendGet();
    if(p && p.pair===pair){
      return devApi({action:"bind", pair:p.pair, code:r.code, secret:p.secret, label:devLabel()}).then(function(b){
        if(b && b.ok){
          devSet(p.secret); devPendClear();
          loginMsg("ผูกเครื่องเรียบร้อย ✅ กลับไปแตะไอคอนแอปได้เลย");
          return;
        }
        pairShow(r);
      }, function(){ pairShow(r); });
    }
    pairShow(r);
  }).catch(function(e){
    loginMsg("ยืนยันไม่สำเร็จ — "+(e&&e.message?e.message:e),1);
  });
}
function pairShow(r){
  loginMsg("");
  $("devShowHi").textContent="สวัสดี "+(r.name||"")+" · รหัสผูกเครื่องของคุณคือ";
  $("devShowCode").textContent=r.code;
  $("devShow").classList.remove("hidden");
}
/* ผูกจากในแอป (เข้า LINE แบบเดิมอยู่แล้ว) — ไม่ต้องไปหน้า LINE อีก */
function devBindSession(){
  if(PRV&&PRV.on){ prvWarn(); return; }
  var sec=randHex(32);
  devApi({action:"bind_session", secret:sec, label:devLabel()}, AUTH.token).then(function(r){
    if(r && r.ok){
      devSet(sec); DEV_ON=true; DEV_CHECKED=Date.now(); clearSession();
      AUTH.token=r.token; AUTH.exp=r.expires_at;
      toast("ผูกเครื่องนี้แล้ว ครั้งต่อไปแตะไอคอนเข้าได้เลย", 4000);
      DEV_LIST_AT=0; render();
      return;
    }
    toast(devErr(r), 4000);
  }, function(){ toast("ต่อเน็ตไม่ได้ ลองใหม่อีกครั้ง"); });
}
function devCanBindHere(){
  if(DEV_ON || devGet() || !me || DEV_MODE.legacy_off) return false;
  return DEV_MODE.mode==="all" || (DEV_MODE.mode==="pilot" && isStaff(me));
}
/* หน้าตั้งค่า › เครื่องที่ผูก — แอดมินดูได้ · เจ้าของยกเลิก/เปลี่ยนสวิตช์ได้ (ฐานข้อมูลเช็คสิทธิ์ซ้ำ) */
var DEV_LIST=null, DEV_LIST_AT=0, DEV_LIST_BUSY=false, DEV_SW_DIRTY=false, DEV_SHOW_OLD=false;
function devFmt(t){
  if(!t) return "–";
  var d=new Date(t); if(isNaN(d)) return "–";
  return d.getDate()+"/"+(d.getMonth()+1)+"/"+(d.getFullYear()+543-2500)+" "+("0"+d.getHours()).slice(-2)+":"+("0"+d.getMinutes()).slice(-2);
}
function devPaintBlock(){ lgDevBlock(); }

/* id เครื่องนี้ = claim dev ในบัตรผ่าน (มีเฉพาะตอนเข้าด้วยเครื่องที่ผูก) */
function devMyId(){
  try{
    var p=String(AUTH.token||"").split(".")[1]||""; p=p.replace(/-/g,"+").replace(/_/g,"/");
    while(p.length%4) p+="=";
    return JSON.parse(atob(p)).dev||null;
  }catch(e){ return null; }
}
/* แถว "เครื่องนี้" — บอกตามจริงว่าผูกแล้วจะเป็นเครื่องที่เท่าไร หรือเครื่องไหนจะหลุด (v41: เจ้าของ/แอดมิน 3 · คนขับ 1) */
function devPaintMine(){
  var mine=$("devMine"); if(!mine) return;
  if(DEV_ON){ mine.innerHTML='<span class="pill t1">✅ เครื่องนี้ผูกแล้ว</span>'; return; }
  if(!devCanBindHere()){ mine.innerHTML='<span class="hint">เครื่องนี้ยังไม่ได้ผูก</span>'; return; }
  var lim=(DEV_LIST&&DEV_LIST.limits) ? (isStaff(me)?DEV_LIST.limits.staff:DEV_LIST.limits.driver) : (isStaff(me)?3:1);
  var act=((DEV_LIST&&DEV_LIST.devices)||[]).filter(function(d){ return d.emp_id===me.id && !d.revoked_at; });
  var hint;
  if(!DEV_LIST) hint="";
  else if(act.length<lim) hint="จะเป็นเครื่องที่ "+(act.length+1)+" ของคุณ (สูงสุด "+lim+" เครื่อง) · เครื่องเดิมใช้ได้ต่อ";
  else {
    var old=act.slice().sort(function(a,b){ return ms(a.last_seen_at||a.created_at)-ms(b.last_seen_at||b.created_at); })[0];
    hint="⚠️ ครบ "+lim+" เครื่องแล้ว ผูกเครื่องนี้ เครื่อง “"+(old.label||"–")+"” (ไม่ได้ใช้นานที่สุด) จะหลุด";
  }
  mine.innerHTML='<button class="btn primary" id="devMineBind">ผูกเครื่องนี้</button><span class="hint" id="devMineHint"></span>';
  $("devMineHint").textContent=hint;
  $("devMineBind").onclick=devBindSession;
}
function devPaintList(){
  var owner=isOwner(me), box=$("devList"), myDev=DEV_ON?devMyId():null;
  devPaintMine();
  /* เจ้าของเลือกค้างไว้แล้วยังไม่กดบันทึก → ห้ามเขียนทับ
     Why: 23 ต.ค. 69 เลือก "ทดลอง" ระหว่างรายการเครื่องยังโหลด กล่องเด้งกลับเป็น "ปิด" แล้วบันทึกไม่เปลี่ยนอะไร */
  if(!DEV_SW_DIRTY){ $("devModeSel").value=DEV_MODE.mode; $("devLegacySel").value=DEV_MODE.legacy_off?"1":"0"; }
  /* เครื่องที่หลุดแล้วซ่อนไว้ก่อน กดปุ่มถึงจะเห็นประวัติ — คุณหลิงขอ 23 ต.ค. 69 (รายการยาวจนหาเครื่องที่ใช้อยู่ไม่เจอ) */
  var all=(DEV_LIST&&DEV_LIST.devices)||[];
  var nOld=all.filter(function(d){ return d.revoked_at; }).length;
  var ds=DEV_SHOW_OLD ? all : all.filter(function(d){ return !d.revoked_at; });
  var oldBtn=nOld ? '<div><button class="btn sm ghost" id="devOldToggle">'+(DEV_SHOW_OLD?"ซ่อนเครื่องที่หลุดแล้ว":"ดูเครื่องที่หลุดแล้ว ("+nOld+")")+'</button></div>' : '';
  if(!ds.length){
    box.innerHTML='<p class="hint" style="margin:0">ยังไม่มีเครื่องที่ใช้อยู่</p>'+oldBtn;
    devOldBind(); return;
  }
  box.innerHTML=ds.map(function(d,i){
    var who=esc(emp(d.emp_id).nickname||emp(d.emp_id).name||"?");
    var why=d.revoke_reason==="owner" ? "เจ้าของยกเลิก ("+esc(emp(d.revoked_by).name||"?")+")"
          : d.revoke_reason==="self" ? "ออกจากระบบเอง" : "เปลี่ยนเครื่อง";
    var st = d.revoked_at
      ? '<span class="hint">หลุดแล้ว '+devFmt(d.revoked_at)+' · '+why+'</span>'
      : '<span class="pill t1">ใช้อยู่</span>';
    return '<div class="row" style="justify-content:space-between; border-bottom:1px solid var(--line); padding:6px 0">'+
      '<div style="min-width:0"><b>'+who+'</b> · '+esc(d.label||"–")+(myDev && d.id===myDev ? ' <span class="pill t3">เครื่องนี้</span>' : '')+'<br>'+
      '<span class="hint">ผูก '+devFmt(d.created_at)+' · เปิดล่าสุด '+devFmt(d.last_seen_at)+'</span><br>'+st+'</div>'+
      (owner && !d.revoked_at ? '<button class="btn sm" data-devrev="'+i+'">ยกเลิกเครื่อง</button>' : '')+
      '</div>';
  }).join("")+oldBtn;
  Array.prototype.forEach.call(box.querySelectorAll("[data-devrev]"), function(b){
    b.onclick=function(){ devRevoke(ds[+b.getAttribute("data-devrev")]); };
  });
  devOldBind();
}
function devOldBind(){
  var b=$("devOldToggle"); if(b) b.onclick=function(){ DEV_SHOW_OLD=!DEV_SHOW_OLD; devPaintList(); };
}
function devRevoke(d){
  if(!d) return;
  var who=emp(d.emp_id).nickname||emp(d.emp_id).name||"?";
  askChoice({
    title:"ยกเลิกเครื่องของ "+who+" ?",
    body:esc(d.label||"")+"<br>เครื่องนี้จะใช้แอปไม่ได้ทันที ต้องยืนยัน LINE ผูกเครื่องใหม่ (เครื่องอื่นของคนนี้ใช้ต่อได้) · ระบบแจ้ง Telegram ว่าใครเป็นคนยกเลิก",
    yes:"ยกเลิกเครื่องนี้", no:"ไม่ยกเลิก",
    onYes:function(){
      /* v41: ยกเลิกทีละเครื่อง (เดิม device_revoke ยกเลิกทุกเครื่องของคนนั้น) */
      rest("rpc/device_revoke_one",{method:"POST", body:{p_device:d.id}}).then(function(r){
        if(r && r.ok){
          toast("ยกเลิกเครื่องของ "+who+" แล้ว");
          if(DEV_ON && d.id===devMyId()){ devClear(); location.reload(); return; }
        } else toast("ไม่มีเครื่องที่ใช้อยู่แล้ว");
        DEV_LIST_AT=0; devPaintBlock();
      }, function(e){ toast("ยกเลิกไม่สำเร็จ — "+(e&&e.message?e.message:e)); });
    },
    onNo:function(){}
  });
}
function devSwitchSave(){
  var m=$("devModeSel").value, lo=$("devLegacySel").value==="1";
  if(lo && m!=="all"){ toast("ปิดล็อกอินแบบเดิมได้เมื่อเปิดผูกเครื่องให้ทุกคนแล้วเท่านั้น", 4000); return; }
  askChoice({
    title:"เปลี่ยนสวิตช์ผูกเครื่อง ?",
    body:"ผูกเครื่อง: <b>"+esc($("devModeSel").selectedOptions[0].text)+"</b><br>ล็อกอิน LINE แบบเดิม: <b>"+(lo?"ปิด":"ยังใช้ได้")+"</b>"+
         (lo?"<br>⚠️ คนที่ยังไม่ผูกเครื่องจะต้องยืนยัน LINE ผูกเครื่องก่อนใช้ต่อ":"")+"<br>ระบบแจ้ง Telegram ทุกครั้ง",
    yes:"บันทึก", no:"ไม่เปลี่ยน",
    onYes:function(){
      rest("rpc/device_config_set",{method:"POST", body:{p_mode:m, p_legacy_off:lo}}).then(function(){
        /* ล้างได้เฉพาะเมื่อกล่องยังเป็นค่าที่เพิ่งบันทึก — ถ้าเลือกใหม่ระหว่างรอ ให้คงค่าที่เลือกใหม่ไว้ */
        if($("devModeSel").value===m && ($("devLegacySel").value==="1")===lo) DEV_SW_DIRTY=false;
        toast("บันทึกสวิตช์แล้ว"); DEV_LIST_AT=0; devPaintBlock();
      }, function(e){ toast("บันทึกไม่สำเร็จ — "+(e&&e.message?e.message:e)); });
    },
    onNo:function(){}
  });
}

/* ---------- ดึงข้อมูลทั้งหมดลงมาไว้ในเครื่องครั้งเดียว ---------- */
function bootstrap(){
  /* คนขับดูได้แค่งานตัวเองอยู่แล้ว (หน้าหลัก · เติมน้ำมัน · ยอดของฉัน)
     ไม่มีเหตุผลให้รอโหลดงานของทั้งบริษัท — เปิดแอปเร็วขึ้นมาก และประหยัดโควตา Egress ด้วย
     ไม่ใส่เงื่อนไขวันที่ เพราะหน้า "สรุปรายปี" ต้องใช้งานย้อนหลังทั้งปี */
  var mine = (me && !isStaff(me)) ? "&emp_id=eq."+me.id : "";
  return Promise.resolve(lgRows()).then(function(a){
    DB.emp   = a[0].map(rowEmp);
    DB.truck = a[1].map(rowTruck);
    DB.mats  = a[2].map(function(m){ return m.name; });
    DB.rate  = a[3].map(rowRate);
    DB.job   = a[4].map(rowJob).reverse();   /* หน้าจอคาดว่าเรียงเก่า→ใหม่ */
    DB.fuel  = a[5].map(rowFuel).reverse();
    DB.stop  = (a[9]||[]).map(rowStop);
    /* ระยะตามถนน (v28) ใช้ได้เฉพาะตอนพิกัดทั้งสายยังเหมือนตอนที่ฐานข้อมูลคำนวณ — จำลายเซ็นไว้ */
    DB.job.forEach(function(j){ j._roadSig = roadSig(j); });
    var swapF={}; (a[15]||[]).forEach(function(s){ if(!swapF[s.row_id]) swapF[s.row_id]=s.field; });
    DB.job.forEach(function(j){ if(swapF[j.id]) j._swapField=swapF[j.id]; });
    DB.fixOpen = {};
    (a[10]||[]).forEach(function(f){ DB.fixOpen[f.job_id] = f; });
    DB.places = (a[11]||[]).map(rowPlace);
    DB.marks = (a[12]||[]).map(function(r){ return {id:r.id, d:r.d, emp:r.emp_id||null, kind:r.kind}; });
    DB.mconf = {}; (a[13]||[]).forEach(function(r){ DB.mconf[r.ym]={at:r.confirmed_at, by:r.by_emp}; });
    var fl=(a[14]||[])[0];
    DB.fuelLatest = (fl && num(fl.price,0)>0) ? {price:num(fl.price,0), date:fl.fuel_date} : null;

    DB.absent={};
    a[6].forEach(function(x){
      DB.absent[x.emp_id]=DB.absent[x.emp_id]||{};
      DB.absent[x.emp_id][x.ym]=x.days;
    });

    var S={}; a[7].forEach(function(s){ S[s.key]=s.value; });
    DB.set={ allow:num(S.allowance_per_month,3000), deduct:num(S.deduct_per_absent_day,100),
             night:num(S.night_rate_default,200), fuelPrice:num(S.fuel_price_default,31.94),
             general:num(S.general_day_rate,300),
             genTrip:num(S.general_trip_rate,50),
             stopRate:num(S.stop_rate,100),
             tankPrice:num(S.tank_price,36.30),
             imgq: S.image_quality || "ประหยัด",
             rv2: rv2Clean(S.rate_v2) };
    DB.tg={ token:(S.telegram&&S.telegram.token)||"", chat:(S.telegram&&S.telegram.chat_id)||"", log:[] };
    DB.lastTruck = S.last_truck || {};
    DB.rot={};
    (a[8]||[]).forEach(function(r){ if(r.deg) DB.rot[r.path]=r.deg; });
    DB.sizes = (S.truck_sizes && S.truck_sizes.length) ? S.truck_sizes : SIZES.slice();
    setTimeout(noFill,3000);
    return signPhotos();
  }).then(takeSnapshot);
}

/* จำไว้ว่าลิงก์ชั่วคราวใบนี้มาจาก path ไหนในถัง — ตอนหมุนรูปต้องรู้ว่าจะบันทึกทับใคร */
function signFill(ps){
  return (ps||[]).map(function(p){
    if(LG.refUrl[p]){ ROTPATH[LG.refUrl[p]]=p; return LG.refUrl[p]; }      /* เพิ่งถ่ายในเครื่องนี้ */
    if(!RC.photoOk(p)) return null;
    var t=PH+p; ROTPATH[t]=p; return t;                                    /* ตั๋วรูป — ตัวรูปโหลดตอนโผล่บนจอ (phSet) */
  }).filter(Boolean);
}
/* ---------- โหลดรูปเฉพาะที่เห็น (11 ธ.ค. 69 — คุณหลิงแจ้งเข้าแอปช้า) ----------
   Why: เดิมเปิดแอปแล้วต้องรอโหลดรูปเต็มใบของ 7 วันให้ครบก่อน (วัดจริง 217 รูป 7.7 MB) ปุ่มถึงจะใช้ได้
   ตอนนี้รายการถือแค่ "ตั๋ว" (rcph:<path>) จำนวนรูปถูกทันที · <img> ไปขอไฟล์จริงตอนใกล้โผล่บนจอ · rc-core จำไฟล์ไว้ในเครื่อง */
var PH="rcph:";
var PH_GIF="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
var PH_IO=typeof IntersectionObserver==="function" ? new IntersectionObserver(function(es){
  es.forEach(function(e){
    if(!e.isIntersecting) return;
    var tr=e.target.closest && e.target.closest(".car-track");             /* แถวเลื่อนข้าง: ใบแรกโผล่ = เตรียมใบข้าง ๆ ไว้เลย */
    (tr ? Array.prototype.slice.call(tr.querySelectorAll("img[data-ph]")) : [e.target]).forEach(phLoad);
  });
},{rootMargin:"500px 0px"}) : null;
function phSet(im, src){
  if(String(src).indexOf(PH)!==0){ im.src=src; return; }
  im.setAttribute("data-ph", src); im.classList.add("ph-wait"); im.src=PH_GIF;
  if(PH_IO) PH_IO.observe(im); else phLoad(im);
}
function phLoad(im, again){
  var t=im.getAttribute("data-ph"); if(!t || (im._ph && again!==true)) return;
  im._ph=1; if(PH_IO) PH_IO.unobserve(im);
  var n=im._phN=(im._phN||0)+1, path=t.slice(PH.length), done=false;   /* รอบโหลดของรูปนี้ · ผลของรอบเก่าที่มาทีหลัง = ทิ้ง */
  var fail=function(){
    if(!im.isConnected){ im._ph=0; return; }
    if(again!==true){ setTimeout(function(){ if(n!==im._phN) return; if(im.isConnected) phLoad(im, true); else im._ph=0; }, 3000); return; }   /* เน็ตสะดุด: ลองให้อีกครั้ง · ยังไม่ได้ = แตะรูปเพื่อเปิดใหม่ */
    im.classList.remove("ph-wait"); im.classList.add("ph-bad"); im.title="โหลดรูปไม่ได้ แตะเพื่อลองใหม่";
  };
  var finish=function(ok, u){
    if(done) return; done=true; clearTimeout(tm);
    if(n!==im._phN) return;
    if(!ok){ if(u) RC.photoDrop(path, u); return fail(); }
    if(im.closest("#lbBox")) im.addEventListener("load", function(){ if(n===im._phN) lbPaint(); }, {once:true});
    im.src=u; im.classList.remove("ph-wait");
  };
  var got=null, tm=setTimeout(function(){ finish(false, got); }, 25000);   /* ทั้งขั้นตอน (บัตร+ดาวน์โหลด+ถอดรหัส) ไม่จบใน 25 วิ = ถือว่าล้ม */
  RC.photoUrl(path).then(function(u){
    got=u; if(done || n!==im._phN) return;
    var pre=new Image();   /* ตัวโหลดของรอบนี้โดยเฉพาะ — ไม่ปนกับรูปรอ (gif) บน <img> */
    pre.onload=function(){ finish(true, u); }; pre.onerror=function(){ finish(false, u); };
    pre.src=u;
  }, function(){ finish(false); });
}
document.addEventListener("click", function(e){
  var im=e.target && e.target.closest && e.target.closest("img.ph-bad[data-ph]"); if(!im) return;
  e.stopPropagation(); e.preventDefault(); im.classList.remove("ph-bad"); im.classList.add("ph-wait"); im.title=""; phLoad(im, true);
}, true);
function phScan(root){ Array.prototype.forEach.call((root||document).querySelectorAll("img[data-ph]:not([src])"), function(im){ phSet(im, im.getAttribute("data-ph")); }); }
function hasLocalShot(arr){ return (arr||[]).some(function(s){ return String(s).indexOf("data:")===0; }); }
function jobPaths(j, out){
  (j._ps||[]).forEach(function(p){out.push(p);}); (j._pe||[]).forEach(function(p){out.push(p);});
  stopsOf(j).forEach(function(t){ (t._p||[]).forEach(function(p){out.push(p);}); });
}
function fuelPaths(f, out){
  (f._pr||[]).forEach(function(p){out.push(p);}); (f._po||[]).forEach(function(p){out.push(p);});
}
/* ใส่ลิงก์ให้รายการ · ข้ามช่องที่มีรูปเพิ่งถ่ายค้างอยู่ (data:) ไม่งั้นรูปที่ยังไม่ซิงก์จะหายจากจอ */
function applyJobShots(j){
  if(!hasLocalShot(j.shots)) j.shots=signFill(j._ps);
  if(!hasLocalShot(j.shotsEnd)) j.shotsEnd=signFill(j._pe);
  stopsOf(j).forEach(function(t){ if(!hasLocalShot(t.shots)) t.shots=signFill(t._p); });
}
function applyFuelShots(f){
  if(!hasLocalShot(f.shots)) f.shots=signFill(f._pr);
  if(!hasLocalShot(f.odoShots)) f.odoShots=signFill(f._po);
}
function signPhotos(){   /* ใส่ตั๋วรูปให้ทุกรายการ ไม่โหลดไฟล์ ไม่รอเน็ต */
  DB.job.forEach(applyJobShots); DB.fuel.forEach(applyFuelShots);
}

/* ---------- หมุนรูป (เจ้าของเลือกวิธีนี้ 1 ก.ย. 2569) ----------
   เก็บแค่ "องศา" ไว้ในตาราง photo_rot ไม่แตะไฟล์ในถังเลย
   Why ไม่หมุนไฟล์จริง: รูปถูกย่อ+บีบอัดตอนถ่ายไปแล้วรอบหนึ่ง (โหมดประหยัด q=0.42)
   ถ้าหมุนแล้วเซฟทับต้องบีบอัดซ้ำ ตัวเลขในบิลจะเบลอลงทุกครั้งที่กด
   ซึ่งขัดกับเหตุผลที่หมุน คืออยากอ่านตัวเลขออก · แถมวิธีนี้หมุนผิดก็หมุนกลับได้ ไม่มีอะไรเสียหาย */
var ROTPATH={};                       /* ลิงก์ชั่วคราว → path ในถัง */
function rotOf(src){ return (DB.rot && DB.rot[ROTPATH[src]]) || 0; }
/* คนขับหมุนได้เฉพาะรูปของตัวเอง (path ขึ้นต้นด้วย id ตัวเอง) เหมือนกติกาของถังรูป
   ฝั่งฐานข้อมูลมี policy prot_write กันไว้อีกชั้น */
function canRot(src){
  if(!me) return false;
  if(isStaff(me)) return true;
  var p=ROTPATH[src];
  return !!p && p.indexOf(me.id+"/")===0;
}
function setRot(src,deg){
  var p=ROTPATH[src]; if(!p || !DB.rot) return false;
  deg=((deg%360)+360)%360;
  if(deg) DB.rot[p]=deg; else delete DB.rot[p];
  save(); repaintRot(src); return true;
}
/* หมุนในกล่องขยายแล้ว รูปใบเดียวกันที่อยู่บนหน้าจอข้างหลังต้องหมุนตามทันที
   Why: ปิดกล่องขยายแล้วหน้าเดิมไม่ได้ถูกวาดใหม่ ถ้าไม่ไล่แก้ให้ จะเห็นรูปเอียงเหมือนเดิม
   แล้วเข้าใจว่าที่กดไปไม่ติด */
function repaintRot(src){
  var d=rotOf(src), all=document.querySelectorAll("img"), i, im;
  for(i=0;i<all.length;i++){
    im=all[i];
    if((im.getAttribute("data-ph")||im.src)!==src) continue;
    if(im.closest && im.closest("#lbBox")) continue;   /* ในกล่องขยาย lbPaint() คุมเอง */
    fitRot(im, d);
  }
}
/* หมุนรูปในกรอบที่มีขนาดตายตัว (รูปย่อในรายการ · การ์ดในหน้ารอใส่ราคา)
   ต้องย่อลงด้วย ไม่งั้นด้านยาวจะทะลุกรอบออกไป */
function fitRot(im,deg){
  if(!deg){ im.style.transform=""; return; }
  var w=im.clientWidth, h=im.clientHeight, f=1;
  if(w&&h) f=Math.min(w/h, h/w);
  im.style.transformOrigin="center center";
  im.style.transform="rotate("+deg+"deg) scale("+f+")";
}
function paintRot(im,src){
  var d=rotOf(src);
  if(!d){ im.style.transform=""; return; }
  var go=function(){ fitRot(im,d); };
  if(im.complete && im.clientWidth) go();
  im.addEventListener("load", go);
}

/* ---------- อัปโหลดรูปที่เพิ่งถ่าย ---------- */
function dataUrlToBlob(d){
  var p=d.split(","), mime=(p[0].match(/:(.*?);/)||[])[1]||"image/jpeg";
  var bin=atob(p[1]), n=bin.length, u=new Uint8Array(n);
  while(n--) u[n]=bin.charCodeAt(n);
  return new Blob([u],{type:mime});
}
function uploadShot(dataUrl){
  if(PRV&&PRV.on){ prvWarn(); return Promise.reject(new Error("โหมดลองดูหน้าจอ")); }
  return lgUpload(dataUrl);
}

/* จำว่ารูปก้อนไหนอัปขึ้นถังไปแล้วได้ path อะไร
   Why ต้องมี: pushShots() อ่านจาก j.shots ซึ่งยังเก็บ data: ไว้เหมือนเดิมหลังอัปเสร็จ
   พอ runSync() วิ่งรอบถัดไป (คนขับบันทึกงานที่ 2 ต่อโดยไม่ปิดแอป) มันจะเจอ data: ก้อนเดิม
   แล้วอัปขึ้นถังใหม่อีกใบ + เติม path เข้า _ps ซ้ำ → รูปเดียวกันโผล่ 2 ใบ กินโควตาฟรีๆ */
var SHOT_UP={};
function shotKey(d){
  /* ไม่ต้องแฮชจริง เอาความยาว + หัว + ท้าย ก็แยกรูปคนละใบได้แน่นอนแล้ว และเร็วกว่ามาก */
  return d.length+"|"+d.slice(0,80)+"|"+d.slice(-80);
}
/* รูปในหน่วยความจำมีสองแบบ: data: คือเพิ่งถ่าย · http คือลิงก์ชั่วคราวของรูปเก่า */
function pushShots(shownArr, pathArr){
  var jobs=[], out=(pathArr||[]).slice();
  function keep(p){ if(p && out.indexOf(p)<0) out.push(p); }
  (shownArr||[]).forEach(function(s){
    if(typeof s!=="string" || s.indexOf("data:")!==0) return;
    var k=shotKey(s);
    if(SHOT_UP[k]){ keep(SHOT_UP[k]); return; }        /* อัปไปแล้ว ใช้ใบเดิม */
    jobs.push(uploadShot(s).then(function(p){ SHOT_UP[k]=p; keep(p); }));
  });
  if(!jobs.length) return Promise.resolve(out);
  return Promise.all(jobs).then(function(){ return out; });
}

/* ---------- บันทึก: ส่งขึ้นเฉพาะแถวที่เปลี่ยนจริง ---------- */
function rowKey(t,o){ return t+":"+o.id; }
function takeSnapshot(){
  SNAP={};
  LISTS.forEach(function(t){
    DB[t].forEach(function(o){ SNAP[rowKey(t,o)]=JSON.stringify(TOROW[t](o)); });
  });
  SNAP._mats   = JSON.stringify(DB.mats);
  SNAP._absent = JSON.stringify(DB.absent);
  SNAP._rot    = JSON.stringify(DB.rot||{});
  SNAP._set    = JSON.stringify([DB.set, DB.lastTruck, DB.sizes]);
}

function save(){
  if(!AUTH.token) return;
  if(PRV&&PRV.on){ prvWarn(); return; }   /* โหมดลองดูหน้าจอ: ไม่ส่งแถวใดขึ้นคลาวด์ */
  if(SYNC_TIMER) clearTimeout(SYNC_TIMER);
  SYNC_TIMER=setTimeout(runSync, 400);
}

function syncBadge(state){
  var el=document.getElementById("syncDot");
  if(!el) return;
  el.className="syncdot "+state;
  el.title = state==="bad" ? "บันทึกขึ้นคลาวด์ไม่สำเร็จ" : (state==="busy" ? "กำลังบันทึก…" : "บันทึกแล้ว");
}

function runSync(){ SYNC_TIMER = null; lgSync(); }


/* ---------- โครงว่างตอนหน้าเว็บเพิ่งเปิด (ยังไม่ล็อกอิน) ---------- */
function load(){
  return {emp:[], truck:[], rate:[], job:[], stop:[], fuel:[], places:[], absent:{}, marks:[], mconf:{}, lastTruck:{}, rot:{}, sizes:SIZES.slice(),
          mats:[], set:{allow:3000, deduct:100, night:200, general:300, genTrip:50, stopRate:100, imgq:"ประหยัด", fuelPrice:31.94, tankPrice:36.30, rv2:null},
          tg:{token:"", chat:"", log:[]}};
}
/* ถามข้อความหนึ่งบรรทัด แบบไม่ใช้ window.prompt
   Why: กล่องเด้งของ Safari มีปุ่ม "ระงับกล่องโต้ตอบ" ถ้าเผลอกด ปุ่มเพิ่มจะตายเงียบทั้งแอป */
function askText(title, hint, cb, pre, okLbl){
  var box=$("ask"), inp=$("askInput");
  inp.type="text";   /* แก้วันเริ่มงานสลับเป็น date ไว้ — คืนเป็นข้อความทุกครั้ง */
  $("askTitle").textContent=title;
  $("askHint").textContent=hint||"";
  inp.value=pre||"";
  box.classList.add("on");
  document.body.style.overflow="hidden";
  setTimeout(function(){ inp.focus(); }, 60);

  function close(){
    box.classList.remove("on");
    document.body.style.overflow="";
    document.removeEventListener("keydown", onKey);
  }
  function ok(){
    var v=inp.value.trim();
    if(!v){ inp.focus(); return; }
    close(); cb(v);
  }
  function onKey(e){
    if(e.key==="Escape") close();
    if(e.key==="Enter"){ e.preventDefault(); ok(); }
  }
  $("askOk").onclick=ok; $("askOk").textContent=okLbl||"เพิ่ม";
  $("askCancel").onclick=close;
  box.onclick=function(e){ if(e.target===box) close(); };
  document.addEventListener("keydown", onKey);
}

function renderLogin(){
  var b=document.getElementById("lineBtn");
  if(b) b.onclick=function(){ lineLogin(); };
  $("devStartBtn").onclick=devStart;
  $("devCodeOk").onclick=devBindCode;
  $("devCode").onkeydown=function(e){ if(e.key==="Enter"){ e.preventDefault(); devBindCode(); } };

  /* หน้า LINE ที่เปิดจากปุ่มผูกเครื่อง (v40) → ยืนยันตัวตนแล้วโชว์รหัส 6 ตัว */
  var pair=pairCapture();
  if(pair){ pairPage(pair); return; }

  /* เครื่องนี้ผูกไว้แล้ว (v40) → ถามเซิร์ฟเวอร์ทุกครั้งที่เปิดแอป ไม่ผ่าน LINE */
  var sec=devGet();
  if(sec){ devSession(sec); return; }

  /* ยังไม่ผูก → ดูสวิตช์ก่อน (ปิดทางเดิมแล้วจะไม่เข้าด้วยบัตร LINE เก่า)
     แล้วค่อยเข้าแบบเดิม: มีบัตรผ่านที่ไม่หมดอายุ เข้าให้เลย ไม่ต้องผ่าน LINE */
  devModeCheck().then(legacyStart);
}
/* กลับมาที่แอปหลังไปยืนยันในหน้า LINE — ถ้าหน้า LINE ผูกให้แล้ว (ที่เก็บข้อมูลเดียวกัน) เข้าแอปต่อเลย */
function devOnReturn(){ /* ระบบใหม่: เครื่อง/ล็อกอินอยู่ที่แอปหลัก (rc-core) */ }

document.addEventListener("visibilitychange", devOnReturn);
window.addEventListener("focus", devOnReturn);


function find(arr,id){ for(var i=0;i<arr.length;i++) if(arr[i].id===id) return arr[i]; return null; }
function emp(id){ return find(DB.emp,id)||{name:"?"}; }
/* งานประเภททั่วไปไม่บังคับใส่รถ จึงต้องแยก "ตั้งใจไม่ใส่รถ" ออกจาก "ข้อมูลเพี้ยนหาไม่เจอ"
   ไม่งั้นงานที่คนขับไม่ได้ขับรถจะขึ้น "?" เหมือนระบบพัง */
/* ป้ายทะเบียนบนการ์ดงาน — ไม่มีรถก็ไม่ต้องมีป้าย
   Why: งานทั่วไปส่วนใหญ่คนขับไม่ได้ขับรถ ขึ้นคำว่า "ไม่ใช้รถ" ทุกใบรกเปล่าๆ
   ส่วนในตาราง/ใบสรุปยังใช้ truck().plate เหมือนเดิม เพราะช่องในตารางต้องมีอะไรสักอย่าง */
function plateChip(j){ return j && j.truck ? '<span>'+esc(truck(j.truck).plate)+'</span>'+(isCompanyJob(j)?'<span class="pill t3">รถบริษัท</span>':'') : ''; }
function truck(id){
  if(!id) return {plate:"ไม่ใช้รถ", size:"–", none:true};
  return find(DB.truck,id)||{plate:"?",size:"?"};
}
/* รถบริษัท — งานที่ใช้รถคันนี้ไม่จ่ายค่าเที่ยว ระบบใส่ 0 ให้เอง ไม่เข้าคิว "รอใส่ราคา"
   เจ้าของยังกดแก้ราคาย้อนหลังได้เสมอ ถ้าเที่ยวไหนตกลงจ่ายพิเศษ
   กติกาต้องตรงกับ jobs_guard_money() ฝั่งฐานข้อมูลเป๊ะ (rungchai_v14_company_truck.sql)
   งานทั่วไปไม่เข้าเงื่อนไขนี้ เพราะเป็นค่าแรงรายวัน ไม่ใช่ค่าเที่ยว */
function isCompanyTruck(id){ return !!id && !!(find(DB.truck,id)||{}).company; }
function isCompanyJob(j){ return !!j && j.type!=="ทั่วไป" && isCompanyTruck(j.truck); }
/* เดือนนี้คนนี้มีงานที่กินค่าเที่ยวผ่านแอปไหม — ใช้ตัดสินว่าจะคิดเบี้ยเลี้ยงให้หรือไม่
   คนขับรถบริษัทกินเงินเดือน ไม่ได้กินค่าเที่ยว/เบี้ยเลี้ยงผ่านแอป งานรถบริษัทจึงไม่นับ
   ต้องใช้ตัวเดียวกันทั้ง 4 จุด: renderMonth · renderMine · renderMyYear · slipSheet
   (เคยพลาดมาแล้วตอนกติกา "ไม่มีงาน = ไม่คิดเบี้ยเลี้ยง" ทำถูกอยู่จุดเดียว) */
function workedMonth(empId,m){
  return DB.job.some(function(j){ return j.emp===empId && ym(j.date)===m && !isCompanyJob(j); });
}
function isDriver(e){ return !!e && e.role==="driver"; }
/* บทบาทมี 3 ระดับ: เจ้าของ · แอดมิน (ออฟฟิศ) · คนขับ
   แอดมินเห็นและกรอกข้อมูลได้เกือบเหมือนเจ้าของ แต่แตะเรื่องเงินไม่ได้เลย
   (ค่าเที่ยว · สมุดราคางาน · เบี้ยเลี้ยง/วันขาด · ค่าตั้งต้นเรื่องเงิน · สิทธิ์พนักงาน)
   ตัวที่กันจริงคือฝั่งฐานข้อมูล (app_is_staff / app_is_admin + trigger)
   หน้าเว็บแค่ไม่โชว์ปุ่มที่กดไปก็ไม่ผ่าน จะได้ไม่งงว่าทำไมกดแล้วขึ้น error */
function isOwner(e){ return !!e && e.role==="owner"; }
function isAdmin(e){ return !!e && e.role==="admin"; }
function isStaff(e){ return !!e && (e.role==="owner" || e.role==="admin"); }
function roleLabel(r){ return r==="owner" ? "เจ้าของ" : (r==="admin" ? "แอดมิน" : "คนขับ"); }
function rolePill(r){  return r==="owner" ? "t2"      : (r==="admin" ? "t3"     : "t1"); }
/* [stated 14 ธ.ค. 69 คุณหลิง: "จัดรูปแบบชื่องานให้เหมือนกัน"] ชื่องานที่พิมพ์ใหม่ = ช่องว่างตัวเดียว + เว้นวรรครอบขีด " - "
   ขีดระหว่างตัวเลขสองตัวไม่แตะ (ทะเบียนรถ 85-1056 · 6-10 ล้อ) · ใช้กับชื่อที่พิมพ์ใหม่ในหน้ารอใส่ราคาและช่องเพิ่มราคางานเท่านั้น (แก้ชื่อในสมุด = เจ้าของพิมพ์เอง ไม่จัดให้) ชื่อเดิมในสมุดไม่เปลี่ยนเอง */
function jnFmt(x){
  var s=String(x||"").replace(/\s+/g," ").trim();
  return s.replace(/\s*[-–—]\s*/g, function(m, at, all){
    var a=all.charAt(at-1), b=all.charAt(at+m.length);
    if(/[0-9]/.test(a) && /[0-9]/.test(b) && m.length===1) return m;
    if(m.length===1 && all.slice(at-2, at+5)==="ไป-กลับ") return m;   /* คำว่า ไป-กลับ ไม่ใช่ขีดคั่นต้นทาง-ปลายทาง */
    if(!a || !b) return m.trim();
    if(!/[\u0E00-\u0E7F]/.test(a) && !/[\u0E00-\u0E7F]/.test(b)) return m;   /* ไม่มีอักษรไทยติดขีด (รหัส ABC-123 · 6 - 10) = ไม่แตะ */
    return " - ";
  });
}
function findRate(type,label){
  var L=(label||"").trim(); if(!L) return null;
  for(var i=0;i<DB.rate.length;i++){ var r=DB.rate[i]; if(r.type===type && r.label.trim()===L) return r; }
  return null;
}
/* ใช้เฉพาะตอน "พิมพ์ชื่องาน" (ช่องพิมพ์ชื่อใหม่ · เพิ่มราคางาน) — findRate ยังตรงเป๊ะเหมือนเดิม เพราะที่อื่นใช้ตั้งราคาอัตโนมัติ
   ตรงเป๊ะก่อน · ไม่เจอค่อยเทียบแบบไม่สนช่องว่าง/ตัวพิมพ์ (พิมพ์ "น้ำโสม-ร้านค้า" ต้องเจอ "น้ำโสม - ร้านค้า" ไม่กลายเป็นชื่อซ้ำ)
   คืน {hit, n} — n>1 = คล้ายหลายชื่อ (กำกวม) ห้ามเดา ห้ามเพิ่มชื่อใหม่ */
/* คีย์เทียบชื่อ: จัดรูปแบบก่อน (ขีด – — → -) แล้วตัดช่องว่าง/ตัวพิมพ์ — "ก–ข" กับ "ก - ข" = ชื่อเดียวกัน */
function jnKey(x){ return jnNorm(jnFmt(x).replace(/[–—]/g,"-")); }
function rateLoose(type,label){
  var ex=findRate(type,label); if(ex) return {hit:ex, n:1};
  var L=(label||"").trim(); if(!L) return {hit:null, n:0};
  var N=jnKey(L), hit=null, n=0;
  for(var k=0;k<DB.rate.length;k++){ var x=DB.rate[k]; if(x.type===type && jnKey(x.label)===N){ hit=x; n++; } }
  return {hit: n===1 ? hit : null, n:n};
}
/* รายชื่องานเดิมสำหรับช่องเลือก — เรียงตามตัวอักษรไทย (เจ้าของสั่ง 2 พ.ย. 2569 · เดิมเรียงตามจำนวนครั้งที่ใช้ หายาก)
   ยังนับ "ใช้ n ครั้ง" ไว้โชว์ท้ายชื่อเหมือนเดิม
   Why นับจากงานจริงทุกครั้งที่วาด ไม่เก็บตัวนับไว้ในสมุดราคา:
     ตัวนับที่เก็บไว้จะเพี้ยนทันทีที่มีคนลบงานหรือกู้คืนงาน นับสดถูกเสมอและของมีไม่กี่ร้อยแถว */
function rateChoices(type){
  var cnt={};
  DB.job.forEach(function(j){
    if(j.type!==type) return;
    var L=(j.label||"").trim(); if(L) cnt[L]=(cnt[L]||0)+1;
  });
  return DB.rate.filter(function(r){ return r.type===type; })
    .map(function(r){ return {r:r, n:cnt[(r.label||"").trim()]||0}; })
    .sort(function(a,b){
      return (a.r.label||"").trim().localeCompare((b.r.label||"").trim(),"th");
    });
}
function rateWhat(r){
  var s=[]; if(r.mat) s.push(r.mat); if(r.dest) s.push(r.dest);
  return s.join(" → ");
}
/* เดา "งานเหมือนเดิม" ให้ใบที่ยังไม่มีชื่องาน — จับคู่จาก สินค้า + ระยะทางใกล้เคียง
   Why ต้องมีระยะทางด้วย: ของจริง "ส่งทราย" มีถึง 5 ชื่องาน ราคา 50/100/250/250/300
        ดูแค่สินค้าจะเลือกผิดแน่ๆ · งานส่งไม่มีช่องปลายทาง ระยะทางจึงเป็นตัวเดียวที่แยกปลายทางได้
   Why ราคาเอาจากสมุดราคางาน ไม่ใช่จากใบเก่า: เจ้าของแก้ราคาในสมุดแล้วต้องได้ราคาใหม่ทันที
   Why ตัดใบที่ km<=0 ทิ้ง: ใบที่ GPS ไม่ติดจะ km=0 กันหมด เอามาเทียบแล้วชนกันมั่ว
   คืน null เมื่อไม่ชัด (เจอมากกว่า 1 ชื่องานในระยะใกล้กัน) — ไม่เดามั่ว ให้เจ้าของเลือกเอง */
var GUESS_KM = 3;
/* [stated 21 พ.ย. 2569 เจ้าของ: "ทำไมไม่ขึ้นชื่องานที่ถูกต้อง พร้อมราคา ฉันต้องมากดเองทุกครั้ง" → เลือกทาง ข]
   ขั้นที่ 1 จับคู่จาก "เส้นทาง" = สถานที่ต้นทาง + สถานที่ปลายทาง (สมุดสถานที่) + สินค้า
     Why: ระยะ ±3 กม. แยกปลายทางไม่ออกและพลาดง่ายเมื่อคนขับปักหมุดคลาด · ตอนนี้มีสมุดสถานที่แล้ว รู้ชื่อจุดจริง
   ขั้นที่ 2 (สำรอง) ระยะเส้นตรง ±3 กม. แบบเดิม — ใช้เฉพาะใบที่หมุดต้นทางหรือปลายทางไม่ตรงสถานที่ไหน
     ถ้ารู้ทั้งสองจุดแต่ยังไม่เคยมีงานเส้นนี้ → ไม่เดาจากระยะ (เส้นอื่นที่ระยะเท่ากันคือคนละงาน)
   กติกาเดิมคงไว้: เจอมากกว่า 1 ชื่อ = ไม่เดา · ราคาเอาจากสมุดราคางาน · เติมแค่ในช่องกรอก ไม่บันทึกจนเจ้าของกดยืนยัน */
var GUESS_PC={};
function gPlace(o, w){
  var p=o && o[w]; if(!p || p.lat==null || p.lng==null) return null;
  var k=w+"|"+p.lat+","+p.lng+"|"+(DB.places||[]).length;
  if(!(k in GUESS_PC)) GUESS_PC[k]=placeOf(p);
  return GUESS_PC[k];
}
function gMat(x){ return String(x||"").replace(/\s+/g,"").toLowerCase(); }
function guessRate(j){
  if(!j || (j.label||"").trim()) return null;
  var mat=gMat(j.mat); if(!mat) return null;
  function base(o){
    if(!o || o.id===j.id) return false;
    if(!o.priced || o.flatTrip || isCompanyJob(o)) return false;
    if(o.type!==j.type) return false;
    if(gMat(o.mat)!==mat) return false;
    return !!(o.label||"").trim();
  }
  function pick(hit, keys, how, extra){
    if(keys.length!==1) return null;
    var r=findRate(j.type, keys[0]);
    if(!r || !(r.price>0)) return null;
    var o={ rate:r, n:hit[keys[0]], how:how };
    for(var k in extra) o[k]=extra[k];
    return o;
  }
  var ps=gPlace(j,"start"), pe=gPlace(j,"end");
  if(ps && pe){
    var hit={}, keys=[];
    DB.job.forEach(function(o){
      if(!base(o)) return;
      var a=gPlace(o,"start"), b=gPlace(o,"end");
      if(!a || !b || a.id!==ps.id || b.id!==pe.id) return;
      var L=o.label.trim();
      if(!hit[L]){ hit[L]=0; keys.push(L); }
      hit[L]++;
    });
    return pick(hit, keys, "place", {ps:ps, pe:pe});
  }
  var km=j.km; if(km==null || !(km>0)) return null;
  var hit2={}, keys2=[];
  DB.job.forEach(function(o){
    if(!base(o)) return;
    if(o.km==null || !(o.km>0)) return;
    if(Math.abs(o.km-km)>GUESS_KM) return;
    var L=o.label.trim();
    if(!hit2[L]){ hit2[L]=0; keys2.push(L); }
    hit2[L]++;
  });
  return pick(hit2, keys2, "km", {});
}
/* ช่องกรอกชื่องาน = ช่องเลือกงานเดิม + ช่องพิมพ์ชื่อใหม่ (โผล่เมื่อกด ＋ พิมพ์ชื่องานใหม่)
   Why ใช้ <select> ไม่ใช่ datalist: บนมือถือ datalist บางเบราว์เซอร์ไม่ขึ้นรายการเลย
        และเจ้าของอยาก "เลือก" ไม่ใช่ "พิมพ์ให้ตรงเป๊ะ" ซึ่งเดิมพิมพ์ผิดตัวเดียว = กลายเป็นงานใหม่
   คืน {box, get, onPick} — box เอาไปแปะในฟอร์ม · get() อ่านชื่องานที่เลือกอยู่
   onPick(fn) เรียก fn(rate|null) ทุกครั้งที่ชื่องานเปลี่ยน ให้ฟอร์มไปเติมราคา/วิธีคิดเอง */
/* [stated 3 พ.ย. 2569] ช่องค้นหาชื่องาน — พิมพ์แล้วกรองรายการในช่องเลือก (หลายคำ = ต้องเจอทุกคำ ไม่สนช่องว่าง/ตัวพิมพ์)
   setType(t) = เปลี่ยนประเภทงานในฟอร์มแก้ไขแล้วรายชื่อเปลี่ยนตาม (เดิมค้างรายชื่อของประเภทเก่า ชื่องานที่ต้องการเลยไม่โผล่) */
function jnNorm(x){ return String(x||"").toLowerCase().replace(/\s+/g,""); }
/* loose=true (เฉพาะหน้ารอใส่ราคา 14 ธ.ค. 69): ชื่อที่พิมพ์ต่างแค่ช่องว่าง/ขีด = ชื่อเดิมในสมุด · ชื่อใหม่จัดรูปแบบ jnFmt · กำกวม = ห้ามบันทึก
   ไม่ส่ง loose (หน้าแก้ไขงานที่ยืนยันราคาแล้ว) = พฤติกรรมเดิมทุกอย่าง */
function jobNameField(type, initial, caption, loose){
  var box=document.createElement("label"); box.className="f";
  var cap=document.createElement("span"); cap.textContent=caption; box.appendChild(cap);
  var q=document.createElement("input");
  q.type="search"; q.placeholder="🔍 พิมพ์ค้นหาชื่องาน เช่น ท่าบ่อ"; q.setAttribute("aria-label","ค้นหาชื่องาน"); q.style.marginBottom="6px";
  box.appendChild(q);
  var qh=document.createElement("span"); qh.className="hint"; qh.style.cssText="margin:-2px 0 4px"; box.appendChild(qh);
  var sel=document.createElement("select"); box.appendChild(sel);
  var inp=document.createElement("input");
  inp.type="text"; inp.placeholder="เช่น ส่งบล็อค กุดลิน"; inp.style.marginTop="7px";
  box.appendChild(inp);
  var dtl=document.createElement("span"); dtl.className="hint"; dtl.style.cssText="margin-top:5px; white-space:pre-wrap"; box.appendChild(dtl);
  var list=[], cb=null, cur=(initial||"").trim();
  function paintDtl(){ var r=null; list.forEach(function(y){ if(y.r.label===sel.value) r=y.r; }); dtl.textContent=(r&&r.detail)?("ℹ️ "+r.detail):""; dtl.style.display=dtl.textContent?"":"none"; }
  function showInput(on){ inp.style.display = on ? "" : "none"; }
  function optHtml(x){
    var w=rateWhat(x.r);
    return '<option value="'+esc(x.r.label)+'">'+esc(x.r.label)+' — '+baht(x.r.price)+' บ./'+esc(x.r.unit||"เที่ยว") +
       (w?' · '+esc(w):'') + (x.n?' · ใช้ '+x.n+' ครั้ง':'') + '</option>';
  }
  /* วาดตัวเลือกใหม่ตามคำค้น · ตัวที่เลือกอยู่ต้องค้างไว้เสมอ ไม่งั้นค่าจะหายตอนพิมพ์ค้น */
  function paintOpts(){
    var keep=sel.value, words=q.value.trim().toLowerCase().split(/\s+/).filter(Boolean).map(jnNorm), n=0;
    var h='<option value="">— ยังไม่เลือก —</option>';
    list.forEach(function(x){
      var hay=jnNorm(x.r.label+" "+rateWhat(x.r)+" "+(x.r.detail||""));
      var hit=words.every(function(w){ return hay.indexOf(w)>=0; });
      if(hit) n++;
      if(hit || x.r.label===keep) h+=optHtml(x);
    });
    h+='<option value="__new">＋ พิมพ์ชื่องานใหม่</option>';
    sel.innerHTML=h;
    sel.value=keep||"";
    if(sel.value!==keep) sel.value="";
    qh.textContent = words.length ? (n ? "พบ "+n+" งาน — เลือกในช่องด้านล่าง" : "ไม่พบชื่องานนี้ — เลือก \"＋ พิมพ์ชื่องานใหม่\" ถ้าเป็นงานใหม่") : "";
    qh.style.display = qh.textContent ? "" : "none";   /* ช่องว่างไม่กินที่ ช่องเลือกจะได้ตรงแนวกับช่องอื่น */
  }
  function loadType(t){
    type=t; list=rateChoices(type);
    var known=list.some(function(x){ return (x.r.label||"").trim()===cur; });
    paintOpts();
    if(cur && known){ sel.value=cur; showInput(false); }
    else if(cur){ sel.value="__new"; inp.value=cur; showInput(true); }
    else { sel.value=""; showInput(false); }
    paintDtl();
  }
  loadType(type);
  q.oninput=function(){ paintOpts(); };
  sel.onchange=function(){
    paintDtl();
    if(sel.value==="__new"){ showInput(true); inp.focus(); if(cb) cb(null); return; }
    showInput(false); inp.value="";
    cur=sel.value;
    var hit=null;
    list.forEach(function(y){ if(y.r.label===sel.value) hit=y.r; });
    if(cb) cb(hit);
  };
  inp.oninput=function(){ cur=inp.value.trim(); if(cb) cb(loose ? rateLoose(type, inp.value).hit : findRate(type, inp.value)); };
  return {
    box: box,
    /* ชื่อที่พิมพ์ใหม่: ถ้าตรงชื่อเดิมในสมุดแบบไม่สนช่องว่าง = ใช้ชื่อเดิม (ไม่เกิดชื่อซ้ำ) · ไม่ตรง = จัดรูปแบบ jnFmt */
    get: function(){ if(sel.value!=="__new" || !loose) return (sel.value==="__new" ? inp.value : sel.value).trim(); var lo=rateLoose(type, inp.value); return lo.hit ? lo.hit.label.trim() : jnFmt(inp.value); },
    /* ชื่อที่พิมพ์คล้ายหลายชื่อในสมุด (ต่างกันแค่ช่องว่าง) = ให้เลือกจากรายการ ไม่บันทึกเป็นชื่อใหม่ */
    ambig: function(){ return !!loose && sel.value==="__new" && rateLoose(type, inp.value).n>1; },
    set: function(label){
      var L=(label||"").trim(); if(!L) return false;
      if(!list.some(function(x){ return x.r.label===L; })) return false;
      q.value=""; cur=L; paintOpts(); sel.value=L; showInput(false); inp.value=""; paintDtl(); return true;
    },
    setType: function(t){ cur=(sel.value==="__new" ? inp.value : sel.value).trim(); loadType(t); },
    onPick: function(fn){ cb=fn; }
  };
}
function activeJob(id){ for(var i=DB.job.length-1;i>=0;i--) if(DB.job[i].emp===id && DB.job[i].status==="active") return DB.job[i]; return null; }
function waiting(){ return DB.job.filter(function(j){ return j.status==="done" && !j.priced && !isCompanyJob(j); }); }
/* ปลายทางที่โชว์บนหัวงาน (25 ก.ย. 2569 — เจ้าของสั่ง)
   Why: งานรับสินค้าถูกตั้ง dest="โรงงาน" ให้เองตอนเปิดหน้าปิดงาน ถ้าคนขับไม่กดเลือก
   งานย้ายรถบดไปวัด อ.นายูง เลยขึ้น "→ โรงงาน" ทั้งที่ไม่ได้ไปโรงงาน
   หมุดปลายทางอยู่ในรัศมีสถานที่ที่ตั้งชื่อไว้ = ใช้ชื่อสถานที่ · ไม่ตรงที่ไหน = คำเดิม (โรงงาน/ส่งลูกค้า)
   แสดงผลอย่างเดียว ไม่แตะ j.dest ในฐานข้อมูล (guessRate/job_rates ยังจับคู่ด้วย dest เดิม) */
function destText(j){
  var pl=(j && j.end && j.end.lat!=null) ? placeOf(j.end) : null;
  return pl ? pl.name : (j.dest||"");
}
function jobTitle(j){
  if(j.label) return j.label;
  var t=TYPE_LABEL[j.type];
  if(j.mat) t+=" "+j.mat;
  var d=destText(j);
  if(d) t+=" → "+d;
  return t;
}
/* หมายเหตุใต้ชื่องาน (27 ต.ค. 2569 — เจ้าของขอ)
   Why: ชื่องานซ้ำกันแต่ราคา/พิกัดไม่เท่ากัน ทวนยอดค่าเที่ยวแล้วแยกไม่ออกว่าใบไหนเป็นงานอะไร */
/* ---------- รอลงตอนเช้า (คุณหลิงสั่ง 19 ธ.ค. 69) ----------
   ขึ้นของตอนเย็น คนขับจอดรถที่โรงงาน แล้วลงหน้างานเช้าวันถัดไป · นับเที่ยววันขึ้นของครั้งเดียว ไม่มีค่าเที่ยวเพิ่ม
   งานที่รอลง = status active + hold · ลงแล้ว = done + hold (ยังรู้ว่าขึ้น–ลงคนละวัน) */
var HOLD_F="";   /* ตัวกรองหน้างานทั้งหมด: "" | wait | cross */
function holdWord(){ return "สินค้า"; }   /* คุณหลิงเคาะ 26 ธ.ค. 69: ใช้คำว่า สินค้า คำเดียวทุกงาน */
function holdDay(t){ return new Date(t+7*3600e3).toISOString().slice(0,10); }
function holdDm(d){ var p=String(d||"").split("-"); return p.length===3 ? parseInt(p[2],10)+"/"+parseInt(p[1],10) : "–"; }
function holdWait(j){ return !!j.hold && j.status==="active"; }
function holdCross(j){ return !!j.hold && j.status==="done" && !!j.end && !!j.end.at && holdDay(j.end.at)!==j.date; }
/* กม. อ้อมโดยประมาณ: ที่ขึ้นของ → โรงงาน → ที่ลงของ ลบด้วยทางตรง · เส้นตรงคูณสัดส่วนถนนของงานนั้น (ไม่มี = 1.3)
   คิดจากแผนที่อย่างเดียว ถือว่าจอดที่โรงงานทุกครั้ง · ไม่ใช่เลขไมล์ ไม่คิดเงิน */
function holdDetour(j){
  var f=rcFactory(); if(!f || !j.start || !j.end) return null;
  var a=haversine(j.start,f), b=haversine(f,j.end), c=haversine(j.start,j.end);
  if(a===null || b===null || c===null) return null;
  var k=(j.roadKm>0 && j.km>0) ? Math.min(2, Math.max(1, j.roadKm/j.km)) : 1.3;
  return Math.round((a+b-c)*k);
}
function holdLine(j){
  if(!holdWait(j) && !holdCross(j)) return "";
  var w=holdWord(j), h='<div class="hold-box"><span>ขึ้น'+w+' <b class="num">'+holdDm(j.date)+'</b></span><span>→</span>'+
    (holdWait(j) ? '<span><b>ยังไม่ได้ลง</b></span>' : '<span>ลง'+w+' <b class="num">'+holdDm(holdDay(j.end.at))+' '+clock(j.end.at)+' น.</b></span>')+'</div>';
  if(j.holdPin && isStaff(me)) h+='<div class="hint" style="margin-top:6px">🌙 จอดรถไว้ที่ '+holdPinHtml(j)+'</div>';
  if(j.sleep && isStaff(me)) h+='<div class="hint" style="margin-top:6px">คนขับ: <b>'+(j.sleep==="site" ? 'นอนรอที่หน้างาน' : 'เลิกงานกลับบ้าน')+'</b>'+(j.sleep!=="site" ? '' : j.sleepOk==="yes" ? ' · ✓ ยืนยันแล้ว นับค้างคืน' : j.sleepOk==="no" ? ' · ไม่นับค้างคืน' : ' · <b style="color:var(--warn)">รอเจ้าของยืนยัน</b>')+'</div>';
  if(holdWait(j)) h+='<div class="hint" style="margin-top:6px">'+w+'อยู่บนรถตั้งแต่ '+holdDm(j.date)+' '+clock((j.start&&j.start.at)||j.at)+' น.</div>';
  else if(isOwner(me) && !(PRV&&PRV.on)){
    var d=holdDetour(j);
    if(d!==null && d>=3) h+='<div class="hint" style="margin-top:6px">⛽ วิ่งกลับโรงงานก่อนลง'+w+' อ้อมเพิ่มประมาณ <b class="num">'+d+' กม.</b> · ประมาณจากแผนที่ คุณหลิงเห็นคนเดียว ไม่คิดเป็นค่าเที่ยว</div>';
  }
  return h;
}
/* ---------- คนขับแจ้งว่า นอนรอที่หน้างาน → เจ้าของยืนยันก่อนจึงนับค้างคืน (คุณหลิงเคาะ 26 ธ.ค. 69) ---------- */
function holdPinHtml(j){
  var p=j.holdPin;
  return '<b>'+esc(placeLabel(p)||(p.lat.toFixed(4)+", "+p.lng.toFixed(4)))+'</b> <a class="geo" style="white-space:nowrap" href="'+mapsPoint(p)+'" target="_blank" rel="noopener">🗺️ ดูแผนที่</a>';
}
function sleepWait(j){ return j.sleep==="site" && !j.sleepOk && !!j.holdKey; }
/* จุดที่กดตรงกับหน้างานไหม: เทียบกับพิกัดที่ลงของงานนี้ · ยังไม่ลง = งานชื่อเดียวกันครั้งล่าสุดที่มีพิกัด · ไม่มีให้เทียบ = ไม่บอก */
function sleepSite(j){
  if(!j.holdPin) return "";
  var ref=(j.status==="done" && j.end && j.end.lat!=null) ? j.end : null, best=0;
  if(!ref && j.label) DB.job.forEach(function(o){ if(o.id!==j.id && o.label===j.label && o.type===j.type && o.status==="done" && o.end && o.end.lat!=null && (o.end.at||0)>best){ best=o.end.at||0; ref=o.end; } });
  var d=haversine(j.holdPin, ref); if(d===null) return "";
  return d<=1 ? '<div style="color:var(--ok); font-weight:600">✓ พิกัดตรงกับหน้างาน</div>' : '<div style="color:var(--accent); font-weight:600">ห่างจากหน้างานประมาณ '+(d<10?d.toFixed(1):Math.round(d))+' กม.</div>';
}
function sleepBox(j, done){
  var c=document.createElement("div"); c.className="slp-own"; c.setAttribute("data-job", j.id);
  c.innerHTML='<h4>🌙 คนขับแจ้งว่า นอนรอที่หน้างาน</h4>'+
    '<div class="hold-ln"><span>คนขับ</span><b>'+esc(emp(j.emp).name)+' '+plateChip(j)+'</b></div>'+
    '<div class="hold-ln"><span>งาน</span><b style="text-align:right">'+noTag(j)+esc(jobTitle(j))+'</b></div>'+
    '<div class="hold-ln"><span>กดเมื่อ</span><b class="num">'+holdDm(holdDay(j.hold))+' เวลา '+clock(j.hold)+' น.</b></div>'+
    (j.holdPin ? '<div class="hold-ln"><span>พิกัดตอนกด</span><div style="text-align:right">'+holdPinHtml(j)+sleepSite(j)+'</div></div>' : '')+
    (j.waitPay>0 ? '<div class="hint" style="margin-top:8px">งานนี้มีค่ารอคิว '+baht(j.waitPay)+' บาท ถ้านับค้างคืน ค่ารอคิวจะถูกเอาออก (ได้อย่างเดียว)</div>' : '')+
    '<div class="acts"><button type="button" class="btn primary" data-y>ใช่ นับว่าค้างคืน</button><button type="button" class="btn" data-n>ไม่ใช่ ไม่นับ</button></div>';
  function send(ok){
    if(PRV&&PRV.on){ prvWarn(); return; }
    if(busyGuard()) return;
    lgCmd("job-night",{job_id:j.id, hold_at:j.holdKey, ok:ok}, (ok?"ยืนยันค้างคืน ":"ไม่นับค้างคืน ")+emp(j.emp).name).then(function(){
      c.remove(); if(done) done(ok); toast(ok?"นับค้างคืน 1 คืนแล้ว":"ไม่นับค้างคืนแล้ว",4500); lgChanged();
    }, function(e){ toast((e&&e.message)||"ทำไม่สำเร็จ",5000); lgChanged(); });
  }
  c.querySelector("[data-y]").onclick=function(){ send(true); };
  c.querySelector("[data-n]").onclick=function(){ send(false); };
  return c;
}
/* skip = งานที่มีกล่องยืนยันอยู่ในการ์ดใส่ราคาแล้ว */
function renderNightAsk(id, skip){
  var h=$(id); if(!h) return; h.innerHTML="";
  if(!isOwner(me) || (PRV&&PRV.on)) return;
  DB.job.filter(function(j){ return sleepWait(j) && !(skip && skip.indexOf(j)>=0); }).sort(function(a,b){ return a.hold-b.hold; }).forEach(function(j){ h.appendChild(sleepBox(j)); });
}
function holdCmd(cmd,j,label,ok,more){
  if(PRV&&PRV.on){ prvWarn(); return; }
  if(busyGuard()) return;
  lgCmd(cmd,Object.assign({job_id:j.id}, more||{}),label).then(function(){ toast(ok,4500); lgChanged(); }, function(e){ toast((e&&e.message)||"ทำไม่สำเร็จ",5000); });
}
/* ปุ่มในแถวงาน (เจ้าของ/แอดมิน) */
function holdBtns(j, side){
  if(!isStaff(me) || !j.hold) return;
  if(holdWait(j)){
    var b=document.createElement("button"); b.className="btn sm hold-wide"; b.textContent="ปิดงานแทนคนขับ"; side.appendChild(b);
    armBtn(b,"ลงแล้วจริงไหม? กดอีกครั้ง",function(){ holdCmd("job-close",j,"ปิดงานแทนคนขับ","ปิดงานแล้ว — ไม่มีพิกัดที่ลง กดแก้พิกัดเพิ่มได้"); });
  } else if(j.status==="done" && (isOwner(me) || !j.priced || isCompanyJob(j))){
    var u=document.createElement("button"); u.className="btn sm ghost hold-wide"; u.textContent="↩ ย้อนเป็นรอลง"; side.appendChild(u);
    armBtn(u,(j.priced && !isCompanyJob(j))?"ค่าเที่ยวที่ใส่ไว้จะถูกล้าง กดอีกครั้ง":"ยังไม่ได้ลงใช่ไหม? กดอีกครั้ง",function(){ holdCmd("job-reopen",j,"ย้อนเป็นรอลง","ย้อนแล้ว งานกลับไปรอลงตอนเช้า"); });
  }
}
function noteLine(j){
  return j.note ? '<div class="jnote">📝 '+esc(j.note)+'</div>' : '';
}
function haversine(a,b){
  if(!a||!b||a.lat==null||b.lat==null) return null;
  var R=6371, toR=Math.PI/180;
  var dLat=(b.lat-a.lat)*toR, dLng=(b.lng-a.lng)*toR;
  var h=Math.sin(dLat/2)*Math.sin(dLat/2)+Math.sin(dLng/2)*Math.sin(dLng/2)*Math.cos(a.lat*toR)*Math.cos(b.lat*toR);
  return 2*R*Math.asin(Math.sqrt(h));
}
function mapsPoint(p){ return "https://www.google.com/maps?q="+p.lat+","+p.lng; }
function mapsRoute(a,b){ return "https://www.google.com/maps/dir/?api=1&origin="+a.lat+","+a.lng+"&destination="+b.lat+","+b.lng+"&travelmode=driving"; }
/* เส้นทางที่มีจุดแวะระหว่างทาง — Google Maps รับ waypoints ได้สูงสุด 9 จุด */
function mapsRouteVia(pts){
  if(!pts || pts.length<2) return "";
  var o=pts[0], d=pts[pts.length-1], mid=pts.slice(1,-1).slice(0,9);
  var u="https://www.google.com/maps/dir/?api=1&origin="+o.lat+","+o.lng+
        "&destination="+d.lat+","+d.lng+"&travelmode=driving";
  if(mid.length) u+="&waypoints="+mid.map(function(p){ return p.lat+","+p.lng; }).join("|");
  return u;
}

var me=null, tab="", fin=null, mineLimit=10;
var draft={type:"ส่งสินค้า", mat:"หิน", shots:[]};
function $(id){ return document.getElementById(id); }
function initials(n){ return (n||"?").trim().charAt(0); }
var TOAST_T=null;
function toast(m, ms){
  var t=$("toast"); t.textContent=m; t.classList.add("on");
  t.style.borderRadius = (String(m).indexOf("\n")>=0 || String(m).length>34) ? "18px" : "";
  /* ข้อความยาวที่ขึ้นทีหลัง ต้องไม่โดนตัวจับเวลาของข้อความก่อนหน้าปิดทิ้ง */
  clearTimeout(TOAST_T);
  TOAST_T=setTimeout(function(){ t.classList.remove("on"); }, ms||2600);
}
var lbArr=[], lbIdx=0;
/* กล่องดูรูปใหญ่ — หมุนและซูมได้ (เจ้าของขอ 1 ก.ย. 2569)
   Why: บิลที่คนขับถ่ายมามักตะแคง 90 องศา และตัวเลขเล็ก ถ้าอ่านไม่ออกก็ใส่ค่าเที่ยวไม่ได้
   เก็บสถานะแยกรายรูป (lbSt) ปัดไปดูรูปอื่นแล้วปัดกลับมา ยังหมุน/ซูมค้างไว้ให้เหมือนเดิม */
var lbSt=[];
function lbCur(){ return lbSt[lbIdx] || (lbSt[lbIdx]={rot:0, z:1, x:0, y:0}); }
/* หมุน 90 องศาแล้วด้านยาวไปชนขอบจอ ต้องย่อลงให้พอดีเอง เบราว์เซอร์ไม่คิดให้ */
function lbFit(im, rot){
  if(rot % 180 === 0) return 1;
  var w=im.clientWidth, h=im.clientHeight;
  if(!w || !h) return 1;
  var W=(im.parentNode && im.parentNode.clientWidth) || w;
  var H=Math.round(window.innerHeight*0.82);
  /* ย่อได้อย่างเดียว ไม่ขยายเกินขนาดเดิม ไม่งั้นรูปเล็กๆ พอหมุนแล้วจะเบลอ */
  return Math.max(0.15, Math.min(1, Math.min(W/h, H/w)));
}
function lbPaint(){
  var tr=$("lbBox").querySelector(".car-track"); if(!tr) return;
  for(var i=0;i<tr.children.length;i++){
    var im=tr.children[i].querySelector("img"); if(!im) continue;
    var st=lbSt[i] || (lbSt[i]={rot:0, z:1, x:0, y:0});
    var f=lbFit(im, st.rot);
    im.style.transformOrigin="center center";
    im.style.transform="translate("+st.x+"px,"+st.y+"px) rotate("+st.rot+"deg) scale("+(st.z*f)+")";
  }
  var c=lbCur();
  $("lbZoomLv").textContent=Math.round(c.z*100)+"%";
  /* ซูมอยู่ = ลากเพื่อเลื่อนดู ไม่ใช่ปัดเปลี่ยนรูป ต้องปิดการเลื่อนของรางก่อน */
  var big=c.z>1.01;
  tr.style.overflowX = big ? "hidden" : "auto";
  tr.style.overflowY = big ? "hidden" : "";
  tr.style.touchAction = big ? "none" : "pan-x";
}
var lbRotSaid=false;
function lbRot(step){
  var s=lbCur();
  s.rot=(s.rot+step+360)%360; s.x=0; s.y=0;
  lbPaint();
  var src=lbArr[lbIdx];
  if(canRot(src) && setRot(src, s.rot) && !lbRotSaid){
    lbRotSaid=true;
    toast("หมุนแล้ว — จำไว้ให้ ครั้งหน้าเปิดมาก็ตรงเลย");
  }
}
function lbZoomBy(mul, reset){
  var s=lbCur();
  if(reset){ s.z=1; s.x=0; s.y=0; }
  else{
    s.z=Math.max(1, Math.min(6, s.z*mul));
    if(s.z<=1.01){ s.z=1; s.x=0; s.y=0; }
  }
  lbPaint();
}
function lbDist(t){
  var dx=t[0].clientX-t[1].clientX, dy=t[0].clientY-t[1].clientY;
  return Math.sqrt(dx*dx+dy*dy) || 1;
}
/* จีบนิ้วซูม · แตะสองทีสลับซูม · ลากเลื่อนตอนซูมอยู่
   ต้องผูกใหม่ทุกครั้งที่เปิดกล่อง เพราะ carousel() สร้างรางกับรูปขึ้นมาใหม่หมด */
function lbWire(){
  var tr=$("lbBox").querySelector(".car-track"); if(!tr) return;
  var pinch=0, base=1, lastTap=0, drag=null;
  tr.addEventListener("touchstart", function(e){
    if(e.touches.length===2){ pinch=lbDist(e.touches); base=lbCur().z; drag=null; e.preventDefault(); return; }
    if(e.touches.length===1){
      var now=Date.now(), big=lbCur().z>1.01;
      if(now-lastTap<320){ lbZoomBy(big?1:2.5, big); lastTap=0; e.preventDefault(); return; }
      lastTap=now;
      if(big) drag={x:e.touches[0].clientX, y:e.touches[0].clientY, ox:lbCur().x, oy:lbCur().y};
    }
  }, {passive:false});
  tr.addEventListener("touchmove", function(e){
    if(pinch && e.touches.length===2){
      var s=lbCur();
      s.z=Math.max(1, Math.min(6, base*(lbDist(e.touches)/pinch)));
      if(s.z<=1.01){ s.z=1; s.x=0; s.y=0; }
      lbPaint(); e.preventDefault(); return;
    }
    if(drag && e.touches.length===1){
      var c=lbCur();
      c.x=drag.ox+(e.touches[0].clientX-drag.x);
      c.y=drag.oy+(e.touches[0].clientY-drag.y);
      lbPaint(); e.preventDefault();
    }
  }, {passive:false});
  tr.addEventListener("touchend", function(){ pinch=0; drag=null; });
  tr.addEventListener("touchcancel", function(){ pinch=0; drag=null; });
  /* ปัดเปลี่ยนรูปแล้ว เลข % ต้องเปลี่ยนตามรูปที่กำลังดู */
  tr.addEventListener("scroll", lbPaint);
}
var lbCaps=null;   /* ป้ายบอกว่ารูปไหนของอะไร (ใช้ตอนดูเทียบ 2 รูป) */
function zoom(arr,start,caps){
  if(typeof arr==="string") arr=[arr];
  if(!arr||!arr.length) return;
  lbArr=arr.slice(); lbIdx=start||0; lbCaps=Array.isArray(caps)?caps:null;
  var box=$("lbBox"); box.innerHTML=""; box.className="car";
  carousel(box, lbArr, null, null, true);
  $("lb").classList.add("on");
  document.body.style.overflow="hidden";
  var tr=box.querySelector(".car-track");
  if(tr){
    tr.scrollLeft=tr.clientWidth*lbIdx;
    tr.addEventListener("scroll",function(){
      lbIdx=Math.round(tr.scrollLeft/Math.max(1,tr.clientWidth));
      paintLbCount();
    });
  }
  var one=lbArr.length<2;
  $("lbPrev").classList.toggle("hidden",one);
  $("lbNext").classList.toggle("hidden",one);
  lbSt=lbArr.map(function(u){ return {rot:rotOf(u), z:1, x:0, y:0}; });
  lbWire(); lbPaint();
  paintLbCount();
  $("lb").focus();
}
function paintLbCount(){
  $("lbCount").textContent = lbArr.length>1 ? (lbIdx+1)+" / "+lbArr.length : "";
  var el=$("lbCap"), c=lbCaps && lbCaps[lbIdx]; if(!el) return;
  el.classList.toggle("hidden",!c); el.classList.toggle("b",lbIdx>0);
  el.innerHTML=c?"<b>รูปที่ "+(lbIdx+1)+" · "+esc(c[0])+"</b>"+(c[1]?"<span>"+esc(c[1])+"</span>":""):"";
}
function lbGo(step){
  if(lbArr.length<2) return;
  var tr=$("lbBox").querySelector(".car-track"); if(!tr) return;
  lbIdx=Math.min(lbArr.length-1, Math.max(0, lbIdx+step));
  tr.scrollTo({left: tr.clientWidth*lbIdx, behavior:"smooth"});
  paintLbCount(); lbPaint();
}
function lbClose(){ $("lb").classList.remove("on"); document.body.style.overflow=""; }
function allShots(j){
  var out=(j.shots||[]).concat(j.shotsEnd||[]);
  stopsOf(j).forEach(function(t){ out=out.concat(t.shots||[]); });
  return out;
}
/* รูปย่อหน้ารายการงาน (v41 · คุณหลิงสั่ง 23 ต.ค. 2569) — งานที่เคยเปลี่ยน/เพิ่มรูป ให้ช่องที่เปลี่ยนล่าสุดขึ้นก่อน
   รูปใหม่อยู่ลำดับที่ 1 ของช่องนั้นอยู่แล้ว (swap_photo) · j._swapField มาจาก photo_swap ตอน bootstrap */
function coverShots(j){
  if(j._swapField!=="photos_end") return allShots(j);
  var out=(j.shotsEnd||[]).concat(j.shots||[]);
  stopsOf(j).forEach(function(t){ out=out.concat(t.shots||[]); });
  return out;
}
function esc(s){ return String(s).replace(/[&<>"]/g,function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]; }); }

/* =============== โหมดลองดูหน้าจอพนักงาน (เจ้าของเท่านั้น) ===============
   เจ้าของอยากเห็นหน้าจอฝั่งคนขับจริงๆ เพื่อเอาไปปรับหน้าจอต่อ ไม่ใช่เดาจากคำบอกเล่า
   How: สลับตัวแปร me เป็นพนักงานคนนั้นชั่วคราว → หน้าจอทุกหน้าวาดตามบทบาทใหม่เองหมด
        ไม่ต้องแก้โค้ดหน้าจอแม้แต่จุดเดียว เพราะทุกที่ตัดสินจาก isDriver/isStaff/isOwner(me)
   Why ต้องกันการบันทึก: เจ้าของกด "เริ่มงาน" ในหน้าคนขับ = งานจริงของคนขับคนนั้น
        จึงตัดทางขึ้นคลาวด์ที่คอขวด 3 จุด: save() · rest() ที่ไม่ใช่ GET · uploadShot(To)
        ของที่กดไปค้างอยู่แค่ในหน่วยความจำ ออกจากโหมดแล้วเรียก bootstrap() ดึงของจริงมาทับทิ้ง
   **ห้ามพึ่งวิธีซ่อนปุ่มทีละปุ่ม** ปุ่มใหม่ที่ทำเพิ่มวันหลังจะหลุดตาข่ายทันที */
var PRV={on:false, real:null, warnAt:0};
function prvWarn(){
  var t=Date.now();
  if(t-PRV.warnAt<1500) return;          /* กดรัวๆ ไม่ต้องเด้งซ้ำ */
  PRV.warnAt=t;
  toast("โหมดลองดูหน้าจอ — ของจริงไม่ถูกบันทึก", 2400);
}
/* เคลียร์ฟอร์มที่ค้างก่อนสลับตัวคน ไม่งั้นรูป/ข้อความของอีกคนตกค้างข้ามมา */
function prvClearDrafts(){
  draft={type:"ส่งสินค้า", mat:"หิน", shots:[]};
  uDraft={shots:[], odoShots:[]};
  sDraft=null;
}
function prvHeadPaint(){
  $("meName").textContent=me.name;
  $("meAvatar").textContent=initials(me.name);
  var bar=$("prvBar");
  if(bar){
    bar.classList.toggle("hidden", !PRV.on);
    if(PRV.on) $("prvWho").textContent=me.name+" ("+roleLabel(me.role)+") · โหมดลอง ไม่บันทึกจริง";
  }
}
function prvEnter(empId){
  var boss = PRV.on ? PRV.real : me;
  if(!isOwner(boss)){ toast("เฉพาะเจ้าของเท่านั้น"); return; }
  var who=find(DB.emp, empId);
  if(!who){ toast("เลือกคนที่จะดูก่อน"); return; }
  if(who.id===boss.id){ toast("นี่คือหน้าจอของตัวเองอยู่แล้ว"); return; }
  /* ของจริงที่ยังรอ debounce อยู่ ต้องส่งให้จบก่อนตัดทาง ไม่งั้นงานที่เพิ่งกดจะหายไปเลย */
  if(SYNC_TIMER){ clearTimeout(SYNC_TIMER); SYNC_TIMER=null; runSync(); }
  if(!PRV.on) PRV.real=me;
  PRV.on=true; me=who;
  prvClearDrafts(); pvmReset(); prvHeadPaint();
  go(isStaff(me) ? "today" : "home");
  toast("กำลังดูหน้าจอของ "+me.name+" · กดลองได้ ไม่บันทึกจริง", 3200);
}
function prvExit(){
  if(!PRV.on) return;
  me=PRV.real; PRV.real=null; PRV.on=false;
  prvClearDrafts(); pvmReset(); prvHeadPaint();
  /* ของที่กดเล่นไว้ยังอยู่ในหน่วยความจำ — ดึงของจริงมาทับให้หมดทุกตาราง */
  setBusy(true);
  bootstrap().then(function(){
    SETCAT="prvBlock"; go("set"); toast("กลับหน้าจอเจ้าของแล้ว · ดึงข้อมูลจริงมาใหม่เรียบร้อย");
  }).catch(function(){
    SETCAT="prvBlock"; go("set"); toast("กลับมาแล้ว แต่ดึงข้อมูลใหม่ไม่สำเร็จ — กด \"ดึงข้อมูลล่าสุดจากคลาวด์\" อีกครั้ง");
  }).then(function(){ setBusy(false); });
}
/* ช่องเลือกคน — ไม่เอาเจ้าของคนอื่น เพราะหน้าจอเหมือนของตัวเองอยู่แล้ว */
function prvPaintSel(){
  var sel=$("prvWhoSel"); if(!sel) return;
  var cur=sel.value;
  var list=DB.emp.filter(function(e){ return e.active!==false && !isOwner(e); })
                 .sort(function(a,b){ return (a.name||"").localeCompare(b.name||"","th"); });
  var h="";
  list.forEach(function(e){
    h+='<option value="'+e.id+'">'+esc(e.name||"(ยังไม่มีชื่อ)")+' · '+roleLabel(e.role)+'</option>';
  });
  sel.innerHTML=h || '<option value="">— ยังไม่มีพนักงาน —</option>';
  if(cur) sel.value=cur;
}
function tabsFor(){
  if(!isStaff(me)) return [["home","หน้าหลัก"],["fuel","เติมน้ำมัน"],["mine","ยอดของฉัน"]];
  /* แอดมินไม่มีแท็บ "รอใส่ราคา" กับ "สมุดราคางาน" เพราะสองหน้านั้นคือการใส่ราคาล้วนๆ
     ตัดออกไปเลยดีกว่าปล่อยให้เข้าไปแล้วกดอะไรไม่ได้สักปุ่ม */
  if(isAdmin(me)) return [["today","วันนี้"],["jobs","งานทั้งหมด"],["ofuel","ค่าน้ำมัน"],["month","สรุปสิ้นเดือน"],["set","ตั้งค่า"]];
  /* เมนูใหม่ 14 ธ.ค. 69 (คุณหลิง: ลดความทับซ้อน) — สมุดราคางาน/สรุปสิ้นเดือน อยู่ใน "เมนู" */
  return [["wait","รอใส่ราคา"],["today","วันนี้"],["jobs","งานทั้งหมด"],["ofuel","ค่าน้ำมัน"],["set","ตั้งค่า"]];
}
function enterApp(){
  $("loginView").classList.add("hidden");
  $("appView").classList.remove("hidden");
  $("meName").textContent=me.name;
  $("meAvatar").textContent=initials(me.name);
  go(isOwner(me) ? (waiting().length?"wait":"today") : (isAdmin(me) ? "today" : "home"));
}
/* แถบล่าง (มือถือ) ของเจ้าของ/แอดมิน — ไอคอน + ชื่อสั้น · คนขับใช้แถบเดิม */
var TAB_IC={wait:"💰",today:"📅",jobs:"📋",ofuel:"⛽",month:"📊",set:"☰"};
var TAB_SHORT={ofuel:"น้ำมัน",month:"สรุปเดือน",set:"เมนู"};
function buildTabs(){
  var el=$("tabs"); el.innerHTML="";
  var staff=isStaff(me); document.body.classList.toggle("bnav", staff);
  tabsFor().forEach(function(t){
    var b=document.createElement("button");
    b.className="tab"; b.setAttribute("role","tab"); b.dataset.k=t[0];
    if(staff && TAB_IC[t[0]]){ var ic=document.createElement("span"); ic.className="tic"; ic.setAttribute("aria-hidden","true"); ic.textContent=TAB_IC[t[0]]; b.appendChild(ic); }
    b.appendChild(document.createTextNode(staff && TAB_SHORT[t[0]] ? TAB_SHORT[t[0]] : t[1]));
    if(t[0]==="wait"){
      var n=waiting().length;
      if(n){ var s=document.createElement("span"); s.className="badge"; s.textContent=n; b.appendChild(s); }
    }
    if(t[0]==="jobs" && isStaff(me)){
      var ns=suspectCount();
      if(ns){ var w=document.createElement("span"); w.className="badge warn"; w.textContent="⚠️"+ns; w.title="พิกัดน่าสงสัย "+ns+" งาน"; b.appendChild(w); }
    }
    b.setAttribute("aria-selected", (t[0]===tab || (t[0]==="set" && setInMenu(tab)))?"true":"false");
    b.onclick=function(){ if(t[0]==="set") SETCAT=null; go(t[0]); };
    el.appendChild(b);
  });
}
function go(k){
  if(k!=="set") lgSetLeave();
  tab=k;
  var vs=document.querySelectorAll(".view");
  for(var i=0;i<vs.length;i++) vs[i].classList.add("hidden");
  var v=$("v-"+k); if(v) v.classList.remove("hidden");
  if(k!=="set") SETCAT=null;   /* ออกจากเมนูแล้ว หมวดที่เปิดไว้ไม่ค้าง — กลับมาทางไหนก็เจอหน้าเมนู เว้นแต่ทางเข้านั้นตั้งหมวดเอง */
  if(v && setInMenu(k)) setBackLink(v);
  buildTabs(); render(); window.scrollTo(0,0);
}
/* ---------- เมนู (หน้าตั้งค่าเดิม) จัดกลุ่ม กดทีละเรื่อง (14 ธ.ค. 69) ----------
   คุณหลิง: "หัวข้อที่ไม่ได้เปิดใช้ ให้ซ่อนไว้ ไม่ต้องแผ่แบบนี้" · ของข้างในแต่ละหมวดเหมือนเดิมทุกอย่าง เปลี่ยนแค่ทางเข้า
   หมวดไหนแสดงได้ ยังตัดสินโดย renderSettings/lgDevBlock เดิม (ซ่อน = ไม่มีในเมนู) → สิทธิ์เหมือนเดิม */
var SETCAT=null;
var SMENU=[
  ["งานประจำ",[["tab:rates","📖","สมุดราคางาน"],["tab:month","📊","สรุปสิ้นเดือน"]]],
  ["คนและรถ",[["empBlock"],["scat-truck"],["devBlock"],["prvBlock"]]],
  ["ราคาและสถานที่",[["scat-base"],["rvBlock"],["scat-place"],["scat-mat"]]],
  ["ตรวจและระบบ",[["jrBlock"],["aiBlock"],["trashBlock"],["scat-data+scat-help","🔄","ข้อมูล · คู่มือ"],["frzBlock"]]]
];
/* ตารางกว้างบนมือถือ (14 ธ.ค. 69): ใส่ชื่อหัวคอลัมน์ลงทุกช่อง (data-l) ให้ CSS โชว์เป็นการ์ด · ช่องแรกเป็นหัวการ์ด */
function stkLabel(){
  Array.prototype.forEach.call(document.querySelectorAll("table.stk"), function(t){
    var hd=t.querySelector("thead tr"); if(!hd) return;
    var names=[]; Array.prototype.forEach.call(hd.children, function(c){ var n=+c.colSpan||1; for(var i=0;i<n;i++) names.push(i?"":c.textContent.trim()); });
    Array.prototype.forEach.call(t.querySelectorAll("tbody tr, tfoot tr"), function(tr){
      var x=0;
      Array.prototype.forEach.call(tr.children, function(c){
        var l=names[x]||""; if(c.getAttribute("data-l")!==l) c.setAttribute("data-l", l);
        if(x===0 && !c.classList.contains("stk-t") && (+c.colSpan||1)===1) c.classList.add("stk-t");
        x+=(+c.colSpan||1);
      });
    });
  });
}
(function(){
  var q=0, mo=new MutationObserver(function(){ if(q) return; q=1; requestAnimationFrame(function(){ q=0; stkLabel(); }); });
  /* เฝ้าเฉพาะตารางที่ต้องจัด (+ กล่องเทียบเรตที่สร้างตารางใหม่ทุกครั้ง) ไม่เฝ้าทั้งหน้า */
  var st=function(){ Array.prototype.forEach.call(document.querySelectorAll("table.stk, #monCmp"), function(t){ mo.observe(t,{childList:true, subtree:true}); }); stkLabel(); };
  if(document.body) st(); else document.addEventListener("DOMContentLoaded", st);
})();
function setInMenu(k){ return !!(me && isOwner(me) && (k==="rates" || k==="month")); }
function setBackLink(v){
  if(v.querySelector(":scope > .setback")) return;
  var a=document.createElement("button"); a.type="button"; a.className="setback"; a.textContent="‹ เมนู";
  a.onclick=function(){ SETCAT=null; go("set"); };
  v.insertBefore(a, v.firstChild);
}
function setOpen(id){ SETCAT=id; if(tab!=="set") go("set"); else { setMenuPaint(); window.scrollTo(0,0); } }
function setMenuPaint(){
  var v=$("v-set"); if(!v || !isStaff(me)) return;
  var m=$("setMenu");
  if(!m){ m=document.createElement("div"); m.id="setMenu"; m.className="smenu"; v.insertBefore(m, $("setNav")); }
  var bk=$("setBack");
  if(!bk){ bk=document.createElement("button"); bk.type="button"; bk.id="setBack"; bk.className="setback"; bk.textContent="‹ เมนู";
    bk.onclick=function(){ SETCAT=null; setMenuPaint(); window.scrollTo(0,0); }; v.insertBefore(bk, m); }
  Array.prototype.forEach.call(v.querySelectorAll(".scat.cat-on"), function(x){ x.classList.remove("cat-on"); });
  var vis=function(id){ var s=$(id); return s && !s.classList.contains("hidden") ? s : null; };
  if(SETCAT){
    var any=false;
    SETCAT.split("+").forEach(function(id){ var s=vis(id); if(s){ s.classList.add("cat-on"); any=true; } });
    if(any){ v.setAttribute("data-mode","cat"); return; }
    SETCAT=null;   /* หมวดนี้ไม่มีสิทธิ์/ถูกซ่อน → กลับหน้าเมนู */
  }
  v.setAttribute("data-mode","menu");
  var h="";
  SMENU.forEach(function(g){
    var rows="";
    g[1].forEach(function(it){
      var key=it[0], ic=it[1], label=it[2], n="";
      if(key.indexOf("tab:")===0){ if(!setInMenu(key.slice(4))) return; }
      else {
        var s=null; key.split("+").some(function(id){ s=vis(id); return !!s; }); if(!s) return;
        ic=ic||s.getAttribute("data-ic"); label=label||String(s.getAttribute("data-t")||"").replace(/ \(.*\)$/,"");
        var ne=s.querySelector(".scat-n"); n=ne?ne.textContent:"";
      }
      rows+='<button type="button" class="sm-it'+(key==="frzBlock"?' sm-red':'')+'" data-open="'+esc(key)+'"><span class="sm-ic" aria-hidden="true">'+esc(ic)+'</span>'+
            '<span class="sm-t">'+esc(label)+'</span>'+(n?'<span class="sm-n">'+esc(n)+'</span>':'')+'<span class="sm-ar" aria-hidden="true">›</span></button>';
    });
    if(rows) h+='<div class="sm-grp">'+esc(g[0])+'</div><div class="sm-list">'+rows+'</div>';
  });
  var note=$("setAdmNote"); if(note && note.parentNode===m) v.insertBefore(note, m);   /* ย้ายออกก่อนวาดใหม่ ไม่งั้นหายไปกับ innerHTML */
  m.innerHTML=h;
  if(note) m.appendChild(note);
  Array.prototype.forEach.call(m.querySelectorAll("[data-open]"), function(b){
    b.onclick=function(){ var k=b.getAttribute("data-open"); if(k.indexOf("tab:")===0) go(k.slice(4)); else setOpen(k); };
  });
  /* ตัวเลขบนหัวหมวดบางอัน (เช่น รออนุมัติ) มาทีหลังจากโหลดเสร็จ → ตามไปแก้ป้ายในเมนูด้วย */
  if(!v._smObs){
    v._smObs=new MutationObserver(setMenuCounts);
    Array.prototype.forEach.call(v.querySelectorAll(".scat-n"), function(n){ v._smObs.observe(n,{childList:true, characterData:true, subtree:true}); });
  }
}
function setMenuCounts(){
  var m=$("setMenu"); if(!m) return;
  Array.prototype.forEach.call(m.querySelectorAll("[data-open]"), function(b){
    var k=b.getAttribute("data-open"); if(k.indexOf("tab:")===0) return;
    var s=$(k.split("+")[0]), ne=s && s.querySelector(".scat-n"), t=ne ? ne.textContent : "";   /* ป้ายตัวเลขใช้หมวดแรกของแถว */
    var el=b.querySelector(".sm-n");
    if(!t){ if(el) el.remove(); return; }
    if(!el){ el=document.createElement("span"); el.className="sm-n"; b.insertBefore(el, b.querySelector(".sm-ar")); }
    if(el.textContent!==t) el.textContent=t;
  });
}

/* ---------- รูป ---------- */
/* ย่อรูปให้เล็กที่สุดเท่าที่ยังอ่านบิลออก — ประหยัดพื้นที่บนคลาวด์ */
var IMGQ={ "ประหยัด":{max:900,q:0.42}, "ปกติ":{max:1100,q:0.5}, "ชัด":{max:1500,q:0.62} };
function imgProfile(){ return IMGQ[DB.set.imgq] || IMGQ["ประหยัด"]; }
function kb(dataUrl){ return Math.round(dataUrl.length*0.75/1024); }
function sizeOf(arr){ var s=0; arr.forEach(function(d){ s+=kb(d); }); return s; }
function shrink(file,cb){
  var pf=imgProfile();
  var fr=new FileReader();
  fr.onload=function(){
    var img=new Image();
    img.onload=function(){
      var max=pf.max,w=img.width,h=img.height;
      if(w>max||h>max){ var k=max/Math.max(w,h); w=Math.round(w*k); h=Math.round(h*k); }
      var c=document.createElement("canvas"); c.width=w; c.height=h;
      var ctx=c.getContext("2d");
      ctx.fillStyle="#fff"; ctx.fillRect(0,0,w,h);
      ctx.drawImage(img,0,0,w,h);
      var out=c.toDataURL("image/jpeg",pf.q);
      /* ถ้ายังใหญ่เกิน 180KB บีบซ้ำอีกรอบ */
      if(kb(out)>180) out=c.toDataURL("image/jpeg", Math.max(0.3, pf.q-0.15));
      cb(out);
    };
    img.onerror=function(){ cb(null); };
    img.src=fr.result;
  };
  fr.onerror=function(){ cb(null); };
  fr.readAsDataURL(file);
}
function addShots(files,arr,after){
  Array.prototype.slice.call(files).forEach(function(f){
    if(arr.length>=3){ toast("แนบได้สูงสุด 3 รูป"); return; }
    shrink(f,function(d){
      if(!d||arr.length>=3) return;
      /* เลือกไฟล์เดิมซ้ำ (กดเข้าคลังรูปแล้วเลือกใบเดิมอีกรอบ) — ไม่ต้องเก็บสองใบ */
      if(arr.indexOf(d)>=0){ toast("รูปนี้แนบไปแล้ว"); return; }
      arr.push(d); after();
    });
  });
}
/* noZoom = true ใช้ตอนวาดรูปอยู่ข้างในกล่องขยายเอง จะได้ไม่เปิดกล่องขยายซ้อนกล่องขยาย
   Why ต้องแยกออกจาก onChange: เดิมผูก "กดรูปเพื่อดูใหญ่" ไว้กับ onChange
   ซึ่งมีเฉพาะกล่องรูปที่แก้ไขได้ (ตอนถ่ายรูปแนบงาน) ผลคือรูปในหน้า "รอใส่ราคา" กดไม่ขึ้นเลย
   เจ้าของต้องเพ่งรูปบิลจิ๋วๆ ตอนใส่ค่าเที่ยว (เจ้าของแจ้งเอง 2 ก.ย. 2569)
   บทเรียน: "แก้ไขได้" กับ "ดูใหญ่ได้" เป็นคนละเรื่องกัน อย่าเอาธงเดียวคุมสองอย่าง */
function carousel(host,arr,counter,onChange,noZoom){
  host.innerHTML="";
  if(counter) $(counter).textContent=arr.length+"/3"+(arr.length?" · "+sizeOf(arr)+" KB":"");
  if(!arr.length) return;
  var track=document.createElement("div"); track.className="car-track";
  arr.forEach(function(src,i){
    var fig=document.createElement("figure");
    var im=document.createElement("img"); phSet(im,src); im.alt="รูปที่ "+(i+1);
    if(!noZoom){
      im.style.cursor="zoom-in";
      im.onclick=function(){ zoom(arr,i); };
      paintRot(im, src);          /* ในกล่องขยายไม่ต้อง lbPaint() จัดการเอง */
    }
    fig.appendChild(im);
    if(onChange){
      var del=document.createElement("button"); del.className="car-del"; del.textContent="×"; del.title="ลบรูปนี้";
      del.onclick=function(){ arr.splice(i,1); onChange(); };
      fig.appendChild(del);
    }
    track.appendChild(fig);
  });
  host.appendChild(track);
  if(arr.length>1){
    var dots=document.createElement("div"); dots.className="dots";
    arr.forEach(function(_,i){ var d=document.createElement("i"); if(i===0) d.className="on"; dots.appendChild(d); });
    track.addEventListener("scroll",function(){
      var i=Math.round(track.scrollLeft/Math.max(1,track.clientWidth));
      for(var k=0;k<dots.children.length;k++) dots.children[k].className=(k===i?"on":"");
    });
    host.appendChild(dots);
  }
}
function refreshCar1(){ carousel($("car1"), draft.shots, "cnt1", refreshCar1); paintNew(); }
function refreshCar2(){
  carousel($("car2"), fin.shotsEnd, "cnt2", refreshCar2);
  $("shot2Req").innerHTML = TWO_STEP[fin.type]
    ? (fin.shotsEnd.length ? '<span style="color:var(--ok); font-weight:600">✓ แนบรูปแล้ว</span>'
        : '<span style="color:var(--accent); font-weight:600">* ต้องมีบิลที่ลูกค้าเซ็นรับ อย่างน้อย 1 รูป ถึงจะปิดงานได้</span>')
    : "แนบหรือไม่แนบก็ได้";
  save();
}

/* ---------- ตัวช่วยฟอร์ม ---------- */
function fillSelect(el,items,valFn,labFn,keep){
  var cur=keep?el.value:null;
  el.innerHTML="";
  items.forEach(function(it){
    var o=document.createElement("option"); o.value=valFn(it); o.textContent=labFn(it); el.appendChild(o);
  });
  if(cur) el.value=cur;
}
function monthOptions(el,keep,count,markNow){
  var cur=keep?el.value:null;
  var now=today(), y=parseInt(now.slice(0,4),10), m=parseInt(now.slice(5,7),10);
  var n=count||18;
  el.innerHTML="";
  for(var i=0;i<n;i++){
    var mm=m-i, yy=y;
    while(mm<=0){ mm+=12; yy--; }
    var v=yy+"-"+pad(mm);
    var o=document.createElement("option"); o.value=v;
    o.textContent=fmtMonth(v)+((markNow && i===0) ? " (เดือนนี้)" : "");
    el.appendChild(o);
  }
  el.value=cur||ym(now);
}
function buildChoices(){
  var el=$("typeChoices"); el.innerHTML="";
  TYPES.forEach(function(t){
    var b=document.createElement("button");
    b.className="choice"; b.type="button"; b.dataset.t=t;
    b.innerHTML='<span class="ic">'+TYPE_ICON[t]+'</span>'+TYPE_LABEL[t]+'<small>'+TYPE_SUB[t]+'</small>';
    b.onclick=function(){ draft.type=t; paintNew(); };
    el.appendChild(b);
  });
  buildMatChips();
  var dc=$("destChips"); dc.innerHTML="";
  DESTS.forEach(function(d){
    var b=document.createElement("button");
    b.className="chip"; b.type="button"; b.textContent=d; b.dataset.d=d;
    b.onclick=function(){ if(fin){ fin.dest=d; save(); paintDest(); } };
    dc.appendChild(b);
  });
}
function buildMatChips(){
  var mc=$("matChips"); mc.innerHTML="";
  (DB.mats||MATS).forEach(function(m){
    var b=document.createElement("button");
    b.className="chip"; b.type="button"; b.textContent=m; b.dataset.m=m;
    b.onclick=function(){ draft.mat=m; paintNew(); };
    mc.appendChild(b);
  });
  var add=document.createElement("button");
  add.className="chip"; add.type="button"; add.textContent="＋ เพิ่มสินค้า"; add.style.borderStyle="dashed";
  add.onclick=function(){
    askText("เพิ่มสินค้า", "เช่น ลูกรัง · บล็อค · ท่อ · เสาไฟฟ้า", function(n){
      DB.mats=DB.mats||MATS.slice();
      if(DB.mats.indexOf(n)<0) DB.mats.push(n);
      draft.mat=n; save(); buildMatChips(); paintNew();
      toast("เพิ่ม \""+n+"\" แล้ว ครั้งหน้าเลือกได้เลย");
    });
  };
  mc.appendChild(add);
}
function paintNew(){
  var W=waitGet(), wb=$("waitSumNew");
  if(wb){
    var on=!!W && draft.type==="รับสินค้า";
    wb.classList.toggle("hidden", !on);
    if(on) wb.innerHTML='<div class="row" style="justify-content:space-between"><b>⏱️ รอคิว'+(W.name?' '+esc(W.name):'')+'</b>'+
      '<span class="num" style="font-size:19px; font-weight:600">'+hmTxt(waitMins(W.from||W.at, Date.now(), {open:W.open, close:W.close}))+' ชม.</span></div>'+
      '<div class="hint">ถึง '+clock(W.at)+' น. → เวลารอหยุดตอนกดเริ่มงาน</div>';
  }
  $("typeBox").classList.toggle("hidden", !!draft._picked);
  $("typePicked").classList.toggle("hidden", !draft._picked);
  $("typePickedPill").className="pill "+(TYPE_PILL[draft.type]||"");
  $("typePickedPill").textContent=(TYPE_ICON[draft.type]||"")+" "+(TYPE_LABEL[draft.type]||draft.type);
  var el=$("typeChoices").children;
  for(var i=0;i<el.length;i++) el[i].setAttribute("aria-pressed", el[i].dataset.t===draft.type?"true":"false");
  var hasMat = draft.type==="รับสินค้า" || draft.type==="ส่งสินค้า";
  $("matBox").classList.toggle("hidden", !hasMat);
  $("otherBox").classList.toggle("hidden", draft.type!=="อื่นๆ");
  var mc=$("matChips").children;
  for(var j=0;j<mc.length;j++) if(mc[j].dataset.m) mc[j].setAttribute("aria-pressed", mc[j].dataset.m===draft.mat?"true":"false");
  var two=!!TWO_STEP[draft.type];
  fillTruckSel(false);
  $("truckHint").textContent = draft.type==="ทั่วไป"
    ? "ถ้าวันนี้ไม่ได้ขับรถ เลือก \"ไม่ได้ใช้รถ\" ได้"
    : "";
  $("shot1Label").textContent = draft.type==="รับสินค้า" ? "รูปใบชั่ง / บิลตอนรับของ"
                              : draft.type==="ส่งสินค้า" ? "รูปบิล / ใบส่งของ" : "รูปประกอบ (ถ้ามี)";
  if(draft.type==="อื่นๆ") $("fOther").value = draft.other||"";
  var need = !!TWO_STEP[draft.type];
  $("shot1Req").innerHTML = need
    ? (draft.shots.length ? '<span style="color:var(--ok); font-weight:600">✓ แนบรูปแล้ว</span>'
                          : '<span style="color:var(--accent); font-weight:600">* ต้องมีอย่างน้อย 1 รูป ถึงจะเริ่มงานได้</span>')
    : "แนบหรือไม่แนบก็ได้";
  $("btnStart").textContent = two ? "📍 เริ่มงาน — ปักจุดเริ่มต้น" : "✓ บันทึกงานนี้";
  $("startHint").textContent = two
    ? "ปักพิกัดต้นทางแล้วออกรถได้เลย ค่อยมากดปิดงานตอนถึงปลายทาง"
    : "งานประเภทนี้บันทึกจบในครั้งเดียว";
  $("dateLabel").textContent=fmtDate($("fDate").value);
  paintBusy();
}
/* กันคนขับเปิดงานใหม่ทั้งที่ยังมีงานค้าง (เจ้าของสั่ง 6 ก.ย. 2569)
   Why (ของจริง): นายบอยกดเริ่มงาน 2 ครั้งห่างกัน 90 วินาที เพราะนึกว่าครั้งแรกไม่ติด
     เกิดงาน active ซ้อนกัน 2 ใบ รถคันเดียวกัน พิกัดห่างกัน 10 ซม.
   ที่แย่กว่านั้น: การ์ด "กำลังทำงาน" โชว์ได้ทีละใบ (activeJob() คืนใบล่าสุด)
     ใบเก่าเลยถูกบัง คนขับกดปิดงานไม่ได้เลย เหลือทางเดียวคือกดลบทิ้ง
   จึงไม่บล็อกเฉยๆ แต่เปลี่ยนปุ่มเป็นทางลัดพาไปหน้าปิดงานของใบที่ค้าง จะได้ไม่ตันอยู่ตรงนั้น */
function paintBusy(){
  var b = me ? activeJob(me.id) : null;
  $("busyWarn").classList.toggle("hidden", !b);
  if(b){
    $("busyWarnText").innerHTML =
      esc(jobTitle(b)) + ' · เริ่ม ' + clock(b.start && b.start.at) + ' น.' +
      '<br>ปิดงานใบนี้ก่อน ถึงจะเปิดงานใหม่ได้';
    $("btnStart").textContent = "✓ ไปปิดงานที่ค้างก่อน";
    $("startHint").textContent = "กดแล้วพาไปหน้าปิดงานของใบที่ค้างอยู่";
  }
  return b;
}
/* งานประเภท "ทั่วไป" บางงานคนขับไม่ได้ขับรถ จึงใส่ตัวเลือก "ไม่ได้ใช้รถ" ให้เฉพาะประเภทนี้
   ประเภทอื่นไม่มีตัวเลือกนี้ ต้องเลือกรถเสมอเหมือนเดิม
   reset=true คือเพิ่งเปิดฟอร์ม ให้เด้งไปคันล่าสุด · false คือแค่สลับประเภทงาน ให้คงที่เลือกไว้ */
function fillTruckSel(reset){
  var sel=$("fTruck"), cur=reset?null:sel.value, i;
  fillSelect(sel, DB.truck, function(t){return t.id;}, function(t){return t.plate+" · "+t.size;});
  if(draft.type==="ทั่วไป"){
    var o=document.createElement("option");
    o.value=""; o.textContent="ไม่ได้ใช้รถ";
    sel.insertBefore(o, sel.firstChild);
  }
  for(i=0;i<sel.options.length;i++) if(sel.options[i].value===cur){ sel.value=cur; return; }
  var def=defaultTruckId();
  if(def) sel.value=def;
  else if(sel.options.length) sel.value=sel.options[sel.options.length-1].value;
}
function openNew(t){
  if(busyGuard()) return;
  draft.shots=[]; draft.other=""; draft._asNew=false;
  /* แตะจาก 4 ปุ่มหน้าหลัก = เลือกงานไว้แล้ว ไม่ต้องกดเลือกซ้ำ (มีปุ่ม "เปลี่ยนงาน") */
  draft._picked=false;
  if(t && TYPE_LABEL[t]){ draft.type=t; draft._picked=true; }
  $("fOther").value="";
  buildMatChips();
  $("fDate").value=today();
  refreshCar1();
  fillTruckSel(true);
  paintNew(); go("new");
}
function getGeo(cb){
  if(!navigator.geolocation){ cb(null); return; }
  navigator.geolocation.getCurrentPosition(
    function(p){ cb({lat:p.coords.latitude, lng:p.coords.longitude}); },
    function(){ cb(null); },
    {enableHighAccuracy:true, timeout:10000});
}
function startJob(){
  /* กันอีกชั้น เผื่อหน้าจอค้างอยู่ตั้งแต่ก่อนมีงานค้าง แล้วกดปุ่มเดิม */
  var busyJob = me ? activeJob(me.id) : null;
  if(busyJob){
    toast("ยังมีงานค้างอยู่ ปิดงานนั้นก่อนถึงจะเปิดงานใหม่ได้");
    openFinish(busyJob);
    return;
  }
  var two=!!TWO_STEP[draft.type];
  if(draft.type==="อื่นๆ"){
    draft.other=$("fOther").value.trim();
    if(!draft.other){ toast("งานอื่นๆ ต้องระบุก่อนว่าทำอะไร"); $("fOther").focus(); return; }
  }
  if(two && !draft.shots.length){
    toast(draft.type==="รับสินค้า" ? "ต้องแนบรูปใบชั่ง/บิลอย่างน้อย 1 รูปก่อน" : "ต้องแนบรูปบิล/ใบส่งของอย่างน้อย 1 รูปก่อน");
    $("car1").scrollIntoView({behavior:"smooth", block:"center"});
    return;
  }
  var tv=$("fTruck").value;
  if(draft.type!=="ทั่วไป" && !tv){ toast("เลือกรถที่ใช้ก่อน"); $("fTruck").focus(); return; }
  /* รับของต่อจากงานส่งที่เพิ่งปิด → ถามก่อนว่าเป็นจุดแวะของงานเดิมไหม (17 ก.ย. 2569) */
  var WT = draft.type==="รับสินค้า" ? waitGet() : null;
  /* กำลังรอคิวโรงโม่ = งานรับสินค้าใบใหม่ของโรงโม่นั้นแน่ๆ ไม่ใช่จุดแวะของงานเดิม */
  if(draft.type==="รับสินค้า" && !draft._asNew && !WT){
    var prevJob=stopCandidate(tv, $("fDate").value);
    if(prevJob){ askStopOrNew(prevJob); return; }
  }
  draft._asNew=false;
  var lbl = draft.type==="อื่นๆ" ? draft.other : (two ? "" : TYPE_LABEL[draft.type]);
  var r=findRate(draft.type,lbl);
  var j={
    id:uid("j"), date:$("fDate").value, emp:me.id, truck:tv||null,
    type:draft.type, label: two?"":lbl,
    mat: (draft.type==="รับสินค้า"||draft.type==="ส่งสินค้า") ? draft.mat : "",
    bill:"", price: r?r.price:0, priced: !!r,
    start:null, end:null, km:0, dest:"",
    nights: 0, nightRate:DB.set.night,
    shots:draft.shots.slice(), shotsEnd:[], note:"",
    status: two?"active":"done", at:Date.now()
  };
  /* งานทั่วไป = ค่าแรงรายวัน ใส่ราคาให้เลย ไม่ต้องเข้าคิวรอใส่ราคา */
  if(draft.type==="ทั่วไป"){
    j.payMode="วัน"; j.days=1; j.qty=null;
    j.price = genDayUsed(me.id, j.date, j.id) ? 0 : (DB.set.general||0);
    j.priced = true;
  }
  /* รถบริษัทไม่มีค่าเที่ยว — งานขั้นเดียวปิดจบตรงนี้เลย
     งาน 2 ขั้นยังไม่ปิดคิวตอนนี้ รอไปตั้งตอนกดปิดงาน (doneJob) เหมือนฝั่งฐานข้อมูล
     Why: policy jobs_update_own บังคับว่าแถวเดิมต้อง priced=false
          ถ้าปิดคิวตั้งแต่ตอนเริ่มงาน คนขับจะกดปิดงานตัวเองไม่ได้เลย */
  if(isCompanyJob(j) && j.status==="done"){ j.price=0; j.priced=true; }
  if(tv) DB.lastTruck[me.id]=tv;
  if(!two){
    DB.job.push(j); save();
    if(!j.priced) notifyOwner(j);
    toast(isCompanyJob(j)
      ? "บันทึกแล้ว — รถบริษัท ไม่มีค่าเที่ยว"
      : (j.priced
        ? (payOf(j)>0 ? "บันทึกแล้ว "+baht(payOf(j))+" บาท"
                      : "บันทึกแล้ว — วันนี้ลงค่าแรงงานทั่วไปไปแล้ว งานนี้จึงไม่บวกเพิ่ม")
        : "บันทึกแล้ว — ส่งให้เจ้าของใส่ค่าเที่ยว"));
    go("home"); return;
  }
  $("btnStart").disabled=true; $("btnStart").textContent="กำลังหาพิกัด…";
  getGeo(function(pos){
    j.start={lat: pos?pos.lat:null, lng: pos?pos.lng:null, at:Date.now()};
    if(WT){
      j.waitAt=WT.at; j.waitFrom=WT.from||WT.at; j.waitLat=WT.lat; j.waitLng=WT.lng;
      j.waitPlace=WT.place||null; j.waitFlag=waitFlagsAtStart(WT, pos); j.waitPay=0;
      waitSet(null);
    }
    DB.job.push(j); save();
    $("btnStart").disabled=false;
    toast(pos ? "เริ่มงานแล้ว ปักจุดเริ่มต้นเรียบร้อย" : "เริ่มงานแล้ว (ปักพิกัดไม่ได้ ค่อยปักตอนปิดงาน)");
    go("home");
  });
}

/* =============== รับของต่อจากงานส่ง = จุดแวะ (17 ก.ย. 2569 — เจ้าของสั่ง) ===============
   Why (ของจริง 16–17 ก.ย.): สัญจรส่งบล็อคเสร็จ กด "งานสำเร็จ" แล้วไปรับของต่อด้วยการ "เริ่มงานใหม่ → รับสินค้า"
        แทนที่จะกด "แวะรับสินค้า" ในงานเดิม · เจ้าของบอกแล้วคนขับไม่เข้าใจ → ให้แอปถามแทนตรงจังหวะที่พลาด
   เงื่อนไขที่จะถาม: กำลังเปิดงาน "รับสินค้า" · วันนี้ · มีงานส่ง/รับของตัวเองที่ปิดแล้วภายใน 8 ชม. · รถคันเดียวกัน
   กด "ใช่" = บันทึกเป็นจุดแวะของงานเดิม (ใช้รูป+สินค้าที่เพิ่งกรอก ปักพิกัดตอนนี้) ไม่สร้างงานใหม่ · สายจบที่จุดแวะ
   กด "ไม่ใช่" = เปิดงานรับสินค้าใหม่ตามปกติ
   RLS job_stops ยอมให้คนขับเพิ่มจุดแวะในงานตัวเองของวันนี้อยู่แล้ว (v17d) · ค่าจุดแวะ stops_guard ใส่ให้เอง */
var STOP_LINK_HRS=8;
function stopCandidate(tv, date){
  if(!me || date!==today()) return null;
  var best=null;
  DB.job.forEach(function(o){
    if(o.emp!==me.id || o.status!=="done" || !TWO_STEP[o.type] || o.date!==date) return;
    if(tv && o.truck && o.truck!==tv) return;
    var at=(o.end && o.end.at) || 0;
    if(!at || Date.now()-at > STOP_LINK_HRS*3600e3) return;
    if(!best || at > best.end.at) best=o;
  });
  return best;
}
function askChoice(o){
  var box=document.createElement("div"); box.className="ask on"; box.id="askChoice";
  box.innerHTML='<div class="ask-box"><h3></h3><div data-b style="font-size:15px; color:var(--ink2); line-height:1.55"></div>'+
    '<div class="stack" style="gap:10px; margin-top:16px">'+
      '<button class="btn primary big block" data-y></button>'+
      '<button class="btn big block" data-n></button>'+
      '<button class="btn ghost block" data-c>ยกเลิก</button></div></div>';
  box.querySelector("h3").textContent=o.title;
  box.querySelector("[data-b]").innerHTML=o.body;
  box.querySelector("[data-y]").textContent=o.yes;
  box.querySelector("[data-n]").textContent=o.no;
  document.body.appendChild(box); document.body.style.overflow="hidden";
  function close(){ if(box.parentNode) box.parentNode.removeChild(box); document.body.style.overflow=""; }
  box.querySelector("[data-y]").onclick=function(){ close(); o.onYes(); };
  box.querySelector("[data-n]").onclick=function(){ close(); o.onNo(); };
  box.querySelector("[data-c]").onclick=close;
}
function askStopOrNew(prev){
  askChoice({
    title:"รับของต่อจากงานที่เพิ่งส่งใช่ไหม?",
    body:'งานที่เพิ่งปิด: <b>'+esc(jobTitle(prev))+'</b><br>'+
         'ปิดงานเมื่อ '+clock(prev.end.at)+' น. · '+plateChip(prev).replace(/<[^>]+>/g,"")+'<br><br>'+
         'ถ้าใช่ ระบบจะบันทึกเป็น <b>จุดแวะรับสินค้า</b> ของงานนั้น <b>(ค่าแวะ'+STOP_WORD+baht(stopRate())+' บาท)</b> ไม่ต้องเปิดงานใหม่',
    yes:"✅ ใช่ — เป็นจุดแวะของงานเดิม",
    no:"ไม่ใช่ — เปิดงานรับสินค้าใหม่",
    onYes:function(){ saveStopFromDraft(prev); },
    onNo:function(){ draft._asNew=true; startJob(); }
  });
}
function saveStopFromDraft(prev){
  var b=$("btnStart"); b.disabled=true; b.textContent="กำลังหาพิกัด…";
  getGeo(function(p){
    b.disabled=false; paintNew();
    var t={ id:uid("s"), job:prev.id, seq:stopsOf(prev).length+1,
            lat:p?p.lat:null, lng:p?p.lng:null, mat:draft.mat||"", note:"บันทึกจากหน้าเริ่มงานรับสินค้า",
            pay:0, shots:draft.shots.slice(), _p:[], at:Date.now() };
    DB.stop.push(t);
    var rk=routeKm(prev); if(rk!=null) prev.km=rk;
    draft.shots=[];
    save();
    toast("บันทึกเป็นจุดแวะที่ "+t.seq+" ของงาน \""+jobTitle(prev)+"\" แล้ว (ค่าแวะ"+STOP_WORD+baht(stopRate())+" บาท)"+
          (p?"":" (ปักพิกัดไม่ได้)"), 5000);
    go("home");
  });
}

/* ---------- ปิดงาน ---------- */
function openFinish(j){
  fin=j;
  if(!fin.shots) fin.shots=[];
  if(!fin.shotsEnd) fin.shotsEnd=[];
  $("destBox").classList.toggle("hidden", j.type!=="รับสินค้า");
  if(j.type==="รับสินค้า" && !j.dest) j.dest="โรงงาน";
  $("shotLabel").textContent = j.type==="รับสินค้า" ? "รูปใบชั่ง / บิลปลายทาง ที่มีลายเซ็นผู้รับ"
                             : j.type==="ส่งสินค้า" ? "รูปบิลที่มีลายเซ็นลูกค้า" : "รูปหน้างาน";
  $("shotDrop2").textContent = j.type==="รับสินค้า" ? "ถ่ายรูปใบชั่ง / บิลที่เซ็นรับ" : "ถ่ายรูปบิลที่ลูกค้าเซ็น";
  $("fBill").value=j.bill||""; $("finNote").value=j.note||"";
  $("moreBox").classList.add("hidden");
  $("finHead").innerHTML=
    '<div class="jt">'+esc(jobTitle(j))+'</div>' +
    '<div class="meta"><span class="pill '+TYPE_PILL[j.type]+'">'+TYPE_LABEL[j.type]+'</span>' +
    (j.mat&&j.label?'<span>'+j.mat+'</span>':'') +
    plateChip(j)+'<span class="num">'+fmtDate(j.date)+'</span><span>เริ่ม '+clock(j.start&&j.start.at)+' น.</span>' +
    (j.start&&j.start.lat!=null?'<a class="geo" target="_blank" rel="noopener" href="'+mapsPoint(j.start)+'">'+
        (placeOf(j.start) ? esc("📍 เริ่มที่ "+placeOf(j.start).name) : "📍 จุดเริ่มต้น")+'</a>':'<span style="color:var(--ink3)">ไม่มีพิกัดต้นทาง</span>') +
    (j.shots.length?'<button class="btn sm ghost" id="seeBill" style="padding:2px 9px">🧾 ดูรูปบิล '+j.shots.length+' รูป</button>':'') +
    '</div>';
  if($("seeBill")) $("seeBill").onclick=function(){ zoom(fin.shots,0); };
  $("stopBox").classList.toggle("hidden", !TWO_STEP[j.type]);
  paintStops();
  paintDest(); paintEndGeo(); refreshCar2();
  go("finish");
}
function paintDest(){
  var dc=$("destChips").children;
  for(var i=0;i<dc.length;i++) dc[i].setAttribute("aria-pressed", (fin && dc[i].dataset.d===fin.dest)?"true":"false");
}
function paintEndGeo(){
  var e=fin.end, s=fin.start;
  $("endGeoText").textContent=(e&&e.lat!=null)?(placeLabel(e) || (e.lat.toFixed(5)+", "+e.lng.toFixed(5))):"ยังไม่ได้ปัก";
  $("endGeoText").title=(e&&e.lat!=null)?(e.lat.toFixed(5)+", "+e.lng.toFixed(5)):"";
  var d=routeKm(fin), ns=stopsOf(fin).length;
  if(d!=null){
    fin.km=d;
    $("kmVal").textContent=fin.km.toFixed(1)+" กม.";
    $("straightTxt").textContent = ns
      ? "รวมช่วงที่แวะรับของ "+ns+" จุดแล้ว (ตอนนี้เป็นเส้นตรง — ระยะตามถนนระบบคำนวณให้หลังกดงานสำเร็จ)"
      : "ตอนนี้เป็นระยะเส้นตรง — ระยะตามถนนจริงระบบจะคำนวณให้เองหลังกดงานสำเร็จ (ประมาณ 1–2 นาที)";
    $("linkRoute").classList.remove("hidden"); $("linkRoute").href=mapsRouteVia(routePts(fin));
  } else {
    $("kmVal").textContent="–";
    $("straightTxt").textContent="ปักพิกัดปลายทางแล้วระบบจะคำนวณให้";
    $("linkRoute").classList.add("hidden");
  }
}
/* ปุ่ม "งานสำเร็จ" ปักพิกัดปลายทางให้เองถ้ายังไม่เคยปัก แล้วค่อยปิดงาน
   Why (ของจริง 2 ก.ย. 2569): มีคนแนบรูปบิลครบ กดปักพิกัดแล้ว 2 รอบ แล้วนึกว่าจบ
     ไม่ได้กดปุ่มนี้ งานเลยค้างเป็น "กำลังทำงาน" ทั้งที่ส่งของเสร็จไปแล้ว
     พอปุ่มเดียวทำให้ครบ ก็ไม่มีขั้นตอนอื่นให้เข้าใจผิดว่าจบแล้ว
   **ถ้าปักเองไว้แล้ว ยึดพิกัดเดิมเสมอ** เผื่อขับออกจากจุดส่งมาแล้วค่อยกดปิดงาน
   **ปักไม่ได้ก็ยังปิดงานได้** เหมือนตอนกดเริ่มงาน ห้ามให้เรื่องพิกัดขวางการปิดงาน */
function doneJob(){
  if(TWO_STEP[fin.type] && !fin.shotsEnd.length){
    toast("ต้องแนบรูปบิลที่ลูกค้าเซ็นรับ อย่างน้อย 1 รูป ถึงจะปิดงานได้");
    $("car2").scrollIntoView({behavior:"smooth", block:"center"});
    return;
  }
  /* ถามเรื่องจุดแวะตรงจังหวะที่คนขับตัดสินใจ (18 ก.ย. 2569 — เจ้าของสั่ง)
     Why: คนขับไม่รู้ว่าควรกด "แวะรับ" ก่อน หรือ "จบงาน" ก่อน — ความจริงกดอันไหนก่อนก็ได้
          แต่ถ้าจบงานแล้ว **ไม่เปิดงานใหม่เลย** จะไม่มีอะไรมาถาม จุดแวะหายเงียบพร้อมค่าจุดแวะของเขาเอง
          askStopOrNew() ช่วยได้เฉพาะตอนเปิดงาน "รับสินค้า" ใบถัดไป ซึ่งบางวันเขาไม่เปิด
     ถามเฉพาะงานส่ง/รับที่ยังไม่มีจุดแวะ และถามครั้งเดียวต่องาน (`_askedStop` อยู่ในเครื่องเท่านั้น
     TOROW.job ไม่มีช่องนี้ จึงไม่ถูกส่งขึ้นคลาวด์) */
  if(TWO_STEP[fin.type] && !stopsOf(fin).length && !fin._askedStop){
    var j0=fin;
    askChoice({
      title:"วันนี้แวะรับของต่อไหม?",
      body:'แวะรับสินค้าได้ <b>เหมา '+baht(stopRate())+' บาท/งาน ไม่จำกัดจุด</b> ถ้าแวะแล้วไม่บันทึก เงินส่วนนี้จะหายไปเลย<br><br>'+
           'ไม่ได้แวะก็กด "จบงานเลย" ได้ตามปกติ',
      yes:"✓ จบงานเลย ไม่ได้แวะรับของ",
      no:"🛑 ยังต้องแวะรับของ — บันทึกจุดแวะก่อน",
      onYes:function(){ j0._askedStop=true; doneJob(); },
      onNo:function(){ j0._askedStop=true; openStop(); }
    });
    return;
  }
  var job=fin;
  if(job.end && job.end.lat!=null){ finishJobNow(job, true); return; }
  var b=$("btnDone"), orig=b.textContent;
  b.disabled=true; b.textContent="กำลังหาพิกัด…";
  getGeo(function(p){
    b.disabled=false; b.textContent=orig;
    if(p){
      job.end={lat:p.lat, lng:p.lng, at:Date.now()};
      /* paintEndGeo() เป็นตัวคิด km ให้ด้วย — เรียกได้เฉพาะตอนยังอยู่หน้าปิดงานใบเดิม */
      if(job===fin) paintEndGeo();
    }
    finishJobNow(job, !!p);
  });
}
function finishJobNow(j, gotGeo){
  j.bill=$("fBill").value.trim();
  j.note=$("finNote").value.trim();
  if(!j.end) j.end={lat:null,lng:null,at:Date.now()};
  j.end.at=Date.now();
  j.status="done";
  var rk=routeKm(j); if(rk!=null) j.km=rk;
  var r=findRate(j.type, j.label);
  if(r){ j.price=r.price; j.priced=true; }
  /* ลำดับต้องตรงกับ jobs_guard_money() เป๊ะ: ค่าเที่ยวเหมา → รถบริษัท → ปกติ */
  var flat=flatTripFor(j);
  if(flat!==null){ j.price=flat; j.priced=true; j.flatTrip=true; }
  else if(isCompanyJob(j)){ j.price=0; j.priced=true; j.flatTrip=false; }
  save();
  if(!j.priced){ notifyOwner(j); sendCardPhoto(j); }
  var msg = j.flatTrip
          ? (payOf(j)>0 ? "งานสำเร็จ — ค่าเที่ยวเหมา "+baht(payOf(j))+" บาท"
                        : "งานสำเร็จ — วันนี้คิดค่าเที่ยวเหมาไปแล้ว งานนี้จึงไม่บวกเพิ่ม")
          : isCompanyJob(j) ? "งานสำเร็จ — รถบริษัท ไม่มีค่าเที่ยว"
          : (j.priced ? "งานสำเร็จ "+baht(payOf(j))+" บาท"
                      : "งานสำเร็จ — แจ้งเจ้าของให้ใส่ค่าเที่ยวแล้ว");
  var where = gotGeo ? placeLabel(j.end) : "";
  toast(gotGeo ? (where ? msg+"\nปลายทาง: "+where : msg) : msg+" (ปักพิกัดปลายทางไม่ได้)", where ? 5000 : 0);
  go("home");
}
/* ---------- ส่งลิงก์รูปบิลให้บอทเอาไปแนบการ์ด "รอใส่ราคา" (v25 · 14 ก.ย. 2569) ----------
   ถังรูปเป็นถังปิด บอทเข้าไม่ได้ → แอปขอ "ลิงก์ชั่วคราว 12 ชม." ของรูปใบนั้นแล้วส่ง path นี้ให้ฐานข้อมูล
   ฝั่งฐานข้อมูลรับเฉพาะลิงก์ของถัง trip-photos และเก็บไว้ไม่เกิน 2 วัน
   Why ต้องเป็นแอปส่ง: ฐานข้อมูลเซ็นลิงก์เองไม่ได้ (ไม่มีคีย์) และ pg_net เรียกแล้วรอผลตอบกลับไม่ได้
   ถ้าส่งไม่สำเร็จ/ออฟไลน์ ไม่เป็นไร — ฐานข้อมูลจะส่งการ์ดเป็นข้อความล้วนให้เองใน 45 วินาที
   **ห้าม throw** เรื่องรูปต้องไม่ขวางการปิดงาน */
function sendCardPhoto(j){ /* ระบบใหม่: การ์ด Telegram ทำที่ตัวกลาง */ }

function notifyOwner(j){
  var msg="🚛 งานใหม่รอใส่ค่าเที่ยว\n"+
    "คนขับ: "+emp(j.emp).name+"\n"+
    "รถ: "+(j.truck?truck(j.truck).plate:"–")+"\n"+
    "งาน: "+jobTitle(j)+"\n"+
    "วันที่: "+fmtDate(j.date)+"\n"+
    "ระยะทาง: "+(j.km?j.km.toFixed(1)+" กม.":"–")+
    (j.nights?"\nค้างคืน: "+j.nights+" คืน":"");
  DB.tg.log.unshift({at:Date.now(), msg:msg});
  DB.tg.log=DB.tg.log.slice(0,10);
  save();
}

/* ---------- แสดงผล ---------- */
function sorted(list){
  return list.slice().sort(function(a,b){
    if(a.date!==b.date) return a.date<b.date?1:-1;
    return (b.at||0)-(a.at||0);
  });
}
function sum(list,k){ var s=0; list.forEach(function(x){ s+=(k==="km" ? kmOf(x) : (x[k]||0)); }); return s; }
/* =============== ระยะทางตามถนน (v28 · 16 ก.ย. 2569 — เจ้าของสั่ง) ===============
   Why: j.km เป็นเส้นตรงระหว่างพิกัด (งานส่งบล็อคอุดร 84.1 กม. แต่ Google Maps 112 กม.)
   ฐานข้อมูลถามระยะถนนจริงจาก OSRM/OpenRouteService หลังปิดงาน แล้วเก็บใน jobs.road_km (cron road-sweep ทุกนาที)
   **j.km ยังเป็นเส้นตรงเหมือนเดิม** เพราะ guessRate()/guess_rate จับคู่ราคางานเดิมด้วยระยะ ±3 กม.
   road_km ใช้ได้เฉพาะตอนพิกัดทั้งสายยังตรงกับตอนโหลด (_roadSig) — แก้พิกัดในเครื่องแล้วกลับไปโชว์เส้นตรงจนกว่าจะโหลดใหม่
   ไม่มีระยะถนน = โชว์เส้นตรงพร้อมป้าย "(เส้นตรง)" */
function roadSig(j){ return JSON.stringify(routePts(j)); }
function roadOk(j){ return !!j && j.roadKm!=null && j._roadSig!=null && j._roadSig===roadSig(j); }
function kmOf(j){ return roadOk(j) ? j.roadKm : (j.km||0); }
function kmText(j){
  if(roadOk(j)) return j.roadKm.toFixed(1)+" กม.";
  if(!j.km) return "";
  if(roadPending(j)){ roadPollSoon(); return j.km.toFixed(1)+" กม. (เส้นตรง · กำลังคิดระยะถนน…)"; }
  return j.km.toFixed(1)+" กม. (เส้นตรง)";
}
/* ระยะถนนที่ "กำลังจะมา" (25 ก.ย. 2569)
   Why: เจ้าของแก้พิกัดแล้วเห็น "104.8 กม. (เส้นตรง)" เทียบกับ Google 134 กม. นึกว่าระบบผิด
   ที่จริงคลาวด์คิดระยะถนนให้ใน 1–2 นาที (cron road-sweep) แต่หน้าจอไม่ดึงมาจนกว่าจะรีเฟรช
   รอ = งานปิดแล้ว และ (พิกัดในเครื่องเพิ่งเปลี่ยน หรือเพิ่งปิดงานไม่เกิน 3 ชม.) · ดึงซ้ำทุก 60 วิ ไม่เกิน 6 รอบ/งาน */
function roadPending(j){
  if(!j || j.status!=="done" || roadOk(j) || (j._roadTry||0)>=6) return false;
  if(routePts(j).length<2) return false;
  if(j._roadSig!==roadSig(j)) return true;
  return j.roadKm==null && j.end && j.end.at && (Date.now()-j.end.at) < 3*3600e3;
}
var ROADPOLL=null;
function roadPollSoon(){
  if(ROADPOLL || !AUTH.token || (PRV&&PRV.on)) return;
  ROADPOLL=setTimeout(roadPoll, 60000);
}
function roadPoll(){
  ROADPOLL=null;
  var list=(DB.job||[]).filter(function(j){ return isUuid(j.id) && roadPending(j); }).slice(0,30);
  if(!list.length) return;
  list.forEach(function(j){ j._roadTry=(j._roadTry||0)+1; });
  rest("jobs?select=id,road_km,start_lat,start_lng,end_lat,end_lng&id=in.("+list.map(function(j){return j.id;}).join(",")+")")
  .then(function(rows){
    var got=0;
    (rows||[]).forEach(function(r){
      var j=DB.job.find(function(x){ return x.id===r.id; });
      if(!j || r.road_km==null) return;
      /* road_km บนคลาวด์ต้องเป็นของพิกัดชุดเดียวกับในเครื่อง — ถ้า save() ยังไม่ขึ้น คลาวด์ยังถือพิกัดเก่า */
      var same=function(a,b){ return a!=null && b!=null && Math.abs(a-b)<1e-6; };
      if(!(j.start && j.end && same(r.start_lat,j.start.lat) && same(r.start_lng,j.start.lng) &&
           same(r.end_lat,j.end.lat) && same(r.end_lng,j.end.lng))) return;
      j.roadKm=num(r.road_km,0); j._roadSig=roadSig(j); got++;
    });
    if(got) render();
    if((DB.job||[]).some(roadPending)) roadPollSoon();
  }).catch(function(){ roadPollSoon(); });
}
/* ระยะถนนทันที (26 ธ.ค. 69 · คุณหลิง: แก้พิกัดแล้วรอนาน กดราคาผิด) — การ์ดรอใส่ราคาที่ยังไม่มีระยะถนน → ขอตัวกลางคิดเดี๋ยวนี้
   ทีละงาน · ผลใช้ได้เมื่อจุดที่ตัวกลางใช้คิดตรงกับจุดบนจอ · เกิน 45 วิ/ล้ม = เลิกพักปุ่ม ตัวตั้งเวลาทำต่อเอง */
var RNOW={}, RNOW_BUSY=false, RNOW_CARD={}, RNOW_MS=45000;
function rnKey(j){ return j.id+"|"+roadSig(j); }
function rnPts(a){ return a.map(function(p){ return p.join(","); }).join("|"); }
function rnMine(j){ return rnPts(routePts(j).map(function(p){ return [Math.round(p.lat*1e6), Math.round(p.lng*1e6)]; })); }
function rnState(j){
  if(roadOk(j)) return "ok";
  if(PRV.on || !isStaff(me) || !isUuid(j.id) || j.status!=="done" || routePts(j).length<2) return "none";
  var k=rnKey(j), r=RNOW[k];
  if(!r) r=RNOW[k]={id:j.id, st:"wait", at:Date.now(), next:0, skip:false}, setTimeout(function(){ rnCard(j.id); }, RNOW_MS+200);   /* ครบ 45 วิ (รวมเวลาต่อคิว/รอบันทึก) = ปลดปุ่มเสมอ */
  if(r.st==="wait") rnRun();
  return r.st;
}
function rnCard(id){ var c=RNOW_CARD[id]; if(c && c.el.isConnected) c.paint(); }
function rnRun(){
  if(RNOW_BUSY) return;
  var now=Date.now(), pick=null, soon=0;
  Object.keys(RNOW).forEach(function(k){
    var r=RNOW[k]; if(r.st!=="wait") return;
    var j=find(DB.job, r.id);
    if(!j || rnKey(j)!==k){ delete RNOW[k]; return; }
    if(roadOk(j)){ r.st="ok"; rnCard(r.id); return; }
    if(r.sent && now-r.sent>RNOW_MS){ r.st="fail"; rnCard(r.id); return; }
    if(!lgSaving() && r.next<=now){ if(!pick) pick=k; } else soon=1;
  });
  if(!pick){ if(soon){ RNOW_BUSY=true; setTimeout(function(){ RNOW_BUSY=false; rnRun(); }, 700); } return; }
  var q=RNOW[pick]; q.sent=q.sent||now; RNOW_BUSY=true;
  var over=false, cut=setTimeout(function(){ end(null); }, 25000);
  function end(x){
    if(over) return; over=true; clearTimeout(cut); RNOW_BUSY=false;
    var j=find(DB.job, q.id);
    if(j && rnKey(j)===pick && !roadOk(j)){
      if(x && x.ok && x.road==="done" && Array.isArray(x.pts) && rnPts(x.pts)===rnMine(j)){ j.roadKm=num(x.km_t,0)/10; j._roadSig=roadSig(j); q.st="ok"; }
      else if(x && x.ok && x.road!=="fail" && x.road!=="none") q.next=Date.now()+2500;   /* พิกัดใหม่ยังไม่ถึงตัวกลาง / มีรอบอื่นกำลังคิด = ลองอีก */
      else q.st="fail";
    }
    rnCard(q.id); rnRun();
  }
  RC.call("job-road-now",{job_id:q.id}).then(end, function(){ end(null); });
}
function nightRate(j){ return (j.nightRate!=null && j.nightRate!=="") ? j.nightRate : (DB.set.night||0); }
function nightPay(j){ return (j.nights||0)*nightRate(j); }
/* ฐานค่าเที่ยว ต้องตรงกับสูตร total_pay ใน DB (rungchai_v5_thasai.sql) เป๊ะๆ
   ไม่งั้นตัวเลขบนจอกับตัวเลขในฐานข้อมูลจะไม่ตรงกัน */
function payBase(j){
  var p=j.price||0;
  if(j.payMode==="วัน") return p*(j.days||1);
  if(j.payMode==="คิว") return p*(j.qty||0);
  return p;
}
/* ---------- จุดแวะรับสินค้า (v17 · เจ้าของสั่ง 5 ก.ย. 2569) ----------
   หนึ่งสายเดินทาง = งานหนึ่งใบ · ส่งปลายทางแล้วแวะรับของต่อได้ไม่จำกัดจุด จุดละเรตในหน้าตั้งค่า
   **กติกาเงินต้องตรงกับ stops_guard() + total_pay ฝั่งฐานข้อมูลเป๊ะ**
   ฐานข้อมูลเป็นคนใส่ pay ให้เอง หน้าเว็บจึงไม่ส่งช่องนี้ขึ้นไป (เหมือน liters ของน้ำมัน)
   ของที่เพิ่งบันทึกในเครื่องยัง pay=0 อยู่ ตอนโชว์จึงตกไปใช้เรตในตั้งค่าแทน */
function stopsOf(j){
  if(!j || !DB.stop) return [];
  return DB.stop.filter(function(t){ return t.job===j.id; })
                .sort(function(a,b){ return (a.seq||0)-(b.seq||0) || (a.at||0)-(b.at||0); });
}
function stopRate(){ return (DB.set.stopRate==null?100:DB.set.stopRate); }
function stopPay(t){ return (t.pay||0)>0 ? t.pay : stopRate(); }
/* ค่าแวะรับสินค้า "เหมาต่องาน ไม่จำกัดจุด" (3 ต.ค. 2569 — เจ้าของสั่ง ย้อนใช้ตั้งแต่ 1 ก.ย. 2569)
   งานตั้งแต่ STOP_FLAT_FROM: ได้ค่าจุดสูงสุดจุดเดียว (ปกติ = 100) ไม่ว่าจะแวะกี่จุด · ก่อนหน้านั้น: บวกทุกจุดแบบเดิม
   ต้องตรงกับ public.stops_recalc() ฝั่งฐานข้อมูล (v36) */
var STOP_FLAT_FROM="2026-09-01";
function stopFlat(j){ return !!j && (j.date||"")>=STOP_FLAT_FROM; }
function stopsSum(j, vals){
  if(!vals.length) return 0;
  return stopFlat(j) ? Math.max.apply(null, vals) : vals.reduce(function(a,b){ return a+b; },0);
}
function stopsPay(j){ return stopsSum(j, stopsOf(j).map(stopPay)); }
var STOP_WORD = "เหมางานละ ";
/* จุดแวะสุดท้าย = จุดจบงาน (เจ้าของยืนยัน) → ระยะทางต้องคิดสะสมทั้งสาย ไม่ใช่ต้นทาง–ปลายทางอย่างเดียว */
/* ดูรายละเอียดทั้งสาย: เริ่ม → ส่ง → จุดแวะแต่ละจุด (ชื่อสถานที่ · สินค้า · เวลา · ค่าจุดแวะ · รูปบิล · แผนที่) */
function ptLabel(p){
  if(!p || p.lat==null) return "ไม่มีพิกัด";
  return placeLabel(p) || ("📍 "+p.lat.toFixed(5)+", "+p.lng.toFixed(5));
}
function buildStopsView(j, pan){
  pan.innerHTML="";
  var wrap=document.createElement("div"); wrap.className="stack"; wrap.style.gap="8px";
  var steps=[];
  if(j.start) steps.push({k:"เริ่มงาน", p:j.start, at:j.start.at, shots:j.shots||[]});
  if(j.end && j.end.lat!=null) steps.push({k:(j.type==="ส่งสินค้า"?"ส่งของ":"ปลายทาง"), p:j.end, at:j.end.at, shots:j.shotsEnd||[]});
  stopsOf(j).forEach(function(t,i){
    steps.push({k:"จุดแวะที่ "+(i+1), p:t, at:t.at, shots:t.shots||[], stop:t});
  });
  var head=document.createElement("div"); head.className="hint"; head.style.fontWeight="600";
  head.textContent="เส้นทางงานนี้ "+steps.length+" จุด · "+kmText(j)+(stopsOf(j).length?(stopFlat(j)?" · ค่าแวะเหมา +":" · ค่าจุดแวะรวม +")+baht(stopsPay(j))+" บาท":"");
  wrap.appendChild(head);
  steps.forEach(function(st, n){
    var c=document.createElement("div"); c.className="card pad";
    c.style.cssText="box-shadow:none; margin:0; background:"+(st.stop?"var(--ok-soft)":"var(--surface2)");
    var t=st.stop;
    c.innerHTML=
      '<div class="row" style="justify-content:space-between; align-items:flex-start; gap:8px">' +
        '<div><b>'+(n+1)+'. '+esc(st.k)+'</b> <span class="hint">'+(st.at?clock(st.at)+' น.':'')+'</span>' +
          '<div style="margin-top:2px">'+esc(ptLabel(st.p))+'</div>' +
          (t ? '<div class="hint">สินค้า: '+esc(t.mat||"–")+(t.note?' · '+esc(t.note):'')+'</div>' : '') +
        '</div>' +
        (t && !stopFlat(j) ? '<div class="num" style="font-weight:700; white-space:nowrap">+'+baht(stopPay(t))+'</div>' : '') +
      '</div>';
    var bar=document.createElement("div");
    bar.style.cssText="display:flex; flex-wrap:wrap; gap:6px; margin-top:8px; align-items:center";
    (st.shots||[]).forEach(function(u,i){
      var im=document.createElement("img"); im.className="thumb"; phSet(im,u); im.alt="รูปบิล";
      paintRot(im,u); im.onclick=function(){ zoom(st.shots,i); };
      bar.appendChild(im);
    });
    if(!(st.shots||[]).length){
      var nr=document.createElement("span"); nr.className="hint"; nr.textContent="ไม่มีรูป"; bar.appendChild(nr);
    }
    if(st.p && st.p.lat!=null){
      var a=document.createElement("a"); a.className="btn sm ghost"; a.target="_blank"; a.rel="noopener";
      a.href=mapsPoint({lat:st.p.lat, lng:st.p.lng}); a.textContent="📍 ดูบนแผนที่";
      bar.appendChild(a);
    }
    c.appendChild(bar);
    wrap.appendChild(c);
  });
  pan.appendChild(wrap);
}
function routePts(j){
  var pts=[];
  if(j.start && j.start.lat!=null) pts.push({lat:j.start.lat, lng:j.start.lng});
  if(j.end   && j.end.lat!=null)   pts.push({lat:j.end.lat,   lng:j.end.lng});
  stopsOf(j).forEach(function(t){ if(t.lat!=null) pts.push({lat:t.lat, lng:t.lng}); });
  return pts;
}
function routeKm(j){
  var pts=routePts(j);
  if(pts.length<2) return null;
  var d=0;
  for(var i=1;i<pts.length;i++) d+=haversine(pts[i-1], pts[i]);
  return Math.round(d*10)/10;
}
/* ค่ารอคิวโรงโม่ (v42) — เจ้าของใส่เอง · ต้องตรงกับ total_pay ฝั่งฐานข้อมูล (+ wait_pay) */
function waitPayOf(j){ return (j && j.waitPay>0) ? j.waitPay : 0; }
/* =============== ค่ารอคิวโรงโม่ (v42 · 2 พ.ย. 2569 — เจ้าของสั่ง) ===============
   [stated] ใช้เฉพาะงานรับสินค้าที่โรงโม่ (สถานที่ในสมุดที่ชื่อขึ้นต้น "โรงโม่") · ฟังก์ชันอื่นยังไม่เปิด
   คนขับแตะ "รับสินค้า" ตอนอยู่ในรัศมีโรงโม่ → เลือก "ยังรอคิว" = เริ่มนับ · กด "ได้ใบชั่งแล้ว" เปิดงาน = หยุดนับ
   ฟรี 2 ชม. แล้ว 50/ชม. · [stated 2 พ.ย. 16:13] นับเฉพาะชั่วโมงที่รอครบ (ปัดลง) — เจ้าของกังวลต้นทุน เดิมปัดขึ้น
   สูงสุด 300/วัน/คน · เริ่มนับไม่ก่อนเวลาเปิดโรงโม่ (places.open_t)
   [stated] งานที่มีค่าค้างคืน = ไม่มีค่ารอ · ไม่นับข้ามคืน (หยุดที่เวลาปิดโรงโม่ ไม่ได้ตั้งเวลาปิด = หยุดเที่ยงคืน)
   [stated] คนขับเห็นแค่เวลา ไม่เห็นตัวเลขเงิน · เจ้าของกดยืนยันเงินเอง ระบบไม่บวกให้
   ห่างโรงโม่เกินรัศมี = ไม่ให้เริ่มนับ · จับ GPS ไม่ได้ = ให้นับแต่ขึ้นธง
   สถานะรอคิวอยู่ในเครื่องคนขับ (localStorage) จนกว่าจะเปิดงาน — ยังไม่ใช่งาน จึงไม่ขึ้นคลาวด์ */
var WAIT_KEY="rc-wait-", WAITMEM=null, WAIT_TICK=null;
var WAIT_FLAG_TXT={nogps:"ตอนกดรอคิวจับ GPS ไม่ได้", acc:"GPS ตอนกดรอคิวไม่แม่น", farstart:"ตอนเริ่มงานไม่ได้อยู่ที่โรงโม่",
                   fuel:"มีรายการเติมน้ำมันระหว่างรอ", job:"มีงานอื่นระหว่างรอ"};
function isQuarry(x){ return !!x && /^โรงโม่/.test((x.name||"").trim()); }
function wvCfg(){ var r=rv2(); return {free:num(r.waitFree,2), rate:num(r.waitRate,50), cap:num(r.waitCap,300)}; }
function quarryNear(p){
  if(!p || p.lat==null) return null;
  var best=null, bd=1e12;
  (DB.places||[]).forEach(function(x){ if(!isQuarry(x)) return; var d=haversine(p,x)*1000; if(d<bd){ bd=d; best=x; } });
  return best ? {place:best, d:bd, inside:bd<=best.r} : null;
}
function waitGet(){
  if(!me) return null;
  if(PRV && PRV.on) return WAITMEM;
  try{ var s=localStorage.getItem(WAIT_KEY+me.id); return s ? JSON.parse(s) : null; }catch(e){ return WAITMEM; }
}
function waitSet(w){
  WAITMEM=w;
  if(!me || (PRV && PRV.on)) return;
  try{ if(w) localStorage.setItem(WAIT_KEY+me.id, JSON.stringify(w)); else localStorage.removeItem(WAIT_KEY+me.id); }catch(e){}
}
function hmAt(ts, hm){ var d=new Date(ts), p=(hm||"").split(":"); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), +p[0]||0, +p[1]||0).getTime(); }
/* เวลาเริ่มนับ = ไม่ก่อนเวลาเปิดโรงโม่ของวันนั้น */
function waitFromOf(at, pl){ return (pl && pl.open) ? Math.max(at, hmAt(at, pl.open)) : at; }
/* นาทีที่นับได้ (หยุดที่เวลาปิดโรงโม่ ถ้ามี) */
function waitMins(from, until, pl){
  if(!from || !until) return 0;
  var u=until;
  if(pl && pl.close){ var c=hmAt(from, pl.close); if(c>from && u>c) u=c; }
  var eod=hmAt(from, "24:00"); if(u>eod) u=eod;   /* ไม่นับข้ามคืน */
  return Math.max(0, Math.floor((u-from)/60000));
}
function hmTxt(mins){ mins=Math.max(0, Math.floor(mins||0)); return Math.floor(mins/60)+":"+pad(mins%60); }
function waitPaidHrs(mins){ var over=mins-wvCfg().free*60; return over>0 ? Math.floor(over/60) : 0; }
function waitPlaceOf(j){ return j && j.waitPlace ? find(DB.places||[], j.waitPlace) : null; }
function waitMinsOf(j){
  if(!j || !j.waitAt || !j.start || !j.start.at) return 0;
  return waitMins(j.waitFrom||j.waitAt, j.start.at, waitPlaceOf(j));
}
/* เสนอเงินค่ารอให้เจ้าของ (ไม่แตะงาน) — ตัดเพดานต่อวันจากใบอื่นของคนเดียวกันที่ใส่ค่ารอไปแล้ว */
function waitSuggest(j){
  if(!j || !j.waitAt) return null;
  var c=wvCfg(), mins=waitMinsOf(j), hrs=waitPaidHrs(mins), raw=hrs*c.rate;
  var other=0;
  DB.job.forEach(function(o){ if(o.id!==j.id && o.emp===j.emp && o.date===j.date) other+=waitPayOf(o); });
  var pay=Math.max(0, Math.min(raw, c.cap-other));
  var night=(j.nights||0)>0;
  if(night) pay=0;   /* ได้ค่าค้างคืนแล้ว = ไม่มีค่ารอ */
  var flags=(j.waitFlag||"").split(",").filter(Boolean);
  return {mins:mins, hrs:hrs, raw:raw, pay:pay, other:other, cap:c.cap, flags:flags, pl:waitPlaceOf(j), night:night};
}
/* คนอื่นที่รอโรงโม่เดียวกันวันเดียวกัน + ค่าเฉลี่ย 60 วันของโรงโม่นั้น → จับเคสรอนานผิดปกติ */
function waitCompare(j){
  var same=[], hist=[], lim=Date.now()-60*864e5;
  DB.job.forEach(function(o){
    if(o.id===j.id || !o.waitAt || o.waitPlace!==j.waitPlace) return;
    var m=waitMinsOf(o); if(!(m>0)) return;
    if(o.date===j.date) same.push({name:emp(o.emp).name, m:m});
    if(o.waitAt>=lim) hist.push(m);
  });
  var avg=hist.length ? hist.reduce(function(a,b){ return a+b; },0)/hist.length : 0;
  return {same:same, avg:avg, n:hist.length};
}
function waitInfoHtml(j){
  var w=waitSuggest(j); if(!w) return "";
  var cmp=waitCompare(j), odd=false, h='';
  h+='<div><b>⏱️ รอคิว'+(w.pl?' '+esc(w.pl.name):'')+' '+hmTxt(w.mins)+' ชม.</b> '+
     '<span class="hint">ถึง '+clock(j.waitAt)+' น.'+((j.waitFrom||j.waitAt)>j.waitAt?' · เริ่มนับ '+clock(j.waitFrom)+' น. (โรงโม่เปิด)':'')+
     ' → เริ่มงาน '+clock(j.start&&j.start.at)+' น.</span></div>';
  h+='<div class="hint">ฟรี '+wvCfg().free+' ชม. · นับเฉพาะชั่วโมงที่รอครบ → '+w.hrs+' ชม. × '+baht(wvCfg().rate)+' = '+baht(w.raw)+' บาท'+
     (w.night ? ' · <b>มีค่าค้างคืน → ไม่คิดค่ารอ</b>' :
      (w.raw>w.pay ? ' · <b>ตัดเพดานวันละ '+baht(w.cap)+' (ใบอื่นวันนี้ใส่ไปแล้ว '+baht(w.other)+')</b>' : ''))+'</div>';
  if(cmp.same.length) h+='<div class="hint">วันเดียวกันที่นี่: '+cmp.same.map(function(x){ return esc(x.name)+' '+hmTxt(x.m); }).join(" · ")+'</div>';
  if(cmp.n>=3){
    h+='<div class="hint">ปกติที่นี่รอเฉลี่ย '+hmTxt(cmp.avg)+' ชม. ('+cmp.n+' ครั้ง)</div>';
    if(w.mins>cmp.avg*2 && w.mins>180) odd=true;
  }
  if(cmp.same.length && w.mins>Math.max.apply(null, cmp.same.map(function(x){ return x.m; }))*2 && w.mins>180) odd=true;
  var fl=w.flags.map(function(f){ return WAIT_FLAG_TXT[f]||f; });
  if(odd) fl.push("รอนานกว่าปกติมาก");
  if(fl.length) h+='<div style="color:var(--warn); font-weight:600">⚠️ '+fl.map(esc).join(" · ")+' — ตรวจก่อนจ่าย (เทียบเวลาชั่งเข้าบนตั๋วได้)</div>';
  return h;
}
/* ---------- ฝั่งคนขับ ---------- */
function geoAcc(cb){
  if(!navigator.geolocation){ cb(null); return; }
  var done=false, t=setTimeout(function(){ if(!done){ done=true; cb(null); } }, 15000);
  navigator.geolocation.getCurrentPosition(
    function(p){ if(done) return; done=true; clearTimeout(t); cb({lat:p.coords.latitude, lng:p.coords.longitude, acc:p.coords.accuracy||0}); },
    function(){ if(done) return; done=true; clearTimeout(t); cb(null); },
    {enableHighAccuracy:true, timeout:12000, maximumAge:0});
}
var NEW_TYPES=[["ส่งสินค้า","🚚"],["รับสินค้า","📦"],["ทั่วไป","🧰"],["อื่นๆ","✳️"]];
function paintNewGrid(show){
  var g=$("newGrid"); if(!g) return;
  g.classList.toggle("hidden", !show);
  if(!show) return;
  if(!g.children.length){
    NEW_TYPES.forEach(function(x){
      var b=document.createElement("button"); b.type="button"; b.dataset.t=x[0];
      b.innerHTML='<span>'+(TYPE_ICON[x[0]]||x[1])+'</span>'+esc(x[0]==="ทั่วไป"?"งานทั่วไป":(TYPE_LABEL[x[0]]||x[0]));
      b.onclick=function(){ tapNewType(x[0], b); };
      g.appendChild(b);
    });
  }
}
function tapNewType(t, btn){
  if(busyGuard()) return;
  if(t!=="รับสินค้า" || !(DB.places||[]).some(isQuarry)){ openNew(t); return; }
  var keep=btn.innerHTML; btn.disabled=true; btn.innerHTML='<span>⏳</span>กำลังจับพิกัด…';
  geoAcc(function(pos){
    btn.disabled=false; btn.innerHTML=keep;
    var q=pos ? quarryNear(pos) : null;
    if(pos && q && q.inside && pos.acc<=1000){
      askChoice({title:"📍 อยู่ที่ "+q.place.name, body:"รับสินค้าที่โรงโม่ — ตอนนี้เป็นแบบไหน",
        yes:"⏱️ ยังรอคิว — เริ่มนับเวลารอ", no:"🧾 ได้ใบชั่งแล้ว — เริ่มงานเลย",
        onYes:function(){ waitStart(pos, q.place, ""); }, onNo:function(){ openNew(t); }});
      return;
    }
    if(!pos || pos.acc>1000){
      askChoice({title:"❓ จับพิกัดไม่ได้", body:"ถ้ากำลังรอคิวที่โรงโม่ เริ่มนับได้ แต่<b>เจ้าของจะตรวจก่อน</b>คิดค่ารอ<br>ออกไปที่โล่งแล้วลองใหม่ จะจับได้ง่ายกว่า",
        yes:"⏱️ รอคิวที่โรงโม่ — เริ่มนับ (เจ้าของตรวจ)", no:"เริ่มงานรับสินค้าเลย",
        onYes:function(){ waitStart(pos, (pos && q) ? q.place : null, pos ? "acc" : "nogps"); }, onNo:function(){ openNew(t); }});
      return;
    }
    if(q && q.d<=15000){
      askChoice({title:"⛔ ยังไม่ถึงโรงโม่", body:"ตอนนี้ห่าง"+esc(q.place.name)+" <b>"+(q.d/1000).toFixed(1)+" กม.</b><br>ยังไม่เริ่มนับเวลารอ — ถึงโรงโม่แล้วค่อยแตะ \"รับสินค้า\" ใหม่",
        yes:"เริ่มงานรับสินค้าเลย (ไม่ได้รอคิว)", no:"ปิด — ถึงแล้วค่อยกดใหม่",
        onYes:function(){ openNew(t); }, onNo:function(){}});
      return;
    }
    openNew(t);
  });
}
function waitStart(pos, pl, flag){
  var at=Date.now();
  waitSet({at:at, from:waitFromOf(at, pl), lat:pos?pos.lat:null, lng:pos?pos.lng:null,
           place:pl?pl.id:null, name:pl?pl.name:"", open:pl?pl.open:"", close:pl?pl.close:"", flag:flag||""});
  toast("เริ่มนับเวลารอคิวแล้ว — โหลดเสร็จได้ใบชั่ง ค่อยกดเริ่มงาน", 3500);
  render();
}
function waitCardHtml(w){
  var pl={open:w.open, close:w.close};
  var mins=waitMins(w.from||w.at, Date.now(), pl), before=Date.now()<(w.from||w.at);
  return '<div class="meta" style="margin:0 0 4px"><span class="pill t3">⏱️ รอคิวโหลด</span></div>'+
    '<div class="jt" style="font-size:19px">'+(w.name?'📍 '+esc(w.name):'❓ ไม่รู้ว่าโรงโม่ไหน')+'</div>'+
    '<div class="hint">ถึง '+clock(w.at)+' น.'+(w.flag?'':' · ✓ ตรงโรงโม่')+'</div>'+
    '<div class="wt">'+hmTxt(mins)+' <span style="font-size:18px">ชม.</span></div>'+
    ((w.from||w.at)>w.at ? '<div class="hint" style="margin-top:6px; background:var(--surface); border-radius:10px; padding:8px 10px">🕖 โรงโม่เปิด '+esc(w.open)+' น. — <b>เริ่มนับตั้งแต่ '+clock(w.from)+'</b>'+(before?' (ยังไม่ถึงเวลา)':'')+'</div>' : '')+
    '<div class="hint" style="margin-top:4px">ฟรี '+wvCfg().free+' ชม. แรก</div>'+
    (w.flag ? '<div class="card pad" style="box-shadow:none; margin-top:8px; background:var(--warn-soft); color:var(--warn)">⚠️ '+esc(WAIT_FLAG_TXT[w.flag]||w.flag)+' — นับเวลาไว้ให้แล้ว <b>เจ้าของจะตรวจก่อนคิดค่ารอ</b></div>' : '');
}
function renderWaitCard(box, w){
  var d=document.createElement("div"); d.className="wait-card"; d.id="waitCard";
  d.innerHTML=waitCardHtml(w);
  var b=document.createElement("button"); b.className="btn primary big block"; b.style.marginTop="12px";
  b.textContent="✓ โหลดเสร็จ ได้ใบชั่งแล้ว — เริ่มงานรับสินค้า";
  b.onclick=function(){ openNew("รับสินค้า"); };
  var c=document.createElement("button"); c.className="btn ghost sm block"; c.style.marginTop="8px";
  c.textContent="ยกเลิก ไม่ได้รอแล้ว";
  armBtn(c, "กดอีกครั้ง = ยกเลิกการนับเวลารอ", function(){ waitSet(null); toast("ยกเลิกการนับเวลารอแล้ว"); render(); });
  d.appendChild(b); d.appendChild(c); box.appendChild(d);
  clearInterval(WAIT_TICK);
  WAIT_TICK=setInterval(function(){
    var el=$("waitCard"), ww=waitGet();
    if(!el || !ww){ clearInterval(WAIT_TICK); WAIT_TICK=null; return; }
    var keep=[].slice.call(el.querySelectorAll("button"));
    el.innerHTML=waitCardHtml(ww); keep.forEach(function(x){ el.appendChild(x); });
  }, 30000);
}
function waitFlagsAtStart(w, pos){
  var f=(w.flag||"").split(",").filter(Boolean);
  var pl=w.place ? find(DB.places||[], w.place) : null;
  if(pl && pos && pos.lat!=null && haversine(pos, pl)*1000 > pl.r && f.indexOf("farstart")<0) f.push("farstart");
  if(DB.fuel.some(function(x){ return x.emp===me.id && x.at && x.at>w.at; })) f.push("fuel");
  if(DB.job.some(function(x){ return x.emp===me.id && x.at && x.at>w.at; })) f.push("job");
  return f.join(",");
}
function payOf(j){ return payBase(j)+nightPay(j)+stopsPay(j)+waitPayOf(j); }
/* ค่าแรงงานทั่วไปคิดเป็นรายวัน วันละครั้ง งานทั่วไปงานที่ 2 ของวันเดียวกันจึงเป็น 0
   (เจ้าของเข้าไปแก้ยอดทีหลังได้ ถ้าวันนั้นตกลงจ่ายมากกว่านั้น)
   กติกานี้ต้องตรงกับ jobs_guard_money() ใน DB เป๊ะ ไม่งั้นจอกับคลาวด์จะไม่ตรงกัน */
/* ค่าเที่ยวเหมาวันงานทั่วไป (เจ้าของยืนยัน 3 ก.ย. 2569)
   วันไหนลงงาน "ทั่วไป" (ค่าแรง 300/วัน) แล้ววันนั้นมีงานส่ง/รับสินค้าด้วย
   → คิดค่าเที่ยวเหมาให้ 50 บาท/วัน **แทนค่าเที่ยวปกติ** ไม่ใช้สมุดราคางาน
   → ใบที่ 2 ของวันเดียวกันได้ 0 (รูปเดียวกับกติกางานทั่วไปวันละครั้ง)
   → รวมวันนั้น 300 + 50 = 350 · **เบี้ยเลี้ยงยังเป็น 3,000/เดือนเหมือนเดิม ห้ามบวก 100/วัน ซ้ำ**
   กติกาต้องตรงกับ jobs_guard_money() ฝั่งฐานข้อมูลเป๊ะ (rungchai_v16_general_trip.sql)
   **มาก่อนกติการถบริษัท** เพราะ 50 นี้เป็นค่าแรงของคนที่กินรายวัน ไม่ใช่ค่าเช่ารถ */
function hasGeneralDay(empId, date){
  return DB.job.some(function(j){ return j.emp===empId && j.date===date && j.type==="ทั่วไป"; });
}
function flatTripUsed(empId, date, exceptId){
  return DB.job.some(function(j){
    return j.emp===empId && j.date===date && j.id!==exceptId &&
           (j.type==="ส่งสินค้า"||j.type==="รับสินค้า") && (j.price||0)>0;
  });
}
/* คืนจำนวนเงินที่งานใบนี้ควรได้ตามกติกาเหมา · คืน null ถ้าไม่เข้าเงื่อนไข */
function flatTripFor(j){
  if(!j || (j.type!=="ส่งสินค้า" && j.type!=="รับสินค้า")) return null;
  if(!hasGeneralDay(j.emp, j.date)) return null;
  return flatTripUsed(j.emp, j.date, j.id) ? 0 : (DB.set.genTrip==null?50:DB.set.genTrip);
}
function genDayUsed(empId, date, exceptId){
  return DB.job.some(function(j){
    return j.emp===empId && j.date===date && j.type==="ทั่วไป" && j.id!==exceptId && (j.price||0)>0;
  });
}
function sumPay(list){ var s=0; list.forEach(function(j){ s+=payOf(j); }); return s; }
function uniqDays(list){ var s={}; list.forEach(function(p){ s[p.date]=1; }); return Object.keys(s).length; }
function tile(k,v,s,hero){
  return '<div class="tile'+(hero?" hero":"")+'"><div class="k">'+k+'</div><div class="v">'+v+'</div>'+(s?'<div class="s">'+s+'</div>':'')+'</div>';
}
/* =============== พิกัดน่าสงสัย + ป้าย "เพิ่งแก้พิกัด" (v35 · 10 ต.ค. 2569 — เจ้าของขอ) ===============
   Why: กดแก้พิกัดแล้วหน้าโหลดใหม่ จอเลื่อน ไม่รู้ว่าแก้ใบไหนไป · และต้องไล่เปิดดูเองว่าใบไหนพิกัดไม่ตรง
   1) แก้/ขอแก้แล้ว → จำ id ไว้ (sessionStorage ปิดแอปแล้วหาย) → การ์ดพื้นเขียว + ป้าย "✅ เพิ่งแก้พิกัด" + เลื่อนจอไปที่ใบนั้น
   2) ตรวจพิกัดน่าสงสัย (เฉพาะงานส่ง/รับสินค้าที่ปิดแล้ว · เจ้าของ+แอดมินเห็น) **แสดงผลอย่างเดียว ไม่แก้อะไรเอง**
      ก. มีพิกัดแค่ฝั่งเดียว (ไม่มีต้นทางหรือปลายทาง)
      ข. ต้นทางกับปลายทางห่างกันไม่ถึง 0.3 กม. (กดเริ่ม/ปิดงานที่เดียวกัน)
      ค. ระยะเส้นตรงต่างจากงานชื่อเดียวกันใบอื่น (≥2 ใบ ไม่มีจุดแวะ) เกิน 25% และเกิน 5 กม. — เทียบค่ามัธยฐาน
      กด "👍 พิกัดถูกแล้ว" = ไม่เตือนใบนี้อีก (จำในเครื่องนี้ · ถ้าพิกัดเปลี่ยนจะตรวจใหม่) */
var FIXMARK=null;
try{ FIXMARK=JSON.parse(sessionStorage.getItem("rc.fixMark")||"null"); }catch(e){ FIXMARK=null; }
function fixMarkSet(id, applied){
  FIXMARK={id:id, at:Date.now(), applied:!!applied};
  try{ sessionStorage.setItem("rc.fixMark", JSON.stringify(FIXMARK)); }catch(e){}
}
function fixMarkOn(j){ return !!(FIXMARK && j && FIXMARK.id===j.id); }
function fixMarkText(){
  var d=new Date(FIXMARK.at), hm=pad(d.getHours())+":"+pad(d.getMinutes());
  return (FIXMARK.applied ? "✅ เพิ่งแก้พิกัด " : "📨 เพิ่งส่งคำขอแก้พิกัด ")+hm;
}
/* เลื่อนจอไปที่การ์ดที่เพิ่งแก้ (หลังโหลดข้อมูลใหม่ ลำดับ/ความสูงการ์ดเปลี่ยน จึงเลื่อนตามตำแหน่งการ์ด ไม่ใช่ตำแหน่งจอเดิม) */
function fixMarkFocus(){
  if(!FIXMARK) return;
  var els=document.querySelectorAll('[data-job="'+FIXMARK.id+'"]');
  for(var i=0;i<els.length;i++){
    if(els[i].offsetParent){ els[i].scrollIntoView({block:"center"}); return; }
  }
}
function fixOkMap(){ try{ return JSON.parse(localStorage.getItem("rc.fixOk")||"{}")||{}; }catch(e){ return {}; } }
function fixSig(j){
  function p(x){ return (x&&x.lat!=null) ? (+x.lat).toFixed(4)+","+(+x.lng).toFixed(4) : "-"; }
  return p(j.start)+"|"+p(j.end)+"|"+stopsOf(j).length;
}
function fixOkSet(j){
  var m=fixOkMap(); m[j.id]=fixSig(j);
  try{ localStorage.setItem("rc.fixOk", JSON.stringify(m)); }catch(e){}
}
var SUSP_TYPES={"ส่งสินค้า":1, "รับสินค้า":1};
function median(a){ var b=a.slice().sort(function(x,y){return x-y;}), n=b.length; return n ? (n%2 ? b[(n-1)/2] : (b[n/2-1]+b[n/2])/2) : 0; }
function hasPin(p){ return !!(p && p.lat!=null && p.lng!=null); }
/* คืน {id: ข้อความ} ของงานที่พิกัดน่าสงสัย */
function suspectAll(){
  var out={}, ok=fixOkMap(), by={};
  DB.job.forEach(function(j){
    if(j.status!=="done" || !SUSP_TYPES[j.type] || !(j.km>0) || stopsOf(j).length) return;
    var k=j.type+"|"+(j.label||"").trim();
    if(!(j.label||"").trim()) return;
    (by[k]=by[k]||[]).push(j);
  });
  DB.job.forEach(function(j){
    if(j.status!=="done" || !SUSP_TYPES[j.type] || fixPending(j)) return;
    if(ok[j.id] && ok[j.id]===fixSig(j)) return;
    var s=hasPin(j.start), e=hasPin(j.end);
    if(!s && !e) return;                       /* ไม่มีพิกัดเลย = งานคีย์มือ/นำเข้า ไม่ใช่เรื่องกดผิดที่ */
    if(!e){ out[j.id]="ไม่มีพิกัดปลายทาง"; return; }
    if(!s){ out[j.id]="ไม่มีพิกัดต้นทาง"; return; }
    if(!stopsOf(j).length && haversine(j.start, j.end)<0.3){
      out[j.id]="ต้นทางกับปลายทางเป็นจุดเดียวกัน (น่าจะกดปิดงานที่ต้นทาง)"; return;
    }
    if(stopsOf(j).length || !(j.km>0) || !(j.label||"").trim()) return;
    var others=(by[j.type+"|"+j.label.trim()]||[]).filter(function(o){ return o.id!==j.id; });
    if(others.length<2) return;
    var m=median(others.map(function(o){ return o.km; })), d=Math.abs(j.km-m);
    if(d>=5 && d>=0.25*m){
      out[j.id]="ระยะเส้นตรง "+j.km.toFixed(1)+" กม. แต่งานชื่อเดียวกันอีก "+others.length+" ใบ ปกติ ~"+m.toFixed(1)+" กม. ("+(j.km>m?"ไกลกว่า ":"ใกล้กว่า ")+d.toFixed(1)+" กม.)";
    }
  });
  return out;
}
function suspectCount(filter){
  var S=suspectAll(), n=0;
  DB.job.forEach(function(j){ if(S[j.id] && (!filter || filter(j))) n++; });
  return n;
}
/* ป้ายบนการ์ด: เพิ่งแก้ (เขียว) / น่าสงสัย (เหลือง) — host = ส่วนเนื้อการ์ด, card = ตัวการ์ดทั้งใบ */
function fixBadges(j, host, card, S){
  card.setAttribute("data-job", j.id);
  if(lgHitOn(j)) card.classList.add("justfixed");   /* มาจากแจ้งเตือน */
  if(fixMarkOn(j)){
    card.classList.add("justfixed");
    var ok=document.createElement("div"); ok.className="fixdone"; ok.textContent=fixMarkText();
    host.appendChild(ok);
  }
  var msg=S && S[j.id];
  if(msg){
    var w=document.createElement("div"); w.className="fixflag";
    var t=document.createElement("span"); t.textContent="⚠️ พิกัดน่าสงสัย — "+msg; w.appendChild(t);
    var b=document.createElement("button"); b.type="button"; b.textContent="👍 พิกัดถูกแล้ว";
    b.title="ไม่ต้องเตือนใบนี้อีก (ถ้าพิกัดเปลี่ยนจะตรวจใหม่)";
    b.onclick=function(){ fixOkSet(j); toast("รับทราบ ไม่เตือนใบนี้อีก"); buildTabs(); render(); };
    w.appendChild(b);
    host.appendChild(w);
  }
  return !!msg;
}
/* =============== กันรูปซ้ำ (15 ธ.ค. 69 · คุณหลิงเลือก "ทำทั้ง 2 อย่าง") ===============
   ตัวกลางเทียบตอนผูกรูป (md5 ของไฟล์ = ซ้ำเป๊ะ · ลายนิ้วมือ dHash = รูปเดิมที่ถูกย่อ/บีบอัดใหม่) แล้วติดธง dup_on บน rc_photos
   หน้านี้แค่แสดงป้ายแดงให้เจ้าของ/แอดมิน · ไม่บล็อก ไม่หักเงิน · "ไม่ซ้ำ ปล่อยผ่าน" = คำสั่ง photo-dup-ok */
var DUPS={}, DUP_ME={}, DUP_T=null;
function dupTake(docs){
  var m={}; DUP_ME={};
  (docs||[]).forEach(function(d){
    if(!(d && d.dup_on===true && typeof d.photo==="string" && d.dup && Array.isArray(d.dup["with"]))) return;
    /* ป้ายเก่าที่ติดไปแล้ว: รูปงานแค่คล้ายรูปน้ำมัน = เอกสารคนละชนิด ไม่โชว์ (ไฟล์ซ้ำเป๊ะยังโชว์) */
    var w=d.dup["with"].filter(function(x){ return x && !(x.kind==="similar" && d.tbl && x.tbl && (x.tbl==="fuel")!==(d.tbl==="fuel")); });
    if(!w.length) return;
    m[d.photo]=w; DUP_ME[d.photo]={tbl:d.tbl, row:d.row_id, id:""};
  });
  if(JSON.stringify(m)===JSON.stringify(DUPS)) return;
  DUPS=m; clearTimeout(DUP_T);
  DUP_T=setTimeout(function again(){ if(typeof lgBusyUi==="function" && lgBusyUi()){ DUP_T=setTimeout(again,1500); return; } try{ render(); }catch(e){} },300);
}
/* =============== หมายเลขงาน (19 ธ.ค. 69 · คุณหลิงเลือกแบบ 6912-087) ===============
   ตัวกลางออกเลขตอนลงงาน · หน้านี้แค่แสดง (เจ้าของ/แอดมิน) และกดจากป้ายเตือนไปหางานนั้นได้ */
function noTag(j){ return isStaff(me) && j.no ? '<span class="jno">'+esc(j.no)+'</span>' : ''; }
function noFind(no){ return DB.job.filter(function(j){ return j.no===no; })[0]||null; }
function noGo(id){
  var j=find(DB.job,id); if(!j){ toast("ไม่พบงานนี้ — อาจถูกลบไปแล้ว"); return; }
  if(lgNavBusy()){ toast("กำลังบันทึกหรือมีช่องที่แก้ค้างอยู่ — ปิดช่องนั้นก่อนแล้วกดใหม่", 4000); return; }
  LG_HIT={id:j.id, at:Date.now()};
  var see=function(){ var els=document.querySelectorAll('[data-job="'+j.id+'"]'); for(var i=0;i<els.length;i++) if(els[i].offsetParent) return els[i]; return null; };
  if(!see()){ $("dayPick").value=j.date; go("today"); }
  var el=see(); if(el) el.classList.add("justfixed");
  RC.nav.scroll(see);
}
function noBtn(j){ var b=document.createElement("button"); b.type="button"; b.textContent="ไปที่งาน"+(j.no?" "+j.no:""); b.onclick=function(){ noGo(j.id); }; return b; }
/* งานเก่าที่ยังไม่มีเลข → ให้ตัวกลางไล่ใส่ทีละเดือน (เก่า→ใหม่) · งานที่เพิ่งลงไม่ถึง 2 นาที = ตัวกลางกำลังออกเลขให้ ไม่ยุ่ง · เดือนเดิมลองใหม่ได้หลัง 10 นาที ไม่รบกวนการใช้งาน */
var NO_TRY={}, NO_BUSY=false;
function noFill(){
  if(NO_BUSY || PRV.on || !isStaff(me)) return;
  var m={}; (LG.d.jobs||[]).forEach(function(j){ if(!j.no && !(Date.parse(j.created_at||"")>Date.now()-120000) && /^20\d\d-\d\d-/.test(j.job_date||"")) m[j.job_date.slice(0,7)]=1; });
  var y=Object.keys(m).sort().filter(function(k){ return !(NO_TRY[k]>Date.now()-600000); })[0]; if(!y) return;
  NO_BUSY=true; NO_TRY[y]=Date.now();
  var end=function(r){ NO_BUSY=false; if(r && r.ok){ if(r.more) delete NO_TRY[y]; setTimeout(noFill,1500); } };
  RC.call("job-no-fill",{ym:y}).then(end,function(){ end(null); });
}
setInterval(function(){ if(!document.hidden && me) noFill(); },180000);   /* ใบที่ออกเลขไม่สำเร็จ = ตามเก็บเอง ไม่ต้องเปิดหน้าใหม่ */
function dupOther(w){
  var pick=function(arr,id){ return (arr||[]).filter(function(p){ return p.indexOf("/"+id+".")>0; })[0]||null; };
  if(w.tbl==="jobs"){ var j=find(DB.job,w.row); if(!j) return {label:"งานที่ลบไปแล้ว", path:null};
    return {label:"งาน "+(j.no?j.no+" · "+(truck(j.truck).plate||"–")+" · "+emp(j.emp).name+" · "+fmtDate(j.date):fmtDate(j.date)+" "+jobTitle(j)+" ("+emp(j.emp).name+")"), job:j, path:pick(j._ps.concat(j._pe),w.id)}; }
  if(w.tbl==="fuel"){ var f=find(DB.fuel,w.row); if(!f) return {label:"รายการน้ำมันที่ลบไปแล้ว", path:null};
    return {label:"น้ำมัน "+fmtDate(f.date)+" ("+emp(f.emp).name+")", path:pick(f._pr.concat(f._po),w.id)}; }
  if(w.tbl==="job_stops"){ var t=find(DB.stop||[],w.row), jj=t?find(DB.job,t.job):null;
    return {job:jj, label:jj?"จุดแวะของงาน "+(jj.no?jj.no+" · ":"")+fmtDate(jj.date)+" "+jobTitle(jj)+" ("+emp(jj.emp).name+")":"จุดแวะที่ลบไปแล้ว", path:t?pick(t._p,w.id):null}; }
  return {label:"รายการอื่น", path:null};
}
/* =============== ขอรูปใหม่จากคนขับ (ขั้น 2 · 15 ธ.ค. 69 · คุณหลิงสั่ง) ===============
   เจ้าของ/แอดมินกด "📷 ขอรูปใหม่จากคนขับ" + ใส่เหตุผล → ตัวกลาง (photo-req) ติดธงที่รูป + เด้งแจ้งเตือนมือถือคนขับ
   คนขับเห็นแถบแดงบนหน้าหลัก → ถ่ายใหม่ → รูปใหม่แทนที่ตำแหน่งเดิม (ไม่แตะราคา/ยอด) → ธงปิด กล่องฟ้าหายเอง */
var REQS={}, REQ_T=null;
function reqTake(docs){
  var m={}; (docs||[]).forEach(function(d){ if(d && d.req_on===true && typeof d.photo==="string" && d.req && typeof d.req.id==="string") m[d.photo]=d.req; });
  if(JSON.stringify(m)===JSON.stringify(REQS)) return;
  REQS=m; clearTimeout(REQ_T);
  REQ_T=setTimeout(function again(){ if(typeof lgBusyUi==="function" && lgBusyUi()){ REQ_T=setTimeout(again,1500); return; } try{ render(); }catch(e){} },300);
}
function reqAsk(p, after){
  if(PRV&&PRV.on){ toast("โหมดลองดู — ขอรูปไม่ได้"); return; }
  askText("📷 ขอรูปใหม่จากคนขับ","บอกคนขับว่าต้องถ่ายใหม่เพราะอะไร (คนขับเห็นในแอป · ข้อความแจ้งเตือนบนจอล็อกไม่โชว์เหตุผล)",function(v){
    if(v.length>200){ toast("เหตุผลยาวเกินไป (ไม่เกิน 200 ตัวอักษร)"); return; }
    lgCmd("photo-req",{photo:p, reason:v},"ขอรูปใหม่จากคนขับ").then(function(){ toast("ส่งคำขอแล้ว — คนขับเห็นแถบในแอป (อาจมีแจ้งเตือนเด้งถ้าคนขับเปิดไว้)"); if(after) after(); },
      function(e){ toast("ขอรูปไม่ได้: "+((e&&e.message)||"")); });
  }, "", "ส่งคำขอ");
}
function reqBadge(paths, host){
  if(!isStaff(me)) return;
  (paths||[]).forEach(function(p){
    var q=REQS[p]; if(!q) return;
    var box=document.createElement("div"); box.className="aif req";
    var t=document.createElement("span");
    t.innerHTML='⏳ <b>ขอรูปใหม่แล้ว</b> <span class="s">'+esc(q.what||"รูป")+' · แจ้ง '+esc(emp(q.emp_id).name)+' แล้ว · รอคนขับส่ง · เหตุผล: '+esc(q.reason||"")+'</span>';
    box.appendChild(t);
    var cx=document.createElement("button"); cx.type="button"; cx.textContent="ยกเลิกคำขอ";
    cx.onclick=function(){ cx.disabled=true;
      lgCmd("photo-req-cancel",{req_id:q.id},"ยกเลิกคำขอรูปใหม่").then(function(){ delete REQS[p]; box.remove(); toast("ยกเลิกคำขอแล้ว — แถบที่แอปคนขับหายเอง"); },
        function(e){ cx.disabled=false; toast("ยกเลิกไม่ได้: "+((e&&e.message)||"")); }); };
    box.appendChild(cx);
    host.appendChild(box);
  });
}
/* โหมดลองดูหน้าคนขับ: แถบแดงแบบเดียวกับแอปคนขับ (ดูอย่างเดียว ส่งรูปไม่ได้) */
function reqPrvBar(){
  var h=$("preqBar"); if(!h) return; h.innerHTML="";
  if(!(PRV&&PRV.on) || !me) return;
  var L=Object.keys(REQS).map(function(p){ return REQS[p]; }).filter(function(q){ return q.emp_id===me.id; });
  if(!L.length) return;
  L.sort(function(a,b){ return String(a.at||"").localeCompare(String(b.at||"")); });
  var b=document.createElement("button"); b.type="button"; b.className="preq-bar";
  b.innerHTML='<span class="ic">📷</span><span class="tx"><b>ขอรูปใหม่ '+L.length+' รายการ</b><span>'+esc((L[0].what||"รูป")+" · "+(L[0].title||"")+(L[0].date?" "+fmtDate(L[0].date):""))+' · แตะเพื่อถ่ายใหม่</span></span><span class="go">›</span>';
  b.onclick=function(){ toast("โหมดลองดู — คนขับแตะแล้วจะเข้าหน้าถ่ายรูปใหม่"); };
  h.appendChild(b);
}
/* =============== AI อ่านรูป (ขั้น 3 · 15 ธ.ค. 69 · คุณหลิงสั่ง "เริ่มขั้น 3") ===============
   Worker (ตัวตั้งเวลา) อ่านรูปด้วย Gemini แล้วเทียบกับที่กรอก → ไม่ตรง/เลขบิลซ้ำ = ธง ai_on บน rc_photos
   หน้านี้แสดงป้ายเหลืองให้เจ้าของ/แอดมิน · ไม่แก้ตัวเลข · "รับทราบ" = คำสั่ง photo-ai-ok */
var AIS={}, AI_T=null;
function aiTake(docs){
  var m={}; (docs||[]).forEach(function(d){ if(d && d.ai_on===true && typeof d.photo==="string" && Array.isArray(d.ai_why) && d.ai_why.length) m[d.photo]=d.ai_why.filter(function(x){ return typeof x==="string"; }).slice(0,6); });
  if(JSON.stringify(m)===JSON.stringify(AIS)) return;
  AIS=m; clearTimeout(AI_T);
  AI_T=setTimeout(function again(){ if(typeof lgBusyUi==="function" && lgBusyUi()){ AI_T=setTimeout(again,1500); return; } try{ render(); }catch(e){} },300);
}
function aiBadge(paths, host){
  if(!isStaff(me)) return;
  (paths||[]).forEach(function(p){
    var why=AIS[p]; if(!why || !why.length) return;
    var box=document.createElement("div"); box.className="aif ai";
    var t=document.createElement("span");
    t.innerHTML='🤖 <b>AI อ่านรูปแล้วไม่ตรง</b> <span class="s">ตรวจกับรูปอีกครั้ง (AI อาจอ่านผิดได้)</span>';
    box.appendChild(t);
    var ul=document.createElement("ul"); var gos=[]; why.forEach(function(w){ var li=document.createElement("li"); li.textContent=w; ul.appendChild(li);
      var mm=/ ซ้ำกับงาน (\d{4}-\d{3,6}.*)$/.exec(w); (mm?mm[1].match(/\d{4}-\d{3,6}/g):[]).forEach(function(x){ var gj=noFind(x); if(gj && gos.indexOf(gj)<0) gos.push(gj); }); }); box.appendChild(ul);
    gos.forEach(function(g){ box.appendChild(noBtn(g)); });
    var mine=signFill([p])[0];
    if(mine){ var vb=document.createElement("button"); vb.type="button"; vb.textContent="ดูรูป"; vb.onclick=function(){ zoom([mine],0); }; box.appendChild(vb); }
    var ok=document.createElement("button"); ok.type="button"; ok.textContent="รับทราบ";
    ok.onclick=function(){ ok.disabled=true;
      lgCmd("photo-ai-ok",{photo:p},"รับทราบป้าย AI").then(function(){ delete AIS[p]; box.remove(); toast("รับทราบ ไม่เตือนรูปนี้อีก"); },
        function(e){ ok.disabled=false; toast("บันทึกไม่ได้: "+((e&&e.message)||"")); }); };
    box.appendChild(ok);
    if(!REQS[p] && !DUPS[p]){ var rq=document.createElement("button"); rq.type="button"; rq.textContent="📷 ขอรูปใหม่จากคนขับ"; rq.onclick=function(){ reqAsk(p); }; box.appendChild(rq); }
    host.appendChild(box);
  });
}
var AI_MODEL_TH={ "gemini-3.5-flash-lite":"Gemini 3.5 Flash-Lite (ตั้งต้น · ราว 0.03 บาท/รูป)", "gemini-3.1-flash-lite":"Gemini 3.1 Flash-Lite (ราว 0.02 บาท/รูป · ปิดตัว พ.ค. 70)", "gemini-2.5-flash-lite":"Gemini 2.5 Flash-Lite (ถูกสุด ราว 0.006 บาท/รูป · บัญชีต้องเคยใช้รุ่น 2.5)" };
function aiBaht(m){ return "฿"+((Number(m)||0)/1000).toLocaleString("th-TH",{minimumFractionDigits:2,maximumFractionDigits:2}); }
function aiErrTh(e){
  if(!e) return "";
  if(e==="no_key") return "ยังไม่ได้วางรหัส Gemini ในตัวตั้งเวลา (Cloudflare) — AI ยังไม่ทำงาน";
  if(/^key 40[13]/.test(e)) return "รหัส Gemini ใช้ไม่ได้ (ผิด / หมดอายุ / บัญชีจ่ายเงินมีปัญหา) — AI หยุดอ่าน";
  if(/^req 404/.test(e)) return "รุ่นนี้เรียกไม่ได้กับบัญชีนี้ — ลองเปลี่ยนรุ่นด้านล่าง";
  if(/^req /.test(e)) return "Google ไม่รับคำขอ ("+esc(e)+") — แจ้งห้อง Code";
  if(e==="big_in") return "ค่าอ่านรูปสูงกว่าที่คิดไว้ — ระบบปิด AI ให้เองแล้ว แจ้งห้อง Code ก่อนเปิดใหม่";
  if(e==="ix_full") return "สมุดเลขบิลเต็ม — เลขใหม่บางใบของเดือนนั้นอาจตรวจซ้ำไม่พบ แจ้งห้อง Code";
  return "ข้อผิดพลาดล่าสุด: "+esc(e);
}
var AI_INFO=null, AI_BUSY=false;
function aiPaintSettings(){
  var blk=$("aiBlock"); if(!blk) return;
  blk.classList.toggle("hidden", !isStaff(me) || !!(PRV&&PRV.on));
  if(!isStaff(me) || (PRV&&PRV.on)) return;
  aiPaint();
  if(AI_BUSY) return; AI_BUSY=true;
  RC.call("ai-info",{}).then(function(r){ AI_BUSY=false; if(r && r.ok){ AI_INFO=r; aiPaint(); } else { $("aiStat").textContent="อ่านสถานะไม่ได้: "+((r&&r.error)||"ไม่ทราบสาเหตุ"); } },
    function(){ AI_BUSY=false; $("aiStat").textContent="อ่านสถานะไม่ได้ (เน็ต?)"; });
}
function aiPaint(){
  var st=$("aiStat"), ctl=$("aiCtl"); if(!st || !ctl) return;
  var r=AI_INFO; if(!r){ return; }
  var pct=Math.min(100, Math.round(((r.used_mthb||0)+(r.res_mthb||0))*100/(r.cap_mthb||100000)));
  $("scatN-ai").textContent=r.on?("เปิด · "+aiBaht(r.used_mthb)):"ปิดอยู่";
  st.innerHTML='สถานะ: <b>'+(r.on?"เปิดอยู่":"ปิดอยู่")+'</b> · รุ่น '+esc(AI_MODEL_TH[r.model]||r.model)+'<br>'+
    'เดือนนี้ใช้ <b>'+aiBaht(r.used_mthb)+'</b> จากเพดาน '+aiBaht(r.cap_mthb)+((r.res_mthb||0)>0?' (กันไว้ระหว่างอ่านอีก '+aiBaht(r.res_mthb)+')':'')+' · อ่านแล้ว '+(r.n||0)+' รูป'+(r.fail?' · อ่านไม่สำเร็จ '+r.fail+' ครั้ง':'')+
    '<div class="ai-bar'+(pct>=100?' full':pct>=80?' hi':'')+'"><i style="width:'+pct+'%"></i></div>'+
    (r.err&&(r.on||r.err==="no_key")&&!r.auto_off?'<div class="ai-err">⚠️ '+aiErrTh(r.err)+'</div>':'')+
    ((r.used_mthb||0)+(r.res_mthb||0)+300>(r.cap_mthb||100000)?'<div class="ai-err">ถึงเพดานในแอปแล้ว — หยุดอ่านถึงต้นเดือนหน้า</div>':'')+
    (!r.on?'<p class="hint" style="margin:6px 0 0">⚠️ เพดาน 100 บาทนับในแอปจากที่ Google รายงาน ไม่ใช่ตัวล็อกบิลของ Google — บิลจริงอาจเกิน 100 บาทได้ และบอกยอดสูงสุดล่วงหน้าไม่ได้ ถ้าราคา/การนับของ Google ต่างจากที่แอปคิด · ระบบปิดเองได้เฉพาะค่าผิดปกติที่เห็นจากข้อมูลที่ Google ส่งกลับ · อีเมลเตือนงบของ Google แค่เตือน ไม่ตัด</p>':'')+
    (r.auto_off?'<div class="ai-err">⛔ '+aiErrTh('big_in')+'</div>':'')+
    (r.ix_full?'<div class="ai-err">⚠️ '+aiErrTh('ix_full')+' ('+esc([].concat(r.ix_full).join(', '))+')</div>':'');
  ctl.innerHTML="";
  if(!isOwner(me)){ ctl.innerHTML='<p class="hint" style="margin:0">เปิด/ปิด AI ได้เฉพาะเจ้าของ</p>'; return; }
  var sel=document.createElement("select");
  (r.models||[]).forEach(function(m){ var o=document.createElement("option"); o.value=m; o.textContent=AI_MODEL_TH[m]||m; if(m===r.model) o.selected=true; sel.appendChild(o); });
  var lb=document.createElement("label"); lb.className="f"; lb.appendChild(document.createTextNode("รุ่นที่ใช้อ่าน")); lb.appendChild(sel);
  var b=document.createElement("button"); b.type="button"; b.className="btn "+(r.on?"ghost":"primary"); b.textContent=r.on?"ปิด AI อ่านรูป":"เปิด AI อ่านรูป";
  var go=function(on){ b.disabled=true; sel.disabled=true;
    lgCmd("ai-set",{on:on, model:sel.value},on?"เปิด AI อ่านรูป":"ปิด AI อ่านรูป").then(function(){ toast(on?"เปิดแล้ว — AI เริ่มอ่านในไม่กี่นาที":"ปิดแล้ว — ไม่เริ่มอ่านรูปใหม่ (รูปที่กำลังอ่านอยู่อาจเสร็จและคิดเงิน)"); AI_INFO=null; aiPaintSettings(); },
      function(e){ b.disabled=false; sel.disabled=false; toast("บันทึกไม่ได้: "+((e&&e.message)||"")); }); };
  if(r.on) b.onclick=function(){ go(false); }; else armBtn(b,"ยอมรับ: เสียเงินจริง · บิลอาจเกิน 100 — กดอีกครั้ง",function(){ go(true); });
  var b2=null;
  if(r.on){ b2=document.createElement("button"); b2.type="button"; b2.className="btn ghost"; b2.textContent="เปลี่ยนรุ่น"; b2.onclick=function(){ if(sel.value===r.model){ toast("ยังเป็นรุ่นเดิม"); return; } go(true); }; }
  var w=document.createElement("div"); w.className="ai-btns"; w.appendChild(b); if(b2) w.appendChild(b2);
  ctl.appendChild(lb); ctl.appendChild(w);
}
function dupBadge(paths, host){
  if(!isStaff(me)) return;
  (paths||[]).forEach(function(p){
    var ws=DUPS[p]; if(!ws || !ws.length) return;
    var w=ws[0], o=dupOther(w);
    var box=document.createElement("div"); box.className="aif dup";
    var t=document.createElement("span");
    t.innerHTML='🚫 <b>'+(w.kind==="same"?"รูปซ้ำ!":"รูปคล้ายกันมาก")+'</b> <span class="s">'+(w.kind==="same"?"รูปเดียวกับ ":"คล้ายรูปของ ")+esc(o.label)+(ws.length>1?" และอีก "+(ws.length-1)+" รายการ":"")+'</span>';
    box.appendChild(t);
    if(o.job && (p.indexOf && o.job._ps.concat(o.job._pe).indexOf(p)<0)) box.appendChild(noBtn(o.job));
    var mine=signFill([p])[0], his=o.path?signFill([o.path])[0]:null;
    if(mine && his){ var cb=document.createElement("button"); cb.type="button"; cb.textContent="ดูเทียบ 2 รูป"; cb.onclick=function(){ var me1=DUP_ME[p]?dupOther(DUP_ME[p]).label:"";
      zoom([mine,his],0,[["ใบที่ถูกเตือน",me1],[w.kind==="same"?"ใบที่ซ้ำกัน":"ใบที่ระบบว่าคล้าย",o.label]]); }; box.appendChild(cb); }
    var ok=document.createElement("button"); ok.type="button"; ok.textContent="ไม่ซ้ำ ปล่อยผ่าน";
    ok.onclick=function(){ ok.disabled=true;
      lgCmd("photo-dup-ok",{photo:p},"ปล่อยผ่านรูปซ้ำ").then(function(){ delete DUPS[p]; box.remove(); toast("รับทราบ ไม่เตือนรูปนี้อีก"); },
        function(e){ ok.disabled=false; toast("บันทึกไม่ได้: "+((e&&e.message)||"")); }); };
    box.appendChild(ok);
    if(!REQS[p]){ var rq=document.createElement("button"); rq.type="button"; rq.textContent="📷 ขอรูปใหม่จากคนขับ"; rq.onclick=function(){ reqAsk(p); }; box.appendChild(rq); }
    host.appendChild(box);
  });
}
var SUSP_ONLY=false;
function jobList(host,list,showEmp){
  host.innerHTML="";
  if(!list.length){ host.innerHTML='<div class="pad hint">ยังไม่มีรายการ</div>'; return; }
  var SUS=isStaff(me) ? suspectAll() : {};
  if(isStaff(me)) adjGet(false);   /* ป้าย "รอหัก/หักแล้ว" เติมเองเมื่อโหลดเสร็จ */
  list.forEach(function(j){
    var row=document.createElement("div"); row.className="job";
    var pics=coverShots(j);
    if(pics.length){
      var im=document.createElement("img"); im.className="thumb"; phSet(im,pics[0]); im.alt="รูปงาน";
      paintRot(im, pics[0]);
      im.title="ดูรูปทั้งหมด "+pics.length+" รูป";
      im.onclick=function(){ zoom(pics,0); };
      row.appendChild(im);
    } else {
      var ph=document.createElement("div"); ph.className="thumb none"; ph.textContent="ไม่มีรูป"; row.appendChild(ph);
    }
    var body=document.createElement("div"); body.className="body";
    var geo="";
    var rp=routePts(j);
    if(rp.length>1) geo='<a class="geo" target="_blank" rel="noopener" href="'+mapsRouteVia(rp)+'">🗺️ เส้นทาง</a>';
    else if(j.end&&j.end.lat!=null) geo='<a class="geo" target="_blank" rel="noopener" href="'+mapsPoint(j.end)+'">📍 ปลายทาง</a>';
    else if(j.start&&j.start.lat!=null) geo='<a class="geo" target="_blank" rel="noopener" href="'+mapsPoint(j.start)+'">📍 ต้นทาง</a>';
    body.innerHTML=
      '<div class="jt">'+noTag(j)+esc(jobTitle(j))+'</div>' + noteLine(j) +
      '<div class="meta">' +
        '<span class="pill '+TYPE_PILL[j.type]+'">'+TYPE_LABEL[j.type]+'</span>' +
        (j.mat&&j.label?'<span>'+j.mat+'</span>':'') +
        (j.dest&&j.label?'<span>→ '+esc(destText(j))+'</span>':'') +
        (j.bill?'<span>บิล '+esc(j.bill)+'</span>':'') +
        plateChip(j) + coPill(j) +
        (showEmp?'<span>'+emp(j.emp).name+'</span>':'') +
        '<span class="num">'+fmtDate(j.date)+'</span>' +
        (kmText(j)?'<span class="num"'+(roadOk(j)?' title="ระยะตามถนน"':' title="ระยะเส้นตรงระหว่างพิกัด — ระบบกำลังคำนวณระยะตามถนน"')+'>'+kmText(j)+'</span>':'') +
        (j.nights?'<span>🌙 '+(isStaff(me)?'ค้าง ':'นอนหน้างาน ')+j.nights+' คืน</span>':'') +
      (j.flatTrip&&(j.price||0)>0?'<span class="pill t3">เหมาวันงานทั่วไป</span>':'') +
        (stopsOf(j).length?'<button type="button" class="pill t3" data-stopsbtn="1" style="border:0; cursor:pointer; font-family:inherit" title="กดดูรายละเอียดจุดแวะ">🛑 แวะรับ '+stopsOf(j).length+' จุด +'+baht(stopsPay(j))+' ▾</button>':'') + geo +
        (holdWait(j)?'<span class="pill hold-pill">🌙 รอลงตอนเช้า</span>':j.status==="active"?'<span class="pill live"><i class="dot"></i> กำลังทำงาน</span>':'') +
        (isStaff(me) && j.status==="done"?'<span data-adjjob="'+esc(j.id)+'">'+adjBadge(j.id)+'</span>':'') +
      '</div>' + holdLine(j);
    if(holdWait(j)) row.classList.add("hold-row");
    var isSus=fixBadges(j, body, row, SUS);
    var dp=j._ps.concat(j._pe); stopsOf(j).forEach(function(t){ dp=dp.concat(t._p||[]); }); dupBadge(dp, body); aiBadge(dp, body); reqBadge(dp, body);
    var amt=document.createElement("div");
    if(j.status==="active"){ amt.className="amt"; amt.textContent="—"; }
    else if(!j.priced){ amt.className="amt wait"; amt.textContent="รอเจ้าของใส่ราคา"; }
    else { amt.className="amt"; amt.textContent=baht(payOf(j)); }
    var side=document.createElement("div"); side.className="jside";
    side.style.cssText="display:flex; flex-direction:column; align-items:flex-end; gap:7px";
    side.appendChild(amt);
    var pan=document.createElement("div"); pan.className="jobedit hidden";
    row.appendChild(body); row.appendChild(side); row.appendChild(pan);
    function panShut(){ pan.classList.add("hidden"); pan.innerHTML=""; }
    /* ป้าย "แวะรับ n จุด" กดดูได้ (เจ้าของขอ 17 ก.ย. 2569 — เดิมกดอะไรไม่ได้ ไม่รู้ว่าเพิ่มอะไรเข้าไป) */
    var cob=body.querySelector("[data-cobtn]");
    if(cob) cob.onclick=function(){ coToggle(j); };
    var stb=body.querySelector("[data-stopsbtn]");
    if(stb) stb.onclick=function(){
      if(!pan.classList.contains("hidden") && pan.dataset.k==="stops"){ panShut(); return; }
      pan.classList.remove("hidden"); pan.dataset.k="stops";
      buildStopsView(j, pan);
    };

    holdBtns(j, side);
    if(canEditJob(j)){
      var eb=document.createElement("button");
      eb.className="btn sm ghost"; eb.textContent="แก้ไข";
      side.appendChild(eb);
      eb.onclick=function(){
        if(!pan.classList.contains("hidden") && pan.dataset.k==="edit"){ panShut(); eb.textContent="แก้ไข"; return; }
        pan.classList.remove("hidden"); pan.dataset.k="edit"; eb.textContent="ปิด";
        buildJobEdit(j, pan);
      };
      var ab=document.createElement("button");
      ab.className="btn sm ghost"; ab.textContent="± ปรับยอดตอนจ่าย"; ab.title="หัก/เพิ่มเงินคนขับในรอบที่ยังไม่จ่าย โดยไม่แก้งานนี้";
      side.appendChild(ab);
      ab.onclick=function(){
        if(!pan.classList.contains("hidden") && pan.dataset.k==="adj"){ panShut(); return; }
        pan.classList.remove("hidden"); pan.dataset.k="adj"; eb.textContent="แก้ไข";
        adjForm(pan, {job:j, done:panShut});
      };
    }
    /* ประวัติการแก้ไข — เจ้าของกับแอดมินดูได้ (ฐานข้อมูลก็เปิดให้อ่านแค่สองบทบาทนี้) */
    if(isStaff(me)){
      var hb=document.createElement("button");
      hb.className="btn sm ghost"; hb.textContent="🕘 ประวัติ";
      side.appendChild(hb);
      hb.onclick=function(){
        if(!pan.classList.contains("hidden") && pan.dataset.k==="log"){ panShut(); return; }
        pan.classList.remove("hidden"); pan.dataset.k="log";
        showLog(pan, "jobs", j.id);
      };
    }
    if(canDelJob(j)){
      var xb=document.createElement("button");
      xb.className="btn sm ghost"; xb.style.color="var(--accent)"; xb.textContent="🗑️ ลบ";
      side.appendChild(xb);
      armBtn(xb, "ลบจริงไหม? กดอีกครั้ง", function(){ delJob(j); });
    }
    if(canSwapPhoto(j)){
      var sb=document.createElement("button");
      sb.className="btn sm ghost"; sb.textContent=swapBtnLabel();
      side.appendChild(sb);
      sb.onclick=function(){
        if(!pan.classList.contains("hidden") && pan.dataset.k==="swap"){ panShut(); return; }
        pan.classList.remove("hidden"); pan.dataset.k="swap";
        buildSwapPhoto("job", j, pan);
      };
    }
    var fp=fixPending(j);
    if(fp){
      var fpm=document.createElement("div"); fpm.className="hint";
      fpm.style.cssText="text-align:right; max-width:190px";
      fpm.textContent="⏳ รออนุมัติแก้พิกัด";
      fpm.title="ขอแก้พิกัด"+(fp.which==="start"?"ต้นทาง":"ปลายทาง")+"แล้ว รอเจ้าของกดอนุมัติใน Telegram";
      side.appendChild(fpm);
    } else if(canReqFix(j)){
      var fb=document.createElement("button");
      fb.className="btn sm ghost"+(isSus?" suspfix":""); fb.textContent="📍 "+(isOwner(me)?"แก้พิกัด":"ขอแก้พิกัด");
      side.appendChild(fb);
      fb.onclick=function(){
        if(!pan.classList.contains("hidden") && pan.dataset.k==="fix"){ panShut(); return; }
        pan.classList.remove("hidden"); pan.dataset.k="fix";
        buildFixReq(j, pan);
      };
    }
    host.appendChild(row);
  });
}
/* =============== เจ้าของแก้ยอดงานที่ใส่ราคาไปแล้ว ===============
   Why: เดิมพอกดยืนยันราคา งานหลุดจากคิว "รอใส่ราคา" แล้วไม่มีทางแก้ในแอปเลย
        ต้องเข้า SQL แก้ให้ ซึ่งเรื่องเงินยังไงก็ต้องกดผิดสักวัน
   ฝั่งฐานข้อมูลรองรับอยู่แล้ว: policy jobs_owner_all เป็น for all
   และ trigger jobs_guard_money() ปล่อยผ่านทันทีถ้า app_is_owner() */
function canEditJob(j){ return !!(isOwner(me) && j.status==="done"); }
/* =============== ต้นทุนของบริษัทไหน — รุ่งชัย / ท่าทราย (v33 · 3 ต.ค. 2569 เจ้าของสั่ง) ===============
   สองบริษัทใช้รถกับคนขับร่วมกัน ไม่ได้ขายของให้กัน → แบ่งต้นทุนตามงาน
   กติกาค่าเริ่มต้น (ต้องตรงกับ public.job_cost_owner() ฝั่งฐานข้อมูลเป๊ะ):
     1) เจ้าของแตะเลือกเองรายใบ (jobs.cost_owner)
     2) ปลายทางคือโรงงานรุ่งชัย → รุ่งชัย  (ไม่มีพิกัดปลายทาง ดูช่อง dest = "โรงงาน")
     3) งานทั่วไป → ตามที่พนักงานคนนั้นรับเงิน (employees.pay_via)
     4) สินค้าเป็นทราย → ท่าทราย   5) นอกนั้น → รุ่งชัย
   ใครแตะเปลี่ยนได้: เจ้าของเท่านั้น (trigger jobs_cost_guard คืนค่าเดิมเงียบๆ ถ้าคนอื่นส่งมา)
   แตะกลับไปตรงกับค่าอัตโนมัติ = เก็บเป็น null (กลับไปใช้กติกา) */
var CO_LABEL={rc:"รุ่งชัย", ts:"ท่าทราย"}, CO_ICON={rc:"🏭", ts:"⛱️"};
function rcFactory(){
  var L=(DB.places||[]).filter(function(p){ return (p.name||"").indexOf("โรงงานรุ่งชัย")===0; });
  return L[0]||null;
}
function costAuto(j){
  if(j.end && j.end.lat!=null){
    var f=rcFactory();
    if(f && Math.abs(f.lat-j.end.lat)<0.005 && Math.abs(f.lng-j.end.lng)<0.005) return "rc";
  } else if(j.dest==="โรงงาน") return "rc";
  if(j.type==="ทั่วไป") return ((find(DB.emp,j.emp)||{}).payVia)==="ts" ? "ts" : "rc";
  if(/^ทราย/.test(j.mat||"")) return "ts";
  return "rc";
}
function costOwner(j){ return (j.costOwner==="rc"||j.costOwner==="ts") ? j.costOwner : costAuto(j); }
function coPill(j){
  if(!isStaff(me) || j.status!=="done") return "";
  var o=costOwner(j), manual=!!j.costOwner;
  var txt=CO_ICON[o]+" "+CO_LABEL[o]+(manual?" · ตั้งเอง":"");
  return isOwner(me)
    ? '<button type="button" class="pill co-'+o+'" data-cobtn="1" title="ต้นทุนของ'+CO_LABEL[o]+' — แตะเพื่อเปลี่ยน">'+txt+' ⇄</button>'
    : '<span class="pill co-'+o+'" title="ต้นทุนของ'+CO_LABEL[o]+'">'+txt+'</span>';
}
function coToggle(j){
  if(busyGuard()) return;
  var to = costOwner(j)==="rc" ? "ts" : "rc";
  j.costOwner = (to===costAuto(j)) ? null : to;
  save(); render();
  toast("งานนี้เป็นต้นทุนของ"+CO_LABEL[to]+"แล้ว"+(j.costOwner?"":" (ตรงกับค่าอัตโนมัติ)"));
}
/* ใครลบงานได้ (เจ้าของตัดสิน 1 ก.ย. 2569)
   เจ้าของ = ทุกงาน · แอดมิน = เฉพาะงานที่ยังไม่ใส่ค่าเที่ยว (แตะเรื่องเงินไม่ได้)
   คนขับ = ของตัวเอง เฉพาะงานวันนี้ และต้องยังไม่ใส่ราคา
           ยกเว้นงานทั่วไปที่ระบบใส่ค่าแรง 300 ให้ทันที อันนั้นลบได้ถ้าเป็นของวันนี้
   ฝั่งฐานข้อมูลมี policy jobs_delete_own + trigger jobs_del_guard กันไว้อีกชั้น */
/* หน้าต่างลบของคนขับ 30 นาที (เจ้าของสั่ง 6 ก.ย. 2569 · v18)
   Why: เดิมคนขับลบงานของวันนี้ได้ทุกใบที่ยังไม่ใส่ราคา ปิดงานส่งของไปแล้วก็ยังลบได้ หลักฐานหายเงียบ
        เหตุผลจริงที่คนขับต้องลบคือ "กดซ้ำ / กดผิดคัน" ซึ่งรู้ตัวภายในไม่กี่นาที
        งานที่ปิดไปแล้วจึงต้องให้เจ้าของหรือแอดมินลบให้เท่านั้น
   งานขั้นเดียว (ทั่วไป · อื่นๆ) เกิดมาเป็น done ตั้งแต่แรก จึงไม่เอาเงื่อนไข status มาใช้
   **กติกาต้องตรงกับ policy jobs_delete_own ฝั่งฐานข้อมูลเป๊ะ** ไม่งั้นปุ่มโผล่แต่กดแล้วเด้ง */
var DEL_WINDOW_MS = 30*60*1000;
function canDelJob(j){
  if(!me) return false;
  if(isOwner(me)) return true;
  if(isAdmin(me)) return !j.priced;
  if(j.emp!==me.id || j.date!==today()) return false;
  if(j.priced && j.type!=="ทั่วไป" && !isCompanyJob(j)) return false;
  if(TWO_STEP[j.type] && j.status!=="active") return false;
  return (Date.now()-(j.at||0)) <= DEL_WINDOW_MS;
}
function delJob(j){
  if(busyGuard()) return;
  lgDelMark('job',j.id); for(var i=0;i<DB.job.length;i++) if(DB.job[i].id===j.id){ DB.job.splice(i,1); break; }
  save(); render();
  toast(isOwner(me) ? "ลบแล้ว — กู้คืนได้ที่หน้าตั้งค่า"
                    : "ลบแล้ว — แจ้งเจ้าของแล้ว ถ้าลบผิดให้บอกเจ้าของกู้คืนให้");
}
/* =============== ขอแก้พิกัด (v23 · 13 ก.ย. 2569) ===============
   คนขับ/แอดมินกด "ขอแก้พิกัด" → การ์ดเข้ากลุ่ม Telegram พร้อมปุ่ม
   เจ้าของกด ✅ อนุมัติ → ฐานข้อมูลแก้พิกัด + คิดระยะทางใหม่ให้เอง แล้วตอบในแชท
   เจ้าของกดในแอปเอง = แก้ทันที ไม่ต้องเดินเรื่อง (ก็เป็นคนอนุมัติอยู่ดี)
   Why: เดือน ก.ย. แก้พิกัดด้วย SQL ไปหลายใบ (คนขับกดปิดงานผิดที่/ลืมกด) ทุกครั้งต้องรบกวนคนทำระบบ
        เรื่องนี้ไม่แตะเงินเลย แต่ทำให้ระยะทางผิด แล้วระบบเดาราคางานเดิมไม่ได้
   กติกาฝั่งฐานข้อมูล (public.req_fix) ตรวจซ้ำอีกชั้น: คนขับขอได้เฉพาะงานตัวเอง · งานต้องปิดแล้ว ·
   พิกัดต้องอยู่ในกรอบไทย/ลาว · หนึ่งงานเปิดคำขอค้างได้ทีละใบ */
function canReqFix(j){
  if(!me || !j || j.status!=="done") return false;
  if(isStaff(me)) return true;
  return j.emp===me.id;
}
function fixPending(j){ return (DB.fixOpen && DB.fixOpen[j.id]) || null; }

/* =============== สมุดสถานที่ (v27 · 16 ก.ย. 2569 — เจ้าของสั่ง) ===============
   Why: รายการ "จุดที่เคยไป" เดิมเอาชื่องานมาเป็นชื่อจุด ("ส่งทราย ระยะทาง 60 กม (จุดที่ 2)")
        และแยกกลุ่มด้วยการปัดทศนิยม → ท่าทรายที่เดียวแตกเป็น 4 บรรทัด เจ้าของเปิดดูแล้วไม่รู้ว่าควรเลือกอะไร
   ตาราง places = ชื่อ + พิกัดมาตรฐาน + รัศมี (ค่าเริ่มต้น 1 กม.)
   อ่านได้ทุกคน · เพิ่ม/แก้/ลบ = เจ้าของ + แอดมิน (RLS places_staff ตรวจซ้ำ)
   **ไม่ผ่านชั้นซิงก์ SNAP** — ยิง REST ตรงแล้วแก้ DB.places ในเครื่อง (ของน้อย เปลี่ยนนานๆ ครั้ง)
   เลือกจุดที่มีชื่อในปุ่มขอแก้พิกัด = ส่ง "พิกัดมาตรฐาน" ของสถานที่ (กม. เท่ากันทุกใบ ราคาเดาแม่นขึ้น) */
var PLACE_R_DEF=1000;
function rowPlace(r){ return {id:r.id, name:r.name, lat:num(r.lat,0), lng:num(r.lng,0), r:num(r.radius_m,PLACE_R_DEF),
                              open:(r.open_t||"").slice(0,5), close:(r.close_t||"").slice(0,5)}; }
function canEditPlaces(){ return isStaff(me); }
function sortPlaces(){ (DB.places||[]).sort(function(a,b){ return a.name.localeCompare(b.name,"th"); }); }
/* สถานที่ที่จุดนี้อยู่ในรัศมี (ถ้าอยู่ในหลายวง เอาวงที่ใกล้สุด) */
function placeOf(p){
  if(!p || p.lat==null || p.lng==null) return null;
  var best=null, bd=1e9;
  (DB.places||[]).forEach(function(x){
    var d=haversine(p,x)*1000;
    if(d<=x.r && d<bd){ bd=d; best=x; }
  });
  return best;
}
/* ป้ายชื่อของพิกัดหนึ่งจุด (หน้าปิดงาน · ข้อความตอนกดงานสำเร็จ — 16 ก.ย. เจ้าของสั่ง)
   อยู่ในรัศมีสถานที่ = "📍 ชื่อ" · ไม่อยู่ = "❓ ไม่ตรงสถานที่ไหน · ห่าง<ที่ใกล้สุด> x.x กม."
   **แสดงผลอย่างเดียว ไม่ปรับพิกัดของงาน** (เจ้าของเลือก — เก็บพิกัดจริงที่คนขับกดไว้เป็นหลักฐาน)
   ยังไม่มีสถานที่ในระบบเลย = คืน "" ให้คนเรียกโชว์พิกัดตัวเลขตามเดิม */
function placeLabel(p){
  if(!p || p.lat==null || p.lng==null || !(DB.places||[]).length) return "";
  var pl=placeOf(p);
  if(pl) return "📍 "+pl.name;
  var n=nearestPlace(p);
  return "❓ ไม่ตรงสถานที่ไหน · ห่าง"+n.pl.name+" "+(n.km<10 ? n.km.toFixed(1) : Math.round(n.km))+" กม.";
}
function nearestPlace(p){
  var best=null, bd=1e9;
  (DB.places||[]).forEach(function(x){ var d=haversine(p,x); if(d<bd){ bd=d; best=x; } });
  return best ? {pl:best, km:bd} : null;
}
function looseName(g){
  var n=nearestPlace(g);
  return "❓ ยังไม่มีชื่อ" + (n ? " · ห่าง"+n.pl.name+" "+n.km.toFixed(1)+" กม." : "");
}
/* รวมพิกัดจากงานในเครื่อง → {named:[สถานที่ทุกแห่ง + จำนวนใบ], loose:[กลุ่มที่ยังไม่มีชื่อ]}
   which = "start" | "end" | "both" · กลุ่มไม่มีชื่อ = จุดที่ห่างกันไม่เกิน 1 กม. (ยึดจุดแรกของกลุ่มเป็นศูนย์กลาง) */
function pinGroups(which, skipId){
  var named={}, loose=[];
  (DB.places||[]).forEach(function(x){ named[x.id]={name:x.name, lat:x.lat, lng:x.lng, n:0, place:x}; });
  DB.job.forEach(function(o){
    if(o.id===skipId) return;
    var ends = which==="both" ? [o.start, o.end] : [which==="end" ? o.end : o.start];
    ends.forEach(function(p){
      if(!p || p.lat==null || p.lng==null) return;
      var pl=placeOf(p);
      if(pl){ named[pl.id].n++; return; }
      var g=null;
      for(var i=0;i<loose.length;i++){ if(haversine(loose[i].c,p)*1000<=PLACE_R_DEF){ g=loose[i]; break; } }
      if(!g){ g={c:{lat:p.lat,lng:p.lng}, n:0, sl:0, sg:0, lat:p.lat, lng:p.lng, date:"", nm:{}, place:null, items:[]}; loose.push(g); }
      g.n++; g.sl+=p.lat; g.sg+=p.lng;
      g.items.push({job:o, which:(p===o.start ? "start" : "end")});
      if((o.date||"")>=g.date){ g.date=o.date||g.date; g.lat=p.lat; g.lng=p.lng; }
      var nm=(o.label||"").trim() || (o.dest||"").trim();
      if(nm) g.nm[nm]=(g.nm[nm]||0)+1;
    });
  });
  var nl=Object.keys(named).map(function(k){ return named[k]; });
  nl.sort(function(a,b){ return (b.n-a.n) || a.name.localeCompare(b.name,"th"); });
  loose.forEach(function(g){
    var best="", bn=0;
    Object.keys(g.nm).forEach(function(k){ if(g.nm[k]>bn){ bn=g.nm[k]; best=k; } });
    g.hint=best;
    g.avg={lat:g.sl/g.n, lng:g.sg/g.n};
    g.name=looseName(g.avg);
  });
  loose.sort(function(a,b){ return b.n-a.n; });
  return {named:nl, loose:loose};
}
/* จุดให้เลือกในปุ่มขอแก้พิกัด — สถานที่ที่มีชื่อทั้งหมดก่อน แล้วตามด้วยจุดไม่มีชื่อ 8 กลุ่มที่ใช้บ่อยสุด
   คนขับเห็นเฉพาะงานตัวเอง (bootstrap โหลดมาแค่นั้น) แต่เห็นสถานที่ที่มีชื่อครบทุกแห่ง */
function knownPins(which, skipId){
  var g=pinGroups(which, skipId);
  return g.named.concat(g.loose.slice(0,8));
}
function pinOptText(p){
  if(p.place) return "📍 "+p.name+" · "+(p.n ? p.n+" ใบ" : "ยังไม่มีงาน");
  return p.name+" · "+p.n+" ใบ";
}
function placeErr(e){
  var m=(e&&e.message)||String(e||"");
  if(m.indexOf("places_name_uq")>=0 || m.indexOf("23505")>=0) return "ชื่อนี้มีอยู่แล้ว ใช้ชื่ออื่น";
  if(m.indexOf("[401]")>=0 || m.indexOf("[403]")>=0 || m.indexOf("42501")>=0) return "ไม่มีสิทธิ์แก้สถานที่";
  if(m.indexOf("23514")>=0) return "ข้อมูลไม่ถูกต้อง (ชื่อยาวเกิน 60 ตัว หรือพิกัดนอกประเทศ)";
  return "บันทึกไม่สำเร็จ "+m.slice(0,80);
}
function placeAdd(name, lat, lng){
  return rest("places",{method:"POST", headers:{Prefer:"return=representation"},
                        body:{name:name, lat:+(+lat).toFixed(7), lng:+(+lng).toFixed(7)}})
    .then(function(r){
      if(!r || !r.length) throw new Error("[403]");
      var x=rowPlace(r[0]); DB.places=(DB.places||[]).concat([x]); sortPlaces(); return x;
    });
}
function placePatch(x, patch){
  return rest("places?id=eq."+x.id,{method:"PATCH", headers:{Prefer:"return=representation"}, body:patch})
    .then(function(r){
      if(!r || !r.length) throw new Error("[403]");   /* RLS ไม่ให้แก้ = ได้แถวว่างกลับมา ไม่ใช่ error */
      var y=rowPlace(r[0]); x.name=y.name; x.lat=y.lat; x.lng=y.lng; x.r=y.r; x.open=y.open; x.close=y.close; sortPlaces(); return x;
    });
}
function placeDel(x){
  return rest("places?id=eq."+x.id,{method:"DELETE", headers:{Prefer:"return=representation"}})
    .then(function(r){
      if(!r || !r.length) throw new Error("[403]");
      DB.places=(DB.places||[]).filter(function(o){ return o.id!==x.id; });
    });
}
/* "17.7659, 102.1627" · ลิงก์ Google Maps ที่มี @lat,lng หรือ q=lat,lng ก็ได้
   🔴 **ลิงก์หน้าสถานที่มีพิกัด 2 ชุด** (18 ก.ย. 2569 — เจอกับลิงก์ร้านสีที่เจ้าของส่งมา)
   `@lat,lng` = จุดที่กล้องเล็ง เพี้ยนจากหมุดจริงได้เป็นร้อยเมตร ·
   `!3d<lat>!4d<lng>` = หมุดจริงของสถานที่ → **ต้องเอาชุดหลังก่อนเสมอ** ไม่งั้นได้จุดที่คลาดไปเฉยๆ
   ลิงก์ย่อ (maps.app.goo.gl) ไม่มีพิกัดอยู่ในตัวลิงก์เลย — คืน null แล้วให้คนเรียกบอกทางแก้ */
function parseLatLng(t){
  var s=String(t||""), m;
  function ok(la,lo){ return !(la<5 || la>25 || lo<95 || lo>110); }
  m=s.match(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{2,3}\.\d+)/);
  if(m && ok(+m[1],+m[2])) return {lat:+m[1], lng:+m[2]};
  m=s.match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{2,3}\.\d+)/);
  if(m && ok(+m[1],+m[2])) return {lat:+m[1], lng:+m[2]};
  return null;
}
/* ลิงก์ย่อจากปุ่ม "แชร์" ของแอป Google Maps — ไม่มีพิกัดอยู่ในตัวลิงก์ ต้องตามลิงก์ไปก่อน
   หน้าเว็บตามเองไม่ได้ (CORS ของ Google) → Edge Function `maps-link` ตามให้ แล้วส่งพิกัดกลับมา
   (deploy 18 ก.ย. 2569 · Verify JWT เปิด · รับเฉพาะโดเมน Google เพื่อกัน SSRF) */
function isShortMapLink(t){ return /(maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs)/i.test(String(t||"")); }
var MAPLINK={};
function resolveMapLink(url){ return Promise.resolve({ ok:false, msg:"ลิงก์ย่อ Google Maps ยังอ่านไม่ได้ในระบบใหม่ — เปิดลิงก์ แล้วคัดลอกพิกัด (ตัวเลข 17.xx, 102.xx) มาวางแทน" }); }

/* =============== ย้ายงานในกลุ่มจุดไม่มีชื่อ → สถานที่ที่ตั้งชื่อแล้ว (16 ก.ย. 2569 — เจ้าของสั่ง) ===============
   Why: จุดไม่มีชื่อหลายกลุ่มคือที่เดิม (ท่าทราย/โรงงาน) ที่คนขับกดคลาดไป 1–5 กม.
        เจ้าของอยากเลือกสถานที่ที่มีอยู่ แล้วให้งานพวกนั้นย้ายพิกัดไปที่นั่นทีเดียว ไม่ต้องขอแก้ทีละใบ
   ใครกดได้: **เจ้าของเท่านั้น** (เหมือนการอนุมัติขอแก้พิกัด — การย้ายพิกัดงานเป็นอำนาจเจ้าของ)
   ทำอะไร: ตั้งพิกัดปลายนั้น = พิกัดมาตรฐานของสถานที่ แล้วคิด กม. ใหม่ด้วย routeKm() (รวมจุดแวะ)
   **ไม่แตะราคา/priced** · ข้ามงานที่ยังไม่ปิด (active) เพราะเครื่องคนขับจะส่งทั้งแถวทับกลับ (กับดักข้อ 23)
   ส่งขึ้นคลาวด์ผ่าน save() ตามปกติ → jobs_log จดประวัติให้ทุกใบ กดดู "ประวัติ" ได้ */
function canSnapJobs(){ return isOwner(me); }
function snapPlan(g, pl){
  var seen={}, rows=[], skip=0;
  (g.items||[]).forEach(function(it){
    var j=it.job;
    if(j.status!=="done"){ skip++; return; }
    var r=seen[j.id];
    if(!r){ r=seen[j.id]={job:j, ends:[], oldKm:j.km||0, newKm:null}; rows.push(r); }
    if(r.ends.indexOf(it.which)<0) r.ends.push(it.which);
  });
  rows.forEach(function(r){
    var j=r.job, c={start:j.start, end:j.end, id:j.id};
    r.ends.forEach(function(w){ c[w]={lat:pl.lat, lng:pl.lng, at:(j[w]&&j[w].at)}; });
    var k=routeKm(c); r.newKm = (k==null ? r.oldKm : k);
  });
  rows.sort(function(a,b){ return (a.job.date<b.job.date)?1:-1; });
  return {rows:rows, skip:skip};
}
function snapApply(plan, pl){
  plan.rows.forEach(function(r){
    var j=r.job;
    r.ends.forEach(function(w){ j[w].lat=pl.lat; j[w].lng=pl.lng; });
    var k=routeKm(j); if(k!=null) j.km=Math.round(k*10)/10;
  });
  save();
  return plan.rows.length;
}
function whichTxt(ends){ return ends.length>1 ? "ต้นทาง+ปลายทาง" : (ends[0]==="start" ? "ต้นทาง" : "ปลายทาง"); }
function buildSnap(pan, g){
  pan.innerHTML="";
  var places=(DB.places||[]).map(function(x){ return {pl:x, km:haversine(g.avg,x)}; })
                            .sort(function(a,b){ return a.km-b.km; });
  if(!places.length){ pan.innerHTML='<p class="hint" style="margin:0">ยังไม่มีสถานที่ที่ตั้งชื่อ</p>'; return; }
  var lab=document.createElement("label"); lab.className="f"; lab.textContent="ย้ายงานในจุดนี้ไปที่";
  var sel=document.createElement("select");
  places.forEach(function(o,i){
    var op=document.createElement("option"); op.value=String(i);
    op.textContent="📍 "+o.pl.name+" · ห่าง "+(o.km<10?o.km.toFixed(1):Math.round(o.km))+" กม.";
    sel.appendChild(op);
  });
  lab.appendChild(sel); pan.appendChild(lab);
  var info=document.createElement("div"); info.className="stack"; info.style.gap="6px"; info.style.marginTop="8px";
  pan.appendChild(info);
  var bar=document.createElement("div"); bar.style.cssText="display:flex; flex-wrap:wrap; gap:6px; margin-top:8px";
  var mp=document.createElement("a"); mp.className="btn sm ghost"; mp.target="_blank"; mp.rel="noopener"; mp.textContent="🗺️ เทียบบนแผนที่";
  var go1=document.createElement("button"); go1.className="btn sm";
  var cc=document.createElement("button"); cc.className="btn sm ghost"; cc.textContent="ยกเลิก";
  cc.onclick=function(){ pan.classList.add("hidden"); pan.innerHTML=""; };
  bar.appendChild(mp); bar.appendChild(go1); bar.appendChild(cc); pan.appendChild(bar);

  function paint(){
    var o=places[num(sel.value,0)], pl=o.pl, plan=snapPlan(g, pl);
    mp.href=mapsRoute(g.avg, pl);
    var h='';
    if(o.km>3) h+='<div class="hint" style="color:var(--warn); font-weight:600">⚠️ ห่างกัน '+o.km.toFixed(1)+' กม. — เปิดแผนที่ดูให้แน่ใจว่าเป็นที่เดียวกันจริง</div>';
    h+='<div class="hint">งานที่จะย้ายพิกัดไป "'+esc(pl.name)+'" '+plan.rows.length+' ใบ · ค่าเที่ยวไม่เปลี่ยน · กม. ข้างล่างเป็นเส้นตรง (ระยะถนนคำนวณใหม่ให้เองหลังย้าย)'+
       (plan.skip ? ' · ข้ามงานที่ยังไม่ปิด '+plan.skip+' จุด' : '')+'</div>';
    plan.rows.slice(0,8).forEach(function(r){
      var d=r.newKm-r.oldKm;
      h+='<div class="hint" style="padding-left:8px">• '+fmtDate(r.job.date)+' '+esc(emp(r.job.emp).name)+' · '+esc(jobTitle(r.job))+
         ' · '+whichTxt(r.ends)+' · <span class="num">'+r.oldKm.toFixed(1)+' → '+r.newKm.toFixed(1)+' กม.</span>'+
         (Math.abs(d)>=5 ? ' ⚠️' : '')+'</div>';
    });
    if(plan.rows.length>8) h+='<div class="hint" style="padding-left:8px">…และอีก '+(plan.rows.length-8)+' ใบ</div>';
    info.innerHTML=h;
    /* สร้างปุ่มใหม่ทุกครั้งที่เปลี่ยนสถานที่ — ตัวจับเวลาของ armBtn รอบก่อนจะได้ไม่เอาชื่อเก่ามาทับ */
    var nb=document.createElement("button"); nb.className="btn sm";
    bar.replaceChild(nb, go1); go1=nb;
    go1.textContent="ย้าย "+plan.rows.length+" ใบไปที่ "+pl.name;
    go1.disabled=!plan.rows.length;
    armBtn(go1, "กดอีกครั้ง = ย้าย "+plan.rows.length+" ใบ", function(){
      var n=snapApply(snapPlan(g, pl), pl);
      render();
      toast("ย้ายพิกัด "+n+" ใบไปที่ \""+pl.name+"\" แล้ว\nกด \"ประวัติ\" ในงานแต่ละใบดูค่าเดิมได้", 5000);
    });
  }
  sel.onchange=paint; paint();
}

/* ถามชื่อแล้วสร้างสถานที่จากกลุ่มจุดที่ยังไม่มีชื่อ (ใช้ค่าเฉลี่ยของกลุ่มเป็นพิกัดมาตรฐาน) */
function nameLoose(g, done){
  askText("ตั้งชื่อจุดนี้", "เช่น ท่าทราย · โรงงานน้ำโสม · บ้านลูกค้า… ต่อไปจุดที่อยู่ในรัศมี 1 กม. จะใช้ชื่อนี้"+
          (g.hint ? " (งานที่เคยไป: "+g.hint+")" : ""), function(v){
    v=(v||"").trim(); if(!v) return;
    var pt=g.avg || g;
    placeAdd(v, pt.lat, pt.lng)
      .then(function(x){ toast("ตั้งชื่อ \""+x.name+"\" แล้ว"); if(done) done(x); })
      .catch(function(e){ toast(placeErr(e)); });
  });
}

/* รูปที่จะแนบไปกับการ์ดใน Telegram — เอารูปตอนปิดงานก่อน (ปกติเป็นบิล) ไม่มีค่อยใช้รูปตอนเริ่ม
   ส่งเป็น "ลิงก์ชั่วคราว" ที่แอปได้มาจาก signPhotos() (อายุ 12 ชม.) Telegram ไปดึงรูปเองทันที
   ฝั่งฐานข้อมูลรับเฉพาะลิงก์ของถัง trip-photos เท่านั้น */
function fixPhoto(j){
  var a=(j.shotsEnd&&j.shotsEnd[0]) || (j.shots&&j.shots[0]) || null;
  return a || null;
}
/* =============== แก้พิกัดได้ทุกจุดของงาน รวมจุดแวะ (v30 · 18 ก.ย. 2569 — เจ้าของสั่ง) ===============
   เดิมขอแก้ได้แค่ต้นทาง/ปลายทาง · พิกัดจุดแวะต้องรันคำสั่ง SQL ให้ ซึ่งผิดหลักว่าเจ้าของต้องทำเองได้
   รหัสจุด: "start" · "end" · "stop:<id ของจุดแวะ>" — ฝั่งฐานข้อมูลรับเป็น p_which + p_stop แยกกัน
   เจ้าของเลือก: ทีละจุด กดทีละครั้ง (งานหนึ่งใบมีคำขอค้างได้ใบเดียว เหมือนเดิม) */
function fixStopId(w){ return (w||"").indexOf("stop:")===0 ? w.slice(5) : ""; }
function fixWhich(w){ return fixStopId(w) ? "stop" : w; }
/* ฝั่งไหนของรายการ "จุดที่เคยไป" — จุดแวะเป็นจุดรับของระหว่างทาง เอาทั้งต้นทางและปลายทางมาให้เลือก */
function fixSide(w){ return (w==="start"||w==="end") ? w : "both"; }
function fixPin(j, w){
  if(w==="start") return j.start;
  if(w==="end") return j.end;
  var id=fixStopId(w), hit=null;
  stopsOf(j).forEach(function(t){ if(t.id===id) hit=t; });
  return hit;
}
/* ชื่อจุดต้องตรงกับ private.fix_which_label() ฝั่งฐานข้อมูล ไม่งั้นการ์ดในกลุ่มกับหน้าจอเรียกไม่เหมือนกัน */
function fixTargets(j){
  var out=[["end","ปลายทาง"],["start","ต้นทาง"]];
  stopsOf(j).forEach(function(t,i){
    out.push(["stop:"+t.id, "จุดแวะที่ "+(i+1)+((t.mat||"").trim() ? " ("+t.mat.trim()+")" : "")]);
  });
  return out;
}
/* ระยะทางเส้นตรงทั้งสาย ถ้าย้ายจุด w ไปที่ p — ลำดับจุดต้องตรงกับ routeKm() · road_pts() · route_km_sub() เป๊ะ
   (w เป็น null = ค่าปัจจุบัน) */
function routeKmIf(j, w, p){
  function pick(cur, key){ return (w===key && p) ? {lat:p.lat, lng:p.lng} : cur; }
  var pts=[], a=pick(j.start,"start"), b=pick(j.end,"end");
  if(a && a.lat!=null) pts.push(a);
  if(b && b.lat!=null) pts.push(b);
  stopsOf(j).forEach(function(t){
    var q=pick(t,"stop:"+t.id);
    if(q && q.lat!=null) pts.push(q);
  });
  if(pts.length<2) return null;
  var d=0; for(var i=1;i<pts.length;i++) d+=haversine(pts[i-1], pts[i]);
  return Math.round(d*10)/10;
}
function buildFixReq(j, pan){
  var owner=isOwner(me), goText = owner ? "แก้พิกัดเลย" : "ส่งคำขอให้เจ้าของ";
  pan.innerHTML="";
  var wrap=document.createElement("div"); wrap.className="stack";
  var t=document.createElement("div"); t.className="hint";
  t.textContent = (owner ? "เลือกจุดที่ถูกต้อง ระบบจะแก้พิกัดกับระยะทางให้ทันที และแจ้งในกลุ่ม Telegram"
                         : "เลือกจุดที่ถูกต้อง แล้วส่งให้เจ้าของกดอนุมัติในกลุ่ม Telegram") +
                  (fixPhoto(j) ? " · แนบรูปงานไปให้ 1 รูป" : " · งานนี้ไม่มีรูปให้แนบ");
  wrap.appendChild(t);

  /* บอกให้ชัดว่า "ตอนนี้" งานใบนี้เก็บพิกัดอะไรไว้ (18 ก.ย. 2569 — เจ้าของเปิดแผงนี้แล้วนึกว่าข้อมูลไม่เป็นปัจจุบัน)
     Why: แผงนี้ไม่เคยบอกจุดของงานใบนี้เลย แล้วช่องเลือกยังเด้ง "สถานที่ที่ใช้บ่อยสุดของทุกงาน" ขึ้นมาให้เอง
          เจ้าของจึงอ่านว่าโปรแกรมคิดว่าต้นทางเป็นที่นั้น ทั้งที่งานใบนี้เก็บอีกที่ไว้ถูกอยู่แล้ว */
  var nowb=document.createElement("div"); nowb.className="hint";
  nowb.style.cssText="margin:0; padding:8px 10px; border:1px solid var(--line); border-radius:10px; line-height:1.9";
  function pinLine(lab, p){
    if(!p || p.lat==null) return lab+': <b>ยังไม่มีพิกัด</b><br>';
    var nm=placeLabel(p) || (p.lat.toFixed(4)+", "+p.lng.toFixed(4));
    return lab+': <b>'+esc(nm)+'</b> <a href="'+mapsPoint(p)+'" target="_blank" rel="noopener">🗺️ ดูแผนที่</a><br>';
  }
  var hNow='ตอนนี้งานใบนี้เก็บไว้ว่า<br>'+pinLine("ต้นทาง", j.start)+pinLine("ปลายทาง", j.end);
  /* ลงจุดแวะทีละจุด ไม่ใช่บอกแค่จำนวน — เจ้าของต้องเห็นว่าจุดไหนกดผิดที่ก่อนจะเลือกแก้ */
  stopsOf(j).forEach(function(t,i){ hNow+=pinLine("จุดแวะที่ "+(i+1)+((t.mat||"").trim()?" ("+t.mat.trim()+")":""), t); });
  nowb.innerHTML=hNow+'ระยะทางที่โชว์อยู่: <b>'+(kmText(j)||"–")+'</b>';
  wrap.appendChild(nowb);

  var row=document.createElement("div"); row.className="row"; row.style.alignItems="flex-end";
  var lw=document.createElement("label"); lw.className="f"; lw.style.minWidth="170px";
  lw.innerHTML='แก้จุดไหน<select></select>';
  var wSel=lw.querySelector("select");
  fixTargets(j).forEach(function(t){
    var o=document.createElement("option"); o.value=t[0]; o.textContent=t[1]; wSel.appendChild(o);
  });
  var lp=document.createElement("label"); lp.className="f"; lp.style.flex="2"; lp.style.minWidth="220px";
  lp.innerHTML='จุดที่ถูกต้อง<select></select>';
  var pSel=lp.querySelector("select");
  var ln=document.createElement("label"); ln.className="f"; ln.style.flex="1"; ln.style.minWidth="180px";
  ln.innerHTML='หมายเหตุ (ไม่ใส่ก็ได้)<input type="text" maxlength="120" placeholder="เช่น ลืมกดปิดงานที่ปลายทาง">';
  var nIn=ln.querySelector("input");
  row.appendChild(lw); row.appendChild(lp); row.appendChild(ln);
  wrap.appendChild(row);

  /* วางพิกัดเองแทนที่ทับไปเลย (18 ก.ย. 2569 — เจ้าของสั่ง)
     Why: จุดที่ถูกต้องบางทีไม่เคยมีใครไป (ลูกค้ารายใหม่ / คนขับกดผิดที่ทุกใบ) รายการ "ที่เคยไป" จึงไม่มีให้เลือก
     ใช้ parseLatLng() ตัวเดียวกับหน้าสมุดสถานที่ — รับทั้ง "17.7659, 102.1627" และลิงก์ Google Maps
     ฝั่งฐานข้อมูลไม่ต้องแก้อะไร req_fix() รับ lat/lng อิสระอยู่แล้ว (กรอบ lat 5–25 · lng 95–110) */
  var llRow=document.createElement("div"); llRow.className="row hidden"; llRow.style.alignItems="flex-end";
  var lq=document.createElement("label"); lq.className="f"; lq.style.flex="2"; lq.style.minWidth="240px";
  lq.innerHTML='วางพิกัดที่ถูกต้อง — ใส่ตัวเลข หรือวางลิงก์ Google Maps (ลิงก์ย่อก็ได้)'+
               '<input type="text" placeholder="17.7659, 102.1627 หรือ https://maps.app.goo.gl/…" autocomplete="off">';
  var llIn=lq.querySelector("input");
  llRow.appendChild(lq); wrap.appendChild(llRow);

  /* บรรทัดใต้ช่องเลือก: เปิดแผนที่ดูว่าที่ไหน + ปุ่มตั้งชื่อ (เจ้าของ/แอดมิน) — v27 */
  var pinx=document.createElement("div"); pinx.className="row"; pinx.style.alignItems="center"; pinx.style.gap="8px";
  wrap.appendChild(pinx);
  var info=document.createElement("div"); info.className="hint";
  var bar=document.createElement("div"); bar.className="row";
  var go=document.createElement("button"); go.className="btn sm"; go.textContent=goText;
  bar.appendChild(go);
  wrap.appendChild(info); wrap.appendChild(bar);
  pan.appendChild(wrap);

  var pins=[];
  /* จุดที่เลือกอยู่จริง — มาจากรายการที่เคยไป หรือจากพิกัดที่วางเอง (ค่า "ll") */
  function chosen(){
    if(pSel.value==="ll"){
      var ll=parseLatLng(llIn.value);
      return ll ? {lat:ll.lat, lng:ll.lng, place:placeOf(ll), name:"", typed:true} : null;
    }
    return pins[num(pSel.value,-1)] || null;
  }
  function extra(){
    var p=chosen();
    pinx.innerHTML="";
    if(!p) return;
    var a=document.createElement("a"); a.className="btn sm ghost"; a.target="_blank"; a.rel="noopener";
    a.href=mapsPoint(p); a.textContent="🗺️ ดูบนแผนที่";
    pinx.appendChild(a);
    if(!p.place && p.hint){
      var h=document.createElement("span"); h.className="hint"; h.textContent="งานที่เคยไป: "+p.hint;
      pinx.appendChild(h);
    }
    /* พิกัดที่วางเองอ่านจากตัวเลขไม่ออกว่าที่ไหน — บอกให้ด้วยว่าตกในรัศมีสถานที่ไหนหรือห่างที่ใกล้สุดเท่าไร */
    if(p.typed){
      var lb=placeLabel(p);
      if(lb){ var t2=document.createElement("span"); t2.className="hint"; t2.textContent=lb; pinx.appendChild(t2); }
    }
    if(!p.place && canEditPlaces()){
      var nb=document.createElement("button"); nb.className="btn sm"; nb.textContent="✏️ ตั้งชื่อจุดนี้";
      nb.onclick=function(){ nameLoose(p, function(x){ fill(x.id); }); };
      pinx.appendChild(nb);
    }
  }
  /* 🔴 เทียบกันได้ต้องคิดฐานเดียวกัน (18 ก.ย. 2569)
     เดิมคิด "ขาเดียว" haversine(ต้นทาง,ปลายทาง) แล้วเอาไปเทียบกับ j.km ที่เป็น routeKm() = ทั้งสายรวมจุดแวะ
     งานส่งอิฐบล็อก 18 ก.ย. (แวะ 2 จุด) จึงขึ้น "ใหม่ 122.8 · เดิม 155.6" ทั้งที่ของจริงต้องเป็น 162.1
     → ใช้ routeKm() กับสำเนางานที่ย้ายปลายด้านนั้นแล้ว (วิธีเดียวกับ snapPlan) · ฝั่ง DB แก้ด้วย v29 route_km_sub()
     และบอกด้วยว่าเลขบนการ์ดเป็นระยะตามถนน ไม่ใช่เส้นตรง ไม่งั้นดูเหมือนข้อมูลไม่ตรงกัน */
  function calc(){
    llRow.classList.toggle("hidden", pSel.value!=="ll");
    extra();
    var p=chosen();
    go.disabled=!p;
    if(!p){
      if(pSel.value!=="ll"){
        info.innerHTML='เลือกจุดที่ถูกต้องก่อน แล้วจะขึ้นระยะทางใหม่ให้เทียบ';
      }else if(isShortMapLink(llIn.value)){
        llTry(llIn.value);
      }else{
        info.innerHTML='วางพิกัดให้ครบก่อน เช่น <b>17.7659, 102.1627</b> (วางลิงก์ Google Maps จะย่อหรือยาวก็ได้)';
      }
      return;
    }
    var nk=routeKmIf(j, wSel.value, p), ok=routeKmIf(j, null, null), ns=stopsOf(j).length;
    if(ok==null) ok=j.km||0;
    var h='<b>ระยะทางเส้นตรง'+(ns ? "ทั้งสาย (รวมจุดแวะ "+ns+" จุด)" : "")+": "+ok.toFixed(1)+" → "+
          (nk==null ? "คำนวณไม่ได้ (อีกจุดยังไม่มีพิกัด)" : nk.toFixed(1)+" กม.")+'</b>';
    if(roadOk(j)) h+='<br>เลขบนหัวงาน '+j.roadKm.toFixed(1)+' กม. เป็นระยะตามถนน ระบบจะคิดให้ใหม่เองในไม่กี่นาทีหลังแก้';
    info.innerHTML=h;
  }
  /* วางลิงก์ย่อ → ให้คลาวด์ตามลิงก์ให้ แล้วเติมพิกัดลงช่องเลย (พี่ไม่ต้องไปเปิดลิงก์เอง)
     ยิงครั้งเดียวต่อหนึ่งลิงก์ · ถ้าพี่พิมพ์อย่างอื่นทับระหว่างรอ ผลที่กลับมาต้องถูกทิ้ง */
  var LLHELP='ทำเองได้เหมือนกัน: <b>มือถือ</b> เปิดลิงก์ → กดค้างที่หมุด → คัดลอกพิกัด · '+
             '<b>คอม</b> เปิดลิงก์ → คัดลอกที่อยู่เว็บตัวยาว → วางที่นี่';
  var llAsk="";
  function llTry(u){
    /* เคยตามลิงก์นี้แล้ว ใช้ของที่จำไว้ทันที — ห้ามติด llAsk ค้าง ไม่งั้นวางลิงก์เดิมซ้ำแล้วเงียบไปเลย */
    if(MAPLINK[u]){ llIn.value=MAPLINK[u].lat+", "+MAPLINK[u].lng; calc(); return; }
    if(llAsk===u) return;                        /* กำลังยิงอยู่ ไม่ยิงซ้ำ */
    llAsk=u;
    info.innerHTML='กำลังตามลิงก์ไปหาพิกัด…';
    resolveMapLink(u).then(function(r){
      if(llIn.value!==u) return;
      if(r && r.ok){ llAsk=""; llIn.value=r.lat+", "+r.lng; calc(); toast("ได้พิกัดจากลิงก์แล้ว"); return; }
      llAsk="";                                  /* ให้ลองใหม่ได้ ถ้าพี่วางลิงก์เดิมซ้ำ */
      info.innerHTML='<b>ตามลิงก์ไม่สำเร็จ</b> — '+esc((r&&r.msg)||"ไม่ทราบสาเหตุ")+'<br>'+LLHELP;
    }).catch(function(){
      if(llIn.value!==u) return;
      llAsk="";
      info.innerHTML='<b>ตามลิงก์ไม่สำเร็จ</b> — ต่อคลาวด์ไม่ได้<br>'+LLHELP;
    });
  }
  function fill(keepId){
    pins=knownPins(fixSide(wSel.value), j.id);
    pSel.innerHTML="";
    /* **ห้ามให้ตัวเลือกแรกถูกเลือกให้เอง** — เดิมเบราว์เซอร์เลือกสถานที่ที่ใช้บ่อยสุดให้ทันที
       เจ้าของกด "แก้พิกัดเลย" ทีเดียวงานย้ายไปที่นั้นจริงๆ ทั้งที่ยังไม่ได้ตั้งใจเลือกอะไร */
    var z=document.createElement("option"); z.value="";
    z.textContent = pins.length ? "— เลือกจุดที่ถูกต้อง —" : "— ยังไม่มีจุดเก่าให้เลือก —";
    pSel.appendChild(z);
    var zl=document.createElement("option"); zl.value="ll";
    zl.textContent="✍️ วางพิกัดเอง (จาก Google Maps)";
    pSel.appendChild(zl);
    var cur=placeOf(fixPin(j, wSel.value));   /* สถานที่ของจุดที่ใช้อยู่ตอนนี้ — ติดป้ายกันเลือกผิดตัว */
    var gA=null, gB=null;
    pins.forEach(function(p,i){
      var o=document.createElement("option"); o.value=String(i);
      o.textContent=pinOptText(p) + ((cur && p.place && p.place.id===cur.id) ? " · ใช้อยู่ตอนนี้" : "");
      if(p.place){
        if(!gA){ gA=document.createElement("optgroup"); gA.label="สถานที่ที่ตั้งชื่อแล้ว"; pSel.appendChild(gA); }
        gA.appendChild(o);
        if(keepId && p.place.id===keepId) o.selected=true;
      }else{
        if(!gB){ gB=document.createElement("optgroup"); gB.label="จุดที่ยังไม่มีชื่อ (กดดูบนแผนที่ก่อนเลือก)"; pSel.appendChild(gB); }
        gB.appendChild(o);
      }
    });
    calc();
  }
  wSel.onchange=function(){ fill(); }; pSel.onchange=calc; llIn.oninput=calc; fill();

  go.onclick=function(){
    var p=chosen();
    if(!p){ toast(pSel.value==="ll" ? "อ่านพิกัดไม่ออก ใส่แบบ 17.7659, 102.1627" : "ยังไม่ได้เลือกจุด"); return; }
    go.disabled=true; go.textContent="กำลังส่ง…";
    function back(){ go.disabled=false; go.textContent=goText; }
    rest("rpc/req_fix",{method:"POST", body:{ p_job:j.id, p_which:fixWhich(wSel.value),
         p_stop:(fixStopId(wSel.value)||null),
         p_lat:p.lat, p_lng:p.lng,
         /* พิกัดที่วางเองแล้วตกในรัศมีสถานที่ไหน ให้การ์ดในกลุ่มเรียกชื่อที่นั้น ไม่ใช่ตัวเลขดิบ */
         p_place:(p.place ? p.place.name : "จุด "+p.lat.toFixed(4)+", "+p.lng.toFixed(4)),
         p_note:nIn.value||null, p_photo:fixPhoto(j) }})
      .then(function(r){
        if(!r || !r.ok){ toast((r&&r.msg)||"ส่งคำขอไม่สำเร็จ"); back(); return; }
        toast(r.msg||"ส่งคำขอแล้ว");
        pan.classList.add("hidden"); pan.innerHTML="";
        fixMarkSet(j.id, !!r.applied);
        if(r.applied){ return bootstrap().then(function(){ buildTabs(); render(); fixMarkFocus(); }); }   /* เจ้าของแก้เอง — ดึงค่าใหม่มาโชว์ */
        DB.fixOpen=DB.fixOpen||{};
        DB.fixOpen[j.id]={job_id:j.id, which:wSel.value, place:(p.place ? p.name : "จุดที่ยังไม่มีชื่อ")};
        render(); fixMarkFocus();
      })
      .catch(function(e){ toast("ส่งคำขอไม่สำเร็จ "+((e&&e.message)||"")); back(); });
  };
}

/* =============== เปลี่ยนรูป (v26 · 15 ก.ย. 2569 — เจ้าของสั่ง) ===============
   ใช้ได้ทั้งงานวิ่งรถ (รูปตอนเริ่ม/ตอนปิดงาน) และรายการเติมน้ำมัน (ใบเสร็จ/เลขไมล์)
   ใครกดได้: เจ้าของ + แอดมิน = ทุกรายการ · คนขับ = ของตัวเองเฉพาะวันนี้
   **ไม่มีการลบรูป**: รูปใหม่อัปเป็นไฟล์ใหม่ · รายการชี้ไปรูปใหม่ · ไฟล์เดิมยังอยู่ในถัง + จดในตาราง photo_swap
   ฐานข้อมูล (public.swap_photo) ตรวจสิทธิ์ซ้ำอีกชั้น แล้วแจ้งกลุ่ม Telegram พร้อมรูปใหม่ + ลิงก์รูปเดิม
   trigger photo_keep กันเครื่องที่ยังถือรูปเดิมซิงก์ทับ (แปลง path เดิม → รูปใหม่ให้เอง) */
var SWAP_FIELDS = {
  job:  [["photos_end","_pe","shotsEnd","รูปตอนปิดงาน (บิล)"], ["photos_start","_ps","shots","รูปตอนเริ่มงาน"]],
  fuel: [["photos_receipt","_pr","shots","รูปใบเสร็จ"], ["photos_odo","_po","odoShots","รูปเลขไมล์"]]
};
function canSwapPhoto(o){
  if(!me || !o) return false;
  if(isStaff(me)) return true;
  return o.emp===me.id && o.date===today();
}
/* ลบรูป (v41 · 23 ต.ค. 2569 — คุณหลิงสั่ง) = ซ่อนจากงาน ไฟล์ยังอยู่ · เจ้าของ = ทุกรายการ ·
   คนอื่น = เฉพาะรายการของตัวเองวันนี้ (แอดมินลบของคนอื่นไม่ได้) — public.hide_photo ตรวจซ้ำ */
function canHidePhoto(o){
  if(!me || !o) return false;
  if(isOwner(me)) return true;
  return o.emp===me.id && o.date===today();
}
function swapBtnLabel(){ return "🖼️ เปลี่ยนรูป"; }
/* ลิงก์ชั่วคราว (ที่หน้าจอถืออยู่) ของ path นี้ — ใช้ ROTPATH ย้อนกลับ เพราะ index อาจไม่ตรงถ้าบางรูปขอลิงก์ไม่ได้ */
function urlOfPath(arr, path, paths){
  for(var i=0;i<(arr||[]).length;i++){ if(ROTPATH[arr[i]]===path) return arr[i]; }
  /* สำรอง: ลิงก์ครบทุกรูป ลำดับตรงกับ path แน่นอน */
  if(paths && arr && arr.length===paths.length){ var k=paths.indexOf(path); if(k>=0) return arr[k]; }
  return null;
}
function signOne(path){ return lgSignOne(path); }

/* อัปรูปเข้าโฟลเดอร์ของ "คนขับเจ้าของรายการ" (ไม่ใช่ของคนกด)
   Why: คนขับเปิดดูรูปได้เฉพาะโฟลเดอร์ตัวเอง (policy photos_read) ถ้าเจ้าของอัปเข้าโฟลเดอร์เจ้าของ คนขับจะเห็นรูปแตก */
function uploadShotTo(dataUrl, folder){
  if(PRV&&PRV.on){ prvWarn(); return Promise.reject(new Error("โหมดลองดูหน้าจอ")); }
  return lgUpload(dataUrl);
}

function swapThumb(src, label, on, isAdd){
  var b=document.createElement("button"); b.type="button";
  b.className="swap-pick"+(on?" on":"");
  b.style.cssText="border:2px solid "+(on?"var(--accent)":"var(--line)")+"; border-radius:10px; padding:4px; background:var(--card,#fff);"+
                  " width:92px; display:flex; flex-direction:column; align-items:center; gap:4px; cursor:pointer";
  if(src){
    var im=document.createElement("img"); phSet(im,src); im.alt=label;
    im.style.cssText="width:80px; height:80px; object-fit:cover; border-radius:6px";
    paintRot(im, src);
    b.appendChild(im);
  } else {
    var ph=document.createElement("div"); ph.textContent= isAdd ? "➕" : "🖼️";
    ph.style.cssText="width:80px; height:80px; display:flex; align-items:center; justify-content:center; font-size:26px; border-radius:6px; background:var(--line)";
    b.appendChild(ph);
  }
  var t=document.createElement("span"); t.className="hint"; t.style.fontSize="12px"; t.textContent=label;
  b.appendChild(t);
  return b;
}
function buildSwapPhoto(kind, o, pan){
  pan.innerHTML="";
  var tbl = kind==="job" ? "jobs" : "fuel";
  var fields = SWAP_FIELDS[kind];
  var wrap=document.createElement("div"); wrap.className="stack";
  pan.appendChild(wrap);

  if(!isUuid(o.id)){
    wrap.innerHTML='<div class="hint">รายการนี้ยังบันทึกขึ้นคลาวด์ไม่เสร็จ รอจุดสีบนแถบบนเป็นสีเขียวก่อนแล้วลองใหม่</div>';
    return;
  }
  var head=document.createElement("div"); head.className="hint";
  head.textContent = "เลือกรูปที่ผิด แล้วถ่าย/เลือกรูปที่ถูกต้องมาแทน (รูปใหม่ขึ้นเป็นรูปแรก) · กด 🗑️ ใต้รูปเพื่อเอารูปออกจากงาน · รูปเดิมไม่ถูกลบจริง เก็บไว้ดูย้อนหลังได้ · แจ้งกลุ่ม Telegram ทุกครั้ง";
  wrap.appendChild(head);

  var lf=document.createElement("label"); lf.className="f"; lf.style.maxWidth="260px";
  lf.appendChild(document.createTextNode("ช่องรูป"));
  var fSel=document.createElement("select");
  fields.forEach(function(f){
    var op=document.createElement("option"); op.value=f[0];
    op.textContent=f[3]+" ("+((o[f[1]]||[]).length)+" รูป)";
    fSel.appendChild(op);
  });
  /* เปิดมาที่ช่องที่มีรูปก่อน (งานที่ยังไม่ปิดจะไม่มีรูปตอนปิดงาน) */
  for(var fi=0; fi<fields.length; fi++){ if((o[fields[fi][1]]||[]).length){ fSel.value=fields[fi][0]; break; } }
  lf.appendChild(fSel);
  wrap.appendChild(lf);

  var pickTitle=document.createElement("div"); pickTitle.style.fontWeight="600"; pickTitle.textContent="1) แตะรูปที่จะเปลี่ยน";
  var picks=document.createElement("div"); picks.className="row"; picks.style.cssText="gap:8px; flex-wrap:wrap";
  wrap.appendChild(pickTitle); wrap.appendChild(picks);

  var newTitle=document.createElement("div"); newTitle.style.fontWeight="600"; newTitle.textContent="2) รูปที่ถูกต้อง";
  var nbar=document.createElement("div"); nbar.className="row"; nbar.style.cssText="gap:8px; flex-wrap:wrap; align-items:center";
  var cam=document.createElement("input"); cam.type="file"; cam.accept="image/*"; cam.setAttribute("capture","environment"); cam.className="hidden";
  var gal=document.createElement("input"); gal.type="file"; gal.accept="image/*"; gal.className="hidden";
  var bCam=document.createElement("button"); bCam.type="button"; bCam.className="btn sm ghost"; bCam.textContent="📷 ถ่ายรูป";
  var bGal=document.createElement("button"); bGal.type="button"; bGal.className="btn sm ghost"; bGal.textContent="🖼️ เลือกจากเครื่อง";
  bCam.onclick=function(){ cam.click(); }; bGal.onclick=function(){ gal.click(); };
  var prev=document.createElement("img"); prev.alt="รูปใหม่"; prev.className="hidden";
  prev.style.cssText="width:120px; height:120px; object-fit:cover; border-radius:8px; border:2px solid var(--ok,#2a7); cursor:zoom-in";
  nbar.appendChild(bCam); nbar.appendChild(bGal); nbar.appendChild(cam); nbar.appendChild(gal); nbar.appendChild(prev);
  wrap.appendChild(newTitle); wrap.appendChild(nbar);

  var ln=document.createElement("label"); ln.className="f";
  ln.innerHTML='หมายเหตุ (ไม่ใส่ก็ได้)<input type="text" maxlength="120" placeholder="เช่น แนบรูปบิลผิดใบ">';
  var nIn=ln.querySelector("input");
  wrap.appendChild(ln);

  var info=document.createElement("div"); info.className="hint";
  var bar=document.createElement("div"); bar.className="row";
  var go=document.createElement("button"); go.type="button"; go.className="btn sm primary"; go.textContent="เปลี่ยนรูป";
  var no=document.createElement("button"); no.type="button"; no.className="btn sm ghost"; no.textContent="ยกเลิก";
  go.style.marginRight="8px";
  bar.appendChild(go); bar.appendChild(no);
  wrap.appendChild(info); wrap.appendChild(bar);
  var rqBtn=document.createElement("button"); rqBtn.type="button"; rqBtn.className="btn sm ghost hidden"; rqBtn.textContent="📷 ไม่มีรูปที่ถูก — ขอให้คนขับถ่ายรูปนี้ใหม่";
  var rqNote=document.createElement("div"); rqNote.className="hint hidden";
  wrap.appendChild(rqBtn); wrap.appendChild(rqNote);

  var hisBtn=document.createElement("button"); hisBtn.type="button"; hisBtn.className="btn sm ghost"; hisBtn.textContent="🕘 ดูรูปเดิมที่เคยถูกเปลี่ยน/ลบ";
  var his=document.createElement("div");
  wrap.appendChild(hisBtn); wrap.appendChild(his);

  var st={ field:null, old:null, data:null };
  function fdef(){ for(var i=0;i<fields.length;i++) if(fields[i][0]===fSel.value) return fields[i]; return fields[0]; }
  function paint(){
    var f=fdef(), paths=(o[f[1]]||[]), urls=(o[f[2]]||[]);
    picks.innerHTML="";
    var canHide=canHidePhoto(o);
    paths.forEach(function(p, i){
      var u=urlOfPath(urls, p, paths);
      var b=swapThumb(u, "รูปที่ "+(i+1), st.old===p, false);
      b.onclick=function(){ st.old=p; paint(); };
      if(!canHide){ picks.appendChild(b); return; }
      /* ปุ่มลบอยู่ใต้รูป แยกจากปุ่มรูป (ปุ่มซ้อนในปุ่มไม่ได้) */
      var cell=document.createElement("div");
      cell.style.cssText="display:flex; flex-direction:column; align-items:center; gap:4px";
      var del=document.createElement("button"); del.type="button"; del.className="btn sm ghost";
      del.style.cssText="padding:4px 8px; font-size:13px; color:var(--accent); width:92px";
      del.textContent="🗑️ ลบรูปนี้";
      del.onclick=function(){ askHide(p, i, paths.length); };
      cell.appendChild(b); cell.appendChild(del);
      picks.appendChild(cell);
    });
    if(paths.length<3){
      var add=swapThumb(null, paths.length ? "เพิ่มอีกรูป" : "ยังไม่มีรูป · เพิ่ม", st.old===null, true);
      add.onclick=function(){ st.old=null; paint(); };
      picks.appendChild(add);
    }
    go.textContent = st.old ? "เปลี่ยนรูป" : "เพิ่มรูป";
    var rq=st.old && isStaff(me) && !(PRV&&PRV.on) ? REQS[st.old] : null;
    rqBtn.classList.toggle("hidden", !st.old || !isStaff(me) || !!(PRV&&PRV.on) || !!rq);
    rqNote.classList.toggle("hidden", !rq);
    rqNote.textContent = rq ? "⏳ ขอรูปนี้จากคนขับไปแล้ว — รอคนขับส่ง (ยกเลิกคำขอได้ที่การ์ดรายการ)" : "";
    rqBtn.onclick=function(){ var p=st.old; if(p) reqAsk(p, function(){ pan.classList.add("hidden"); pan.innerHTML=""; }); };
    info.textContent = !st.data ? "ยังไม่ได้เลือกรูปใหม่" :
                       (st.old ? "พร้อมเปลี่ยน — รูปเดิมจะเก็บไว้ ไม่ถูกลบ" : "พร้อมเพิ่มรูปในช่องนี้");
  }
  fSel.onchange=function(){
    var f=fdef(), paths=(o[f[1]]||[]);
    st.old = paths.length ? (paths.length===1 ? paths[0] : null) : null;
    paint();
  };
  fSel.onchange();
  function took(inp){
    var file=inp.files && inp.files[0]; inp.value="";
    if(!file) return;
    info.textContent="กำลังย่อรูป…";
    shrink(file, function(d){
      if(!d){ toast("อ่านรูปไม่ได้ ลองรูปอื่น"); paint(); return; }
      st.data=d; prev.src=d; prev.classList.remove("hidden");
      prev.onclick=function(){ zoom([d],0); };
      paint();
    });
  }
  cam.onchange=function(){ took(cam); }; gal.onchange=function(){ took(gal); };
  no.onclick=function(){ pan.classList.add("hidden"); pan.innerHTML=""; };

  /* ฐานข้อมูลตอบรายการรูปชุดใหม่ของช่องนี้มา (r.photos) — อัปเดตในเครื่องเฉพาะช่องนี้ แล้วแก้ snapshot ช่องเดียวกัน
     Why: ถ้าเรียก takeSnapshot() ทั้งก้อน แถวอื่นที่ยังรอส่งขึ้นคลาวด์จะถูกมองว่าส่งแล้ว (ข้อมูลหายเงียบ) */
  function applyPhotos(f, paths, r, newPath, newUrl){
    var arr=(r.photos||[]).slice();
    o[f[1]]=arr;
    if(newUrl){ ROTPATH[newUrl]=newPath; }
    var urls=[], cur=o[f[2]]||[];
    arr.forEach(function(p){ var u=(p===newPath ? newUrl : urlOfPath(cur, p, paths)); if(u) urls.push(u); });
    o[f[2]]=urls;
    var key=rowKey(kind, o);
    if(SNAP[key]){
      try{ var sn=JSON.parse(SNAP[key]); sn[f[0]]=arr; SNAP[key]=JSON.stringify(sn); }catch(e){}
    }
  }

  /* ช่องที่ตอนบันทึกบังคับต้องมีรูป — ใช้แค่เตือนก่อนลบรูปสุดท้าย (ไม่ห้าม เผื่อรูปผิดใบจริงๆ) */
  function mustHave(f){
    if(kind==="fuel") return true;
    if(!TWO_STEP[o.type]) return false;
    return f[0]==="photos_start" || !!o.end;
  }
  function askHide(p, i, total){
    if(busyGuard()) return;
    var f=fdef(), u=urlOfPath(o[f[2]], p, o[f[1]]||[]);
    var body=(u ? '<img '+(u.indexOf(PH)===0?'data-ph':'src')+'="'+esc(u)+'" alt="รูปที่จะลบ" style="width:120px; height:120px; object-fit:cover; border-radius:8px; display:block; margin:0 0 10px">' : '')+
      esc(f[3])+' · รูปที่ '+(i+1)+' จาก '+total+' รูป<br>'+
      'รูปจะหายจากงานนี้ แต่ <b>ไฟล์ไม่ถูกลบจริง</b> ย้อนดูได้ที่ "ดูรูปเดิมที่เคยถูกเปลี่ยน/ลบ" · แจ้งกลุ่ม Telegram';
    if(total===1){
      body+='<div style="margin-top:10px; padding:10px; border-radius:10px; background:var(--warn-soft); color:var(--warn); font-weight:600">'+
        '⚠️ นี่คือรูปสุดท้ายของช่องนี้ — ลบแล้วช่องนี้จะไม่มีรูปเลย'+
        (mustHave(f) ? '<br>ช่องนี้ปกติต้องมีรูปอย่างน้อย 1 รูป ควรเพิ่มรูปที่ถูกต้องทันทีหลังลบ' : '')+'</div>';
    }
    askChoice({
      title:"ลบรูปนี้ออกจากงานไหม?", body:body,
      yes:"🗑️ ลบรูปนี้ออกจากงาน", no:"ไม่ลบ",
      onYes:function(){ doHide(f, p, u); }, onNo:function(){}
    });
    /* askChoice มี 3 ปุ่ม — "ไม่ลบ" ซ้ำกับ "ยกเลิก" เอาออก เหลือ ลบ / ยกเลิก */
    var nb=document.querySelector("#askChoice [data-n]"); if(nb) nb.remove();
    phScan($("askChoice"));
  }
  function doHide(f, p, u){
    var paths=(o[f[1]]||[]);
    info.textContent="กำลังลบรูป…"; go.disabled=true; no.disabled=true;
    rest("rpc/hide_photo",{method:"POST", body:{
      p_tbl:tbl, p_id:o.id, p_field:f[0], p_path:p, p_note:nIn.value||null, p_old_url:u||null }})
    .then(function(r){
      go.disabled=false; no.disabled=false;
      if(!r || !r.ok){ toast((r&&r.msg)||"ลบรูปไม่สำเร็จ"); paint(); return; }
      applyPhotos(f, paths, r, null, null);
      toast(r.msg||"ลบรูปแล้ว");
      pan.classList.add("hidden"); pan.innerHTML="";
      render();
    }).catch(function(e){
      go.disabled=false; no.disabled=false;
      toast("ลบรูปไม่สำเร็จ "+((e&&e.message)||"")); paint();
    });
  }

  hisBtn.onclick=function(){
    his.innerHTML='<div class="hint">กำลังโหลด…</div>';
    rest("photo_swap?select=*&row_id=eq."+o.id+"&order=id.desc&limit=30").then(function(rows){
      rows=(rows||[]).filter(function(r){ return r.old_path; });
      if(!rows.length){ his.innerHTML='<div class="hint">ยังไม่เคยมีการเปลี่ยนหรือลบรูปในรายการนี้</div>'; return; }
      return Promise.all(rows.map(function(r){ return signOne(r.old_path); })).then(function(urls){
        his.innerHTML="";
        rows.forEach(function(r, i){
          var lbl=""; fields.forEach(function(f){ if(f[0]===r.field) lbl=f[3]; });
          var line=document.createElement("div"); line.className="row";
          line.style.cssText="gap:10px; align-items:center; margin-top:6px";
          if(urls[i]){
            var im=document.createElement("img"); im.src=urls[i]; im.alt="รูปเดิม";
            im.style.cssText="width:64px; height:64px; object-fit:cover; border-radius:6px; cursor:zoom-in";
            im.onclick=function(){ zoom([urls[i]],0); };
            line.appendChild(im);
          }
          var tx=document.createElement("div"); tx.className="hint";
          tx.textContent=lbl+(r.kind==="hide" ? " · 🗑️ ลบออกจากงานโดย " : " · เปลี่ยนโดย ")+(r.by_emp ? (emp(r.by_emp).name||"ไม่ทราบชื่อ") : "–")+" · "+logWhen(r.at)+
                         (r.note ? " · "+r.note : "")+(urls[i] ? "" : " · (เปิดรูปไม่ได้)");
          line.appendChild(tx);
          his.appendChild(line);
        });
      });
    }).catch(function(e){ his.innerHTML='<div class="hint">โหลดไม่ได้ — '+esc((e&&e.message)||"")+'</div>'; });
  };

  go.onclick=function(){
    if(busyGuard()) return;
    if(!st.data){ toast("ถ่ายหรือเลือกรูปใหม่ก่อน"); return; }
    var f=fdef(), paths=(o[f[1]]||[]);
    if(!st.old && paths.length>=3){ toast("ช่องนี้มีครบ 3 รูปแล้ว แตะเลือกรูปที่จะเปลี่ยน"); return; }
    go.disabled=true; no.disabled=true; go.textContent="กำลังอัปรูป…";
    function back(){ go.disabled=false; no.disabled=false; paint(); }
    var oldUrl = st.old ? urlOfPath(o[f[2]], st.old, paths) : null;
    var newPath=null;
    uploadShotTo(st.data, o.emp).then(function(p){
      newPath=p; go.textContent="กำลังบันทึก…";
      return signOne(p);
    }).then(function(newUrl){
      return rest("rpc/swap_photo",{method:"POST", body:{
        p_tbl:tbl, p_id:o.id, p_field:f[0], p_old:st.old, p_new:newPath,
        p_note:nIn.value||null, p_new_url:newUrl, p_old_url:oldUrl }})
        .then(function(r){ return {r:r, url:newUrl}; });
    }).then(function(x){
      var r=x.r;
      if(!r || !r.ok){ toast((r&&r.msg)||"เปลี่ยนรูปไม่สำเร็จ"); back(); return; }
      applyPhotos(f, paths, r, newPath, x.url);
      /* v41: รูปย่อหน้ารายการงานใช้ช่องที่เพิ่งเปลี่ยนเป็นรูปแรก */
      if(kind==="job") o._swapField=f[0];
      toast(r.msg||"เปลี่ยนรูปแล้ว");
      pan.classList.add("hidden"); pan.innerHTML="";
      render();
    }).catch(function(e){ toast("เปลี่ยนรูปไม่สำเร็จ "+((e&&e.message)||"")); back(); });
  };
}

/* ---------- ประวัติการแก้ไข (ตาราง edit_log) ---------- */
var LOGACT={add:"➕ บันทึกใหม่", edit:"✏️ แก้ไข", del:"🗑️ ลบ", restore:"♻️ กู้คืน", hold:"🌙 รอลงตอนเช้า", unhold:"↩ ย้อนกลับ ไม่รอลงแล้ว", reopen:"↩ ย้อนกลับ ยังไม่ได้ลง", night_yes:"🌙 ยืนยัน นับค้างคืน", night_no:"🌙 ไม่นับค้างคืน"};
var LOGF={ job_date:"วันที่งาน", emp_id:"คนขับ", truck_id:"รถ", job_type:"ประเภทงาน",
  label:"ชื่องาน", material:"สินค้า", dest:"ปลายทาง", bill_no:"เลขบิล", km:"ระยะทาง (กม.)",
  nights:"ค้างคืน", night_rate:"ค่าค้างคืน/คืน", price:"ค่าเที่ยว", priced:"ใส่ราคาแล้ว",
  pay_mode:"วิธีคิดเงิน", days:"จำนวนวัน", qty:"จำนวนคิว", note:"หมายเหตุ", status:"สถานะงาน",
  photos_start:"รูปตอนเริ่ม", photos_end:"รูปตอนปิดงาน", start_at:"เวลาเริ่ม", end_at:"เวลาปิดงาน",
  incomplete:"ถ่ายบิลไม่ได้", priced_at:"เวลาที่ใส่ราคา", priced_by:"คนใส่ราคา",
  fuel_date:"วันที่เติม", amount:"จำนวนเงิน", price_per_l:"ราคาต่อลิตร", odo:"เลขไมล์",
  photos_receipt:"รูปใบเสร็จ", photos_odo:"รูปเลขไมล์", src:"มาจาก", src_ref:"อ้างอิง",
  wait_pay:"ค่ารอคิว", wait_at:"เวลาถึงโรงโม่", wait_flag:"ธงค่ารอ",
  hold_at:"เวลาที่กดรอลงตอนเช้า", hold_by:"คนกดรอลง", hold_lat:"พิกัดตอนกดรอลง (lat)", hold_lng:"พิกัดตอนกดรอลง (lng)", hold_sleep:"คนขับตอบว่า", hold_ok:"เจ้าของยืนยันค้างคืน", hold_ok_at:"เวลาที่ยืนยัน", hold_ok_by:"คนยืนยัน", closed_at:"เวลาที่บันทึกปิดงาน", end_lat:"พิกัดที่ลง (lat)", end_lng:"พิกัดที่ลง (lng)" };
function logVal(k,v){
  if(v===null || v===undefined || v==="") return "–";
  if(k==="emp_id" || k==="priced_by" || k==="hold_by" || k==="hold_ok_by") return emp(v).name || "ไม่ทราบชื่อ";
  if(k==="truck_id") return truck(v).plate || "–";
  if(k==="hold_sleep") return v==="site" ? "นอนรอที่หน้างาน" : "เลิกงานกลับบ้าน";
  if(k==="hold_ok") return v==="yes" ? "นับค้างคืน" : "ไม่นับ";
  if(Array.isArray(v)) return v.length ? (v.length+" รูป") : "ไม่มีรูป";
  if(v===true) return "ใช่";
  if(v===false) return "ไม่";
  if(k==="job_date" || k==="fuel_date") return fmtDate(String(v));
  if(k==="start_at" || k==="end_at" || k==="priced_at" || k==="hold_at" || k==="hold_ok_at" || k==="closed_at") return logWhen(v);
  return String(v);
}
/* เวลาในฐานข้อมูลเป็น UTC ต้องแปลงเป็นเวลาบ้านเราก่อนโชว์
   ปล่อยให้ Date แปลงให้เอง เพราะมือถือคนใช้ตั้งเป็นเวลาไทยอยู่แล้ว */
function logWhen(iso){
  if(!iso) return "–";
  var d=new Date(iso);
  if(isNaN(d.getTime())) return String(iso);
  return fmtDate(d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())) +
         " " + pad(d.getHours())+":"+pad(d.getMinutes()) + " น.";
}
function logCard(r){
  var who = r.by_emp ? (emp(r.by_emp).name || "ไม่ทราบชื่อ") : "ระบบ";
  var h='<div class="card pad" style="margin-bottom:8px">' +
        '<div style="font-weight:600">'+(LOGACT[r.action]||r.action)+' · '+esc(who)+'</div>' +
        '<div class="hint num">'+logWhen(r.at)+'</div>';
  var c=r.changed||{}, keys=Object.keys(c);
  keys.forEach(function(k){
    h+='<div class="hint" style="margin-top:5px">'+esc(LOGF[k]||k)+': ' +
       esc(logVal(k,c[k].from))+' → <b>'+esc(logVal(k,c[k].to))+'</b></div>';
  });
  return h+'</div>';
}
function showLog(host, tbl, rowId){
  host.innerHTML='<div class="hint">กำลังโหลดประวัติ…</div>';
  rest("edit_log?select=*&tbl=eq."+tbl+"&row_id=eq."+rowId+"&order=id.desc&limit=50")
    .then(function(rows){
      if(!rows || !rows.length){ host.innerHTML='<div class="hint">ยังไม่มีประวัติของรายการนี้</div>'; return; }
      var h='<div style="font-weight:700; margin-bottom:8px">ประวัติการแก้ไข '+rows.length+' ครั้ง</div>';
      rows.forEach(function(r){ h+=logCard(r); });
      host.innerHTML=h;
    })
    .catch(function(e){
      host.innerHTML='<div class="hint">อ่านประวัติไม่ได้ — '+esc((e&&e.message)||"")+'</div>';
    });
}
/* ---------- งานที่ถูกลบ + กู้คืน (เจ้าของเท่านั้น) ---------- */
function trashScan(){
  var out=$("trashOut");
  out.innerHTML='<div class="hint">กำลังหา…</div>';
  rest("edit_log?select=*&action=eq.del&order=id.desc&limit=50")
    .then(function(rows){
      rows=(rows||[]);
      if(!rows.length){ out.innerHTML='<div class="hint">ไม่มีงานที่ถูกลบ</div>'; return; }
      out.innerHTML="";
      rows.forEach(function(r){
        var sn=r.snapshot||{}, isJob=(r.tbl==="jobs");
        var card=document.createElement("div"); card.className="card pad"; card.style.marginTop="8px";
        var title = isJob
          ? ((sn.label||TYPE_LABEL[sn.job_type]||"งาน") + " · " + (sn.truck_id?truck(sn.truck_id).plate:"ไม่ใช้รถ"))
          : ("เติมน้ำมัน " + (sn.truck_id?truck(sn.truck_id).plate:"–"));
        var money = isJob
          ? (sn.priced ? ("ค่าเที่ยว "+baht(num(sn.price,0))+" บาท") : "ยังไม่ได้ใส่ราคา")
          : (baht(num(sn.amount,0))+" บาท");
        card.innerHTML='<div style="font-weight:700">'+esc(title)+'</div>' +
          '<div class="hint" style="margin-top:3px">' +
            esc(emp(sn.emp_id).name||"–")+' · '+fmtDate(String(sn.job_date||sn.fuel_date||""))+' · '+esc(money) +
          '</div>' +
          '<div class="hint num" style="margin-top:3px">ลบโดย '+esc(r.by_emp?(emp(r.by_emp).name||"ไม่ทราบชื่อ"):"ระบบ")+
            ' เมื่อ '+logWhen(r.at)+'</div>';
        var b=document.createElement("button");
        b.className="btn sm primary"; b.style.marginTop="9px"; b.textContent="♻️ กู้คืน";
        card.appendChild(b);
        armBtn(b, "กู้คืนเลยไหม? กดอีกครั้ง", function(){
          b.disabled=true; b.textContent="กำลังกู้คืน…";
          rest("rpc/restore_deleted", {method:"POST", body:{p_log:r.id}})
            .then(function(){
              toast("กู้คืนแล้ว — กำลังดึงข้อมูลใหม่");
              return bootstrap();
            })
            .then(function(){ render(); trashScan(); })
            .catch(function(e){
              b.disabled=false; b.textContent="♻️ กู้คืน";
              toast("กู้คืนไม่สำเร็จ — "+((e&&e.message)||""));
            });
        });
        out.appendChild(card);
      });
    })
    .catch(function(e){
      out.innerHTML='<div class="hint">อ่านไม่ได้ — '+esc((e&&e.message)||"")+'</div>';
    });
}
/* ช่องเลือกสินค้าที่ "เพิ่มของใหม่" ได้ในตัว — ใช้ทั้งสินค้าของงานและสินค้าของจุดแวะ
   Why: หน้าคนขับมีชิป "＋ เพิ่มสินค้า" มาแต่แรก แต่ฝั่งเจ้าของเลือกได้จากรายการเดิมอย่างเดียว
        พอเจอของที่ยังไม่มีในระบบ (เช่น "เหล็ก") เจ้าของแก้ให้ถูกไม่ได้เลย ต้องรอคนขับเพิ่มให้
   เลือก "＋ เพิ่มสินค้าใหม่…" แล้วเด้งกล่องพิมพ์ชื่อ · กดยกเลิกก็คืนค่าเดิม ไม่ค้างเป็นช่องว่าง */
function matOptions(cur){
  var mats=(DB.mats||MATS||[]).slice();
  if(cur && mats.indexOf(cur)<0) mats.unshift(cur);
  return '<option value="">–</option>' +
    mats.map(function(m){ return '<option value="'+esc(m)+'">'+esc(m)+'</option>'; }).join("") +
    '<option value="__add">＋ เพิ่มสินค้าใหม่…</option>';
}
function matSelect(el, cur, after){
  el.innerHTML=matOptions(cur);
  el.value=cur||"";
  el.dataset.prev=el.value;
  el.onchange=function(){
    if(el.value!=="__add"){ el.dataset.prev=el.value; if(after) after(el.value); return; }
    el.value=el.dataset.prev||"";        /* คืนค่าเดิมก่อน เผื่อกดยกเลิกในกล่องถาม */
    askText("เพิ่มสินค้า", "เช่น เหล็ก · ปูน · เสาไฟฟ้า", function(n){
      DB.mats=(DB.mats&&DB.mats.length)?DB.mats:MATS.slice();
      if(DB.mats.indexOf(n)<0) DB.mats.push(n);
      save();
      el.innerHTML=matOptions(n); el.value=n; el.dataset.prev=n;
      if(after) after(n);
      toast("เพิ่ม \""+n+"\" แล้ว ครั้งหน้าเลือกได้เลย");
    });
  };
}
function buildJobEdit(j, pan){
  pan.innerHTML=
    '<div class="row" style="align-items:flex-end; gap:10px; flex-wrap:wrap">' +
      '<span data-k="namebox"></span>' +
      (j.type!=="ทั่วไป" ? '<label class="f" style="width:140px">ประเภทงาน' +
        '<select data-k="jtype"><option value="ส่งสินค้า">ส่งสินค้า</option>' +
        '<option value="รับสินค้า">รับสินค้า</option><option value="อื่นๆ">อื่นๆ</option></select></label>' : '') +
      '<label class="f" style="width:172px">ทะเบียนรถ' +
        '<select data-k="truck"></select></label>' +
      '<label class="f" data-k="mlab" style="width:150px">สินค้า' +
        '<select data-k="mat"></select></label>' +
      '<label class="f" data-k="dlab" style="width:140px">ปลายทาง' +
        '<select data-k="dest"><option value="">–</option>' +
        '<option value="โรงงาน">โรงงาน</option><option value="ส่งลูกค้า">ส่งลูกค้า</option></select></label>' +
      '<label class="f" style="width:150px">วิธีคิด' +
        '<select data-k="mode"><option value="เที่ยว">เหมาต่อเที่ยว</option>' +
        '<option value="วัน">คิดเป็นวัน</option><option value="คิว">คิดเป็นคิว</option></select></label>' +
      '<label class="f" style="width:132px"><span data-k="plab">ค่าเที่ยว (บาท)</span>' +
        '<input type="number" data-k="price" step="50" min="0" value="'+(j.price||0)+'"></label>' +
      '<label class="f" data-k="qlab" style="width:124px"><span data-k="qtxt">จำนวน</span>' +
        '<input type="number" data-k="qty" min="0" step="0.001" value="'+
          (j.payMode==="วัน" ? (j.days||1) : (j.qty!=null ? j.qty : "")) +'"></label>' +
      '<label class="f" style="width:104px">ค้างคืน (คืน)' +
        '<input type="number" data-k="nights" min="0" max="30" step="1" value="'+(j.nights||0)+'"></label>' +
      '<label class="f" style="width:118px">คืนละ (บาท)' +
        '<input type="number" data-k="rate" min="0" step="50" value="'+nightRate(j)+'"></label>' +
      /* งานคิดเป็นรอบ (เช่น ส่งดิน 20/รอบ) — กรอกจำนวนรอบแล้วคูณให้ (ทำใหม่แทน d50042f7 ที่หาย) */
      '<label class="f hidden" data-k="rlab" style="width:124px"><span data-k="rtxt">จำนวนรอบ</span>' +
        '<input type="number" data-k="rounds" min="0" max="500" step="1"></label>' +
      ((j.waitAt || waitPayOf(j)) ? '<label class="f" style="width:124px">ค่ารอ (บาท)' +
        '<input type="number" data-k="wpay" min="0" max="1000" step="50" value="'+waitPayOf(j)+'"></label>' : '') +
    '</div>' +
    (j.waitAt ? '<div class="rvbox" style="margin-top:10px">'+waitInfoHtml(j)+'</div>' : '') +
    '<label class="f" style="margin-top:10px">หมายเหตุ (โชว์ใต้ชื่องาน — ใช้แยกงานชื่อซ้ำ)' +
      '<input type="text" data-k="jnote" maxlength="200" placeholder="เช่น ย้ายจากบ้านผือไปหนองแสง · รถติดหล่มต้องลาก" value="'+esc(j.note||"")+'"></label>' +
    '<label class="row" style="gap:9px; margin-top:10px; font-size:15px; color:var(--ink2); align-items:center">' +
      '<input type="checkbox" data-k="sync" style="width:20px; height:20px; flex:none">' +
      'อัปเดตราคามาตรฐานในสมุดราคางานด้วย (ชื่องานใหม่ระบบเพิ่มลงสมุดให้เองอยู่แล้ว)</label>' +
    '<div data-k="stops" style="margin-top:12px"></div>' +
    '<div class="hint" data-k="twarn" style="margin-top:9px"></div>' +
    '<div class="hint" data-k="tot" style="margin-top:9px"></div>' +
    '<div class="row" style="margin-top:11px; gap:9px">' +
      '<button class="btn primary" data-k="save">บันทึกการแก้ไข</button>' +
      '<button class="btn ghost" data-k="cancel">ยกเลิก</button>' +
    '</div>';
  var g=function(k){ return pan.querySelector('[data-k="'+k+'"]'); };
  /* สินค้า/ปลายทาง — เดิมคนขับเลือกผิดแล้วเจ้าของแก้ในแอปไม่ได้เลย ต้องไปแก้ที่ฐานข้อมูล
     โชว์เฉพาะประเภทที่มีสินค้าจริง · ปลายทางมีเฉพาะงานรับสินค้าเหมือนหน้าคนขับ
     ค่าเดิมของงานถูกใส่เป็นตัวเลือกด้วยเสมอ เผื่อสินค้านั้นถูกเอาออกจากรายการไปแล้ว */
  /* ทะเบียนรถ (19 ก.ย. 2569 — เจ้าของสั่ง หลังนายบอยลาออกแล้วคนขับเริ่มสลับรถกัน)
     เดิมแก้ทะเบียนย้อนหลังไม่ได้เลย ต้องให้คนทำระบบรัน SQL ให้ทุกครั้ง
     คันที่เลิกใช้แล้วยังต้องโชว์ถ้างานใบนั้นผูกอยู่ ไม่งั้นช่องจะว่างแล้วบันทึกทับเป็น "ไม่มีรถ" เงียบๆ
     (รูปแบบเดียวกับ drvOptions ในหน้าตั้งค่า) */
  function truckOptions(cur){
    var list=(DB.truck||[]).filter(function(t){ return t.active!==false; })
              .sort(function(a,b){ return (a.plate||"").localeCompare(b.plate||"","th"); });
    var h='<option value="">— ไม่ระบุรถ —</option>', seen=false;
    list.forEach(function(t){
      if(t.id===cur) seen=true;
      h+='<option value="'+t.id+'">'+esc(t.plate||"(ไม่มีทะเบียน)")+(t.company?" · รถบริษัท":"")+'</option>';
    });
    if(cur && !seen){
      var o=find(DB.truck,cur);
      h+='<option value="'+cur+'">'+esc((o&&o.plate)||"(ไม่พบทะเบียน)")+' — เลิกใช้แล้ว</option>';
    }
    return h;
  }
  g("truck").innerHTML=truckOptions(j.truck||"");
  g("truck").value=j.truck||"";
  /* ประเภทงาน (3 ต.ค. 2569 — เจ้าของขอ: เดิมต้องให้คนทำระบบแก้ด้วย SQL)
     สลับได้ระหว่าง ส่งสินค้า / รับสินค้า / อื่นๆ · งานทั่วไปไม่ให้สลับ (ค่าแรงรายวันคนละกติกา)
     ⚠️ trigger jobs_auto_recv เปลี่ยน "ส่งสินค้า" ที่ไปจบที่โรงงานกลับเป็น "รับสินค้า" ทุกครั้งที่บันทึก → เตือนให้รู้ก่อน */
  function curType(){ var t=g("jtype"); return t ? t.value : j.type; }
  if(g("jtype")) g("jtype").value=j.type;
  matSelect(g("mat"), j.mat);
  g("dest").value=j.dest||"";
  var hasMat=false;
  function paintType(){
    var t=curType();
    hasMat = (t==="ส่งสินค้า" || t==="รับสินค้า");
    g("mlab").style.display = hasMat ? "" : "none";
    g("dlab").style.display = (t==="รับสินค้า") ? "" : "none";
    if(t==="รับสินค้า" && !g("dest").value) g("dest").value="โรงงาน";
  }
  function autoRecvWarn(){
    if(curType()!=="ส่งสินค้า" || stopsOf(j).length || !j.start || !j.end || j.start.lat==null || j.end.lat==null) return "";
    var f=rcFactory(); if(!f) return "";
    var r=(f.r||1000)/1000;
    if(haversine(j.end,f)<=r && haversine(j.start,f)>r)
      return '<br><b style="color:var(--accent)">⚠️ งานนี้ไปจบที่โรงงานรุ่งชัย ระบบจะเปลี่ยนกลับเป็น "รับสินค้า" ให้เองตอนบันทึก</b>';
    return "";
  }
  paintType();
  if(g("jtype")) g("jtype").onchange=function(){ paintType(); if(typeof nf!=="undefined" && nf && nf.setType) nf.setType(curType()); calc(); };
  /* ช่องชื่องานตัวเดียวกับหน้ารอใส่ราคา — เลือกงานเดิมแล้วราคา/วิธีคิดเด้งตาม */
  var nf=jobNameField(j.type, j.label, "ชื่องาน (เลือกงานเดิมแล้วราคาเด้งมาให้)");
  nf.box.style.flex="2"; nf.box.style.minWidth="210px";
  g("namebox").parentNode.replaceChild(nf.box, g("namebox"));
  nf.onPick(function(r){
    if(r){ g("price").value=r.price; g("mode").value=r.unit||"เที่ยว"; }
    calc();
  });
  /* ---------- จุดแวะรับสินค้า (เจ้าของขอ 5 ก.ย. 2569) ----------
     Why: เปิดฟอร์มแก้ไขมาไม่เห็นจุดแวะเลย แล้วบรรทัด "รวมจ่ายงานนี้" ยังไม่บวกค่าจุดแวะด้วย
          ตัวเลขในฟอร์มเลยไม่ตรงกับยอดบนการ์ด (500 กับ 700) ดูแล้วนึกว่าจุดแวะหาย
     คนขับลบจุดแวะได้แค่ตอนยังไม่จบงาน ของเจ้าของแก้ได้ตลอด (policy ฝั่ง DB เปิดให้ staff อยู่แล้ว) */
  function paintStopsEdit(){
    var host=g("stops"), list=stopsOf(j);
    if(!list.length){
      host.innerHTML = TWO_STEP[j.type] ? '<div data-k="saddwrap"></div>' : "";
      if(TWO_STEP[j.type]) addStopUI();
      return;
    }
    var h='<div class="hint" style="font-weight:600; color:var(--ink2); margin-bottom:6px">' +
          '🛑 จุดแวะรับสินค้า '+list.length+' จุด</div>';
    list.forEach(function(t,i){
      h+='<div class="card pad" style="box-shadow:none; background:var(--surface2); margin-bottom:8px">' +
         '<div class="row" style="justify-content:space-between; align-items:flex-start; gap:8px">' +
           '<b>จุดแวะที่ '+(i+1)+'</b>' +
           '<span class="hint">'+(t.lat!=null?'📍 '+t.lat.toFixed(5)+', '+t.lng.toFixed(5):'ไม่มีพิกัด')+
             ' · บิล '+((t.shots&&t.shots.length)||0)+' รูป</span>' +
         '</div>' +
         '<div class="row" style="align-items:flex-end; gap:10px; flex-wrap:wrap; margin-top:8px">' +
           '<label class="f" style="width:142px">สินค้า<select data-k="smat'+i+'"></select></label>' +
           '<label class="f" style="width:124px">'+(stopFlat(j)?'ค่าแวะ (เหมา·ใช้สูงสุด)':'ค่าจุดแวะ (บาท)') +
             '<input type="number" min="0" step="10" data-k="spay'+i+'" value="'+stopPay(t)+'"></label>' +
           '<label class="f" style="flex:1; min-width:190px">หมายเหตุ' +
             '<input type="text" data-k="snote'+i+'" value="'+esc(t.note||"")+'"></label>' +
         '</div>' +
         '<div class="row" style="margin-top:8px; gap:8px" data-k="sbar'+i+'"></div>' +
         '</div>';
    });
    host.innerHTML=h+'<div data-k="saddwrap"></div>';
    addStopUI();
    list.forEach(function(t,i){
      matSelect(pan.querySelector('[data-k="smat'+i+'"]'), t.mat);
      pan.querySelector('[data-k="spay'+i+'"]').oninput=calc;
      var bar=pan.querySelector('[data-k="sbar'+i+'"]');
      if(t.lat!=null){
        var a=document.createElement("a");
        a.className="btn sm ghost"; a.textContent="📍 ดูจุดบนแผนที่";
        a.target="_blank"; a.rel="noopener"; a.href=mapsPoint({lat:t.lat, lng:t.lng});
        bar.appendChild(a);
      }
      if(t.shots && t.shots.length){
        var vb=document.createElement("button");
        vb.className="btn sm ghost"; vb.textContent="🧾 ดูรูปบิล "+t.shots.length+" รูป";
        vb.onclick=function(){ zoom(t.shots,0); };
        bar.appendChild(vb);
      }
      (function(){ /* 📷 เพิ่มรูปบิลจุดแวะ (เจ้าของขอ 9 ธ.ค. 69 · แอปเดิมดูได้อย่างเดียว) → lgStopPhotoAdd ส่ง stop-edit ทันที */
        var fi=document.createElement("input"); fi.type="file"; fi.accept="image/*"; fi.multiple=true; fi.className="hidden";
        var ab=document.createElement("button"); ab.type="button"; ab.className="btn sm ghost"; ab.textContent="📷 เพิ่มรูปบิล";
        ab.onclick=function(){ fi.click(); };
        fi.onchange=function(){
          var fl=[].slice.call(fi.files||[]); fi.value=""; if(!fl.length) return;
          lgStopPhotoAdd(t, fl).then(function(r){ toast(r.msg, r.ok?3500:7000); if(r.ok) paintStopsEdit(); }).catch(function(e){ toast("เพิ่มรูปไม่สำเร็จ — "+((e&&e.message)||e)+" (รีเฟรชหน้าแล้วลองใหม่)", 8000); });
        };
        bar.appendChild(ab); bar.appendChild(fi);
      })();
      var xb=document.createElement("button");
      xb.className="btn sm ghost"; xb.style.color="var(--accent)"; xb.textContent="🗑️ ลบจุดนี้";
      armBtn(xb, "ลบจริงไหม? กดอีกครั้ง", function(){
        lgDelMark('stop',t.id); DB.stop=DB.stop.filter(function(x){ return x.id!==t.id; });
        var rk=routeKm(j); if(rk!=null) j.km=rk;
        save(); paintStopsEdit(); calc();
        toast("ลบจุดแวะแล้ว — ระยะทางกับยอดจ่ายคิดใหม่ให้แล้ว");
      });
      bar.appendChild(xb);
    });
  }
  /* ＋ เพิ่มจุดแวะ (เจ้าของขอ 17 ก.ย. 2569) — ย้ายจากงานรับสินค้าที่คนขับเปิดผิด หรือเลือกจากสถานที่
     ย้ายจากงาน = เอาพิกัดต้นทาง + รูปทั้งหมด + สินค้า ของใบนั้นมาเป็นจุดแวะ แล้วลบใบนั้นทิ้ง (กู้คืนได้)
     จุดแวะใหม่ต่อท้ายสายเสมอ = จุดจบงาน · ค่าจุดแวะฐานข้อมูลใส่ให้ (stops_guard) · ระยะถนนคำนวณใหม่เอง */
  function addStopUI(){
    var wrap=g("saddwrap"); if(!wrap || !isStaff(me)) return;
    wrap.innerHTML='<button class="btn sm" data-k="saddbtn">＋ เพิ่มจุดแวะ</button><div data-k="saddpan" class="hidden"></div>';
    g("saddbtn").onclick=function(){
      var pn=g("saddpan");
      if(!pn.classList.contains("hidden")){ pn.classList.add("hidden"); pn.innerHTML=""; return; }
      pn.classList.remove("hidden"); buildAddStop(pn);
    };
  }
  function moveCands(){
    return DB.job.filter(function(o){
      return o.id!==j.id && o.emp===j.emp && o.type==="รับสินค้า" && o.start && o.start.lat!=null &&
             Math.abs(new Date(o.date)-new Date(j.date)) <= 864e5;
    }).sort(function(a,b){ return (b.start.at||0)-(a.start.at||0); });
  }
  function buildAddStop(pn){
    var cands=moveCands(), places=(DB.places||[]);
    pn.style.cssText="margin-top:8px; padding:10px; border:1px dashed var(--line); border-radius:12px";
    var o='';
    if(cands.length){
      o+='<optgroup label="ย้ายจากงานรับสินค้าของคนขับคนนี้ (ใบนั้นจะถูกลบ)">';
      cands.forEach(function(c,i){
        o+='<option value="j'+i+'">📦 '+esc(jobTitle(c))+' · '+fmtDate(c.date)+' '+clock(c.start.at)+' น.'+
           (c.status==="active"?' · กำลังทำงาน':'')+(placeOf(c.start)?' · '+esc(placeOf(c.start).name):'')+'</option>';
      });
      o+='</optgroup>';
    }
    if(places.length){
      o+='<optgroup label="เลือกจากสถานที่ (ไม่มีรูป)">';
      places.forEach(function(x,i){ o+='<option value="p'+i+'">📍 '+esc(x.name)+'</option>'; });
      o+='</optgroup>';
    }
    if(!o){ pn.innerHTML='<p class="hint" style="margin:0">ไม่มีงานรับสินค้าให้ย้าย และยังไม่มีสถานที่ในสมุด</p>'; return; }
    pn.innerHTML=
      '<div class="row" style="align-items:flex-end; gap:10px; flex-wrap:wrap">' +
        '<label class="f" style="flex:2; min-width:230px">จุดแวะ<select data-k="asrc">'+o+'</select></label>' +
        '<label class="f" style="width:150px">สินค้า<select data-k="amat"></select></label>' +
      '</div>' +
      '<div class="hint" data-k="ainfo" style="margin-top:8px"></div>' +
      '<div class="row" style="gap:8px; margin-top:8px"><button class="btn sm primary" data-k="ago">เพิ่มจุดแวะ</button></div>';
    function pick(){
      var v=g("asrc").value, k=+v.slice(1);
      return v.charAt(0)==="j" ? {job:cands[k]} : {place:places[k]};
    }
    function info(){
      var s=pick(), pt = s.job ? s.job.start : s.place;
      if(s.job) matSelect(g("amat"), s.job.mat||"");
      else if(!g("amat").value) matSelect(g("amat"), "");
      var c={id:j.id, start:j.start, end:j.end};
      var pts=routePts(j).concat([{lat:pt.lat, lng:pt.lng}]);
      var km=0; for(var i=1;i<pts.length;i++) km+=haversine(pts[i-1],pts[i])||0;
      g("ainfo").innerHTML = (s.job
        ? 'ย้ายพิกัด + รูป '+allShots(s.job).length+' รูป มาเป็นจุดแวะที่ '+(stopsOf(j).length+1)+' แล้ว<b>ลบใบรับสินค้านั้น</b> (กู้คืนได้)' +
          (s.job.status==="active" ? '<br><b style="color:var(--accent)">⚠️ ใบนี้คนขับยังเปิดอยู่ — กดแล้วให้คนขับปิดแอปเปิดใหม่ทันที ไม่งั้นใบนั้นจะกลับมา</b>' : '')
        : 'จุดแวะที่ '+(stopsOf(j).length+1)+' ที่ '+esc(s.place.name)+' (ไม่มีรูปบิล)') +
        '<br>ค่าแวะ'+STOP_WORD+baht(stopRate())+' บาท (ไม่จำกัดจุด) · สายนี้จะจบที่จุดแวะนี้ · ระยะเส้นตรงใหม่ ≈ '+km.toFixed(1)+' กม. (ระยะถนนคำนวณให้หลังบันทึก)';
    }
    matSelect(g("amat"), "");
    g("asrc").onchange=info; info();
    armBtn(g("ago"), "กดอีกครั้ง = เพิ่มจุดแวะ", function(){
      var s=pick(), t;
      if(s.job){ toast("ย้ายงานรับสินค้ามาเป็นจุดแวะ ยังทำในระบบใหม่ไม่ได้ (กำลังเพิ่ม) — ตอนนี้เลือกเพิ่มจุดแวะจากสถานที่แทน", 7000); return; }
      if(s.job){
        var src=s.job;
        t={ id:uid("s"), job:j.id, seq:stopsOf(j).length+1, lat:src.start.lat, lng:src.start.lng,
            mat:g("amat").value||src.mat||"", note:"ย้ายมาจากงานรับสินค้า "+fmtDate(src.date)+" "+clock(src.start.at)+" น.",
            pay:0, shots:(src.shots||[]).concat(src.shotsEnd||[]), _p:(src._ps||[]).concat(src._pe||[]),
            at:src.start.at||Date.now() };
        lgDelMark('job',src.id); for(var i=0;i<DB.job.length;i++) if(DB.job[i].id===src.id){ DB.job.splice(i,1); break; }
      }else{
        t={ id:uid("s"), job:j.id, seq:stopsOf(j).length+1, lat:s.place.lat, lng:s.place.lng,
            mat:g("amat").value||"", note:"เพิ่มโดยเจ้าของ · "+s.place.name, pay:0, shots:[], _p:[], at:Date.now() };
      }
      DB.stop.push(t);
      var rk=routeKm(j); if(rk!=null) j.km=rk;
      save(); paintStopsEdit(); calc();
      toast("เพิ่มจุดแวะที่ "+t.seq+" แล้ว (ค่าแวะ"+STOP_WORD+baht(stopRate())+" บาท)"+
            (s.job && s.job.status==="active" ? "\nบอกคนขับให้ปิดแอปแล้วเปิดใหม่ตอนนี้" : ""), s.job ? 6000 : 0);
    });
  }
  function stopsPayNow(){
    var v=[];
    stopsOf(j).forEach(function(t,i){
      var el=pan.querySelector('[data-k="spay'+i+'"]');
      v.push(el ? (Math.max(0, parseFloat(el.value)||0)) : stopPay(t));
    });
    return stopsSum(j, v);
  }
  g("mode").value = j.payMode||"เที่ยว";
  function unitWord(){ return g("mode").value==="วัน" ? "วัน" : (g("mode").value==="คิว" ? "คิว" : "เที่ยว"); }
  /* 🔴 ย้ายงานไปรถบริษัท = งานนั้นไม่มีค่าเที่ยว (กติกาเดียวกับ finishJobNow/jobs_guard_money)
     เจ้าของเป็น app_is_owner() ฝั่ง DB จึงไม่มีใครล้างราคาให้ ต้องเตือนและล้างให้เห็นกับตา
     **ห้ามล้างเงียบๆ ตอนกดบันทึก** — ล้างตอนเลือกเลย เจ้าของจะได้เห็นเลข 0 ก่อนตัดสินใจ */
  function truckPicked(){ return find(DB.truck, g("truck").value) || null; }
  function companyPicked(){ var t=truckPicked(); return !!(t && t.company) && j.type!=="ทั่วไป"; }
  function calc(){
    var per = g("mode").value!=="เที่ยว";
    g("qlab").style.display = per ? "" : "none";
    g("qtxt").textContent = g("mode").value==="วัน" ? "จำนวนวัน" : "จำนวนคิว";
    g("plab").textContent = per ? ("บาทต่อ"+unitWord()) : "ค่าเที่ยว (บาท)";
    var pv=parseFloat(g("price").value)||0;
    var n=parseInt(g("nights").value,10)||0;
    var rr=parseFloat(g("rate").value)||0;
    var q = per ? (parseFloat(g("qty").value)||0) : 1;
    var base = per ? pv*q : pv;
    g("rate").parentNode.style.display = n>0 ? "" : "none";
    var was=payOf(j), sp=stopsPayNow(), ns=stopsOf(j).length;
    var wv=g("wpay") ? Math.max(0, parseFloat(g("wpay").value)||0) : 0;
    var rr0=(g("mode").value==="เที่ยว") ? rvRound(nf.get()) : null;
    g("rlab").classList.toggle("hidden", !rr0);
    if(rr0){
      g("rtxt").textContent="จำนวนรอบ (รอบละ "+baht(rr0.price)+")";
      if(g("rounds").value==="" && pv>0) g("rounds").value=Math.round(pv/rr0.price);
    }
    g("tot").innerHTML='<b style="color:var(--ink); font-size:15px">รวมจ่ายงานนี้ '+baht(base+n*rr+sp+wv)+' บาท</b>' +
      (rr0 && (parseInt(g("rounds").value,10)||0)>0 ? ' ('+g("rounds").value+' รอบ × '+baht(rr0.price)+')' : '') +
      (wv ? ' + ค่ารอ '+baht(wv) : '') +
      (per ? ' ('+baht(pv)+' × '+q+' '+unitWord()+' = '+baht(base)+')' : '') +
      (n>0 ? ' + ค้างคืน '+n+' × '+baht(rr) : '') +
      (ns ? ' + จุดแวะ '+ns+' จุด '+baht(sp)+' บาท' : '') +
      '<br>ยอดเดิม '+baht(was)+' บาท';
    var tk=truckPicked(), moved=(g("truck").value||"")!==(j.truck||"");
    g("twarn").innerHTML =
      companyPicked()
        ? '<b style="color:var(--accent)">🔴 '+esc(tk.plate)+' เป็นรถบริษัท — งานนี้จะไม่มีค่าเที่ยว</b>'+
          '<br>คนขับรถบริษัทกินเงินเดือน ไม่ได้กินค่าเที่ยว · ถ้าไม่ใช่แบบนั้นให้เลือกคันอื่น'
        : (moved ? 'เปลี่ยนทะเบียนเป็น <b>'+esc((tk&&tk.plate)||"ไม่ระบุรถ")+'</b> '+
                   '(เดิม '+esc((find(DB.truck,j.truck)||{}).plate||"ไม่ระบุรถ")+') · ระยะทางไม่เปลี่ยน'
                 : '') +
      (curType()!==j.type ? '<br>เปลี่ยนประเภทงาน <b>'+esc(TYPE_LABEL[j.type]||j.type)+' → '+esc(TYPE_LABEL[curType()]||curType())+'</b>' : '') +
      autoRecvWarn();
  }
  ["price","nights","rate","qty"].forEach(function(k){ g(k).oninput=calc; });
  if(g("wpay")) g("wpay").oninput=calc;
  g("rounds").oninput=function(){
    var rr0=rvRound(nf.get()), n=Math.max(0, parseInt(g("rounds").value,10)||0);
    if(rr0 && n>0) g("price").value=n*rr0.price;
    calc();
  };
  g("mode").onchange=calc;
  g("truck").onchange=function(){
    /* เลือกรถบริษัท = ล้างค่าเที่ยวให้เห็นทันที ไม่ต้องรอไปเจอตอนบันทึก */
    if(companyPicked() && (parseFloat(g("price").value)||0)>0){
      g("price").value=0;
      toast("รถบริษัทไม่มีค่าเที่ยว — ตั้งค่าเที่ยวเป็น 0 ให้แล้ว", 4000);
    }
    calc();
  };
  paintStopsEdit();
  calc();
  g("cancel").onclick=function(){
    pan.classList.add("hidden"); pan.innerHTML="";
    var b=pan.parentNode.querySelector("button.sm.ghost"); if(b) b.textContent="แก้ไข";
  };
  g("save").onclick=function(){
    var m=g("mode").value, per=(m!=="เที่ยว");
    var v=parseFloat(g("price").value);
    if(isNaN(v)||v<0){ toast("ราคาไม่ถูกต้อง"); g("price").focus(); return; }
    var q = per ? parseFloat(g("qty").value) : 1;
    if(per && (!q || q<=0)){ toast("กรอกจำนวน"+unitWord()+"ก่อน ไม่งั้นยอดจะเป็น 0"); g("qty").focus(); return; }
    var lbl=nf.get();
    j.label=lbl;
    j.price=v;
    j.payMode=m;
    if(m==="วัน"){ j.days=Math.min(60, Math.max(1, Math.round(q))); j.qty=null; }
    else if(m==="คิว"){ j.qty=q; j.days=1; }
    else { j.days=1; j.qty=null; }
    j.nights=Math.max(0, parseInt(g("nights").value,10)||0);
    j.nightRate=Math.max(0, parseFloat(g("rate").value)||0);
    if(g("wpay")){
      var wvv=parseFloat(g("wpay").value)||0;
      if(wvv<0 || wvv>1000){ toast("ค่ารอใส่ได้ 0 ถึง 1,000"); g("wpay").focus(); return; }
      j.waitPay=wvv;
    }
    /* กันพลาดชั้นสุดท้าย: ย้ายไปรถบริษัทแล้วยังมีค่าเที่ยวค้างอยู่ = ตัวเลขขัดกับกติกา */
    if(companyPicked() && v>0){
      toast("รถบริษัทไม่มีค่าเที่ยว — ตั้งค่าเที่ยวเป็น 0 ก่อน หรือเลือกรถคันอื่น", 5000);
      g("price").focus(); return;
    }
    j.truck = g("truck").value || null;
    j.note = g("jnote").value.trim();
    var nt=curType();
    if(nt!==j.type){
      j.type=nt;
      if(nt!=="รับสินค้า") j.dest="";
    }
    if(hasMat){
      j.mat=g("mat").value;
      if(j.type==="รับสินค้า") j.dest=g("dest").value||"โรงงาน";
    }
    /* จุดแวะ: ลำดับใน DOM มาจาก stopsOf(j) ชุดเดียวกับตอนวาด ลบจุดไหนไปแล้ววาดใหม่ทุกครั้ง */
    stopsOf(j).forEach(function(t,i){
      var ms=pan.querySelector('[data-k="smat'+i+'"]');
      var ps=pan.querySelector('[data-k="spay'+i+'"]');
      var nt=pan.querySelector('[data-k="snote'+i+'"]');
      if(ms) t.mat=ms.value;
      if(ps) t.pay=Math.max(0, parseFloat(ps.value)||0);
      if(nt) t.note=nt.value.trim();
    });
    j.priced=true;
    /* [3 พ.ย. 2569] ชื่องานใหม่ = เพิ่มลงสมุดราคาเสมอ (เดิมต้องติ๊กช่อง → ชื่อที่ตั้งไม่ขึ้นให้เลือกในงานถัดไป)
       ช่องติ๊ก = อัปเดต "ราคา" ของชื่อที่มีอยู่แล้วเท่านั้น */
    if(lbl){
      var r=findRate(j.type,lbl);
      if(r && g("sync").checked){ r.price=v; r.unit=m; r.at=today(); if(j.mat) r.mat=j.mat; if(j.dest) r.dest=j.dest; }
      else if(!r) DB.rate.push({id:uid("r"), type:j.type, label:lbl, price:v, unit:m, at:today(),
                         mat:j.mat||"", dest:j.dest||""});
    }
    save(); toast("แก้เป็น "+baht(payOf(j))+" บาทแล้ว"); render();
  };
}
/* ถาม "วันนี้เลิกงาน?" — ต้องเหมือน renderSleepAsk ใน rc-driver.js · โหมดลองดู = ดูหน้าจอได้ กดบันทึกไม่ได้ (holdCmd กันไว้) */
var SLP_ASK=null;
function sleepRows(j){
  var p=j.holdPin, pl=p ? placeOf(p) : null;
  return (p ? '<div class="hold-ln"><span>จอดรถไว้ที่</span><b><a class="geo" target="_blank" rel="noopener" href="'+mapsPoint(p)+'">'+(pl?esc(pl.name):p.lat.toFixed(4)+", "+p.lng.toFixed(4))+'</a></b></div>' : '')+
    (j.sleep ? '<div class="hold-ln"><span>คนขับ</span><b>'+(j.sleep==="site"?'นอนรอที่หน้างาน':'เลิกงานกลับบ้าน')+'</b></div>' : '')+
    (j.sleep==="site" ? '<div class="slp-wait">'+(j.sleepOk==="yes"?'✓ เจ้าของยืนยันแล้ว':j.sleepOk==="no"?'เจ้าของดูแล้ว ไม่นับเป็นนอนหน้างาน':'แจ้งเจ้าของแล้ว รอยืนยัน')+'</div>' : '');
}
function renderSleepAsk(box, j){
  var d=document.createElement("div"); d.className="live-card hold-card";
  d.innerHTML='<div class="slp-geo">✓ เก็บพิกัดแล้ว '+clock(Date.now())+' น.</div>'+
    '<div class="slp-q">วันนี้เลิกงาน?</div><div class="hint">ถามถึงตัวคนขับ ไม่ใช่สินค้าบนรถ</div>'+
    '<button type="button" class="slp-opt" data-a="home"><svg viewBox="0 0 38 38" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 18 19 6l14 12"/><path d="M9 16v16h20V16"/><path d="M16 32v-9h6v9"/></svg><div><b>เลิกงานกลับบ้าน</b><span>จอดรถไว้ พรุ่งนี้ค่อยไปลง</span></div></button>'+
    '<button type="button" class="slp-opt" data-a="site"><svg viewBox="0 0 38 38" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10h19v17H3z"/><path d="M22 16h7l6 6v5H22"/><circle cx="10" cy="28" r="3.2"/><circle cx="28" cy="28" r="3.2"/></svg><div><b>นอนรอที่หน้างาน</b><span>ไม่ได้กลับบ้าน รอลงตอนเช้า</span></div></button>'+
    '<button type="button" class="btn block" data-x style="margin-top:12px">↩ กดผิด ย้อนกลับ</button>';
  Array.prototype.forEach.call(d.querySelectorAll("[data-a]"), function(b){
    b.onclick=function(){
      var a=b.getAttribute("data-a");
      if(PRV&&PRV.on){ prvWarn(); return; }
      SLP_ASK=null;
      getGeo(function(p){ holdCmd("job-hold",j,"สินค้ายังอยู่บนรถ","บันทึกแล้ว",Object.assign({sleep:a}, p?{hold_lat:p.lat, hold_lng:p.lng}:{})); });
    };
  });
  d.querySelector("[data-x]").onclick=function(){ SLP_ASK=null; renderLive(); };
  box.appendChild(d);
}
function renderLive(){
  var box=$("liveBox"); box.innerHTML="";
  var j=activeJob(me.id);
  if(!j){
    var w=waitGet();
    if(w){ renderWaitCard(box, w); return; }
    box.innerHTML='<p class="hint" style="margin:0">ยังไม่มีงานที่กำลังทำอยู่ · แตะงานที่จะเริ่ม</p>'; return;
  }
  var two=!!TWO_STEP[j.type];
  if(j.hold){   /* ต้องเหมือน renderHoldCard ใน rc-driver.js (โหมดลองดูหน้าจอ) */
    var hc=document.createElement("div"); hc.className="live-card hold-card";
    var late=j.date<today();
    hc.innerHTML='<div class="meta" style="margin:0 0 6px"><span class="pill hold-pill">🌙 สินค้าอยู่บนรถ รอลง'+(late?'':'พรุ่งนี้')+'</span><span class="pill '+TYPE_PILL[j.type]+'">'+TYPE_LABEL[j.type]+'</span></div>'+
      '<div class="jt" style="font-size:19px">'+esc(jobTitle(j))+'</div><div class="meta">'+(j.mat&&j.label?'<span>'+esc(j.mat)+'</span>':'')+plateChip(j)+'</div>'+
      '<div class="hold-ln"><span>ขึ้นสินค้า</span><b class="num">'+holdDm(j.date)+' เวลา '+clock(j.start&&j.start.at)+' น.</b></div>'+
      sleepRows(j)+
      (late?'<div class="hold-ask">งานนี้ขึ้นสินค้าไว้ตั้งแต่วันก่อน ลงแล้วหรือยัง? ลงเสร็จแล้วกดปุ่มข้างล่าง</div>':'<div class="hint" style="margin-top:14px; text-align:center">พรุ่งนี้ลงสินค้าเสร็จ'+(j.sleep==="site"?'ที่หน้างาน':'')+'แล้ว ค่อยกดปุ่มนี้</div>')+
      '<button type="button" class="btn dark big block two" data-hc style="margin-top:14px">✓ ลงสินค้าเสร็จแล้ว<small>ปิดงาน</small></button>'+
      (j.sleep==="site" && j.nights>0 ? '' : '<button type="button" class="btn block" data-hu style="margin-top:10px">↩ กดผิด ย้อนกลับ</button>')+
      '<p class="hint" style="margin:8px 0 0; text-align:center">ใช้รูปใบชั่งใบเดิมได้ ไม่ต้องถ่ายใหม่</p>';
    hc.querySelector("[data-hc]").onclick=function(){ holdCmd("job-close",j,"ปิดงาน","ปิดงานแล้ว"); };
    var hu=hc.querySelector("[data-hu]"); if(hu) hu.onclick=function(){ holdCmd("job-unhold",j,"ย้อนกลับ","ย้อนกลับแล้ว"); };
    box.appendChild(hc); return;
  }
  if(SLP_ASK===j.id && two){ renderSleepAsk(box, j); return; }
  var d=document.createElement("div"); d.className="live-card";
  d.innerHTML=
    '<div class="meta" style="margin:0 0 4px"><span class="pill live"><i class="dot"></i> กำลังทำงาน</span>' +
    '<span class="pill '+TYPE_PILL[j.type]+'">'+TYPE_LABEL[j.type]+'</span></div>' +
    '<div class="jt" style="font-size:19px">'+esc(jobTitle(j))+'</div>' +
    '<div class="meta">'+(j.mat&&j.label?'<span>'+j.mat+'</span>':'') +
      plateChip(j)+'<span>'+(two?'ขึ้นสินค้า '+holdDm(j.date)+' เวลา ':'เริ่ม ')+clock(j.start&&j.start.at)+' น.</span>' +
      (j.start&&j.start.lat!=null?'<a class="geo" target="_blank" rel="noopener" href="'+mapsPoint(j.start)+'">📍 จุดเริ่มต้น</a>':'') +
    '</div>'+(two?'<div class="slp-q">ลงสินค้าหรือยัง?</div>':'');
  var b=document.createElement("button");
  b.className="btn dark big block"; b.style.marginTop="14px";
  b.textContent="✓ ถึงปลายทางแล้ว — ปิดงาน";
  if(two){ b.classList.add("two"); b.innerHTML='✓ ลงสินค้าเสร็จแล้ว<small>ปิดงาน</small>'; }
  b.onclick=function(){ openFinish(j); };
  d.appendChild(b);
  if(TWO_STEP[j.type]){
    var hb=document.createElement("button"); hb.type="button"; hb.className="btn big block hold-btn two"; hb.style.marginTop="10px"; hb.innerHTML='🌙 สินค้ายังอยู่บนรถ<small>พรุ่งนี้ค่อยลง</small>';
    hb.onclick=function(){ SLP_ASK=j.id; renderLive(); };
    var hh=document.createElement("p"); hh.className="hint"; hh.style.cssText="margin:8px 0 0; text-align:center"; hh.textContent="กดปุ่มไหนก็ตาม ระบบเก็บพิกัดตรงที่ยืนอยู่ให้เอง";
    d.appendChild(hb); d.appendChild(hh);
  }
  box.appendChild(d);
}
function renderHome(){
  $("todayLabel").textContent=fmtDate(today());
  reqPrvBar();
  renderLive();
  /* ผูกเครื่อง (v40) — คนที่ยังเข้าด้วย LINE แบบเดิม กดผูกจากตรงนี้ได้เลย (ช่วงทดลองโชว์เฉพาะเจ้าของ/แอดมิน) */
  $("devHomeCard").classList.toggle("hidden", !(devCanBindHere() && !(PRV&&PRV.on)));
  var mine=sorted(DB.job.filter(function(j){ return j.emp===me.id && j.date===today(); }));
  var done=mine.filter(function(j){ return j.status==="done"; });
  var wait=done.filter(function(j){ return !j.priced; }).length;
  $("homeTiles").innerHTML=
    tile("ค่าเที่ยววันนี้", baht(sumPay(done.filter(function(j){return j.priced;}))), done.length+" งานที่ปิดแล้ว", true) +
    tile("รอเจ้าของใส่ราคา", wait, wait?"เจ้าของได้รับแจ้งแล้ว":"ครบทุกงาน");
  jobList($("homeJobs"), mine, false);
  var act=!!activeJob(me.id);
  $("btnNew").disabled=act;
  $("btnNew").textContent = act ? "ปิดงานที่ค้างอยู่ก่อน" : "＋ เริ่มงานใหม่";
  paintNewGrid(!act && !waitGet());
}
/* เบี้ยเลี้ยงคิดตามวันที่ผ่านไปของเดือน (เจ้าของสั่ง 3 ต.ค. 2569)
   เดือนที่ผ่านไปแล้ว = เต็ม · เดือนนี้ = เต็ม ÷ 30 × วันที่วันนี้ (เช่น 3 ต.ค. = 3,000÷30×3 = 300)
   ถึงวันสิ้นเดือน = เต็ม · ไม่เกินเต็มเดือน (เดือน 31 วัน) · เดือนอนาคต = 0
   ทุกจุดที่โชว์เบี้ยเลี้ยงต้องเรียก allowOf() ตัวนี้ตัวเดียว ห้ามคิดเองในหน้าไหน */
/* วันเริ่มงาน (v39 · 15 ต.ค. 2569 — เจ้าของเลือก "คิดตามวันที่ทำงาน")
   เดือนที่เริ่มงานกลางเดือน: เบี้ยเลี้ยง = เต็ม ÷ 30 × จำนวนวันตั้งแต่วันเริ่มงาน (ไม่เกิน 30 = เต็ม)
   และไม่นับวันก่อนวันเริ่มงานเป็นวันลา (noJobDays) · คนที่เริ่มก่อนเดือนนั้นคิดแบบเดิมทุกอย่าง
   ต้องตรงกับ tha_driver_earnings (rungchai_v39_start_date.sql) เป๊ะ — ท่าทรายดึงยอดจากตัวนั้น
   startDayIn: 1 = ทั้งเดือน · 99 = ยังไม่เริ่มงานในเดือนนี้ · empId ว่าง = ยอดกลาง (ข้อความหัวตาราง)
   ใช้ตั้งแต่ ต.ค. 2569 เท่านั้น (isAutoAbs) — เดือนก่อนหน้าปิดยอดจ่ายไปแล้ว ห้ามยอดย้อนหลังเปลี่ยน */
function startDayIn(empId,m){
  var e=empId ? find(DB.emp,empId) : null, s=(e&&e.startDate)||"";
  if(!s || !isAutoAbs(m)) return 1;
  var sm=s.slice(0,7);
  if(sm<m) return 1;
  if(sm>m) return 99;
  return parseInt(s.slice(8,10),10);
}
/* [stated 3 พ.ย. 2569] ตั้งแต่ ต.ค. 2569: เบี้ยเลี้ยงหาร "จำนวนวันในเดือน" (เดิม ÷30) และหักวันลา = เบี้ยเลี้ยง ÷ วันในเดือน ต่อวัน
   (เลิกใช้ "หักวันละ 100" กับเดือนตั้งแต่ ต.ค.) · เดือนก่อน ต.ค. คิดแบบเดิมทุกอย่าง (ปิดยอดจ่ายไปแล้ว)
   ยอดรวม = ปัดเป็นบาทครั้งเดียวตอนท้าย: เบี้ยเลี้ยง × (วันที่คิด − วันลา) ÷ วันในเดือน
   ต้องตรงกับ tha_driver_earnings (rungchai_v43_allow_dim.sql) เป๊ะ */
function allowDen(m){ return isAutoAbs(m) ? dimOf(m) : 30; }
function dedRate(m){ return isAutoAbs(m) ? (DB.set.allow||0)/dimOf(m) : (DB.set.deduct||0); }
/* cut = "นับถึงวันที่" (เลขวัน · ใบสรุปรายคน 26 ธ.ค. 69) ว่าง = แบบเดิม · ต้องได้ยอดเท่า driverEarnings(upTo) ของตัวกลาง */
function allowDays(m,empId,cut){
  var t=today(), cur=ym(t);
  if(m>cur) return 0;
  var dim=dimOf(m), den=allowDen(m), d=(m<cur) ? dim : parseInt(t.slice(8,10),10);
  if(cut) d=Math.min(d,cut);
  var sd=startDayIn(empId,m);
  if(sd<=1) return d>=dim ? den : Math.min(den,d);
  return Math.max(0, Math.min(den, d-sd+1));
}
function allowBase(m,empId,cut){
  var full=DB.set.allow||0, d=allowDays(m,empId,cut), den=allowDen(m);
  return d>=den ? full : Math.round(full/den*d);
}
function allowOf(empId,m,cut){
  if(!isAutoAbs(m)) return Math.max(0, allowBase(m,empId,cut) - absentCount(empId,m)*(DB.set.deduct||0));
  var full=DB.set.allow||0, den=allowDen(m), d=allowDays(m,empId,cut), n=absentCount(empId,m,cut);
  if(d>=den && !n) return full;
  return Math.max(0, Math.round(full*Math.max(0,d-n)/den));
}
function allowNote(m,empId){
  var d=allowDays(m,empId), sd=startDayIn(empId,m), den=allowDen(m);
  if(d>=den) return "เต็มเดือน";
  if(sd>1) return (sd>31 ? "ยังไม่ถึงวันเริ่มงาน" : "เริ่มงานวันที่ "+sd+" คิด "+d+" วัน")+" ("+baht(DB.set.allow||0)+" ÷ "+den+" × "+d+")";
  return "คิดถึงวันที่ "+d+" ("+baht(DB.set.allow||0)+" ÷ "+den+" × "+d+")";
}
/* =============== วันลาอัตโนมัติ (v34 · 3 ต.ค. 2569 — เจ้าของสั่ง) ===============
   ตั้งแต่ ต.ค. 2569: วันไหนไม่มีงานลงเลย = ลา หักเบี้ยเลี้ยงวันละ DB.set.deduct
   ยกเว้น: วันหยุดบริษัท (day_marks kind=holiday · ทุกคน) · วันที่เจ้าของแตะว่า "มาทำงาน" ให้รายคน (kind=work)
   นับถึง "เมื่อวาน" ของเดือนนี้ (วันนี้ยังไม่จบ) · เดือนก่อนหน้านับทั้งเดือน · เดือนก่อน ต.ค. 2569 ใช้วันขาดที่กรอกเองแบบเดิม
   สิ้นเดือนมีข้อความเข้า Telegram (private.tg_month_offdays) แล้วเจ้าของกด "ยืนยันเดือนนี้" (month_confirm)
   **ทุกจุดที่โชว์วันขาด/เบี้ยเลี้ยงต้องเรียก absentCount() ตัวนี้** */
var AUTO_ABS_FROM="2026-10";
function isAutoAbs(m){ return m>=AUTO_ABS_FROM; }
function dimOf(m){ var p=m.split("-"); return new Date(parseInt(p[0],10), parseInt(p[1],10), 0).getDate(); }
function absLastDay(m){
  var cur=ym(today());
  if(m<cur) return dimOf(m);
  if(m>cur) return 0;
  return parseInt(today().slice(8,10),10)-1;
}
function isHoliday(date){ return (DB.marks||[]).some(function(x){ return x.kind==="holiday" && x.d===date; }); }
function isWorkMark(empId,date){ return (DB.marks||[]).some(function(x){ return x.kind==="work" && x.emp===empId && x.d===date; }); }
function hasJobOn(empId,date){ return DB.job.some(function(j){ return j.emp===empId && j.date===date; }); }
/* วันที่ไม่มีงานลงของคนนี้ในเดือน m → [{d:เลขวัน, date, work:true=เจ้าของแตะว่ามาทำงาน}] (ไม่รวมวันหยุดบริษัท · ไม่รวมวันก่อนวันเริ่มงาน v39) */
function noJobDays(empId,m){
  var out=[], last=absLastDay(m);
  for(var d=startDayIn(empId,m); d<=last; d++){
    var date=m+"-"+pad(d);
    if(hasJobOn(empId,date) || isHoliday(date)) continue;
    out.push({d:d, date:date, work:isWorkMark(empId,date)});
  }
  return out;
}
function leaveDays(empId,m,cut){ return noJobDays(empId,m).filter(function(x){ return !x.work && !(cut && x.d>cut); }); }
function absentCount(empId,m,cut){
  if(isAutoAbs(m)) return leaveDays(empId,m,cut).length;
  return (DB.absent[empId]||{})[m]||0;
}
function monthConfirmed(m){ return !!(DB.mconf||{})[m]; }
function absNote(empId,m){
  var n=absentCount(empId,m);
  if(!isAutoAbs(m)) return n ? "หักขาด "+n+" วัน" : "";
  var L=leaveDays(empId,m).map(function(x){ return x.d; });
  return (n ? "ลา "+n+" วัน (วันที่ "+L.join(", ")+")" : "ไม่มีวันลา") + (monthConfirmed(m) ? "" : " · รอเจ้าของยืนยันวันหยุด");
}
/* แตะวันหยุดบริษัท / แตะ "มาทำงาน" รายคน — เจ้าของเท่านั้น ยิง REST ตรง (RLS day_marks_owner ตรวจซ้ำ) */
function markToggle(kind, empId, date, done){
  if(!isOwner(me) || busyGuard()) return;
  var ex=(DB.marks||[]).filter(function(x){ return x.kind===kind && x.d===date && (kind==="holiday" || x.emp===empId); })[0];
  var job = ex
    ? rest("day_marks?id=eq."+ex.id, {method:"DELETE"}).then(function(){ DB.marks=DB.marks.filter(function(x){ return x!==ex; }); })
    : rest("day_marks", {method:"POST", headers:{Prefer:"return=representation"},
        body:{d:date, kind:kind, emp_id:(kind==="work"?empId:null), by_emp:me.id}})
        .then(function(r){ var x=(r||[])[0]; if(x) DB.marks.push({id:x.id, d:x.d, emp:x.emp_id||null, kind:x.kind}); });
  job.then(function(){ render(); if(done) done(); })
     .catch(function(e){ toast("บันทึกไม่สำเร็จ — "+(e&&e.message||e)); });
}
function monthConfirmToggle(m){
  if(!isOwner(me) || busyGuard()) return;
  var on=monthConfirmed(m);
  (on ? rest("month_confirm?ym=eq."+m, {method:"DELETE"})
      : rest("month_confirm", {method:"POST", headers:{Prefer:"resolution=merge-duplicates,return=representation"},
          body:{ym:m, by_emp:me.id, confirmed_at:new Date().toISOString()}}))
    .then(function(){
      if(on) delete DB.mconf[m]; else DB.mconf[m]={at:new Date().toISOString(), by:me.id};
      render(); toast(on ? "ยกเลิกการยืนยันแล้ว" : "ยืนยันวันหยุด/วันลาของ"+fmtMonth(m)+"แล้ว");
    })
    .catch(function(e){ toast("บันทึกไม่สำเร็จ — "+(e&&e.message||e)); });
}
/* ปฏิทินวันหยุด + วันลารายคน ในหน้าสรุปสิ้นเดือน */
function paintOffDays(m, drivers){
  var host=$("monOff"); if(!host) return;
  if(!isAutoAbs(m)){ host.innerHTML='<p class="hint" style="margin:0">เดือนก่อน ต.ค. 2569 ใช้วันขาดที่กรอกเองในตารางด้านบน</p>'; return; }
  var own=isOwner(me), last=absLastDay(m), dim=dimOf(m), conf=(DB.mconf||{})[m];
  var p=m.split("-"), first=new Date(parseInt(p[0],10), parseInt(p[1],10)-1, 1).getDay();
  var h='<div class="hint" style="margin:0 0 4px">'+(conf
      ? '<b style="color:var(--ok)">✅ ยืนยันแล้ว</b> เมื่อ '+logWhen(conf.at)
      : '<b style="color:var(--warn)">⏳ ยังไม่ยืนยัน</b> — ไม่มีงานลง = ลา หักวันละ '+baht(dedRate(m))+' บาท ('+baht(DB.set.allow||0)+' ÷ '+dimOf(m)+')')+'</div>';
  h+='<div style="font-weight:600; margin-top:8px">วันหยุดบริษัท <span class="hint" style="font-weight:400">'+(own?'แตะวันที่เพื่อตั้ง/ยกเลิก (ไม่หักเงินทุกคน) · ตั้งล่วงหน้าได้':'')+'</span></div>';
  h+='<div class="offcal">'+["อา","จ","อ","พ","พฤ","ศ","ส"].map(function(x){ return '<div class="h">'+x+'</div>'; }).join("");
  for(var i=0;i<first;i++) h+='<div></div>';
  for(var d=1; d<=dim; d++){
    var date=m+"-"+pad(d), hol=isHoliday(date);
    h+='<button type="button" data-hol="'+date+'"'+(hol?' class="hol"':'')+(!own?' disabled':'')+'>'+d+'</button>';
  }
  h+='</div>';
  h+='<div style="font-weight:600; margin-top:12px">วันที่ไม่มีงานลง (นับเป็นลา) <span class="hint" style="font-weight:400">'+(own?'แตะวันที่ = มาทำงานจริง ไม่หักเงิน':'')+'</span></div>';
  if(!drivers.length) h+='<p class="hint">ยังไม่มีคนขับที่มีงานเดือนนี้</p>';
  drivers.forEach(function(e){
    var L=noJobDays(e.id,m), n=L.filter(function(x){ return !x.work; }).length;
    h+='<div style="margin-top:8px"><b>'+esc(e.name)+'</b> <span class="hint">ลา '+n+' วัน · หัก '+baht(allowBase(m,e.id)-allowOf(e.id,m))+' บาท</span>'+
       '<div class="row" style="gap:6px; flex-wrap:wrap; margin-top:5px">'+
       (L.length ? L.map(function(x){
         return '<button type="button" class="offchip '+(x.work?'wk':'lv')+'" data-wk="'+e.id+'|'+x.date+'"'+(own?'':' disabled')+
                ' title="'+(x.work?'มาทำงาน (ไม่หัก)':'ลา (หักเงิน)')+'">'+x.d+'</button>';
       }).join("") : '<span class="hint">มีงานลงครบทุกวัน</span>')+
       '</div></div>';
  });
  if(own) h+='<div class="row" style="margin-top:14px; gap:8px"><button class="btn '+(conf?'ghost':'primary')+'" data-mconf="1">'+
             (conf?'ยกเลิกการยืนยัน':'✅ ยืนยันเดือนนี้')+'</button></div>';
  host.innerHTML=h;
  host.querySelectorAll("[data-hol]").forEach(function(b){ b.onclick=function(){ markToggle("holiday", null, b.getAttribute("data-hol")); }; });
  host.querySelectorAll("[data-wk]").forEach(function(b){ b.onclick=function(){ var a=b.getAttribute("data-wk").split("|"); markToggle("work", a[0], a[1]); }; });
  var cb=host.querySelector("[data-mconf]"); if(cb) cb.onclick=function(){ monthConfirmToggle(m); };
}
function renderMyYear(){
  var y=today().slice(0,4);
  $("yearLabel").textContent=(parseInt(y,10)+543);
  var thisMonth=ym(today());
  var months=[];
  for(var i=1;i<=12;i++){
    var mk=y+"-"+pad(i);
    if(mk>thisMonth) break;
    months.push(mk);
  }
  var totFee=0, totAllow=0, totJobs=0, totNights=0, totKm=0, workedMonths=0;
  var h='<thead><tr><th>เดือน</th><th class="r">งาน</th><th class="r">ค่าเที่ยว</th><th class="r">เบี้ยเลี้ยง</th><th class="r">รวมรับ</th></tr></thead><tbody>';
  months.forEach(function(mk){
    var L=DB.job.filter(function(j){ return j.emp===me.id && ym(j.date)===mk && j.status==="done" && j.priced; });
    var any=workedMonth(me.id,mk);
    var fee=sumPay(L);
    /* เดือนที่ไม่มีงานเลย ไม่นับเบี้ยเลี้ยง — กันยอดปลอมของเดือนที่ยังไม่ได้เริ่มใช้ระบบ */
    var allow= any ? allowOf(me.id,mk) : 0;
    if(any) workedMonths++;
    totFee+=fee; totAllow+=allow; totJobs+=L.length; totNights+=sum(L,"nights"); totKm+=sum(L,"km");
    h+='<tr'+(mk===thisMonth?' style="background:var(--surface2)"':'')+'>' +
       '<td>'+fmtMonth(mk)+(mk===thisMonth?' <span class="pill t2">เดือนนี้</span>':'')+'</td>' +
       '<td class="r num">'+(any?L.length:"–")+'</td>' +
       '<td class="r num">'+(any?baht(fee):"–")+'</td>' +
       '<td class="r num">'+(any?baht(allow):"–")+'</td>' +
       '<td class="r num" style="font-weight:600">'+(any?baht(fee+allow):"–")+'</td></tr>';
  });
  h+='</tbody><tfoot><tr><td>รวมทั้งปี</td><td class="r num">'+totJobs+'</td>' +
     '<td class="r num">'+baht(totFee)+'</td><td class="r num">'+baht(totAllow)+'</td>' +
     '<td class="r num">'+baht(totFee+totAllow)+'</td></tr></tfoot>';
  $("yearTable").innerHTML=h;
  $("yearTiles").innerHTML=
    tile("รวมรับทั้งปี", baht(totFee+totAllow), "ค่าเที่ยว + เบี้ยเลี้ยง ปี "+(parseInt(y,10)+543), true) +
    tile("ค่าเที่ยวทั้งปี", baht(totFee), totJobs+" งาน"+(totNights?" · ค้าง "+totNights+" คืน":"")) +
    tile("เบี้ยเลี้ยงทั้งปี", baht(totAllow), workedMonths+" เดือนที่มีงาน") +
    tile("ระยะทางทั้งปี", totKm.toFixed(0), "กิโลเมตร");
}
/* =============== หน้า "ยอดของฉัน" ในโหมดลองดูหน้าจอคนขับ (10 ธ.ค. 69 · คุณหลิงสั่ง) ===============
   Why: คนขับใช้ rc-driver.js แต่โหมดลองวาดด้วยไฟล์นี้ → หน้ายอดของคนขับเปลี่ยนแล้วโหมดลองไม่เปลี่ยนตาม
   How: ยอดเงิน/รายการเบิก/สลิป ขอจากตัวกลางด้วย view-earnings / view-wd-slip (เจ้าของเท่านั้น · เรียกสูตรของคนขับตัวเดิม)
   **หน้าตาต้องเหมือน renderMine/renderMyWd/renderMyYear ใน rc-driver.js — แก้ที่นั่นต้องแก้ที่นี่ด้วย** (มีเทสต์เทียบข้อความสองหน้า)
   ยอดและรูปสลิปอยู่ในหน่วยความจำเท่านั้น · เปลี่ยนคน/ออกจากโหมด = ล้างทันที ผลที่มาช้าไม่วาดทับ */
var PVM={gen:0, earn:{}, at:{}, img:{}, yr:false};
var TH_MS=["ม.ค.","ก.พ.","มี.ค.","เม.ย.","พ.ค.","มิ.ย.","ก.ค.","ส.ค.","ก.ย.","ต.ค.","พ.ย.","ธ.ค."];
function pvmReset(){
  PVM={gen:PVM.gen+1, earn:{}, at:{}, img:{}, yr:false};
  ["myTiles","myWd","myJobs","yearTiles","yearTable","foldJobsSub","foldYearSub"].forEach(function(k){ $(k).innerHTML=""; });
  $("foldJobs").open=false; $("foldYear").open=false; mineLimit=10;
  lbClose(); $("lbBox").innerHTML=""; lbArr=[];   /* รูปสลิปที่เปิดค้าง (Codex r1 ข้อ 1) */
}
function pvmGet(m){
  var g=PVM.gen, e=PVM.earn[m];
  if(e && (e._p || Date.now()-(PVM.at[m]||0) < 30000)) return e._p || Promise.resolve(e);
  var done=function(r){ if(g!==PVM.gen) return null; PVM.at[m]=Date.now(); return (PVM.earn[m]=r||{ok:false}); };
  var p=RC.read("view-earnings",{ym:m, emp:me.id}).then(done, function(){ return done({ok:false, code:"offline"}); });
  PVM.earn[m]=Object.assign({ok:false}, e||{}, {_p:p});
  return p;
}
function pvmSt(st){ return baht(Number(st||0)/100); }
function pvmAllow(r){ return Math.max(0,(r.allowanceSt||0)-(r.deductSt||0)); }
function pvmWdSum(w){ return (w.advanceSt||0)+(w.settleSt||0); }
function pvmAdj(r){
  var L=r&&Array.isArray(r.adjusts)?r.adjusts:[];
  if(!L.length) return "";
  return '<div class="wdcard"><div class="wd-h">± ปรับยอดตอนจ่าย<span class="r">'+adjB(r.adjustSt||0)+'</span></div>'+L.map(function(x){
    return '<div class="wd-r"><div class="wd-d">'+esc(adjText({amount_st:x.st, no:x.no, d:x.d, reason:x.reason, k:x.k}))+'</div><span class="wd-a">'+adjB(x.st)+'</span></div>'; }).join("")+'</div>';
}
function pvmMine(m, list){
  var g=PVM.gen, r=PVM.earn[m], wait=list.filter(function(j){ return !j.priced; }).length, days=uniqDays(list), h="";
  if(!r || (!r._p && Date.now()-(PVM.at[m]||0)>=30000)){
    pvmGet(m).then(function(){ if(g===PVM.gen && PRV.on && tab==="mine" && $("minePick").value===m) renderMine(); });
    r=PVM.earn[m];
  }
  if(!r.ok){
    h=tile("รวมรับเดือนนี้", r._p?"…":"–", r._p?"กำลังโหลดยอด":esc(r.code==="offline"?"ต้องต่อเน็ตเพื่อดูยอดเงิน":"ดูยอดไม่ได้ "+(r.error||"")), true)+
      tile("วันที่ออกงาน", days, "วันในเดือนนี้");
  } else {
    h=tile("รวมรับเดือนนี้", pvmSt(r.totalSt), "ค่าเที่ยว + เบี้ยเลี้ยง"+(r.adjustSt?" · ปรับยอด "+adjB(r.adjustSt):""), true)+
      tile("ค่าเที่ยว", pvmSt(r.jobPaySt), (r.jobCount||0)+" งาน"+(wait?" · รอราคา "+wait:""))+
      tile("เบี้ยเลี้ยง", pvmSt(pvmAllow(r)), r.leaveDays?"เต็ม "+pvmSt(r.allowanceSt)+" · ลา "+r.leaveDays+" วัน หัก "+pvmSt(r.deductSt):"ไม่มีวันลา")+
      tile("วันที่ออกงาน", days, "วันในเดือนนี้");
    var w=r.wd;
    if(w && w.linked){
      var st=pvmWdSum(w), n=(w.advanceN||0)+(w.settleN||0);
      h+=tile("เบิกแล้ว", pvmSt(st), n?n+" ครั้ง · ดูรายการด้านล่าง":"ยังไม่ได้เบิกเดือนนี้")+
         '<div class="tile wdleft"><div class="k">เหลือรับ (ประมาณ)</div><div class="v">'+(r.carriedTo?"0":pvmSt((r.totalSt||0)-st))+'</div><div class="s">'+(r.carriedTo?'ยกไปรวมรอบ '+esc(fmtMonth(r.carriedTo))+' แล้ว':'รวมรับ − เบิก · ก่อนหักอื่น ๆ')+'</div></div>';
    } else h+=tile("ยอดเบิก", "–", w && w.linked===false?"ยังไม่ได้จับคู่ชื่อกับหน้าเงินเดือน (แจ้งเจ้าของ)":"ดูไม่ได้ตอนนี้ ลองใหม่ภายหลัง");
  }
  $("myTiles").innerHTML=h;
  pvmWd(m, r.ok?r.wd:null, r.ok?pvmAdj(r):"");
  $("foldJobsSub").textContent=list.length+" งาน";
  pvmYear();
}
function pvmDate(d){ return /^\d{4}-\d{2}-\d{2}$/.test(String(d||"")) ? esc(fmtDate(d)) : "ไม่ระบุวันที่"; }
function pvmWd(m, w, pre){
  var box=$("myWd");
  if(!w || !w.linked || !Array.isArray(w.items)){ box.innerHTML=pre; return; }
  var slips=Array.isArray(w.slips)?w.slips:null, by={}, used={};
  (slips||[]).forEach(function(x){ var k=x.c?"c:"+x.c:"d:"+x.d; (by[k]=by[k]||[]).push(x.id); });
  var btn=function(k){ return '<button class="btn sm ghost" type="button" data-slip="'+esc(k)+'">🧾 สลิป'+(by[k].length>1?" "+by[k].length:"")+'</button>'; };
  var h=pre+'<div class="wdcard"><div class="wd-h">💵 รายการเบิก '+esc(fmtMonth(m))+'<span class="r">รวม '+pvmSt(pvmWdSum(w))+'</span></div>';
  if(!w.items.length) h+='<div class="wd-r"><div class="wd-d hint">ยังไม่มีรายการเบิกเดือนนี้</div></div>';
  w.items.forEach(function(it){
    var k=it.k==="s"?(it.p?"c:"+it.p:""):(it.d?"d:"+it.d:""), has=!!(k && by[k]);
    if(has) used[k]=1;
    h+='<div class="wd-r"><div class="wd-d"><b>'+pvmDate(it.d)+'</b>'+
       (it.k==="s"?'<span class="wd-k s">จ่ายปิดงวด'+(it.p==="1-15"?" 1–15":it.p==="16-end"?" 16–สิ้นเดือน":"")+'</span>':'<span class="wd-k">เบิก</span>')+'</div>'+
       (has?btn(k):'<span class="wd-no">'+(slips?"ยังไม่มีสลิป":"")+'</span>')+'<span class="wd-a">'+pvmSt(it.st)+'</span></div>';
  });
  Object.keys(by).forEach(function(k){
    if(used[k]) return;
    h+='<div class="wd-r"><div class="wd-d"><b>'+(k.charAt(0)==="d"?pvmDate(k.slice(2)):"งวด "+(k==="c:1-15"?"1–15":"16–สิ้นเดือน"))+'</b><span class="wd-k">สลิป</span></div>'+btn(k)+'</div>';
  });
  h+='<div class="wd-f">ยอดเบิกมาจากโปรแกรมเงินเดือน (ท่าทราย)'+(slips?" · กด 🧾 เพื่อดูสลิปโอน":" · ดูสลิปไม่ได้ตอนนี้")+'</div></div>';
  box.innerHTML=h;
  box.querySelectorAll("[data-slip]").forEach(function(b){ b.onclick=function(){ pvmSlips(by[b.getAttribute("data-slip")]||[], b); }; });
}
function pvmSlips(ids, b){
  var g=PVM.gen, emp=me.id, t=b.textContent; b.disabled=true; b.textContent="กำลังเปิด…";
  Promise.all(ids.map(function(id){
    if(PVM.img[id]) return PVM.img[id];
    return RC.read("view-wd-slip",{id:id, emp:emp}).then(function(r){
      if(!r || !r.ok || typeof r.img!=="string" || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(r.img)) throw new Error((r&&r.error)||"เปิดสลิปไม่ได้");
      if(g===PVM.gen) PVM.img[id]=r.img;
      return r.img;
    });
  })).then(function(L){ if(g===PVM.gen && PRV.on && tab==="mine" && L.length) zoom(L,0); },
    function(e){ if(g===PVM.gen) toast("เปิดสลิปไม่ได้: "+((e&&e.message)||"ลองใหม่อีกครั้ง")); })
   .then(function(){ b.disabled=false; b.textContent=t; });
}
function pvmYear(){
  var g=PVM.gen, y=today().slice(0,4), cur=ym(today()), months=[], miss=[];
  for(var i=1;i<=12;i++){ var mk=y+"-"+pad(i); if(mk>cur) break; months.push(mk); }
  var fee=0, allow=0, jobs=0, nights=0, km=0, worked=0, wd=0, known=false, gap=false, adj=0, carry=0;
  var h='<thead><tr><th>เดือน</th><th class="r">งาน</th><th class="r">ค่าเที่ยว</th><th class="r">เบี้ยเลี้ยง</th><th class="r">รวมรับ</th><th class="r">เบิก</th></tr></thead><tbody>';
  months.forEach(function(mk){
    var r=PVM.earn[mk], ok=!!(r&&r.ok), any=ok && ((r.jobCount||0)>0 || (r.totalSt||0)!==0 || !!(r.adjusts&&r.adjusts.length));
    if(!r) miss.push(mk);
    if(any){ if((r.jobCount||0)>0 || (r.totalSt||0)-(r.adjustSt||0)>0) worked++; var ca=(r.adjusts||[]).reduce(function(s,x){ return s+(x.k==="carry"?x.st:0); },0); carry+=ca; adj+=(r.adjustSt||0)-ca; fee+=(r.jobPaySt||0); allow+=pvmAllow(r); jobs+=(r.jobCount||0); }
    var L=DB.job.filter(function(j){ return j.emp===me.id && ym(j.date)===mk && j.status==="done" && j.priced; });
    nights+=sum(L,"nights"); km+=sum(L,"km");
    var dash=ok?"–":(r&&!r._p?"!":"…"), w=ok&&r.wd&&r.wd.linked?r.wd:null, st=w?pvmWdSum(w):0;
    if(w){ known=true; wd+=st; } else gap=true;
    if(ok && !any && w && !st && mk!==cur) return;
    var c=function(v,x){ return '<td class="r num"'+(x||"")+'>'+v+'</td>'; };
    h+='<tr'+(mk===cur?' style="background:var(--surface2)"':'')+'><td style="white-space:nowrap">'+TH_MS[parseInt(mk.slice(5),10)-1]+'</td>'+
       c(any?r.jobCount:dash)+c(any?pvmSt(r.jobPaySt):dash)+c(any?pvmSt(pvmAllow(r)):dash)+c(any?pvmSt(r.totalSt)+(r.adjustSt?'<div class="hint">ปรับ '+adjB(r.adjustSt)+'</div>':''):dash,' style="font-weight:600"')+c(w?(st?pvmSt(st):"–"):dash)+'</tr>';
  });
  h+='</tbody><tfoot><tr><td>รวมทั้งปี</td><td class="r num">'+jobs+'</td><td class="r num">'+pvmSt(fee)+'</td><td class="r num">'+pvmSt(allow)+'</td><td class="r num">'+pvmSt(fee+allow+adj)+'</td><td class="r num">'+(known?pvmSt(wd)+(gap?"*":""):"–")+'</td></tr></tfoot>';
  if(known && gap) h='<caption style="caption-side:bottom; text-align:left; padding:8px; font-size:12px; color:var(--ink3)">* ยอดเบิกรวมยังไม่ครบ บางเดือนดูไม่ได้ตอนนี้</caption>'+h;
  var be=parseInt(y,10)+543;
  $("yearLabel").textContent=be; $("foldYearSub").textContent="รวมรับ "+pvmSt(fee+allow+adj); $("yearTable").innerHTML=h;
  $("yearTiles").innerHTML=tile("รวมรับทั้งปี", pvmSt(fee+allow+adj), "ค่าเที่ยว + เบี้ยเลี้ยง"+(adj?" · ปรับยอด "+adjB(adj):"")+(carry?" · ไม่นับยอดยกข้ามเดือนซ้ำ":"")+" ปี "+be, true)+
    tile("ค่าเที่ยวทั้งปี", pvmSt(fee), jobs+" งาน"+(nights?" · ค้าง "+nights+" คืน":""))+
    tile("เบี้ยเลี้ยงทั้งปี", pvmSt(allow), worked+" เดือนที่มีงาน")+tile("ระยะทางทั้งปี", km.toFixed(0), "กิโลเมตร");
  if(!miss.length || PVM.yr) return;
  PVM.yr=true;   /* ขอทีละเดือน ไม่ยิงพร้อมกัน · เปลี่ยนคน/ออกจากโหมด = หยุดขอเดือนที่เหลือ */
  miss.reduce(function(p,mk){ return p.then(function(){ return g===PVM.gen && PRV.on ? pvmGet(mk) : null; }); }, Promise.resolve())
    .then(function(){ if(g!==PVM.gen) return; PVM.yr=false; if(PRV.on && tab==="mine") pvmYear(); });
}
function renderMine(){
  monthOptions($("minePick"), true, 3);
  var m=$("minePick").value;
  var list=sorted(DB.job.filter(function(j){ return j.emp===me.id && ym(j.date)===m && j.status==="done"; }));
  var ab=absentCount(me.id,m);
  var anyJob=workedMonth(me.id,m);
  var allow=anyJob ? allowOf(me.id,m) : 0;
  var priced=list.filter(function(j){ return j.priced; });
  var fee=sumPay(priced), wait=list.length-priced.length;
  if(PRV.on) pvmMine(m, list);
  else $("myTiles").innerHTML=
    tile("รวมรับเดือนนี้", baht(fee+allow), "ค่าเที่ยว + เบี้ยเลี้ยง", true) +
    tile("ค่าเที่ยว", baht(fee), list.length+" งาน"+(wait?" · รอราคา "+wait:"")) +
    tile("เบี้ยเลี้ยง", baht(allow), !anyJob?"เดือนนี้ยังไม่มีงาน":(allowNote(m,me.id)+(absNote(me.id,m)?" · "+absNote(me.id,m):""))) +
    tile("วันที่ออกงาน", uniqDays(list), "วันในเดือนนี้");
  jobList($("myJobs"), list.slice(0,mineLimit), false);
  var more=$("mineMore");
  if(list.length>mineLimit){
    more.classList.remove("hidden");
    more.textContent="ดูรายการเพิ่ม (เหลืออีก "+(list.length-mineLimit)+")";
  } else more.classList.add("hidden");
  if(!PRV.on) renderMyYear();
}
function groupTable(tbl,list,keyFn,label,head){
  var g={}; list.forEach(function(j){ var k=keyFn(j); (g[k]=g[k]||[]).push(j); });
  var keys=Object.keys(g);
  var h='<thead><tr><th>'+head+'</th><th class="r">งาน</th><th class="r">กม.</th><th class="r">คืน</th><th class="r">ค่าจ้าง</th></tr></thead><tbody>';
  if(!keys.length) h+='<tr><td colspan="5" style="color:var(--ink3)">ไม่มีรายการ</td></tr>';
  keys.forEach(function(k){
    var L=g[k];
    h+='<tr><td>'+label(k)+'</td><td class="r num">'+L.length+'</td><td class="r num">'+sum(L,"km").toFixed(1)+'</td>' +
       '<td class="r num">'+sum(L,"nights")+'</td><td class="r num">'+baht(sumPay(L))+'</td></tr>';
  });
  h+='</tbody><tfoot><tr><td>รวม</td><td class="r num">'+list.length+'</td><td class="r num">'+sum(list,"km").toFixed(1)+'</td>' +
     '<td class="r num">'+sum(list,"nights")+'</td><td class="r num">'+baht(sumPay(list))+'</td></tr></tfoot>';
  tbl.innerHTML=h;
}
/* =============== เรตค่าเที่ยวใหม่ rv2 (31 ต.ค. 2569 · เจ้าของสั่ง) ===============
   ที่มา: เจ้าของรู้สึกว่าเรตเดิมไม่เหมาะ — 13 กม. ได้ 300 แต่ 55 กม. ได้ 200 · 95 กับ 190 กม. ได้ 500 เท่ากัน
   [stated] กติกาที่ตกลง:
   - ราคาตามขั้นระยะ "ขาเดียว" (ขาไปส่ง ไม่นับจุดแวะ) ใช้กับส่งสินค้า/รับสินค้า
   - ระยะคิดเฉพาะเมื่อจุดเริ่มและปลายทางตรงกับสถานที่ในสมุด ไม่ตรง = ไม่คิดให้ เจ้าของตัดสินเอง
     Why: สัญจรชอบปักพิกัดผิด ปล่อยให้หมุดคนขับกำหนดเงินเองไม่ได้
   - งานวิ่งวน (เช่น ส่งดิน 20/รอบ) คิด ราคาต่อรอบ × จำนวนรอบ ไม่ใช้ตารางระยะ
   - ค่าแรงรวมต่อเดือน 16,500–20,000 (รวมเบี้ยเลี้ยง) เตือนเฉพาะเจ้าของ ไม่เติม ไม่ตัด
   - เริ่มใช้ 1 พ.ย. 2569 · งานก่อนวันนั้นคิดแบบเดิม
   [stated] 31 ต.ค. เจ้าของขอ "ใช้เก่าและใหม่ควบคู่กัน" ช่วงแรก (พนักงานตั้งตัวไม่ทัน) →
     โหมด trial (ค่าตั้งต้น) = ราคาเดิมยังเติมเหมือนเดิม เรตใหม่โชว์ข้างๆ เจ้าของกดเลือกเอง · live = เติมเรตใหม่ให้เลย
     + ตาราง "เทียบเรตเดิม–เรตใหม่" ในสรุปสิ้นเดือน
   ชุดนี้ "เสนอราคา" อย่างเดียว ราคาจริงยังต้องกดยืนยัน → ไม่ต้องแก้ฐานข้อมูล
   ยังไม่ทำ (ต้องแก้ฐานข้อมูล): ค่ารอ/ปุ่มถึงหน้างาน · คนขับกรอกรอบเอง · ค่าขึ้น-ลงเครื่องจักร · ขาเปล่า/ทางอ้อม */
var RV2_DEF = {
  from: "2026-11-01",
  mode: "trial",
  bands: [{to:5,price:50},{to:15,price:100},{to:30,price:150},{to:45,price:200},{to:70,price:250},
          {to:90,price:400},{to:120,price:500},{to:160,price:600},{to:200,price:700}],
  rounds: [{label:"ส่งดิน", price:20}],
  payMin: 16500, payMax: 20000,
  waitFree: 2, waitRate: 50, waitCap: 300
};
var RV2_TYPES = {"ส่งสินค้า":1, "รับสินค้า":1};
function rv2Clean(v){
  if(!v || typeof v!=="object") return null;
  var o={ from: (typeof v.from==="string" && /^\d{4}-\d{2}-\d{2}$/.test(v.from)) ? v.from : RV2_DEF.from,
          mode: v.mode==="live" ? "live" : "trial",
          bands: [], rounds: [],
          payMin: num(v.payMin, RV2_DEF.payMin), payMax: num(v.payMax, RV2_DEF.payMax),
          waitFree: num(v.waitFree, RV2_DEF.waitFree), waitRate: num(v.waitRate, RV2_DEF.waitRate), waitCap: num(v.waitCap, RV2_DEF.waitCap) };
  (Array.isArray(v.bands)?v.bands:[]).forEach(function(b){
    var t=parseFloat(b&&b.to), p=parseFloat(b&&b.price);
    if(t>0 && p>=0) o.bands.push({to:t, price:p});
  });
  o.bands.sort(function(a,b){ return a.to-b.to; });
  (Array.isArray(v.rounds)?v.rounds:[]).forEach(function(r){
    var L=String((r&&r.label)||"").trim(), p=parseFloat(r&&r.price);
    if(L && p>0) o.rounds.push({label:L, price:p});
  });
  return o;
}
function rv2(){ return DB.set.rv2 || RV2_DEF; }
function rvOn(j){ return !!j && !!j.date && j.date >= rv2().from; }
/* ระยะขาไปส่ง — ไม่มีจุดแวะ = ระยะตามถนนของงานเลย
   มีจุดแวะ = ระยะถนนทั้งสาย × (เส้นตรง ต้นทาง→ปลายทาง ÷ เส้นตรงทั้งสาย) แล้วบอกว่า "ประมาณ"
   Why: ฐานข้อมูลเก็บระยะถนนรวมจุดแวะเป็นก้อนเดียว (road_km) ไม่ได้แยกขา */
function rvLeg(j){
  if(!j || !j.start || j.start.lat==null || !j.end || j.end.lat==null) return null;
  var total=kmOf(j), road=roadOk(j);
  if(!(total>0)) return null;
  var hasStops=stopsOf(j).some(function(t){ return t.lat!=null; });
  if(!hasStops) return {km:Math.round(total*10)/10, est:!road, road:road};
  var all=routeKm(j), leg=haversine(j.start, j.end);
  if(!(all>0)) return null;
  return {km:Math.round(total*leg/all*10)/10, est:true, road:road, stops:true};
}
function rvBand(km){
  var B=rv2().bands, lo=0;
  for(var i=0;i<B.length;i++){
    if(km<=B[i].to) return {from:lo, to:B[i].to, price:B[i].price};
    lo=B[i].to;
  }
  return null;
}
/* [stated 4 ธ.ค. 2569 คุณหลิง] ส่งอิฐบล็อก ค่าเที่ยวสูงสุด 500 (เฉพาะบล็อก) · ดูจากสินค้า + ชื่องาน */
var RV_BLOCK_CAP=500;
function rvIsBlock(j, label){ return /บล[็๊]?อ[กค]/.test(String((j&&j.mat)||"")+" "+String(label!=null ? label : ((j&&j.label)||""))); }
function rvCap(b, j, label){
  if(!b || !(b.price>RV_BLOCK_CAP) || !rvIsBlock(j, label)) return b;
  return {from:b.from, to:b.to, price:RV_BLOCK_CAP, cap:true, orig:b.price};
}
function rvRound(label){
  var L=(label||"").trim(); if(!L) return null;
  var R=rv2().rounds;
  for(var i=0;i<R.length;i++) if(R[i].label===L) return R[i];
  return null;
}
function kmTxt(n){ return (Math.round(n*10)/10).toFixed(1); }
function bandTxt(b){ return (b.from>0 ? (Math.floor(b.from)+1) : 0)+"–"+b.to+" กม."; }
/* คืนสิ่งที่ระบบเสนอให้งานใบนี้ (ไม่แตะงาน)
   kind: round = คิดเป็นรอบ · band = ตามระยะ · noplace = จุดไม่ตรงสถานที่ · far = ไกลเกินตาราง · nokm = ไม่มีระยะ · off = ไม่ใช้เรตใหม่ */
function rvSuggest(j, label){
  if(!rvOn(j) || isCompanyJob(j) || j.flatTrip) return {kind:"off"};
  var rr=rvRound(label!=null ? label : j.label);
  if(rr) return {kind:"round", rate:rr.price, label:rr.label};
  if(!RV2_TYPES[j.type]) return {kind:"off"};
  var leg=rvLeg(j);
  if(!leg) return {kind:"nokm"};
  var b=rvCap(rvBand(leg.km), j, label);
  var ps=placeOf(j.start), pe=placeOf(j.end);
  if((DB.places||[]).length && (!ps || !pe))
    return {kind:"noplace", leg:leg, band:b, ps:ps, pe:pe};
  if(!b) return {kind:"far", leg:leg, ps:ps, pe:pe};
  return {kind:"band", leg:leg, band:b, price:b.price, ps:ps, pe:pe};
}
/* ราคาที่งานใบนี้ "จะได้" ถ้าใช้เรตใหม่ — ใช้ในตารางลองคิดย้อนหลังเท่านั้น
   งานคิดเป็นรอบ: ย้อนหลังไม่รู้จำนวนรอบ → ถือว่าราคาเดิม = รอบ × ราคาต่อรอบเดิมอยู่แล้ว ใช้ยอดเดิม */
function rvSimPay(j){
  var cur=payOf(j);
  if(isCompanyJob(j) || j.flatTrip || !RV2_TYPES[j.type] || rvRound(j.label)) return cur;
  if(j.payMode && j.payMode!=="เที่ยว") return cur;
  var leg=rvLeg(j); if(!leg) return cur;
  var b=rvCap(rvBand(leg.km), j); if(!b) return cur;
  return cur - payBase(j) + b.price;
}

/* ---------- หน้าตั้งค่า ---------- */
var RV_EDIT=null;
function rvPaintSettings(){
  RV_EDIT=JSON.parse(JSON.stringify(rv2()));
  $("rvFrom").value=RV_EDIT.from; $("rvMode").value=RV_EDIT.mode||"trial";
  $("rvMin").value=RV_EDIT.payMin; $("rvMax").value=RV_EDIT.payMax;
  $("scatN-rv").textContent=DB.set.rv2 ? (RV_EDIT.bands.length+" ขั้น") : "ยังไม่บันทึก";
  rvPaintBands(); rvPaintRounds();
  var sel=$("rvSimM");
  if(!sel.options.length) monthOptions(sel, false);
  var keep=sel.value, prev=(function(){ var d=new Date(); d.setDate(1); d.setMonth(d.getMonth()-1); return d.getFullYear()+"-"+pad(d.getMonth()+1); })();
  if(!keep){ for(var i=0;i<sel.options.length;i++) if(sel.options[i].value===prev) sel.value=prev; }
  sel.onchange=rvPaintSim;
  rvPaintSim();
}
function rvPaintBands(){
  var host=$("rvBands"); host.innerHTML="";
  var lo=0;
  RV_EDIT.bands.forEach(function(b,i){
    var r=document.createElement("div"); r.className="rvrow";
    r.innerHTML='<span class="num" style="min-width:64px">'+(lo>0?Math.floor(lo)+1:0)+' –</span>'+
      '<input type="number" min="1" step="1" value="'+b.to+'" aria-label="ระยะไม่เกิน (กม.)"><span>กม.</span>'+
      '<input type="number" min="0" step="10" value="'+b.price+'" aria-label="บาทต่อเที่ยว"><span>บาท</span>'+
      '<button class="btn ghost sm" type="button" aria-label="ลบขั้นนี้">✕</button>';
    var ins=r.querySelectorAll("input");
    ins[0].onchange=function(){ b.to=parseFloat(ins[0].value)||b.to; RV_EDIT.bands.sort(function(x,y){ return x.to-y.to; }); rvPaintBands(); };
    ins[1].oninput=function(){ b.price=parseFloat(ins[1].value)||0; };
    r.querySelector("button").onclick=function(){ RV_EDIT.bands.splice(i,1); rvPaintBands(); };
    host.appendChild(r); lo=b.to;
  });
}
function rvPaintRounds(){
  var host=$("rvRounds"); host.innerHTML="";
  var labels={};
  DB.rate.forEach(function(r){ var L=(r.label||"").trim(); if(L) labels[L]=1; });
  RV_EDIT.rounds.forEach(function(x){ labels[x.label]=1; });
  var names=Object.keys(labels).sort(function(a,b){ return a.localeCompare(b,"th"); });
  if(!RV_EDIT.rounds.length) host.innerHTML='<p class="hint" style="margin:0">ยังไม่มีงานคิดเป็นรอบ</p>';
  RV_EDIT.rounds.forEach(function(x,i){
    var r=document.createElement("div"); r.className="rvrow";
    var sel=document.createElement("select"); sel.setAttribute("aria-label","ชื่องาน");
    sel.innerHTML=names.map(function(n){ return '<option value="'+esc(n)+'">'+esc(n)+'</option>'; }).join("");
    sel.value=x.label;
    sel.onchange=function(){ x.label=sel.value; };
    var p=document.createElement("input"); p.type="number"; p.min="0"; p.step="5"; p.value=x.price; p.setAttribute("aria-label","บาทต่อรอบ");
    p.oninput=function(){ x.price=parseFloat(p.value)||0; };
    var u=document.createElement("span"); u.textContent="บาท/รอบ";
    var del=document.createElement("button"); del.className="btn ghost sm"; del.type="button"; del.textContent="✕"; del.setAttribute("aria-label","ลบ");
    del.onclick=function(){ RV_EDIT.rounds.splice(i,1); rvPaintRounds(); };
    r.appendChild(sel); r.appendChild(p); r.appendChild(u); r.appendChild(del);
    host.appendChild(r);
  });
}
/* ตารางเทียบ "ค่าเที่ยวตามที่ใส่จริง" กับ "ถ้าใช้เรตใหม่" ต่อคนขับ — ใช้ในหน้าตั้งค่า (ลองคิดย้อนหลัง) และสรุปสิ้นเดือน */
function rvCmpHtml(m){
  var list=DB.job.filter(function(j){ return ym(j.date)===m && j.status==="done" && j.priced; });
  var worked={}; DB.job.forEach(function(j){ if(ym(j.date)===m && !isCompanyJob(j)) worked[j.emp]=1; });
  var drv=DB.emp.filter(function(e){ return isDriver(e) && worked[e.id]; })
                .sort(function(a,b){ return (a.name||"").localeCompare(b.name||"","th"); });
  var h='<thead><tr><th>คนขับ</th><th class="r">ตามที่ใส่จริง</th><th class="r">ถ้าใช้เรตใหม่</th><th class="r">+ เบี้ยเลี้ยง</th><th class="r">ค่าแรงรวม (เรตใหม่)</th></tr></thead><tbody>';
  var tO=0,tN=0;
  drv.forEach(function(e){
    var L=list.filter(function(j){ return j.emp===e.id; });
    var o=0,n=0; L.forEach(function(j){ o+=payOf(j); n+=rvSimPay(j); });
    var al=allowOf(e.id,m), tot=n+al, rg=rvRange(e.id,m), flag="";
    if(tot<rg.min && m<ym(today())) flag=' <span class="pill t4">ต่ำกว่า '+baht(rg.min)+'</span>';
    else if(tot>rg.max) flag=' <span class="pill t4">เกิน '+baht(rg.max)+'</span>';
    tO+=o; tN+=n;
    h+='<tr><td>'+esc(e.name)+'</td><td class="r num">'+baht(o)+'</td><td class="r num">'+baht(n)+
       ' <span class="hint">('+(n-o>=0?"+":"")+baht(n-o)+')</span></td><td class="r num">'+baht(al)+
       '</td><td class="r num" style="font-weight:600">'+baht(tot)+flag+'</td></tr>';
  });
  if(!drv.length) h+='<tr><td colspan="5" style="color:var(--ink3)">ไม่มีงานในเดือนนี้</td></tr>';
  return h+'</tbody><tfoot><tr><td>รวม</td><td class="r num">'+baht(tO)+'</td><td class="r num">'+baht(tN)+'</td><td></td><td></td></tr></tfoot>';
}
var RV_SIMNOTE="ลองคิดอย่างเดียว ไม่แก้ราคางานจริง · ใช้ระยะตามถนนของงาน (ยังไม่ตัดงานที่หมุดไม่ตรงสถานที่) · งานคิดเป็นรอบใช้ยอดเดิม";
function rvPaintSim(){
  var m=$("rvSimM").value; if(!m) return;
  var saved=DB.set.rv2; DB.set.rv2=rv2Clean(RV_EDIT)||saved;   /* ลองด้วยค่าที่กำลังแก้ ยังไม่บันทึก */
  try{ $("rvSim").innerHTML=rvCmpHtml(m); $("rvSimNote").textContent=RV_SIMNOTE; }
  finally { DB.set.rv2=saved; }
}
/* หน้าสรุปสิ้นเดือน (เจ้าของ) — ช่วงทดลองคู่กัน ให้เห็นทุกเดือนว่าเรตใหม่จะต่างจากที่จ่ายจริงเท่าไหร่ */
function rvPaintCmp(m){
  var host=$("monCmp"); if(!host) return;
  if(!isOwner(me) || rv2().mode==="live"){ host.className="hidden"; host.innerHTML=""; return; }
  host.className="card pad";
  host.innerHTML='<div style="font-weight:600">เทียบเรตเดิม – เรตใหม่ · '+fmtMonth(m)+' <span class="pill t4">ทดลองคู่กัน</span></div>'+
    '<p class="hint" style="margin:4px 0 8px">ช่องซ้าย = ยอดตามราคาที่ยืนยันจริง (ใช้จ่ายเงิน) · ช่องขวา = ถ้าทุกใบใช้เรตใหม่ · เห็นเฉพาะเจ้าของ</p>'+
    '<div class="tablewrap"><table class="stk">'+rvCmpHtml(m)+'</table></div><p class="hint" style="margin:6px 0 0">'+RV_SIMNOTE+'</p>';
}
/* ช่วงค่าแรงของคนนี้ในเดือน m — เดือนที่จบแล้วและคนนั้นเริ่มงานกลางเดือน = คิดตามสัดส่วนวันเหมือนเบี้ยเลี้ยง
   เดือนที่ยังไม่จบ = ใช้ช่วงเต็ม (allowDays ของเดือนนี้คือ "วันที่ผ่านไป" ถ้าเอามาหารจะเตือนเกินเพดานมั่ว) */
function rvRange(empId,m){
  var R=rv2(), den=allowDen(m), d=(m<ym(today())) ? allowDays(m,empId) : den, f=Math.min(1, d/den);
  return {min:Math.round(R.payMin*f), max:Math.round(R.payMax*f), part:f<1, days:d};
}
function rvSaveSettings(){
  if(!isOwner(me)){ toast("ต้องให้เจ้าของเป็นคนตั้งเรต"); return; }
  RV_EDIT.from=$("rvFrom").value||RV2_DEF.from;
  RV_EDIT.mode=$("rvMode").value==="live" ? "live" : "trial";
  RV_EDIT.payMin=parseFloat($("rvMin").value)||0;
  RV_EDIT.payMax=parseFloat($("rvMax").value)||0;
  var c=rv2Clean(RV_EDIT);
  if(!c.bands.length){ toast("ต้องมีอย่างน้อย 1 ขั้น"); return; }
  if(c.payMax && c.payMin>c.payMax){ toast("ขั้นต่ำต้องไม่เกินเพดาน"); return; }
  var dup={}, bad="";
  c.rounds.forEach(function(r){ if(dup[r.label]) bad=r.label; dup[r.label]=1; });
  if(bad){ toast("งาน \""+bad+"\" ซ้ำในรายการคิดเป็นรอบ"); return; }
  DB.set.rv2=c; save(); toast("บันทึกเรตแล้ว"); rvPaintSettings();
}

/* ---------- กล่องในการ์ดรอใส่ราคา ----------
   คืน {box, apply(label), state()} — apply() เรียกซ้ำได้ทุกครั้งที่ชื่องานเปลี่ยน
   setPrice(v) = เติมช่องค่าเที่ยว (คนเรียกส่งฟังก์ชันมา เพื่อไม่ผูกกับโครงฟอร์ม) */
function rvCard(j, setPrice){
  var box=document.createElement("div"); box.className="rvbox hidden";
  var st={kind:"off"}, rounds=null, used=false, picked=null, open=false;
  function live(){ return rv2().mode==="live"; }
  function line(a,b){ return '<div class="rvl"><span>'+a+'</span><b>'+b+'</b></div>'; }
  function pname(p){ return p ? "📍 "+esc(p.name) : "❓ ไม่ตรงสถานที่"; }
  function useBtn(v, txt){ return '<div class="row" style="margin-top:6px"><button class="btn sm '+(used?'ghost':'primary')+'" type="button" data-rvuse="'+v+'">'+(used?'✓ ใช้เรตใหม่แล้ว '+baht(v):txt)+'</button></div>'; }
  /* ตารางเรตในการ์ด: ขั้นที่ตรงระยะ = สีส้ม · แตะ = ใส่ราคานั้น (ไม่ทับราคาของชื่องานในสมุด) · มือถือโชว์ 3 ขั้นใกล้ระยะจริง กดกางครบได้ */
  function bandsHtml(){
    var B=rv2().bands, lo=0, km=(st.leg && !st.noroad) ? st.leg.km : null, hit=-1;
    if(!B.length) return "";
    B.forEach(function(b,i){ if(hit<0 && km!=null && km<=b.to) hit=i; });
    var mid = km==null ? -9 : Math.min(B.length-2, Math.max(1, hit<0 ? B.length-1 : hit)), h="";
    B.forEach(function(b,i){
      var p=rvCap({from:lo, to:b.to, price:b.price}, j, st.lab).price;
      h+='<button type="button" class="'+(i===hit?'on':'')+(B.length>3 && Math.abs(i-mid)>1?' far':'')+(picked===i?' pick':'')+'" data-rvpick="'+i+'" data-p="'+p+'">'+bandTxt({from:lo,to:b.to})+'<b>'+baht(p)+'</b></button>';
      lo=b.to;
    });
    return '<div class="rvk'+(open?' open':'')+'">'+h+'</div>'+(B.length>3?'<button type="button" class="rvmore" data-rvmore="1">'+(open?'ย่อเก็บ ▴':'ดูเรตทั้งหมด ▾')+'</button>':'');
  }
  function roadHtml(){
    if(st.noroad){
      var w=rnState(j), far="ตอนนี้มีแค่ระยะเส้นตรง "+kmTxt(st.leg.km)+" กม.";
      return w==="wait" ? '<div>⏳ <b>กำลังคิดระยะถนน…</b><div class="hint">ยังไม่เสนอราคาตามระยะ เพราะ'+far+'</div></div>'
        : '<div>⚠️ <b>ยังไม่ได้ระยะถนน</b><div class="hint">'+far+' (ถนนจริงมักไกลกว่า) จึงไม่เสนอราคาตามระยะ — ระบบจะลองคิดให้ใหม่เอง</div>'+(w==="fail"?'<button type="button" class="btn sm ghost" data-rvagain="1" style="margin-top:6px">ลองคิดอีกครั้ง</button>':'')+'</div>';
    }
    return st.leg ? line(st.leg.stops ? "ระยะขาไปส่ง (ประมาณ · ตัดจุดแวะออก)" : "ระยะตามถนน", kmTxt(st.leg.km)+" กม.") : "";
  }
  function paint(){
    box.classList.toggle("hidden", st.kind==="off");
    box.classList.toggle("q", st.kind==="noplace" || st.kind==="far" || st.kind==="nokm" || st.kind==="noroad");
    var h='<div style="font-weight:600; margin-bottom:4px">💰 เรตใหม่ '+(live()?'<span class="hint">(ใช้ตั้งแต่ '+fmtDate(rv2().from)+')</span>':'<span class="pill t4">ทดลองคู่กับเรตเดิม</span>')+'</div>';
    if(st.kind==="round"){
      h+='<div class="rvrow"><label class="f" style="width:150px">จำนวนรอบ<input type="number" min="1" max="200" step="1" data-rvn="1" value="'+(rounds||"")+'" placeholder="เช่น 12"></label>'+
         '<span>× '+baht(st.rate)+' บาท/รอบ</span></div>'+
         '<div class="hint" data-rvt="1"></div><div data-rvb="1"></div>';
    } else if(st.kind==="band"){
      h+=line("ต้นทาง", pname(st.ps))+line("ปลายทาง", pname(st.pe))+
         roadHtml()+
         line("ขั้น "+bandTxt(st.band), baht(st.price)+" บาท")+(st.band.cap ? '<div class="hint">อิฐบล็อก สูงสุด '+baht(RV_BLOCK_CAP)+' บาท (ตามตารางระยะ = '+baht(st.band.orig)+')</div>' : '')+
         (live() ? '<div class="hint">ใส่ให้แล้ว ตรวจแล้วกดยืนยันได้เลย</div>'
                 : useBtn(st.price, 'ใช้ราคาเรตใหม่ '+baht(st.price))+(used?'':'<div class="hint">ช่องค่าเที่ยวตอนนี้ = ราคาแบบเดิม · กดปุ่มถ้าจะใช้เรตใหม่</div>'));
    } else if(st.kind==="noplace"){
      h+=line("ต้นทาง", pname(st.ps))+line("ปลายทาง", pname(st.pe))+
         '<div class="hint" style="margin-top:4px"><b>ระบบไม่คิดราคาให้ เพราะหมุดไม่ตรงสถานที่ในสมุด</b> — ตั้งชื่อสถานที่ในหน้าตั้งค่า หรือแก้พิกัด แล้วระบบจะคิดให้เอง'+
         (st.band ? '<br>ถ้าเชื่อหมุดของคนขับ: '+kmTxt(st.leg.km)+' กม. → ขั้น '+bandTxt(st.band)+' = '+baht(st.band.price)+' บาท' : '')+'</div>'+
         (st.band ? useBtn(st.band.price, 'ใช้ราคา '+baht(st.band.price)+' (ตามหมุดคนขับ)') : '');
    } else if(st.kind==="far"){
      h+=roadHtml()+'<div class="hint">ไกลเกินตาราง (เกิน '+rv2().bands[rv2().bands.length-1].to+' กม.) — ใส่ราคาเอง</div>';
    } else if(st.kind==="book"){
      var bu=st.rate.unit||"เที่ยว";
      h+=roadHtml()+line("ราคาของชื่องานนี้", baht(st.rate.price)+" บาท/"+esc(bu))+
         (st.newp!=null ? line("เรตตามระยะ ขั้น "+bandTxt(st.band), baht(st.newp)+" บาท "+(st.newp>st.rate.price?'(แพงกว่า)':st.newp<st.rate.price?'(ถูกกว่า)':'✓ ตรงกัน')) : '')+
         (st.band0==="far" ? '<div class="hint">ไกลเกินตารางเรต</div>' : '')+
         /* [stated 11 พ.ย. 2569 เจ้าของ: "...ต้องแก้เป็นราคาใหม่เองทุกครั้ง"] + [14 ธ.ค. 69] เรตตามระยะไม่เท่าราคาชื่องาน = มีปุ่มกดใช้เอง (ไม่เขียนทับสมุด — ดูบรรทัด r.price ใน confirm) */
         (st.newp!=null && st.newp!==st.rate.price ? useBtn(st.newp, 'ใช้เรตตามระยะ '+baht(st.newp)+' แทน') : '');
    } else if(st.kind==="noroad"){
      h+=roadHtml();
    } else if(st.kind==="nokm"){
      h+='<div class="hint">ยังไม่มีระยะทาง (พิกัดไม่ครบ) — ใส่ราคาเอง</div>';
    }
    if(st.kind!=="round" && st.kind!=="off") h+=bandsHtml();
    box.innerHTML=h;
    var n=box.querySelector("[data-rvn]");
    if(n){
      var t=box.querySelector("[data-rvt]"), bb=box.querySelector("[data-rvb]");
      var upd=function(){
        var was=rounds;
        rounds=Math.max(0, parseInt(n.value,10)||0);
        if(was!==rounds && !live()) used=false;
        var tot=rounds*st.rate;
        if(live()){
          t.innerHTML = rounds ? (rounds+' รอบ × '+baht(st.rate)+' = <b>'+baht(tot)+' บาท</b> (ใส่ในช่องค่าเที่ยวให้แล้ว)') : 'กรอกจำนวนรอบ แล้วระบบคูณให้';
          used = rounds>0; setPrice(rounds ? tot : "");   /* ตั้ง used ก่อน — setPrice → calc → กล่องเตือนอ่านสถานะนี้ */
        } else {
          t.innerHTML = rounds ? (rounds+' รอบ × '+baht(st.rate)+' = <b>'+baht(tot)+' บาท</b>') : 'กรอกจำนวนรอบ แล้วระบบคูณให้';
          bb.innerHTML = rounds ? useBtn(tot, 'ใช้ '+baht(tot)+' (เรตใหม่)') : '';
          wire();
        }
      };
      n.oninput=upd; upd();
    }
    wire();
  }
  function wire(){
    box.querySelectorAll("[data-rvpick]").forEach(function(u){
      u.onclick=function(){ var v=parseFloat(u.getAttribute("data-p"))||0; picked=+u.getAttribute("data-rvpick"); used=true; setPrice(v); paint(); };
    });
    var mo=box.querySelector("[data-rvmore]"); if(mo) mo.onclick=function(){ open=!open; paint(); };
    var ag=box.querySelector("[data-rvagain]"); if(ag) ag.onclick=function(){ delete RNOW[rnKey(j)]; rnState(j); rnCard(j.id); };
    box.querySelectorAll("[data-rvuse]").forEach(function(u){
      u.onclick=function(){
        var v=parseFloat(u.getAttribute("data-rvuse"))||0;
        used=true; picked=null; setPrice(v); toast("ใส่ "+baht(v)+" บาทแล้ว ตรวจแล้วกดยืนยัน");
        var keep=rounds; paint(); if(keep!=null){ var n=box.querySelector("[data-rvn]"); if(n && !n.value) n.value=keep; }
      };
    });
  }
  return {
    box: box,
    /* keep = ระยะถนนเพิ่งมา แต่เจ้าของพิมพ์/เลือกราคาไว้แล้ว → อัปเดตกล่องอย่างเดียว ไม่แตะช่องราคา */
    apply: function(label, keep){
      var was=used;
      st=rvSuggest(j, label); used=false; if(!keep) picked=null;
      st.lab=label;
      /* 26 ธ.ค. 69: ยังไม่มีระยะถนน = ห้ามเสนอราคาจากระยะเส้นตรง (สั้นกว่าจริง → ได้ขั้นถูกเกินไป) */
      if((st.kind==="band" || st.kind==="noplace" || st.kind==="far") && !st.leg.road){ st={kind:"noroad", noroad:true, leg:st.leg, lab:label}; }
      /* [stated 3 พ.ย. 2569 เจ้าของ: "เกือบทุกงานจ่ายแพงขึ้น"] งานที่มีราคาในสมุดแล้ว เรตใหม่ห้ามเสนอแพงกว่าราคาเดิม */
      /* [stated 14 ธ.ค. 69 คุณหลิง: "เลือกชื่องานแล้วราคาเปลี่ยนตามเสมอ"] ชื่องานที่มีราคาในสมุด = ราคาของชื่องานชนะเสมอ
         เดิม: เรตตามระยะถูกกว่าสมุด → เขียนทับช่องค่าเที่ยวเงียบๆ (ส่งบล็อก กุดจับ 57.4 กม. = ขั้น 46–70 = 250 ทับ 500 ของชื่องาน 13 ธ.ค.)
         ตอนนี้: ช่องค่าเที่ยว = ราคาของชื่องาน (suggest()/guessRate เติมไว้แล้ว ไม่แตะซ้ำ) · เรตตามระยะเหลือเป็นปุ่มให้กดเองถ้าจะใช้ */
      var bk=findRate(j.type, label!=null ? label : j.label), bp=(st.kind==="band") ? st.price : (st.kind==="noplace" && st.band ? st.band.price : null);
      if(bk && bk.price>0 && st.kind!=="round" && st.kind!=="off") st={kind:"book", rate:bk, newp:bp, leg:st.leg||null, band:st.band||null, noroad:st.noroad===true, lab:label, band0:st.kind};
      /* งานแบบรอบ: ราคาต่อรอบ = ราคาของชื่องานในสมุด (ถ้ามี · หน่วยเที่ยว) — ตารางรอบในหน้าตั้งค่าบอกแค่ว่าชื่อนี้คิดเป็นรอบ */
      if(st.kind==="round" && bk && bk.price>0 && (bk.unit||"เที่ยว")==="เที่ยว") st.rate=bk.price;
      if(keep) used=was;
      else if(st.kind==="band" && live()){ setPrice(st.price); used=true; }
      paint();
    },
    state: function(){ return {kind:st.kind, rate:st.rate, rounds:rounds, used:used, noroad:st.noroad===true}; },
    off: function(){ st={kind:"off"}; paint(); },
    /* เจ้าของพิมพ์ราคาเอง = ราคาไม่ได้มาจากปุ่มเรตแล้ว (ตอนยืนยันจะได้อัปเดตสมุดตามจริง และกล่องเตือนบอกถูก) */
    unuse: function(){ if(used && st.kind!=="round"){ used=false; picked=null; paint(); } }
  };
}
/* ---------- เตือนช่วงค่าแรงในสรุปสิ้นเดือน (เจ้าของเท่านั้น) ---------- */
function rvPaintMonth(m, drivers, list){
  var host=$("monRange"); if(!host) return;
  if(!isOwner(me) || m < rv2().from.slice(0,7)){ host.classList.add("hidden"); host.innerHTML=""; return; }
  var cur=ym(today()), done=(m<cur), out=[];
  drivers.forEach(function(e){
    var L=list.filter(function(j){ return j.emp===e.id; });
    var tot=sumPay(L)+allowOf(e.id,m), rg=rvRange(e.id,m);
    if(tot>rg.max) out.push('⚠️ <b>'+esc(e.name)+'</b> ค่าแรงรวม '+baht(tot)+' <b>เกินเพดาน '+baht(rg.max)+'</b>'+(rg.part?' (คิดตามสัดส่วน '+rg.days+' วัน)':'')+' — ตรวจว่างานเยอะจริงหรือราคาผิด');
    else if(done && tot<rg.min) out.push('⚠️ <b>'+esc(e.name)+'</b> ค่าแรงรวม '+baht(tot)+' <b>ต่ำกว่าขั้นต่ำ '+baht(rg.min)+'</b>'+(rg.part?' (คิดตามสัดส่วน '+rg.days+' วัน)':'')+' · ขาด '+baht(rg.min-tot));
  });
  var R=rv2();
  host.className="card pad"; host.style.background=out.length?"var(--warn-soft)":"";
  host.innerHTML='<div style="font-weight:600">ช่วงค่าแรงต่อเดือน '+baht(R.payMin)+'–'+baht(R.payMax)+' <span class="hint">(ค่าเที่ยว+เบี้ยเลี้ยง · เห็นเฉพาะเจ้าของ · เตือนอย่างเดียว)</span></div>'+
    (out.length ? '<div class="stack" style="gap:4px; margin-top:6px">'+out.map(function(x){ return '<div>'+x+'</div>'; }).join("")+'</div>'
                : '<div class="hint" style="margin-top:4px">'+(done?'ทุกคนอยู่ในช่วง':'เดือนนี้ยังไม่จบ — เตือนขั้นต่ำเมื่อจบเดือน · ตอนนี้ยังไม่มีใครเกินเพดาน')+'</div>');
}

/* [stated 28 ธ.ค. 69 คุณหลิง] "งานรออนุมัติ อยากให้เรียงจากงานเก่าสุดขึ้นก่อน" — เฉพาะหน้านี้ · sorted() กลางไม่แตะ (วันนี้/งานทั้งหมด ยังใหม่สุดก่อน) */
function waitSorted(){
  return waiting().sort(function(a,b){ return a.date!==b.date ? (a.date<b.date?-1:1) : (a.at||0)-(b.at||0); });
}
/* กดยืนยันราคาแล้วจออยู่ที่เดิม: ใบถัดไปขึ้นมาแทนตำแหน่งใบที่เพิ่งยืนยัน (เดิมเด้งขึ้นบนสุดทุกครั้ง) · ไม่มีใบถัดไป = ใบก่อนหน้า */
function waitNext(c){
  var n=c.nextElementSibling||c.previousElementSibling, id=n&&n.getAttribute("data-job"), top=c.getBoundingClientRect().top;
  return function(){
    if(!id || tab!=="wait") return;
    var e=$("waitList").querySelector('[data-job="'+id+'"]');
    if(e) window.scrollBy(0, e.getBoundingClientRect().top-Math.max(top, 70));   /* หัวการ์ดเลยขอบบนไปแล้ว = ให้เห็นหัวใบถัดไป */
  };
}
function renderWait(){
  renderPendBanner();
  var list=waitSorted();
  renderNightAsk("nightAsk2", list);   /* งานที่ยังไม่ปิด แต่คนขับแจ้งนอนหน้างานไว้ */
  var host=$("waitList"); host.innerHTML="";
  if(!list.length){ host.innerHTML='<div class="card pad hint">ไม่มีงานค้าง — ทุกงานมีค่าเที่ยวครบแล้ว</div>'; return; }
  var SUS=suspectAll();
  list.forEach(function(j){
    var c=document.createElement("div"); c.className="card pad stack"; c.style.marginBottom="12px";
    var head=document.createElement("div");
    head.innerHTML=
      '<div class="jt">'+noTag(j)+esc(jobTitle(j))+'</div>' + noteLine(j) +
      '<div class="meta"><span class="pill '+TYPE_PILL[j.type]+'">'+TYPE_LABEL[j.type]+'</span>' +
      '<span>'+emp(j.emp).name+'</span>'+plateChip(j) +
      '<span class="num">'+fmtDate(j.date)+'</span>' +
      (kmText(j)?'<span class="num" data-wkm="1">'+kmText(j)+'</span>':'') +
      (j.nights?'<span>🌙 '+(j.sleepOk==="yes"?'ยืนยันค้างคืนแล้ว ':'คนขับแจ้งค้าง ')+j.nights+' คืน</span>':'') +
      (j.bill?'<span>บิล '+esc(j.bill)+'</span>':'') +
      (j.start&&j.start.lat!=null&&j.end&&j.end.lat!=null?'<a class="geo" target="_blank" rel="noopener" href="'+mapsRoute(j.start,j.end)+'">🗺️ เส้นทาง</a>':'') +
      '</div>';
    var isSus=fixBadges(j, head, c, SUS);
    c.appendChild(head);
    /* มีคำแจ้งนอนหน้างานค้างอยู่ = เห็นก่อนใส่ราคา · ตอบแล้วเติมจำนวนคืนในช่องให้ตรงกันทันที */
    if(isOwner(me) && sleepWait(j)) c.appendChild(sleepBox(j, function(ok){ var ni=c.querySelector("[data-nin]"); if(ni){ ni.value=ok?Math.max(1, parseInt(ni.value,10)||0):0; if(ni.oninput) ni.oninput(); } }));
    var pics=coverShots(j);
    if(pics.length){ var cc=document.createElement("div"); cc.className="car"; c.appendChild(cc); carousel(cc,pics,null,null); }
    /* ระยะทางผิดตั้งแต่ตรงนี้ = เดาราคางานเดิมไม่ได้ จึงให้แก้พิกัดได้จากหน้านี้เลย (v23) */
    if(canReqFix(j)){
      var fpan=document.createElement("div"); fpan.className="jobedit hidden";
      var fbar=document.createElement("div"); fbar.className="row";
      var fbtn=document.createElement("button"); fbtn.className="btn sm ghost";
      var fpd=fixPending(j);
      if(fpd){ fbtn.disabled=true; fbtn.textContent="⏳ ขอแก้พิกัดแล้ว รออนุมัติ"; }
      else {
        fbtn.textContent="📍 "+(isOwner(me)?"แก้พิกัด":"ขอแก้พิกัด");
        if(isSus) fbtn.className+=" suspfix";
        fbtn.onclick=function(){
          if(!fpan.classList.contains("hidden")){ fpan.classList.add("hidden"); fpan.innerHTML=""; return; }
          fpan.classList.remove("hidden"); buildFixReq(j, fpan);
        };
      }
      fbar.appendChild(fbtn); c.appendChild(fbar); c.appendChild(fpan);
    }
    if(canSwapPhoto(j)){
      var spn=document.createElement("div"); spn.className="jobedit hidden";
      var sbr=document.createElement("div"); sbr.className="row";
      var sbt=document.createElement("button"); sbt.className="btn sm ghost"; sbt.textContent=swapBtnLabel();
      sbt.onclick=function(){
        if(!spn.classList.contains("hidden")){ spn.classList.add("hidden"); spn.innerHTML=""; return; }
        spn.classList.remove("hidden"); buildSwapPhoto("job", j, spn);
      };
      sbr.appendChild(sbt); c.appendChild(sbr); c.appendChild(spn);
    }
    var form=document.createElement("div"); form.className="row"; form.style.alignItems="flex-end";
    var nf=jobNameField(j.type, j.label, "ชื่องาน (เลือกงานเดิมแล้วราคาเด้งมาให้)", true);
    var lab=nf.box; lab.style.flex="2"; lab.style.minWidth="210px";
    /* [stated 3 พ.ย. 2569] แก้ประเภทงานได้จากหน้ารอใส่ราคา (รับ/ส่ง/อื่นๆ) — เดิมต้องยืนยันราคาก่อนแล้วไปกดแก้ไข
       ยังไม่เขียนลงงานจนกดยืนยันราคา · ระหว่างนี้คำนวณราคาเสนอด้วยประเภทใหม่ชั่วคราว */
    var labT=null, tSel=null, tWarn=null;
    if(j.type==="ส่งสินค้า" || j.type==="รับสินค้า" || j.type==="อื่นๆ"){
      labT=document.createElement("label"); labT.className="f"; labT.style.width="140px";
      labT.innerHTML='ประเภทงาน<select><option value="ส่งสินค้า">ส่งสินค้า</option><option value="รับสินค้า">รับสินค้า</option><option value="อื่นๆ">อื่นๆ</option></select>';
      tSel=labT.querySelector("select"); tSel.value=j.type;
      tWarn=document.createElement("div"); tWarn.className="hint"; tWarn.style.width="100%";
    }
    function asType(fn){
      if(!tSel || tSel.value===j.type) return fn();
      var o=j.type, od=j.dest; j.type=tSel.value; if(j.type!=="รับสินค้า") j.dest="";
      try{ return fn(); } finally { j.type=o; j.dest=od; }
    }
    var lab2=document.createElement("label"); lab2.className="f"; lab2.style.width="150px";
    lab2.innerHTML='ค่าเที่ยว (บาท)<input type="number" step="50" min="0" placeholder="0">';
    var pin=lab2.querySelector("input");

    /* วิธีคิดเงิน 3 แบบ — เจ้าของเลือกเอง เพราะงานท่าทรายตกลงกันเป็นงานๆ ไม่มีกฎตายตัว */
    var labM=document.createElement("label"); labM.className="f"; labM.style.width="140px";
    labM.innerHTML='วิธีคิด<select><option value="เที่ยว">เหมาต่อเที่ยว</option>' +
                   '<option value="วัน">คิดเป็นวัน</option><option value="คิว">คิดเป็นคิว</option></select>';
    var mSel=labM.querySelector("select");
    mSel.value=j.payMode||"เที่ยว";

    var labQ=document.createElement("label"); labQ.className="f"; labQ.style.width="130px";
    labQ.innerHTML='จำนวน<input type="number" min="0" step="0.001" placeholder="0">';
    var qin=labQ.querySelector("input");
    qin.value = (j.payMode==="วัน") ? (j.days||1) : (j.qty!=null ? j.qty : "");

    var labN=document.createElement("label"); labN.className="f"; labN.style.width="110px";
    labN.innerHTML='ค้างคืน (คืน)<input type="number" data-nin="1" min="0" max="30" step="1" value="'+(j.nights||0)+'">';
    var nin=labN.querySelector("input");
    var labR=document.createElement("label"); labR.className="f"; labR.style.width="140px";
    labR.innerHTML='คืนละ (บาท)<input type="number" min="0" step="50" value="'+nightRate(j)+'">';
    var rin=labR.querySelector("input");

    var sug=document.createElement("div"); sug.className="hint"; sug.style.width="100%";
    var tot=document.createElement("div"); tot.className="hint"; tot.style.width="100%";
    var wbx=null, win=null;   /* ค่ารอคิว (v42) — มีเฉพาะงานที่คนขับกดรอคิวโรงโม่ */
    function unitWord(){ return mSel.value==="วัน" ? "วัน" : (mSel.value==="คิว" ? "คิว" : "เที่ยว"); }
    function calc(){
      var per = mSel.value!=="เที่ยว";
      labQ.style.display = per ? "" : "none";
      labQ.firstChild.nodeValue = mSel.value==="วัน" ? "จำนวนวัน" : "จำนวนคิว";
      lab2.firstChild.nodeValue = per ? ("บาทต่อ"+unitWord()) : "ค่าเที่ยว (บาท)";
      var n=parseInt(nin.value,10)||0, rr=parseFloat(rin.value)||0, pv=parseFloat(pin.value)||0;
      var q = per ? (parseFloat(qin.value)||0) : 1;
      var base = per ? pv*q : pv;
      labR.style.display = n>0 ? "" : "none";
      var wv = win ? Math.max(0, parseFloat(win.value)||0) : 0;
      tot.innerHTML='<b style="color:var(--ink); font-size:15px">รวมจ่ายงานนี้ '+baht(base+n*rr+stopsPay(j)+wv)+' บาท</b>' +
        (stopsPay(j) ? ' &nbsp;+ ค่าแวะ '+baht(stopsPay(j)) : '') + (wv ? ' &nbsp;+ ค่ารอ '+baht(wv) : '') +
        (per ? ' &nbsp;('+baht(pv)+' × '+q+' '+unitWord()+' = '+baht(base)+')' : '') +
        (n>0 ? ' &nbsp;+ ค้างคืน '+n+' × '+baht(rr)+' = '+baht(n*rr) : '');
      paintMis();
    }
    /* [stated 14 ธ.ค. 69 คุณหลิง] ราคาในช่องไม่ตรงกับราคาของชื่องาน = เตือนชัดๆ ใต้ฟอร์ม + ปุ่มยืนยันต้องกดสองครั้ง (ยังแก้ราคาเองได้)
       ไม่เตือน: ชื่องานยังไม่มีราคาในสมุด · งานคิดเป็นรอบที่ราคา = จำนวนรอบ × ราคาต่อรอบ
       คีย์ยืนยันรวม "สมุดจะเปลี่ยนไหม" — ผลต่อสมุดเปลี่ยนหลังกดครั้งแรก = ต้องกดสองครั้งใหม่ */
    var pw=document.createElement("div"); pw.className="hint hidden"; pw.style.cssText="width:100%; background:var(--warn-soft); border-radius:10px; padding:8px 10px; color:var(--ink)";
    /* ราคาในช่อง = ค่าเที่ยวเหมาตามกติกา (วันนั้นลงงานทั่วไป) → เป็นราคาเฉพาะวัน ห้ามเขียนลงสมุดราคาของชื่องาน */
    function isFlat(v, m){ return typeof flatW==="number" && flatW>0 && v===flatW && m==="เที่ยว"; }
    function bookMis(){
      var lbl=nf.get(); if(!lbl) return null;
      var r=findRate(tSel ? tSel.value : j.type, lbl); if(!r || !(r.price>0)) return null;
      var rs=(typeof rvc!=="undefined" && rvc) ? rvc.state() : null;
      var v=parseFloat(pin.value)||0, m=mSel.value, u=r.unit||"เที่ยว";
      if(v===r.price && m===u) return null;
      if(isFlat(v, m)) return null;   /* [stated 14 ธ.ค. 69 คุณหลิง] วันลงงานทั่วไป + ออกส่งของ/รับหินใกล้ๆ = ได้เหมา 50 ถูกต้องแล้ว ไม่ต้องเตือน */
      if(rs && rs.kind==="round" && rs.used && rs.rounds>0 && m==="เที่ยว" && u==="เที่ยว" && r.price===rs.rate && v===rs.rounds*rs.rate) return null;   /* ราคา = รอบ × ราคาต่อรอบของชื่องาน จริง */
      var K=!!(rs && rs.used && (rs.kind==="book" || (rs.kind==="round" && m==="เที่ยว")));   /* ตรงกับเงื่อนไขเขียนสมุดใน ok.onclick: ใช้ปุ่มเรต = ไม่ทับ · งานรอบ = จำราคาต่อรอบ */
      return {r:r, v:v, m:m, u:u, keep:K, rnd:(rs && rs.kind==="round" && rs.used && m==="เที่ยว") ? rs.rate : null, key:v+"|"+m+"|"+lbl+"|"+(K ? "keep" : "book")+"|"+r.price+"|"+u};   /* ราคาในสมุดเปลี่ยนระหว่างกด (อีกเครื่องแก้) = ต้องกดสองครั้งใหม่ */
    }
    function paintMis(){
      var x=bookMis();
      pw.classList.toggle("hidden", !x);
      pw.innerHTML = x ? ('⚠️ <b>ราคาในช่อง '+baht(x.v)+' บาท/'+esc(x.m)+' ไม่ตรงกับราคาของชื่องาน</b> "'+esc(x.r.label)+'" = <b>'+baht(x.r.price)+' บาท/'+esc(x.u)+'</b>'+
        '<br>'+(x.rnd!=null ? 'สมุดจำราคาต่อรอบ '+baht(x.rnd)+' บาท' : x.keep ? 'ราคาของชื่องานในสมุดไม่เปลี่ยน' : 'ถ้ายืนยัน ราคาของชื่องานนี้ในสมุดจะเปลี่ยนเป็น '+baht(x.v)+' บาท/'+esc(x.m)+' ด้วย')+
        ' · ตรวจแล้วกด "ยืนยันราคา" สองครั้ง') : "";
      if(ok && ok.getAttribute("data-mis") && (!x || ok.getAttribute("data-mis")!==x.key)){ ok.removeAttribute("data-mis"); }
      paintOk();
    }
    /* ปุ่มยืนยันบอกราคา · ระหว่างรอระยะถนน = พักปุ่มไว้ (กดข้ามได้) — เฉพาะงานที่คิดราคาตามระยะ */
    function held(){ if(!rvc.state().noroad || rnState(j)!=="wait") return false; var r=RNOW[rnKey(j)]; return !!r && !r.skip && Date.now()-r.at<RNOW_MS; }
    function paintOk(){
      if(!ok || ok.getAttribute("data-mis")) return;
      var h=held(), v=parseFloat(pin.value)||0;
      ok.disabled=h; okNow.classList.toggle("hidden", !h);
      ok.textContent = h ? "รอระยะถนนก่อน" : "ยืนยันราคา"+(v>0 ? " "+baht(v)+" บาท"+(mSel.value!=="เที่ยว"?"/"+unitWord():"") : "");
    }
    /* picked = เจ้าของเพิ่งเลือกงานเดิมจากช่องเลือก → ทับราคาที่ค้างอยู่ได้เลย
       ถ้าแค่พิมพ์ชื่อเอง ยังคงพฤติกรรมเดิมคือเติมให้เฉพาะตอนช่องราคายังว่าง
       Why แยกสองกรณี: การ "เลือก" คือเจตนาชัดว่าจะเอาราคานั้น ส่วนการพิมพ์อาจแค่แก้ตัวสะกด */
    function suggest(picked){
      var lbl=nf.get(), r = picked || findRate(j.type, lbl);
      var fl = (typeof flatW==="number" && flatW>0);   /* วันลงงานทั่วไป = ค่าเที่ยวเหมา เลือกชื่องานแล้วราคายังเป็นเหมา (14 ธ.ค. 69) */
      if(r && fl){
        sug.innerHTML='วันนี้ '+esc(emp(j.emp).name)+' ลงงานทั่วไปด้วย → <b>ค่าเที่ยวเหมา '+baht(flatW)+' บาท</b> (ใส่ให้แล้ว กดยืนยันได้เลย) · ชื่องานนี้ปกติ '+baht(r.price)+' บาท/'+esc(r.unit||"เที่ยว");
        pin.value=flatW; mSel.value="เที่ยว";
      }
      else if(r){
        var w=rateWhat(r);
        sug.textContent="เคยคิดงานนี้ไว้ "+baht(r.price)+" บาท/"+(r.unit||"เที่ยว") +
                        (w?" · ปกติ "+w:"") + " (แก้ล่าสุด "+fmtDate(r.at)+")";
        if(picked || !pin.value){ pin.value=r.price; mSel.value=r.unit||"เที่ยว"; }
      }
      else sug.textContent = lbl ? "งานใหม่ ยังไม่เคยคิดราคา"
                                 : "เลือกงานเดิม หรือกด ＋ พิมพ์ชื่องานใหม่ เพื่อให้ระบบจำราคาไว้ใช้ครั้งหน้า";
      calc();
    }
    /* เรตใหม่ (rv2) — วางไว้ใต้ฟอร์ม เติมราคาตามระยะ/รอบให้ */
    var rvc=rvCard(j, function(v){ pin.value=v; mSel.value="เที่ยว"; calc(); });
    nf.onPick(function(r){ asType(function(){ suggest(r); if(flatW===null) rvc.apply(nf.get()); }); });
    pin.oninput=function(){ rvc.unuse(); calc(); }; nin.oninput=calc; rin.oninput=calc;
    qin.oninput=calc; mSel.onchange=function(){ rvc.unuse(); calc(); };   /* เปลี่ยนวิธีคิดหลังกดปุ่มเรต = ไม่ใช่ราคาจากปุ่มแล้ว */
    suggest();
    /* งานที่เหมือนเดิม — ใส่ชื่องาน+ราคาให้เลย เจ้าของแค่ตรวจแล้วกดยืนยัน
       เติมเฉพาะใบที่ยังไม่มีชื่องาน และจับคู่ได้ชัดเจนใบเดียว (ดู guessRate)
       Why ยังต้องกดยืนยัน: ราคาผิดแล้วจ่ายผิดเงียบๆ แพงกว่าการกดปุ่มหนึ่งครั้งมาก */
    var g=guessRate(j);
    if(g && nf.set(g.rate.label)){
      pin.value=g.rate.price; mSel.value=g.rate.unit||"เที่ยว";
      if(mSel.value==="วัน" && !qin.value) qin.value=1;
      var gw=rateWhat(g.rate);
      sug.innerHTML='<b style="color:var(--ink)">งานเดิม: '+esc(g.rate.label)+'</b> · ' +
        baht(g.rate.price)+' บาท/'+esc(g.rate.unit||"เที่ยว")+
        ' <span class="pill t3">ระบบใส่ให้</span><br>' +
        (g.how==="place"
          ? 'จับคู่จากเส้นทาง 📍'+esc(g.ps.name)+' → 📍'+esc(g.pe.name)+' + สินค้า '+esc(j.mat||"")+' · เคยใช้ชื่องานนี้ '+g.n+' ใบ'
          : 'จับคู่จากสินค้า '+esc(j.mat||"")+' + ระยะเส้นตรง '+j.km.toFixed(1)+' กม. ใกล้กับงานเดิม '+g.n+' ใบ') +
        (gw && gw!==(j.mat||"") ? ' · ปกติ '+esc(gw) : '')+' — ตรวจแล้วกดยืนยันได้เลย';
      calc();
    }
    /* ลงงานทั่วไปทีหลังจะทำให้งานส่งใบนี้ค้างคิวอยู่ (ตอนปิดงานยังไม่เข้าเงื่อนไข)
       เสนอค่าเที่ยวเหมาให้ตรงนี้ เจ้าของกดยืนยันทีเดียวจบ ไม่ต้องจำเรตเอง */
    var flatW=flatTripFor(j);
    if(flatW===null) rvc.apply(nf.get());
    if(flatW!==null){
      sug.innerHTML = flatW>0
        ? ('วันนี้ '+esc(emp(j.emp).name)+' ลงงานทั่วไปด้วย → <b>ค่าเที่ยวเหมา '+baht(flatW)+' บาท</b> (ใส่ให้แล้ว กดยืนยันได้เลย)')
        : ('วันนี้คิดค่าเที่ยวเหมาไปแล้วในงานอื่น งานนี้ตามกติกาจึงเป็น 0');
      if(flatW>0){ pin.value=flatW; mSel.value="เที่ยว"; calc(); }
    }
    var ok=document.createElement("button"); ok.className="btn primary okwide"; ok.textContent="ยืนยันราคา";
    var okNow=document.createElement("button"); okNow.type="button"; okNow.className="oknow hidden"; okNow.textContent="ยืนยันเลยโดยไม่รอ";
    okNow.onclick=function(){ var r=RNOW[rnKey(j)]; if(r) r.skip=true; paintMis(); };
    ok.onclick=function(){
      if(held()) return;
      if(nf.ambig()){ toast("ชื่องานที่พิมพ์คล้ายหลายชื่อในสมุด (ต่างกันแค่ช่องว่าง) — เลือกจากรายการแทน", 5000); return; }
      var m=mSel.value, per=(m!=="เที่ยว");
      var v=parseFloat(pin.value);
      if(!v||v<=0){ toast(per?("กรอกราคาต่อ"+unitWord()+"ก่อน"):"กรอกค่าเที่ยวก่อน"); pin.focus(); return; }
      var q = per ? parseFloat(qin.value) : 1;
      /* ฐานข้อมูลกันไว้อีกชั้นด้วย constraint jobs_qty_chk แต่บอกตรงนี้ก่อนเข้าใจง่ายกว่า
         Why ต้องกัน: ถ้าจำนวนว่าง ยอดจะกลายเป็น 0 บาทเงียบๆ โดยดูเผินๆ เหมือนใส่ราคาแล้ว */
      if(per && (!q || q<=0)){ toast("กรอกจำนวน"+unitWord()+"ก่อน ไม่งั้นยอดจะเป็น 0"); qin.focus(); return; }
      var rvs0=rvc.state();
      if(rvs0.kind==="round" && rvs0.used && !(rvs0.rounds>0)){ toast("กรอกจำนวนรอบก่อน"); return; }   /* เช็กก่อนแก้ข้อมูลงาน (เดิมเช็กหลังตั้ง priced) */
      var mis=bookMis();
      if(mis && ok.getAttribute("data-mis")!==mis.key){
        ok.setAttribute("data-mis", mis.key); ok.textContent="ราคาไม่ตรงชื่องาน — กดอีกครั้งเพื่อยืนยัน "+baht(mis.v);
        paintMis(); toast("ราคาไม่ตรงกับชื่องาน ("+baht(mis.r.price)+") — ตรวจก่อน ถ้าถูกแล้วกดยืนยันอีกครั้ง", 5000); return;
      }
      j.nights=Math.max(0, parseInt(nin.value,10)||0);
      j.nightRate=Math.max(0, parseFloat(rin.value)||0);
      j.payMode=m;
      if(m==="วัน"){ j.days=Math.min(60, Math.max(1, Math.round(q))); j.qty=null; }
      else if(m==="คิว"){ j.qty=q; j.days=1; }
      else { j.days=1; j.qty=null; }
      if(win){
        var wvv=parseFloat(win.value)||0;
        if(wvv<0 || wvv>1000){ toast("ค่ารอใส่ได้ 0 ถึง 1,000"); win.focus(); return; }
        j.waitPay=wvv;
      }
      j.label=nf.get(); j.price=v; j.priced=true;
      /* งานคิดเป็นรอบ: ช่องค่าเที่ยว = รอบ × ราคาต่อรอบ · สมุดราคาต้องจำ "ราคาต่อรอบ" ไม่ใช่ยอดรวม */
      var rvs=rvc.state();
      if(rvs.kind==="round" && rvs.used && !(rvs.rounds>0)){ toast("กรอกจำนวนรอบก่อน"); return; }
      var bookP = (rvs.kind==="round" && rvs.used && m==="เที่ยว") ? rvs.rate : v;   /* เปลี่ยนวิธีคิดเป็นวัน/คิว = ไม่ใช่ราคาต่อรอบแล้ว (14 ธ.ค. 69) */
      if(tSel && tSel.value!==j.type){ j.type=tSel.value; if(j.type!=="รับสินค้า") j.dest=""; }
      if(j.label){
        var r=findRate(j.type,j.label);
        /* จำสินค้า/ปลายทางของงานนี้ไว้ด้วย ครั้งหน้าในช่องเลือกจะได้รู้ว่างานนี้คืองานอะไร */
        /* [3 พ.ย. 2569] ราคาจากปุ่มเรตใหม่ ห้ามเขียนทับราคาเดิมในสมุด (เคยดันขี้ปูน 200→250 · วังป่าวังแข้ 100→200 เงียบๆ) */
        if(r){ if(!(rvs.used && rvs.kind!=="round") && !isFlat(v, m)){ r.price=bookP; r.unit=m; r.at=today(); } if(j.mat) r.mat=j.mat; if(j.dest) r.dest=j.dest; }
        else if(!isFlat(v, m)) DB.rate.push({id:uid("r"), type:j.type, label:j.label, price:bookP, unit:m, at:today(),   /* ชื่องานใหม่ในวันเหมา: ไม่จำ 50 เป็นราคาประจำชื่องาน (14 ธ.ค. 69) */
                           mat:j.mat||"", dest:j.dest||""});
      }
      var stay=waitNext(c);
      save(); toast("ใส่ค่าเที่ยวแล้ว "+baht(payOf(j))+" บาท"); go("wait"); stay();
    };
    form.appendChild(lab); if(labT) form.appendChild(labT); form.appendChild(labM); form.appendChild(lab2); form.appendChild(labQ);
    if(tWarn) form.appendChild(tWarn);
    if(tSel) tSel.onchange=function(){
      nf.setType(tSel.value);
      /* เปลี่ยนประเภทแล้วชื่องานนี้มีราคาในประเภทใหม่ = ใช้ราคานั้นเลย (ราคาตามชื่องานเสมอ 14 ธ.ค. 69) */
      asType(function(){ suggest(findRate(j.type, nf.get())||undefined); if(flatW===null) rvc.apply(nf.get()); });
      var f=rcFactory(), back=false;
      if(tSel.value==="ส่งสินค้า" && f && !stopsOf(j).length && j.start && j.end && j.start.lat!=null && j.end.lat!=null){
        var r=(f.r||1000)/1000; back = haversine(j.end,f)<=r && haversine(j.start,f)>r;
      }
      tWarn.innerHTML = tSel.value===j.type ? "" :
        ('เปลี่ยนประเภท <b>'+esc(TYPE_LABEL[j.type]||j.type)+' → '+esc(TYPE_LABEL[tSel.value]||tSel.value)+'</b> (บันทึกตอนกดยืนยันราคา)'+
         (back ? '<br><b style="color:var(--accent)">⚠️ งานนี้ไปจบที่โรงงานรุ่งชัย ระบบจะเปลี่ยนกลับเป็น "รับสินค้า" ให้เองตอนบันทึก</b>' : ''));
    };
    form.appendChild(labN); form.appendChild(labR);
    if(j.waitAt){
      var ws=waitSuggest(j);
      wbx=document.createElement("div"); wbx.className="rvbox"; wbx.style.width="100%";
      wbx.innerHTML=waitInfoHtml(j)+
        '<div class="row" style="margin-top:6px; align-items:flex-end; gap:8px"><label class="f" style="width:150px">ค่ารอ (บาท)'+
        '<input type="number" min="0" max="1000" step="50" data-wpay="1"></label>'+
        (ws.flags.length && ws.pay>0 ? '<button class="btn sm" type="button" data-wuse="1">ใช้ '+baht(ws.pay)+'</button>' : '')+'</div>';
      win=wbx.querySelector("[data-wpay]");
      /* มีธง = ไม่เติมให้ เจ้าของตรวจแล้วกดใช้เอง · ไม่มีธง = เติมตามสูตร */
      win.value = (j.waitPay>0) ? j.waitPay : (ws.flags.length ? 0 : ws.pay);
      win.oninput=calc;
      var wu=wbx.querySelector("[data-wuse]");
      if(wu) wu.onclick=function(){ win.value=ws.pay; calc(); };
      /* ใส่ค่าค้างคืนในการ์ดนี้ = ไม่มีค่ารอ (เจ้าของสั่ง 2 พ.ย.) · เอาค้างคืนออก = คืนค่าตามสูตร */
      nin.oninput=function(){
        var nn=parseInt(nin.value,10)||0;
        if(nn>0) win.value=0; else if(!(parseFloat(win.value)>0) && !ws.flags.length) win.value=Math.max(0, Math.min(ws.raw, ws.cap-ws.other));
        calc();
      };
      form.appendChild(wbx);
      calc();
    }
    form.appendChild(rvc.box); form.appendChild(pw); form.appendChild(ok); form.appendChild(okNow); form.appendChild(sug); form.appendChild(tot);
    var draft=function(){ c.setAttribute("data-draft", Date.now()); };
    form.addEventListener("input", draft); form.addEventListener("change", draft);
    form.addEventListener("click", function(ev){ if(ev.target.closest && ev.target.closest("[data-rvpick],[data-rvuse]")) draft(); }, true);
    /* ระยะถนนมาถึง → อัปเดตในการ์ดเดิม ไม่วาดใหม่ทั้งหน้า (ของที่กรอกค้างไม่หาย) */
    RNOW_CARD[j.id]={el:c, paint:function(){
      var k=c.querySelector("[data-wkm]"); if(k) k.textContent=kmText(j);
      if(rvc.state().noroad) asType(function(){ rvc.apply(nf.get(), c.hasAttribute("data-draft")); });
      paintMis();
    }};
    paintMis();
    c.appendChild(form); host.appendChild(c);
  });
}
function renderDay(){
  var d=$("dayPick").value||today();
  $("dayLabel").textContent=fmtDate(d);
  renderNightAsk("nightAsk");
  var all=DB.job.filter(function(j){ return j.date===d; });
  var done=all.filter(function(j){ return j.status==="done"; });
  var live=all.filter(function(j){ return j.status==="active"; });
  if(d===today()) live=DB.job.filter(function(j){ return holdWait(j) && j.date<d; }).concat(live);   /* ของที่ขึ้นไว้วันก่อน ยังรอลงวันนี้ */
  var drv={}; all.forEach(function(j){ drv[j.emp]=1; });
  var wait=done.filter(function(j){ return !j.priced; }).length;
  $("dayTiles").innerHTML=
    tile("ค่าจ้างวันนี้", baht(sumPay(done.filter(function(j){return j.priced;}))), "ต้นทุนที่ต้องจ่ายคนขับ", true) +
    tile("งานที่ปิดแล้ว", done.length, wait?(wait+" งานรอใส่ราคา"):"ใส่ราคาครบแล้ว") +
    tile("คนขับที่ออกงาน", Object.keys(drv).length+" คน", "จากทั้งหมด "+DB.emp.filter(isDriver).length+" คน") +
    tile("ระยะทางรวม", sum(done,"km").toFixed(1), "กิโลเมตร");
  var lb=$("dayLive");
  if(!live.length) lb.innerHTML='<p class="hint" style="margin:0">ไม่มีใครกำลังวิ่งอยู่</p>';
  else{
    lb.innerHTML="";
    live.forEach(function(j){
      var d2=document.createElement("div"); d2.className="live-card"; d2.style.marginBottom="10px";
      if(holdWait(j)) d2.className+=" hold-card";
      d2.innerHTML='<div class="meta" style="margin:0 0 4px">'+(holdWait(j)?'<span class="pill hold-pill">🌙 รอลงตอนเช้า</span>':'<span class="pill live"><i class="dot"></i> กำลังทำงาน</span>') +
        '<span>'+emp(j.emp).name+'</span>'+plateChip(j)+'<span>เริ่ม '+clock(j.start&&j.start.at)+' น.</span></div>' +
        '<div class="jt">'+noTag(j)+esc(jobTitle(j))+'</div>'+holdLine(j);
      lb.appendChild(d2);
    });
  }
  groupTable($("dayByEmp"), done, function(j){return j.emp;}, function(k){return emp(k).name;}, "พนักงาน");
  jobList($("dayJobs"), sorted(all), true);
}
/* ค้นหาจากหมายเลขงาน (คุณหลิงขอ 26 ธ.ค. 69) — ค้นทุกเดือน ไม่สนตัวกรองอื่น · พิมพ์ 226 / 6912-226 / 6912226 / 6912 ได้ */
var NO_MAX=60, NO_T=null;
function noDigits(v){ return String(v||"").replace(/[๐-๙]/g,function(c){ return String(c.charCodeAt(0)-3664); }).replace(/[^0-9]/g,""); }
function noHit(no, q){
  if(!no || !q) return false;
  var run=String(no).split("-")[1]||"", all=noDigits(no);
  if(q.length>=4 && all.indexOf(q)===0) return true;
  return run.indexOf(q)===0 || run.replace(/^0+/,"").indexOf(q)===0;
}
function noSearch(){
  clearTimeout(NO_T);
  NO_T=setTimeout(function(){
    if(tab!=="jobs") return;
    if(document.querySelector("#allJobs .jobedit:not(.hidden)")){ toast("มีช่องที่แก้ค้างอยู่ในรายการ — ปิดช่องนั้นก่อนแล้วค้นใหม่",4000); return; }
    renderJobs();
  },250);
}
function renderJobs(){
  fillSelect($("flEmp"), [{id:"",name:"ทุกคน"}].concat(DB.emp.filter(isDriver)), function(e){return e.id;}, function(e){return e.name;}, true);
  fillSelect($("flTruck"), [{id:"",plate:"ทุกคัน",size:""}].concat(DB.truck), function(t){return t.id;}, function(t){return t.size?t.plate+" · "+t.size:t.plate;}, true);
  fillSelect($("flType"), [""].concat(TYPES), function(t){return t;}, function(t){return t?TYPE_LABEL[t]:"ทุกประเภท";}, true);
  monthOptions($("flMonth"), true);
  var e=$("flEmp").value, t=$("flTruck").value, ty=$("flType").value, m=$("flMonth").value;
  function pass(j){ return (!e||j.emp===e)&&(!t||j.truck===t)&&(!ty||j.type===ty)&&(!m||ym(j.date)===m); }
  var q=noDigits($("flNo").value), nh=$("flNoHint");
  if(q || $("flNo").value.trim()){
    ["suspBar","holdBar"].forEach(function(id){ var x=$(id); if(x) x.classList.add("hidden"); });
    var F=sorted(DB.job.filter(function(j){ return noHit(j.no,q); }));
    nh.classList.remove("hidden");
    nh.textContent=!q ? "พิมพ์เป็นตัวเลข เช่น 226 หรือ 6912-226" : !F.length ? "ไม่พบเลขงานนี้" : "ค้นทุกเดือน พบ "+F.length+" งาน"+(F.length>NO_MAX?" · แสดง "+NO_MAX+" งานล่าสุด พิมพ์เลขเพิ่มเพื่อให้แคบลง":"");
    jobList($("allJobs"), F.slice(0,NO_MAX), true);
    return;
  }
  nh.classList.add("hidden");
  var bar=$("suspBar");
  if(!bar){
    bar=document.createElement("div"); bar.id="suspBar"; bar.className="fixflag";
    bar.style.cssText="margin-top:12px; justify-content:space-between";
    $("allJobs").parentNode.insertBefore(bar, $("allJobs"));
  }
  var hb=$("holdBar");
  if(!hb){ hb=document.createElement("div"); hb.id="holdBar"; hb.className="chips"; hb.style.marginTop="12px"; bar.parentNode.insertBefore(hb, bar); }
  var nA=0, nW=0, nC=0;
  DB.job.forEach(function(j){ if(!pass(j)) return; nA++; if(holdWait(j)) nW++; if(holdCross(j)) nC++; });
  if((HOLD_F==="wait"&&!nW) || (HOLD_F==="cross"&&!nC)) HOLD_F="";
  hb.classList.toggle("hidden", !nW && !nC);
  hb.innerHTML=[["","ทั้งหมด "+nA],["wait","🌙 รอลงตอนเช้า "+nW],["cross","ขึ้น–ลงคนละวัน "+nC]].map(function(x){
    return '<button type="button" class="chip" data-hf="'+x[0]+'" aria-pressed="'+(HOLD_F===x[0])+'">'+x[1]+'</button>'; }).join("");
  hb.querySelectorAll("[data-hf]").forEach(function(b){ b.onclick=function(){ HOLD_F=b.dataset.hf; renderJobs(); }; });
  var S=isStaff(me) ? suspectAll() : {}, ns=0;
  DB.job.forEach(function(j){ if(S[j.id] && pass(j)) ns++; });
  if(!ns) SUSP_ONLY=false;
  bar.classList.toggle("hidden", !ns);
  bar.innerHTML='<span>⚠️ พิกัดน่าสงสัย '+ns+' งาน'+(SUSP_ONLY?' — กำลังแสดงเฉพาะงานเหล่านี้':' — ควรเปิดดูและแก้')+'</span>'+
    '<button type="button" id="suspTog">'+(SUSP_ONLY?'ดูทุกงาน':'ดูเฉพาะงานนี้')+'</button>';
  if(ns) $("suspTog").onclick=function(){ SUSP_ONLY=!SUSP_ONLY; renderJobs(); };
  jobList($("allJobs"), sorted(DB.job.filter(function(j){
    return pass(j) && (!SUSP_ONLY || S[j.id]) && (!HOLD_F || (HOLD_F==="wait" ? holdWait(j) : holdCross(j)));
  })), true);
}
function renderRates(){
  fillSelect($("rType"), TYPES, function(t){return t;}, function(t){return TYPE_LABEL[t];}, true);
  var h='<thead><tr><th>ประเภท</th><th>ชื่องาน / เส้นทาง</th><th>สินค้า / ปลายทาง</th><th class="r">ราคา/เที่ยว</th><th class="r">ใช้ไปแล้ว</th><th>แก้ล่าสุด</th><th></th></tr></thead><tbody>';
  DB.rate.forEach(function(r){
    var used=DB.job.filter(function(j){ return j.status==="done"&&j.type===r.type&&(j.label||"").trim()===r.label.trim(); }).length;
    h+='<tr><td><span class="pill '+TYPE_PILL[r.type]+'">'+TYPE_LABEL[r.type]+'</span></td>' +
       '<td>'+esc(r.label)+(r.detail?'<div class="hint" style="margin-top:3px; white-space:pre-wrap">'+esc(r.detail)+'</div>':'')+'</td>' +
       '<td style="color:var(--ink2)">'+esc(rateWhat(r)||"–")+'</td>' +
       '<td class="r"><input type="number" step="50" value="'+r.price+'" data-rate="'+r.id+'" style="width:104px; text-align:right"></td>' +
       '<td class="r num">'+used+'</td><td class="num" style="color:var(--ink2)">'+fmtDate(r.at)+'</td>' +
       '<td class="r" style="white-space:nowrap"><button class="btn sm" data-save="'+r.id+'">บันทึก</button> ' +
         (isOwner(me)?'<button class="btn sm ghost" data-redit="'+r.id+'">✏️ แก้ชื่อ/รายละเอียด</button>':'')+'</td></tr>' +
       '<tr class="hidden" data-rpan="'+r.id+'"><td colspan="7"></td></tr>';
  });
  var tbl=$("rateTable"); tbl.innerHTML=h+'</tbody>';
  /* แก้ชื่องาน + รายละเอียด (3 ต.ค. 2569 — เจ้าของขอ)
     ชื่องานคือกุญแจจับคู่ราคา (ประเภท + ชื่องาน) และนับ "ใช้ไปแล้ว" → เปลี่ยนชื่อแล้วต้องเลือกได้ว่าจะเปลี่ยนในงานเดิมด้วยไหม
     ไม่งั้นงานเก่าจะหลุดจากชื่อนี้ ระบบเดาราคาไม่เจอ · ห้ามชื่อซ้ำกับงานอื่นประเภทเดียวกัน (unique job_type,label ฝั่ง DB) */
  tbl.querySelectorAll("[data-redit]").forEach(function(b){
    b.onclick=function(){
      var r=find(DB.rate,b.dataset.redit), tr=tbl.querySelector('[data-rpan="'+r.id+'"]'), td=tr.firstChild;
      if(!tr.classList.contains("hidden")){ tr.classList.add("hidden"); td.innerHTML=""; return; }
      var old=r.label.trim();
      var used=DB.job.filter(function(j){ return j.type===r.type && (j.label||"").trim()===old; });
      tr.classList.remove("hidden");
      td.innerHTML='<div class="card pad stack" style="box-shadow:none; background:var(--surface2)">' +
        '<label class="f">ชื่องาน / เส้นทาง<input type="text" data-k="nm" maxlength="120"></label>' +
        '<label class="f">รายละเอียด <span class="hint">(ไม่บังคับ — เช่น เงื่อนไข ระยะทาง ลูกค้า สิ่งที่ต้องรู้)</span>' +
          '<textarea data-k="dt" rows="3" maxlength="500" style="font:inherit; padding:10px; border:1px solid var(--line); border-radius:10px; resize:vertical"></textarea></label>' +
        (used.length ? '<label class="row" style="gap:9px; align-items:center; font-size:15px"><input type="checkbox" data-k="mv" checked style="width:20px; height:20px">' +
          'ถ้าเปลี่ยนชื่อ ให้เปลี่ยนในงานเดิม '+used.length+' ใบด้วย (แนะนำ — ไม่งั้นงานเก่าจะหลุดจากชื่อนี้)</label>' : '') +
        '<div class="row" style="gap:8px"><button class="btn primary" data-k="ok">บันทึก</button><button class="btn ghost" data-k="no">ยกเลิก</button></div></div>';
      var q=function(k){ return td.querySelector('[data-k="'+k+'"]'); };
      q("nm").value=r.label; q("dt").value=r.detail||"";
      q("no").onclick=function(){ tr.classList.add("hidden"); td.innerHTML=""; };
      q("ok").onclick=function(){
        if(busyGuard()) return;
        var nm=q("nm").value.trim().replace(/\s+/g," "), dt=q("dt").value.trim();
        if(!nm){ toast("ใส่ชื่องานก่อน"); q("nm").focus(); return; }
        if(nm!==old && DB.rate.some(function(x){ return x!==r && x.type===r.type && x.label.trim()===nm; })){
          toast("มีชื่องานนี้ในประเภท"+TYPE_LABEL[r.type]+"อยู่แล้ว ใช้ชื่ออื่น", 5000); q("nm").focus(); return;
        }
        var mv=q("mv"), moved=0;
        if(nm!==old && mv && mv.checked){
          used.forEach(function(j){ j.label=nm; moved++; });
        }
        r.label=nm; r.detail=dt;
        save(); render();
        toast("บันทึกแล้ว"+(moved?" — เปลี่ยนชื่อในงานเดิม "+moved+" ใบด้วย":""), 4000);
      };
    };
  });
  tbl.querySelectorAll("[data-save]").forEach(function(b){
    b.onclick=function(){
      var r=find(DB.rate,b.dataset.save);
      var v=parseFloat(tbl.querySelector('[data-rate="'+r.id+'"]').value);
      if(!v||v<=0){ toast("ราคาไม่ถูกต้อง"); return; }
      if(v!==r.price) r.at=today();
      r.price=v; save(); toast("อัปเดตราคาแล้ว"); render();
    };
  });
}
/* =============== ใบสรุปค่าเที่ยวรายคน — สั่งพิมพ์แล้วบันทึกเป็น PDF =============== */
function slipPlates(list){
  var seen={}, out=[];
  list.forEach(function(j){
    if(!j.truck) return;
    var p=truck(j.truck).plate;
    if(p && p!=="?" && !seen[p]){ seen[p]=1; out.push(p); }
  });
  return out;
}
function slipDateAsc(list){
  return list.slice().sort(function(a,b){
    if(a.date!==b.date) return a.date<b.date?-1:1;
    return (a.at||0)-(b.at||0);
  });
}
/* =============== ปรับยอดตอนจ่าย — หัก/เพิ่มเงินคนขับในรอบที่ยังไม่ปิดจ่าย (26 ธ.ค. 69 · คุณหลิงสั่ง) ===============
   Why: เจองานผิดของเดือนที่จ่ายไปแล้ว → ไม่แก้งาน/ยอดเก่า ลงรายการไว้ ระบบคิดรวมให้ตอนจ่ายรอบถัดไปพร้อมเลขที่งาน
   ข้อมูลอยู่หลังตัวกลางทั้งหมด (adj-list / adj-add / adj-edit / adj-cancel) เครื่องอ่านฐานตรงไม่ได้
   โหลดรายการไม่ได้ = บอกว่ายอดยังไม่รวม และไม่ออกใบสรุป (ไม่ให้ใบยอดผิดหลุดไปจ่าย) */
var ADJ_FROM="2026-12", ADJ={d:null, at:0, p:null, err:"", g:0};
function adjGet(force){
  if(!isStaff(me)) return Promise.resolve(null);
  if(!force){
    if(ADJ.p) return ADJ.p;
    if(ADJ.d && Date.now()-ADJ.at<60000) return Promise.resolve(ADJ.d);
    if(ADJ.err && Date.now()-ADJ.at<15000) return Promise.resolve(null);
  }
  var g=++ADJ.g, done=function(r){
    if(g!==ADJ.g) return ADJ.p || ADJ.d;   /* มีคำขอใหม่กว่า ใช้คำตอบนั้น */
    ADJ.p=null; ADJ.at=Date.now();
    var ok=!!(r && r.ok && Array.isArray(r.items) && r.closed && Array.isArray(r.months));
    ADJ.d=ok?r:null; ADJ.err=ok?"":((r && r.error) || "โหลดไม่ได้");
    adjPaint();
    return ADJ.d;
  };
  ADJ.p=RC.read("adj-list",{}).then(done, function(){ return done(null); });
  return ADJ.p;
}
function adjYm(m){ return TH_MS[parseInt(m.slice(5),10)-1]+" "+String(parseInt(m,10)+543).slice(-2); }
function adjB(st){ return (st<0?"−":"+")+baht(Math.abs(st)/100); }
function adjText(x){ if(x.k==="carry") return x.reason; return (x.amount_st<0?"ปรับลด":"ปรับเพิ่ม")+(x.no?" งาน "+x.no:"")+(x.d?" ("+fmtDate(x.d).slice(0,5)+")":"")+" "+x.reason; }
/* รายการที่นับเงินของคนนี้ในรอบนี้ · ok=false = ยังไม่รู้ (ห้ามถือว่าไม่มี) */
function adjSum(empId, m){
  if(m<ADJ_FROM) return {ok:true, st:0, items:[]};
  if(!ADJ.d) return {ok:false, st:0, items:[]};
  var L=ADJ.d.items.filter(function(x){ return x.on && x.ym===m && x.emp_id===empId; });
  return {ok:true, st:L.reduce(function(s,x){ return s+x.amount_st; },0), items:L};
}
function adjBadge(jobId){
  if(!ADJ.d) return "";
  return ADJ.d.items.filter(function(x){ return x.on && x.job_id===jobId; }).map(function(x){
    var c=ADJ.d.closed[x.ym], w=x.amount_st<0?"หัก":"เพิ่ม";
    return '<span class="pill '+(c?'t1':'t4')+'" title="'+esc(x.reason)+'">'+(c?w+"แล้ว ":"รอ"+w+" ")+baht(Math.abs(x.amount_st)/100)+' · '+(c?"":"รอบ ")+adjYm(x.ym)+'</span>';
  }).join(" ");
}
function adjPaint(){
  document.querySelectorAll("[data-adjjob]").forEach(function(n){ n.innerHTML=adjBadge(n.getAttribute("data-adjjob")); });
  if(tab!=="month") return;
  var v=$("v-month"), a=document.activeElement;
  if(v.querySelector(".jobedit:not(.hidden)") || (a && v.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName))){ slipFill($("monPick").value); return; }   /* รายชื่อใบสรุปต้องรวมคนที่มีแค่รายการปรับยอด/ยอดยก แม้ยังไม่วาดทั้งหน้า */   /* กำลังพิมพ์/เปิดฟอร์มอยู่ ไม่วาดทับ */
  renderMonth();
}
/* ฟอร์มเดียวใช้ทั้งที่การ์ดงาน (o.job) · เพิ่มเองในหน้าสรุปเดือน (ไม่มี job) · แก้รายการเดิม (o.item) */
function adjForm(host, o){
  if(!ADJ.d){
    host.innerHTML='<div class="hint">กำลังโหลดรอบจ่าย…</div>';
    adjGet(true).then(function(d){
      if(!host.isConnected || host.classList.contains("hidden") || host.dataset.k!=="adj") return;
      if(d) adjForm(host,o); else host.innerHTML='<div class="hint">โหลดไม่ได้ ('+esc(ADJ.err)+') — ปิดแล้วกดใหม่อีกครั้ง</div>';
    });
    return;
  }
  var it=o.item||null, job=o.job||null, sign=it&&it.amount_st>0?1:-1, files=[], keep=it?it.photos.slice():[], sure="", busy=false;
  var open=ADJ.d.months.filter(function(m){ return !ADJ.d.closed[m]; });
  if(it && open.indexOf(it.ym)<0) open.unshift(it.ym);   /* รอบเก่าที่ยังไม่ปิด แก้ยอด/เหตุผลต่อได้ */
  if(!open.length){ host.innerHTML='<div class="hint">ทุกรอบที่เลือกได้ปิดจ่ายแล้ว</div>'; return; }
  var who=it?emp(it.emp_id).name:(job?emp(job.emp).name:""), no=it?it.no:(job?job.no:""), dt=it?it.d:(job?job.date:"");
  var amt=it?Math.abs(it.amount_st)/100:(job&&job.priced?Math.round(payOf(job)):"");
  host.innerHTML='<div class="stack" style="gap:10px">'+
    '<b>'+(it?"แก้รายการปรับยอด":"ปรับยอดตอนจ่าย")+'</b>'+
    (it||job ? '<div class="hint">'+esc(who)+(no?' · งาน '+esc(no):'')+(dt?' · '+fmtDate(dt):'')+'</div>'
      : '<div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:10px"><label class="f">คนขับ<select data-a="emp"><option value="">— เลือก —</option>'+DB.emp.filter(isDriver).map(function(e){ return '<option value="'+esc(e.id)+'">'+esc(e.name||"")+'</option>'; }).join("")+'</select></label>'+
        '<label class="f">เลขที่งาน (ไม่บังคับ)<input type="text" data-a="no" placeholder="เช่น 6911-074" maxlength="20"></label></div>')+
    '<div class="chips"><button type="button" class="chip" data-s="-1">➖ หักเงิน</button><button type="button" class="chip" data-s="1">➕ เพิ่มเงิน</button></div>'+
    '<div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:10px"><label class="f">จำนวนเงิน (บาทเต็ม)<input type="number" inputmode="numeric" min="1" max="5000" step="1" data-a="amt" value="'+amt+'"></label>'+
    '<label class="f">คิดในรอบจ่าย<select data-a="ym">'+open.map(function(m){ return '<option value="'+m+'">'+fmtMonth(m)+'</option>'; }).join("")+'</select></label></div>'+
    '<label class="f">เหตุผล<input type="text" data-a="why" maxlength="200" placeholder="คนขับจะเห็นข้อความนี้ในใบสรุป"></label>'+
    '<div class="chips">'+["ลงงานซ้ำ","ราคาผิด","ลืมจ่าย"].map(function(t){ return '<button type="button" class="chip" data-t="'+t+'">'+t+'</button>'; }).join("")+'</div>'+
    '<div class="row" style="gap:8px; flex-wrap:wrap"><label class="btn sm ghost">📎 แนบรูปหลักฐาน (ไม่บังคับ)<input type="file" accept="image/*" multiple class="hidden" data-a="pic"></label><span class="hint" data-a="pics"></span></div>'+
    '<div data-a="warn" class="hidden" style="background:var(--warn-soft); border:1px solid var(--warn); border-radius:10px; padding:10px 12px"></div>'+
    '<div class="row" style="gap:8px"><button type="button" class="btn primary" data-a="ok">บันทึก</button><button type="button" class="btn ghost" data-a="x">ปิด</button></div></div>';
  var q=function(k){ return host.querySelector('[data-a="'+k+'"]'); };
  q("why").value=it?it.reason:""; q("ym").value=it?it.ym:(ADJ.d.next||open[0]);
  function reset(){ sure=""; q("warn").classList.add("hidden"); q("ok").textContent="บันทึก"; }
  function paintS(){ host.querySelectorAll("[data-s]").forEach(function(b){ b.setAttribute("aria-pressed", String(+b.dataset.s===sign)); }); }
  function paintP(){
    var n=keep.length+files.length, p=q("pics"); p.textContent=n?"แนบ "+n+" รูป ":"";
    if(!n) return;
    var c=document.createElement("button"); c.type="button"; c.className="btn sm ghost"; c.textContent="เอารูปออก"; c.onclick=function(){ keep=[]; files=[]; reset(); paintP(); }; p.appendChild(c);
  }
  paintS(); paintP();
  host.querySelectorAll("[data-s]").forEach(function(b){ b.onclick=function(){ sign=+b.dataset.s; reset(); paintS(); }; });
  host.querySelectorAll("[data-t]").forEach(function(b){ b.onclick=function(){ q("why").value=b.dataset.t; reset(); }; });
  ["emp","no","amt","ym","why"].forEach(function(k){ if(q(k)) q(k).oninput=reset; });
  q("pic").onchange=function(){
    var L=Array.prototype.slice.call(this.files); this.value="";
    L.forEach(function(f){ if(keep.length+files.length<6) files.push(f); else toast("แนบได้ไม่เกิน 6 รูป"); });
    reset(); paintP();
  };
  q("x").onclick=function(){ if(!busy) o.done(); };
  function warn(L){ q("warn").innerHTML='⚠️ '+L.map(esc).join('<br>⚠️ '); q("warn").classList.remove("hidden"); q("ok").textContent="ยืนยัน บันทึกเลย"; }
  q("ok").onclick=function(){
    if(busy || busyGuard()) return;
    var a=q("amt").value.trim(), why=q("why").value.trim(), m=q("ym").value, j=job, empId=it?it.emp_id:(job?job.emp:q("emp").value);
    if(!/^\d{1,4}$/.test(a) || +a<1 || +a>5000){ toast("ใส่จำนวนเงินเป็นบาทเต็ม 1–5,000"); return; }
    if(!why){ toast("ใส่เหตุผลก่อน"); return; }
    if(!it && !job){
      var n=q("no").value.trim();
      if(n){ j=noFind(n); if(!j || j.status!=="done"){ toast("ไม่พบงาน "+n+" ที่จบแล้ว — ตรวจเลขอีกครั้ง หรือเว้นว่างไว้",4000); return; }
        if(empId && empId!==j.emp){ toast("งาน "+n+" เป็นของ "+emp(j.emp).name+" ไม่ใช่คนที่เลือก",4000); return; } empId=j.emp; }
      if(!empId){ toast("เลือกคนขับก่อน"); return; }
    }
    var st=sign*(+a)*100, key=JSON.stringify([empId,j&&j.id,st,why,m,keep.length,files.length]), acked=(sure===key);
    busy=true; q("ok").disabled=true;
    var end=function(){ busy=false; if(host.isConnected && q("ok")) q("ok").disabled=false; };
    (acked ? Promise.resolve([]) : adjWarns(it, j, empId, st, m)).then(function(W){
      if(W.length){ sure=key; warn(W); end(); return; }
      return files.reduce(function(p,f){ return p.then(function(R){ return RC.addPhoto(f).then(function(x){ return R.concat([x.ref]); }); }); }, Promise.resolve([])).then(function(R){
        var b={ym:m, amount_st:st, reason:why, photos:keep.concat(R)};
        if(it){ b.id=it.id; b.was=it.was; } else { if(j) b.job_id=j.id; else b.emp_id=empId; if(acked) b.ack=true; }
        return lgCmd(it?"adj-edit":"adj-add", b, it?"แก้ปรับยอด":"ปรับยอดตอนจ่าย");
      }).then(function(){
        toast("บันทึกแล้ว — "+(st<0?"หัก ":"เพิ่ม ")+baht(+a)+" บาท รอบ "+adjYm(m)); o.done();
        return adjGet(true);
      });
    }).catch(function(e){
      end();
      if(e && e.code==="need_ack" && host.isConnected){ sure=key; warn([e.message]); return; }
      toast("ยังไม่ได้บันทึก — "+((e&&e.message)||"ลองใหม่"),5000); adjGet(true);
    });
  };
}
/* คำเตือนก่อนบันทึก (ตัวกลางตรวจงานซ้ำ/งานที่ยังไม่จ่ายซ้ำอีกชั้น) */
function adjWarns(it, j, empId, st, m){
  return adjGet(true).then(function(d){
    if(!d) throw new Error(ADJ.err||"โหลดรายการไม่ได้");
    var W=[];
    if(j && !it){
      var L=d.items.filter(function(x){ return x.on && x.job_id===j.id; });
      if(L.length) W.push("งานนี้มีรายการปรับยอดอยู่แล้ว: "+L.map(function(x){ return adjB(x.amount_st)+" รอบ "+adjYm(x.ym); }).join(", "));
      var jm=ym(j.date);
      if(jm>=ADJ_FROM && !d.closed[jm]) W.push("งานนี้อยู่ในเดือน "+adjYm(jm)+" ที่ยังไม่ปิดจ่าย แก้ที่งานโดยตรงได้เลย — ถ้าแก้งานแล้วปรับยอดด้วย เงินจะเปลี่ยน 2 ครั้ง");
    }
    /* เงินที่เปลี่ยนต่อรอบ: ย้ายรอบ = รอบเดิมเสียรายการนั้นไปด้วย · รอบเดือนหน้ายังไม่มียอดให้เทียบ */
    var D={}; D[m]=st; if(it) D[it.ym]=(D[it.ym]||0)-it.amount_st;
    return Object.keys(D).filter(function(k){ return D[k]<0 && k<=ym(today()); }).reduce(function(p,k){ return p.then(function(){
      return RC.read("view-earnings",{ym:k, emp:empId}).then(function(r){
        if(!r || !r.ok){ W.push("ตรวจยอดคงเหลือรอบ "+adjYm(k)+" ไม่ได้ ("+((r&&r.error)||"ลองใหม่")+") — ตรวจเองก่อนว่าหักแล้วไม่ติดลบ"); return; }
        var w=r.wd&&r.wd.linked?(r.wd.advanceSt||0)+(r.wd.settleSt||0):0, left=(r.totalSt||0)-w+D[k];
        if(left<0) W.push("หักแล้วยอดรอบ "+adjYm(k)+" จะติดลบ "+baht(-left/100)+" บาท (นับถึงวันนี้ หักยอดเบิกแล้ว) — ระบบไม่ยกยอดไปเดือนหน้าให้");
      });
    }); }, Promise.resolve()).then(function(){ return W; });
  });
}
/* รายการของรอบในหน้าสรุปสิ้นเดือน */
function adjMonth(m){
  var host=$("monAdj"); if(!host) return;
  host.innerHTML=""; host.classList.toggle("hidden", m<ADJ_FROM);
  if(m<ADJ_FROM) return;
  var t=document.createElement("div"); t.className="sec-title"; t.textContent="ปรับยอดตอนจ่าย"; host.appendChild(t);
  var box=document.createElement("div"); box.className="wdcard"; box.style.marginTop="0"; host.appendChild(box);
  if(!ADJ.d){
    box.innerHTML='<div class="wd-f">'+(ADJ.err?'⚠️ โหลดรายการไม่ได้ ('+esc(ADJ.err)+') — ยอดในหน้านี้ยังไม่รวมรายการปรับ ':'กำลังโหลดรายการ…')+'</div>';
    if(ADJ.err){ var rb=document.createElement("button"); rb.className="btn sm"; rb.textContent="โหลดใหม่"; rb.onclick=function(){ rb.disabled=true; adjGet(true); }; box.firstChild.appendChild(rb); }
    return;
  }
  var ow=isOwner(me), L=ADJ.d.items.filter(function(x){ return x.ym===m || (x.on && x.ym>m); });
  L.sort(function(a,b){ return (a.on===b.on?0:(a.on?-1:1)) || (a.ym<b.ym?-1:a.ym>b.ym?1:0) || emp(a.emp_id).name.localeCompare(emp(b.emp_id).name,"th") || (a.at<b.at?-1:1); });
  if(!L.length){ var nh=document.createElement("div"); nh.className="wd-r"; nh.innerHTML='<div class="wd-d hint">ไม่มีรายการในรอบนี้</div>'; box.appendChild(nh); }
  L.forEach(function(x){
    var c=ADJ.d.closed[x.ym], r=document.createElement("div"), pan=document.createElement("div"); r.className="wd-r"; r.style.flexWrap="wrap"; if(!x.on) r.style.opacity=".6";
    r.innerHTML='<div class="wd-d" style="min-width:180px"><b>'+esc(emp(x.emp_id).name)+'</b><span class="wd-k">'+(x.on?(c?"คิดในยอดแล้ว":"รอจ่าย")+' · รอบ '+adjYm(x.ym):"ยกเลิกแล้ว")+'</span><div class="hint">'+esc(adjText(x))+(x.on?"":" · ยกเลิกเพราะ "+esc(x.cancel||"–"))+'</div></div>'+
      '<span class="wd-a"'+(x.on?"":' style="text-decoration:line-through"')+'>'+adjB(x.amount_st)+'</span>';
    var add=function(txt,fn){ var b=document.createElement("button"); b.type="button"; b.className="btn sm ghost"; b.textContent=txt; b.onclick=fn; r.appendChild(b); };
    if(x.photos.length) add("🖼️ "+x.photos.length, function(){ zoom(x.photos,0); });
    pan.className="jobedit hidden";
    var shut=function(){ pan.classList.add("hidden"); pan.innerHTML=""; };
    if(ow && x.on && !c){
      if(x.k!=="carry") add("แก้ไข", function(){ if(!pan.classList.contains("hidden") && pan.dataset.k==="adj"){ shut(); return; } pan.dataset.k="adj"; pan.classList.remove("hidden"); adjForm(pan,{item:x, done:shut}); });
      add("ยกเลิก", function(){ if(!pan.classList.contains("hidden") && pan.dataset.k==="cut"){ shut(); return; } pan.dataset.k="cut"; pan.classList.remove("hidden"); adjCut(pan,x,shut); });
    }
    r.appendChild(pan); box.appendChild(r);
  });
  if(ow){
    var f=document.createElement("div"), ab=document.createElement("button"), ap=document.createElement("div"); f.className="wd-f"; ap.className="jobedit hidden";
    ab.type="button"; ab.className="btn sm"; ab.textContent="＋ เพิ่มรายการเอง";
    var sh=function(){ ap.classList.add("hidden"); ap.innerHTML=""; };
    ab.onclick=function(){ if(!ap.classList.contains("hidden")){ sh(); return; } ap.dataset.k="adj"; ap.classList.remove("hidden"); adjForm(ap,{done:sh}); };
    f.appendChild(ab); f.appendChild(ap); box.appendChild(f);
    carryBox(m);
  }
}
/* =============== ยกยอดงวด — ค่าแรงช่วงหลังวันที่ดึงยอดถึงสิ้นเดือน ไปรวมรอบถัดไป (26 ธ.ค. 69 · คุณหลิงเลือก "ระบบคิดให้ เจ้าของกดยืนยัน") ===============
   ตัวเลขคิดที่ตัวกลางทั้งหมด (carry-plan) · ตอนยืนยันส่งยอดที่เห็นไปเทียบ ไม่เท่า = ไม่บันทึก · ยืนยันแล้วเป็นรายการในรอบนั้น ยกเลิกได้จนกว่าจะปิดงวด */
var CARRY={from:"", d:null, err:"", p:null, pick:{}};
function carryLoad(from){
  if(CARRY.p && CARRY.from===from) return CARRY.p;
  CARRY.from=from; CARRY.d=null; CARRY.err=""; CARRY.pick={};
  var p=CARRY.p=RC.read("carry-plan",{from:from}).then(function(r){ return r; }, function(){ return null; }).then(function(r){
    if(CARRY.p!==p) return;
    CARRY.p=null;
    if(r && r.ok && Array.isArray(r.rows) && r.from===from) CARRY.d=r; else CARRY.err=(r&&r.error)||"โหลดไม่ได้";
    if(tab==="month") adjMonth($("monPick").value||ym(today()));
  });
  return p;
}
function carryBox(m){
  var host=$("monAdj"), from=ymPrev(m);
  if(!isOwner(me) || from<ADJ_FROM || m>ym(today()) || !ADJ.d) return;
  var box=document.createElement("div"); box.className="wdcard"; box.id="carryBox"; host.appendChild(box);
  var mine=CARRY.from===from;
  box.innerHTML='<div class="wd-h">↪ ยกยอดจาก '+esc(adjYm(from))+'</div>';
  var note=function(t){ var n=document.createElement("div"); n.className="wd-r"; n.innerHTML='<div class="wd-d hint">'+t+'</div>'; box.appendChild(n); return n; };
  var btn=function(t){ var f=document.createElement("div"), b=document.createElement("button"); f.className="wd-f"; b.type="button"; b.className="btn sm"; b.textContent=t; b.onclick=function(){ b.disabled=true; carryLoad(from); adjMonth(m); }; f.appendChild(b); box.appendChild(f); };
  if(mine && CARRY.p){ note("กำลังคิดยอด…"); return; }
  if(mine && CARRY.err){ note("⚠️ คิดยอดไม่ได้ ("+esc(CARRY.err)+")"); btn("ลองใหม่"); return; }
  if(!mine || !CARRY.d){ note("ค่าแรงหลังวันที่ดึงยอดปิดงวด ถึงสิ้นเดือน ที่ยังไม่ได้จ่าย — ระบบคิดให้ แล้วกดยืนยันทีละคน"); btn("คิดยอดที่ต้องยกมา"); return; }
  var d=CARRY.d;
  if(!d.closed){ note("ยังไม่ได้ปิดงวด "+esc(adjYm(from))+" ในหน้าเงินเดือน จึงยังยกยอดไม่ได้"); btn("คิดยอดใหม่"); return; }
  if(!d.rows.length) note("ไม่มีคนขับที่จับคู่กับหน้าเงินเดือน");
  d.rows.forEach(function(r){ carryRow(box, d, r, m); });
  btn("คิดยอดใหม่");
}
function carryRow(box, d, r, m){
  var el=document.createElement("div"), h="", line=function(k,v,b){ return '<div style="display:flex; justify-content:space-between; gap:12px'+(b?'; font-weight:600; border-top:1px solid var(--line); margin-top:4px; padding-top:4px':'')+'"><span>'+esc(k)+'</span><span class="num">'+v+'</span></div>'; };
  el.className="wd-r"; el.setAttribute("data-carry", r.emp);
  var mon=adjYm(d.from), pick=CARRY.pick[r.emp], need=!!(!r.bad && r.diffSt && !r.done), wd=r.done?r.done.withDiff:(need?pick:true), st=r.bad?0:(wd===false?r.st-r.diffSt:r.st), day=r.upTo?parseInt(r.upTo.slice(8),10):0;
  h='<div class="wd-d" style="width:100%"><b>'+esc(r.name)+'</b>';
  if(r.bad) h+='<div class="hint">⚠️ '+esc(r.bad)+'</div>'+(r.done?'<div class="hint">ยืนยันไว้แล้ว '+adjB(r.done.st)+' รอบ '+esc(adjYm(r.done.ym))+'</div>':'');
  else{
    h+=line("ยอด "+mon+" ทั้งเดือน", baht(r.fullSt/100))+line("หัก ยอดถึงวันที่ "+day+" ที่ดึงไว้ตอนปิดงวด", "−"+baht(r.pulledSt/100))+
      (r.advSt?line("หัก เบิกที่ยังไม่ได้หักในงวด "+mon, "−"+baht(r.advSt/100)):"")+
      (wd===false?line("ไม่รวมส่วนที่แก้ภายหลังของวันที่ 1–"+day, adjB(-r.diffSt)):"")+
      line("ยกมาจาก "+mon, need&&pick===undefined?"เลือกก่อน":(st<0?"−":"")+baht(Math.abs(st)/100), true);
    if(need) h+='<div style="background:var(--warn-soft); border:1px solid var(--warn); border-radius:10px; padding:10px 12px; margin-top:8px">⚠️ งานหรือวันลาของวันที่ 1–'+day+' ถูกแก้หลังดึงยอด ทำให้ยอดช่วงนั้นเปลี่ยน '+adjB(r.diffSt)+' บาท<div class="chips" style="margin-top:8px"><button type="button" class="chip" data-w="1" aria-pressed="'+(pick===true)+'">ยังไม่ได้จ่าย/หัก รวมด้วย</button><button type="button" class="chip" data-w="0" aria-pressed="'+(pick===false)+'">จัดการด้วยมือแล้ว ไม่รวม</button></div></div>';
    if(r.handSt) h+='<div class="hint">ตอนปิดงวดแก้ยอดด้วยมือ '+adjB(r.handSt)+' บาท — ไม่ถูกคืนกลับในยอดยก</div>';
    if(!r.active) h+='<div class="hint">⚠️ คนนี้ไม่อยู่ในรายชื่อจ่ายของหน้าเงินเดือนแล้ว ยกไปก็จะไม่ถูกจ่าย</div>';
    if(st<0 && !r.done) h+='<div class="hint">⚠️ เบิกเกินค่าแรง จะกลายเป็นยอดหักในรอบ '+esc(d.to?adjYm(d.to):"ถัดไป")+'</div>';
    if(r.done) h+='<div class="hint">'+(r.done.st===st?'✅ ยืนยันแล้ว รวมในรอบ '+esc(adjYm(r.done.ym)):'⚠️ ยืนยันไว้ '+adjB(r.done.st)+' แต่ตอนนี้คิดได้ '+adjB(st)+' — ถ้าจะใช้ยอดใหม่ ให้ยกเลิกรายการยกยอดแล้วยืนยันอีกครั้ง')+'</div>';
  }
  h+='</div>'; el.innerHTML=h; box.appendChild(el);
  el.querySelectorAll("[data-w]").forEach(function(b){ b.onclick=function(){ CARRY.pick[r.emp]=b.dataset.w==="1"; adjMonth(m); }; });
  if(r.bad || r.done) return;
  var ok=document.createElement("button"); ok.type="button"; ok.className="btn sm primary"; ok.style.marginTop="8px";
  if(!d.to){ ok.textContent="ไม่มีรอบจ่ายที่เปิดอยู่"; ok.disabled=true; }
  else if(need&&pick===undefined){ ok.textContent="ยืนยันยกยอด"; ok.disabled=true; }
  else{ ok.textContent=st?"ยืนยันยก "+adjB(st)+" ไปรอบ "+adjYm(d.to):"ยืนยันว่าไม่มียอดต้องยก";
    ok.onclick=function(){
      if(busyGuard()) return;
      ok.disabled=true;
      var b={from:d.from, to:d.to, emp_id:r.emp, amount_st:st}; if(need) b.with_diff=pick;
      lgCmd("carry-add", b, "ยกยอดงวด").then(function(){ toast("ยกยอด "+r.name+" "+adjB(st)+" บาทแล้ว"); }, function(e){ toast("ยังไม่ได้ยกยอด — "+((e&&e.message)||"ลองใหม่"),5000); })
        .then(function(){ carryLoad(d.from); return adjGet(true); });
    };
  }
  el.querySelector(".wd-d").appendChild(ok);
}
function ymPrev(m){ var k=parseInt(m,10)*12+parseInt(m.slice(5),10)-2; return Math.floor(k/12)+"-"+("0"+(k%12+1)).slice(-2); }
/* ยอดที่ยกออกไปรอบอื่นแล้ว (ใช้ในใบสรุปของเดือนต้นทาง) */
function carryOut(empId, m){ return ADJ.d ? ADJ.d.items.filter(function(x){ return x.on && x.k==="carry" && x.cf===m && x.emp_id===empId; })[0] : null; }
function adjCut(pan, x, shut){
  pan.innerHTML='<div class="stack" style="gap:8px"><label class="f">ยกเลิกเพราะอะไร<input type="text" maxlength="200" data-a="why"></label><div class="hint" data-a="warn"></div><div class="row" style="gap:8px"><button type="button" class="btn primary" data-a="ok">ยืนยันยกเลิกรายการ</button><button type="button" class="btn ghost" data-a="x">ปิด</button></div></div>';
  var ok=pan.querySelector('[data-a="ok"]'), w=pan.querySelector('[data-a="why"]'), sure=false;
  pan.querySelector('[data-a="x"]').onclick=shut;
  ok.onclick=function(){
    if(busyGuard()) return;
    if(!w.value.trim()){ toast("ใส่เหตุผลที่ยกเลิกก่อน"); return; }
    ok.disabled=true;
    (sure ? Promise.resolve([]) : adjWarns(x, null, x.emp_id, 0, x.ym)).then(function(W){   /* ถอนรายการเพิ่มเงินแล้วยอดติดลบ = เตือนก่อน */
      if(W.length){ sure=true; ok.disabled=false; ok.textContent="ยืนยัน ยกเลิกเลย"; pan.querySelector('[data-a="warn"]').innerHTML='⚠️ '+W.map(esc).join('<br>⚠️ '); return; }
      return lgCmd("adj-cancel",{id:x.id, was:x.was, reason:w.value.trim()},"ยกเลิกปรับยอด").then(function(){ toast("ยกเลิกรายการแล้ว"); shut(); if(x.k==="carry") CARRY.from=""; return adjGet(true); });
    })
      .catch(function(e){ ok.disabled=false; toast("ยังไม่ได้ยกเลิก — "+((e&&e.message)||"ลองใหม่"),5000); adjGet(true); });
  };
}
function slipSheet(e, m, dcut){
  var last=dcut ? m+"-"+pad(dcut) : m+"-31", inCut=function(d){ return ym(d)===m && d<=last; };   /* dcut = นับถึงวันที่ (ว่าง = ถึงวันนี้/ทั้งเดือน) */
  var mine=DB.job.filter(function(j){ return j.emp===e.id && inCut(j.date) && j.status==="done"; });
  var list=slipDateAsc(mine.filter(function(j){ return j.priced; }));
  var pend=mine.filter(function(j){ return !j.priced; });
  var fuels=slipDateAsc(DB.fuel.filter(function(f){ return f.emp===e.id && inCut(f.date); }));

  var ab=absentCount(e.id,m,dcut);
  var anyJob=dcut ? DB.job.some(function(j){ return j.emp===e.id && inCut(j.date) && !isCompanyJob(j); }) : workedMonth(e.id,m);
  var allow=anyJob ? allowOf(e.id,m,dcut) : 0;
  /* 🔴 ของเดิมบวก j.price ตรงๆ → ตกค่าจุดแวะทั้งก้อน และคิดโหมด "คิว"/"วัน" ผิดด้วย
     แถวในตารางโชว์ payOf(j) ซึ่งรวมจุดแวะอยู่แล้ว ยอดรวมข้างล่างจึงน้อยกว่าผลบวกของแถว
     (เจอ 7 ก.ย. 2569 ใบของสัญจร เดือน ก.ย. รวม 3,700 ทั้งที่แถวบวกกันได้ 3,900)
     **บวกเงินในใบสรุปต้องใช้ฟังก์ชันเดียวกับที่หน้าจอใช้เสมอ อย่าอ่านช่องดิบ** */
  var base=0, nightTot=0, nightsN=0, stopTot=0, stopN=0, stopJ=0, stopOld=0, waitTot=0, waitN=0;
  list.forEach(function(j){
    base+=payBase(j); nightTot+=nightPay(j); nightsN+=(j.nights||0);
    if(waitPayOf(j)>0){ waitTot+=waitPayOf(j); waitN++; }
    stopTot+=stopsPay(j); stopN+=stopsOf(j).length;
    if(stopsOf(j).length){ stopJ++; if(!stopFlat(j)) stopOld++; }
  });
  var AD=adjSum(e.id,m), CO=carryOut(e.id,m), fee=base+nightTot+stopTot+waitTot, net=fee+allow+AD.st/100;

  var fuelBaht=0, fuelL=0;
  fuels.forEach(function(f){
    fuelBaht+=(f.amount||0);
    if(f.price>0) fuelL+=(f.amount||0)/f.price;
  });

  /* ตั้งต้นตัวใหญ่ไว้ก่อน เดี๋ยว slipFit() วัดของจริงแล้วค่อยบีบเท่าที่จำเป็น */
  var fs="10.5pt", pd="3.2pt";

  var plates=slipPlates(mine);
  /* จุดแวะแยกบรรทัดของตัวเอง (เจ้าของขอ 7 ก.ย. 2569)
     Why: เดิมยอดจุดแวะถูกบวกซ่อนอยู่ในเงินของงานหลัก คนขับอ่านแล้วไม่รู้ว่ามาจากไหน
     ช่อง "คืน" → "เลขที่งาน" (คุณหลิงขอ 26 ธ.ค. 69) · ค่านอนรอหน้างานแยกเป็นบรรทัด ↳ เฉพาะงานที่มี
     บรรทัดงาน = ค่างาน · บรรทัด ↳ = ค่านอนรอหน้างาน/ค่าจุดแวะจุดนั้น · บวกลงมาได้ตรงกับยอดรวม */
  function slipRow(j){
    var h='<tr><td class="c num">'+fmtDate(j.date).slice(0,5)+'</td>' +
      '<td class="c num" style="white-space:nowrap">'+esc(j.no||"–")+'</td>' +
      '<td class="num">'+esc(truck(j.truck).plate)+'</td>' +
      '<td>'+esc(jobTitle(j)) +
        (j.note?'<div class="sh-note">หมายเหตุ: '+esc(j.note)+'</div>':'')+'</td>' +
      '<td class="r num">'+baht(payBase(j))+'</td><!--D--></tr>';
    if(nightPay(j)>0) h+='<tr class="sh-stop"><td></td><td></td><td></td><td style="padding-left:14pt">↳ นอนรอที่หน้างาน '+j.nights+' คืน</td>'+
         '<td class="r num">'+baht(nightPay(j))+'</td><!--D--></tr>';
    /* ค่าแวะแบบเหมาต่องาน (ตั้งแต่ ก.ย. 2569) → รวมเป็นบรรทัดเดียว ไม่แตกยอดรายจุด
       Why: เจ้าของติ 3 ต.ค. — บรรทัด 100 · 100 ทำให้ฝ่ายการเงินเข้าใจว่าจ่าย 200 ทั้งที่เหมาแค่ 100 */
    var SL=stopsOf(j);
    /* ค่ารอคิว (v42) บรรทัดของตัวเอง ให้บวกลงมาได้ตรงกับยอดรวม */
    if(waitPayOf(j)>0){
      var wpl=waitPlaceOf(j);
      h+='<tr class="sh-stop"><td></td><td></td><td></td><td style="padding-left:14pt">↳ ค่ารอคิว'+(wpl?' '+esc(wpl.name):'')+' ('+hmTxt(waitMinsOf(j))+' ชม.)</td>'+
         '<td class="r num">'+baht(waitPayOf(j))+'</td><!--D--></tr>';
    }
    if(SL.length && stopFlat(j)){
      h+='<tr class="sh-stop"><td></td><td></td><td></td>' +
         '<td style="padding-left:14pt">↳ ค่าแวะรับสินค้า เหมา ('+SL.length+' จุด: '+SL.map(function(t,i){
             return (t.seq||i+1)+(t.mat?' · '+esc(t.mat):'');
           }).join(", ")+')</td>' +
         '<td class="r num">'+baht(stopsPay(j))+'</td><!--D--></tr>';
      return h;
    }
    SL.forEach(function(t,i){
      h+='<tr class="sh-stop"><td></td><td></td><td></td>' +
         '<td style="padding-left:14pt">↳ แวะรับ จุดที่ '+(t.seq||i+1) +
           (t.mat?' · '+esc(t.mat):'') + (t.note?' — '+esc(t.note):'') + '</td>' +
         '<td class="r num">'+baht(stopPay(t))+'</td><!--D--></tr>';
    });
    return h;
  }
  /* ยอดรวมรายวัน (3 ต.ค. 2569 — เจ้าของขอ) = คอลัมน์ "รวมวัน" ขวาสุด รวมเป็นช่องเดียวต่อวัน (rowspan)
     Why ไม่ทำเป็นแถวแยก: ลองแล้วใบยาวขึ้น ~23 แถว ช่องเซ็นชื่อหลุดไปหน้า 3 คนเดียว
     คืนเป็นก้อนรายวัน เพื่อให้แบบสองคอลัมน์ตัดแบ่งที่รอยต่อวัน ไม่ตัดกลางวัน */
  function slipDays(L){
    var out=[], cur=null;
    L.forEach(function(j){
      if(!cur || cur.date!==j.date){ cur={date:j.date, jobs:[]}; out.push(cur); }
      cur.jobs.push(j);
    });
    return out.map(function(g){
      var parts=g.jobs.map(slipRow).join("").split("<!--D-->");
      var tot=g.jobs.reduce(function(a,j){ return a+payOf(j); },0), h="";
      for(var i=0;i<parts.length;i++){
        h+=parts[i];
        /* ช่องเดียวต่อวัน (rowspan) ตัวเลขกึ่งกลางแนวตั้ง ชิดขวา — เจ้าของขอ 3 ต.ค. 2569 */
        if(i===0) h += '<td class="r num sh-dt" rowspan="'+(parts.length-1)+'">'+baht(tot)+'</td>';
      }
      /* tbody ต่อวัน + ห้ามตัดกลาง → ตอนพิมพ์ทั้งวันจะอยู่หน้าเดียวกัน ช่องรวมวันไม่ขาดครึ่ง */
      return {n:g.jobs.length, html:'<tbody class="sh-dg">'+h+'</tbody>'};
    });
  }
  var HEAD='<thead><tr><th class="c">วันที่</th><th class="c">เลขที่งาน</th><th>ทะเบียน</th><th>รายการงาน</th>' +
           '<th class="r">เงิน</th><th class="r">รวมวัน</th></tr></thead>';
  var CG1='<colgroup><col style="width:9%"><col style="width:13%"><col style="width:12%"><col><col style="width:11%"><col style="width:12%"></colgroup>';
  var CG2='<colgroup><col style="width:12%"><col style="width:18%"><col style="width:17%"><col><col style="width:14%"><col style="width:15%"></colgroup>';
  var TS=' style="font-size:'+fs+'; --pd:'+pd+'"';
  var table;
  if(!list.length){
    table='<table'+TS+'>'+CG1+HEAD+'<tbody><tr><td colspan="6" class="c">ไม่มีงานที่ใส่ค่าเที่ยวแล้วใน'+(dcut?'ช่วงวันที่ 1–'+dcut:'เดือนนี้')+'</td></tr></tbody></table>';
  }else{
    /* ทำไว้ทั้งสองแบบ แล้ว slipFit() วัดของจริงเลือกให้ว่าจะใช้แบบไหน
       Why: คอลัมน์เดียวอ่านง่ายกว่า ใช้ก่อนเสมอ ถ้าล้นแผ่นค่อยสลับเป็นสองคอลัมน์
       ประหยัดกระดาษได้เท่าตัวโดยตัวหนังสือยังเท่าเดิม ดีกว่าย่อจนอ่านไม่ออก */
    var half=Math.ceil(list.length/2), DAYS=slipDays(list), cut=0, acc=0;
    while(cut<DAYS.length && acc<half){ acc+=DAYS[cut].n; cut++; }
    var dh=function(a){ return a.map(function(x){ return x.html; }).join(""); };
    table='<div class="sh-t1">' +
        '<table'+TS+'>'+CG1+HEAD+dh(DAYS) +
        '<tfoot style="display:table-row-group"><tr><td colspan="4">รวมค่าเที่ยว</td>' +
        '<td class="r num">'+baht(fee)+'</td><td class="r num">'+baht(fee)+'</td></tr></tfoot></table>' +
      '</div>' +
      '<div class="sh-t2 sh-off"><div class="sh-2col">' +
        '<table'+TS+'>'+CG2+HEAD+dh(DAYS.slice(0,cut))+'</table>' +
        '<table'+TS+'>'+CG2+HEAD+dh(DAYS.slice(cut))+'</table>' +
      '</div></div>';
  }
  return '<div class="sheet">' +
    '<div class="sh-top">' +
      '<div class="sh-co">รุ่งชัย น้ำโสม<small>ใบสรุปค่าเที่ยวพนักงาน</small></div>' +
      '<div class="sh-ti">ประจำเดือน '+fmtMonth(m)+(dcut?'<br>วันที่ 1–'+dcut:'')+'</div>' +
    '</div>' +
    '<div class="sh-who">' +
      '<div><b>คนขับ:</b> '+esc(e.name||"–")+'</div>' +
      '<div><b>รถที่ขับเดือนนี้:</b> '+(plates.length?esc(plates.join(", ")):"–")+'</div>' +
      '<div><b>วันที่ออกงาน:</b> '+uniqDays(list)+' วัน</div>' +
    '</div>' +
    '<div class="sh-lab">รายการงาน '+list.length+' งาน</div>' +
    table +
    (pend.length ? '<div class="sh-warn">ยังมีงานที่เจ้าของยังไม่ได้ใส่ค่าเที่ยว '+pend.length+' งาน — ยอดในใบนี้ยังไม่รวมงานเหล่านั้น</div>' : '') +
    '<div class="sh-sum">' +
      '<div class="sh-row"><span>ค่าเที่ยว ('+list.length+' งาน)</span><b class="num">'+baht(fee)+'</b></div>' +
      '<div class="sh-row sub"><span>ค่างาน</span><span class="num">'+baht(base)+'</span></div>' +
      (nightTot>0 ? '<div class="sh-row sub"><span>นอนรอที่หน้างาน '+nightsN+' คืน</span><span class="num">'+baht(nightTot)+'</span></div>' : '') +
      (stopN ? '<div class="sh-row sub"><span>'+(stopOld ? 'ค่าแวะรับสินค้า '+stopN+' จุด' : 'ค่าแวะรับสินค้า เหมา '+stopJ+' งาน'+(stopTot===stopJ*stopRate()?' × '+baht(stopRate()):'')+' (แวะรวม '+stopN+' จุด)')+'</span><span class="num">'+baht(stopTot)+'</span></div>' : '') +
      (waitN ? '<div class="sh-row sub"><span>ค่ารอคิวโรงโม่ '+waitN+' ครั้ง</span><span class="num">'+baht(waitTot)+'</span></div>' : '') +
      '<div class="sh-row"><span>เบี้ยเลี้ยง</span><b class="num">'+baht(allow)+'</b></div>' +
      '<div class="sh-row sub"><span>'+(anyJob
        ? (allowDays(m,e.id,dcut)>=allowDen(m) ? 'เบี้ยเลี้ยงเต็มเดือน '+baht(DB.set.allow||0)
            : (startDayIn(e.id,m)>1 ? 'เบี้ยเลี้ยงตั้งแต่วันเริ่มงาน '+fmtDate(e.startDate)+' = '+allowDays(m,e.id,dcut)+' วัน' : 'เบี้ยเลี้ยงถึงวันที่ '+allowDays(m,e.id,dcut))+
              ' = '+baht(DB.set.allow||0)+' ÷ '+allowDen(m)+' × '+allowDays(m,e.id,dcut)+' = '+baht(allowBase(m,e.id,dcut)))+
          (ab ? ' − '+(isAutoAbs(m)?'ลา':'ขาดงาน')+' '+ab+' วัน × '+baht(dedRate(m))+' = '+baht(allowBase(m,e.id,dcut)-allowOf(e.id,m,dcut)) : '') +
          (isAutoAbs(m) && ab ? ' (วันที่ '+leaveDays(e.id,m,dcut).map(function(x){ return x.d; }).join(", ")+')' : '') +
          (isAutoAbs(m) && !monthConfirmed(m) ? ' · ⚠️ ยังไม่ยืนยันวันหยุดของเดือนนี้' : '')
        : (dcut?'ช่วงนี้':'เดือนนี้')+'ไม่มีงานเลย จึงไม่คิดเบี้ยเลี้ยง')+'</span><span></span></div>' +
      AD.items.map(function(x){ return '<div class="sh-row"><span>'+esc(adjText(x))+'</span><b class="num">'+adjB(x.amount_st)+'</b></div>'; }).join('') +
      '<div class="sh-net"><span>รวมจ่ายสุทธิ</span><span class="num">'+baht(net)+' บาท</span></div>' +
      (CO&&dcut?'<div class="sh-row sub"><span>เดือนนี้มีงานท้ายเดือนยกไปจ่ายรอบ '+esc(fmtMonth(CO.ym))+'</span><span></span></div>':CO?'<div class="sh-row"><span>ในยอดนี้มีส่วนที่ยกไปจ่ายรอบ '+esc(fmtMonth(CO.ym))+'</span><b class="num">'+(CO.amount_st<0?"−":"")+baht(Math.abs(CO.amount_st)/100)+'</b></div>':'') +
    '</div>' +
    '<div class="sh-fuel"><b>ค่าน้ำมันที่เติม'+(dcut?'วันที่ 1–'+dcut:'เดือนนี้')+' '+baht(fuelBaht)+' บาท</b>' +
      (fuelL?' ('+fuelL.toFixed(1)+' ลิตร)':'') + ' · '+fuels.length+' ครั้ง — บริษัทเป็นผู้ออก <b>ไม่รวมในยอดจ่าย</b>ด้านบน</div>' +
    '<div class="sh-sign">' +
      '<div><div class="ln"></div>ผู้รับเงิน (คนขับ)<br>'+esc(e.name||"")+'<br>วันที่ ......... / ......... / .........</div>' +
      '<div><div class="ln"></div>ผู้จ่ายเงิน (เจ้าของ)<br>&nbsp;<br>วันที่ ......... / ......... / .........</div>' +
    '</div>' +
    '<div class="sh-foot">พิมพ์จากแอปค่าเที่ยว รุ่งชัย น้ำโสม เมื่อ '+fmtDate(today())+'</div>' +
  '</div>';
}
/* บีบตารางเท่าที่จำเป็นให้คนขับหนึ่งคนจบใน 1 แผ่น
   Why วัดของจริงแทนการเดาจากจำนวนแถว: ชื่องานยาวไม่เท่ากัน บางแถวตัดสองบรรทัด
   วัดในกล่องซ่อนกว้าง 190mm (= A4 หัก margin 10mm สองข้าง) เพื่อให้ผลเหมือนตอนพิมพ์
   ต่อให้เปิดบนจอมือถือแคบๆ ก็ตาม */
function slipFit(sheet){
  var BUDGET = 277 * 96 / 25.4;              /* 297mm - ขอบบนล่าง 10mm = 277mm */
  var probe = document.getElementById("slipProbe");
  if(!probe){
    probe = document.createElement("div");
    probe.id = "slipProbe";
    probe.style.cssText = "position:fixed; left:-99999px; top:0; width:190mm; visibility:hidden; pointer-events:none";
    document.body.appendChild(probe);
  }
  probe.innerHTML = "";
  var c = sheet.cloneNode(true);
  c.style.width="auto"; c.style.maxWidth="none"; c.style.margin="0";
  c.style.padding="0"; c.style.boxShadow="none";
  probe.appendChild(c);

  function show(node,on){ if(node) node.className = node.className.replace(/\s*sh-off/g,"") + (on?"":" sh-off"); }
  var c1=c.querySelector(".sh-t1"), c2=c.querySelector(".sh-t2");
  var s1=sheet.querySelector(".sh-t1"), s2=sheet.querySelector(".sh-t2");

  /* 1) คอลัมน์เดียวเสมอ (3 ต.ค. 2569 — เจ้าของติ "ทำไมของสัญจรกับแม็กหน้าตาไม่เหมือนกัน เอาแบบเดียว")
     เดิมงานเยอะจนล้นแผ่นจะสลับเป็นสองคอลัมน์ + ย่อตัวอักษร → ใบแต่ละคนหน้าตาต่างกัน และวันที่ขาดเป็น "01/0 9"
     ตอนนี้ทุกใบคอลัมน์เดียว ตัวอักษรขนาดเดียวกัน ยาวกว่า 1 แผ่นก็ต่อหน้า 2 (หัวตารางพิมพ์ซ้ำให้เอง) */
  var two=false;
  show(s1,true); show(s2,false);

  /* 2) ไม่ย่อตัวอักษรแล้ว — ทุกใบขนาดเท่ากัน */
  var tc = c.querySelectorAll("table"), tr = sheet.querySelectorAll("table");
  var f = 10.5, p = 3.2, i;
  for(i=0; i<0; i++){
    if(c.scrollHeight <= BUDGET) break;
    if(f <= 8.0) break;
    f = Math.max(8.0, f - 0.3);
    p = Math.max(1.1, p - 0.2);
    tc.forEach(function(x){ x.style.fontSize=f.toFixed(2)+"pt"; x.style.setProperty("--pd", p.toFixed(2)+"pt"); });
  }
  tr.forEach(function(x){ x.style.fontSize=f.toFixed(2)+"pt"; x.style.setProperty("--pd", p.toFixed(2)+"pt"); });
  probe.innerHTML = "";
}
/* คนที่ออกใบสรุปเดือนนั้นได้ = มีงาน หรือมีรายการปรับยอด (คุณหลิงสั่ง 26 ธ.ค. 69: ไม่มีรายการ ไม่ต้องขึ้นชื่อ) */
function slipHas(e, m, cut){
  return isDriver(e) && (adjSum(e.id,m).items.length>0 || !!carryOut(e.id,m) || DB.job.some(function(j){ return j.emp===e.id && ym(j.date)===m && !(cut && j.date>m+"-"+pad(cut)); }));
}
/* ช่อง "ถึงวันที่": เดือนนี้เลือกได้ถึงวันนี้ · เดือนก่อนถึงสิ้นเดือน · เปลี่ยนเดือน = กลับค่าตั้งต้น */
function slipMax(m){ var t=today(); return ym(t)===m ? t : m+"-"+pad(dimOf(m)); }
function slipToFill(m){
  var d=$("slipTo"); if(!d || d===document.activeElement) return;
  var mx=slipMax(m), auto=d.dataset.auto===d.value;
  d.min=m+"-01"; d.max=mx;
  if(!d.value || ym(d.value)!==m || d.value>mx || auto){ d.value=mx; d.dataset.auto=mx; }
  slipToTxt(); d.onchange=slipToTxt;
}
function slipToTxt(){ var d=$("slipTo"); $("slipToTh").textContent=d.value ? "= "+fmtDate(d.value) : ""; }
/* คืน 0 = ถึงสิ้นเดือน (ทั้งเดือน) · เลขวัน = ตัดที่วันนั้น · -1 = ไม่ถูกต้อง */
function slipCut(m){
  var v=$("slipTo").value, mx=slipMax(m);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(v) || ym(v)!==m || v>mx) return -1;
  return v===m+"-"+pad(dimOf(m)) ? 0 : parseInt(v.slice(8,10),10);
}
function slipFill(m){
  var sel=$("slipWho"); if(!sel) return;
  var keep=sel.value;
  var opts='<option value="*">ทุกคน (แยกคนละแผ่น)</option>';
  DB.emp.filter(function(e){ return slipHas(e,m); }).forEach(function(e){ opts+='<option value="'+e.id+'">'+esc(e.name||"(ไม่มีชื่อ)")+'</option>'; });
  sel.innerHTML=opts;
  if(keep) sel.value=keep;
  if(!sel.value) sel.value="*";
  slipToFill(m);
}
/* รายการปรับยอดต้องสดและโหลดได้ก่อน ถึงออกใบ (26 ธ.ค. 69) */
function slipOpen(){
  var m=$("monPick").value, who=$("slipWho").value||"*", b=$("slipGo"), cut=slipCut(m);
  if(cut<0){ toast("เลือก \"ถึงวันที่\" ให้อยู่ในเดือนนี้ก่อน"); return; }
  if(m<ADJ_FROM){ slipShow(m,who,cut); return; }
  b.disabled=true;
  adjGet(true).then(function(d){ b.disabled=false; if(d) slipShow(m,who,cut); else toast("ยังทำใบสรุปไม่ได้ — โหลดรายการปรับยอดไม่ได้ ("+ADJ.err+")",5000); });
}
function slipShow(m, who, cut){
  var who_list;
  if(who==="*"){
    /* ออกใบเฉพาะคนที่มีงานในเดือนนั้น จะได้ไม่พิมพ์แผ่นเปล่าเปลืองกระดาษ */
    who_list = DB.emp.filter(function(e){ return slipHas(e,m,cut); }).sort(function(a,b){ return (a.name||"").localeCompare(b.name||"","th"); });
    if(!who_list.length){ toast(cut?"ช่วงวันที่นี้ยังไม่มีใครมีงาน":"เดือนนี้ยังไม่มีใครมีงาน"); return; }
  } else {
    who_list = [find(DB.emp,who)].filter(Boolean);
  }
  if(!who_list.length){ toast("ยังไม่มีคนขับในระบบ"); return; }
  var body="";
  who_list.forEach(function(e){ body+=slipSheet(e,m,cut); });
  var host=$("slip");
  host.innerHTML=
    '<div class="slipbar">' +
      '<button id="slipPrintBtn">🖨️ พิมพ์ / บันทึกเป็น PDF</button>' +
      '<button id="slipCloseBtn">✕ ปิด</button>' +
      '<div class="note">กระดาษ A4 แนวตั้ง · ถ้ากดพิมพ์แล้วไม่ขึ้น ให้เปิดลิงก์นี้ในเบราว์เซอร์ Chrome/Safari แล้วกดใหม่</div>' +
    '</div>' + body;
  host.classList.add("on");
  document.body.style.overflow="hidden";
  host.querySelectorAll(".sheet").forEach(slipFit);
  $("slipCloseBtn").onclick=slipClose;
  $("slipPrintBtn").onclick=function(){
    if(typeof window.print!=="function"){ toast("เครื่องนี้สั่งพิมพ์ไม่ได้ ให้เปิดในเบราว์เซอร์ Chrome หรือ Safari"); return; }
    /* ชื่อไฟล์ PDF ตอนบันทึก = ชื่อหน้าเว็บขณะพิมพ์ (3 ต.ค. 2569 — เจ้าของขอ)
       "ค่าเที่ยว รุ่งชัย - นายแม็ก กันยายน 69" · เลือกทุกคน = "… - ทุกคน กันยายน 69" */
    var fm=fmtMonth(m).split(" "), oldTitle=document.title;
    document.title="ค่าเที่ยว รุ่งชัย - "+(who_list.length===1 ? (who_list[0].name||"").trim() : "ทุกคน")+" "+fm[0]+" "+String(fm[1]||"").slice(-2)+(cut?" (1-"+cut+")":"");
    var back=function(){ document.title=oldTitle; window.removeEventListener("afterprint", back); };
    window.addEventListener("afterprint", back);
    try{ window.print(); }
    catch(err){ back(); toast("สั่งพิมพ์ไม่สำเร็จ ให้เปิดในเบราว์เซอร์ Chrome หรือ Safari"); }
  };
}
function slipClose(){
  var host=$("slip");
  host.classList.remove("on");
  host.innerHTML="";
  document.body.style.overflow="";
}
function renderMonth(){
  monthOptions($("monPick"), true);
  var m=$("monPick").value;
  slipFill(m);
  var list=DB.job.filter(function(j){ return ym(j.date)===m && j.status==="done" && j.priced; });
  /* เดือนไหนคนขับไม่มีงานเลย ไม่ต้องขึ้นในตาราง และไม่คิดเบี้ยเลี้ยง
     Why: เดิมนับทุกคนที่ role=driver แล้วให้เบี้ยเลี้ยงเต็ม 3,000 ต่อให้ไม่ได้วิ่งสักงาน
          คนที่เปิดบัญชีไว้ดูเฉยๆ กับคนที่ลาออกไปแล้ว ก็ยังโดนบวกเข้าต้นทุนคนขับ
          กติกานี้ตรงกับสรุปรายปีของคนขับ (renderMyYear) ที่ทำถูกอยู่แล้ว */
  var worked={};
  DB.job.forEach(function(j){ if(ym(j.date)===m && !isCompanyJob(j)) worked[j.emp]=1; });
  var allDrv=DB.emp.filter(isDriver);
  if(m>=ADJ_FROM) adjGet(false);   /* ได้ข้อมูลแล้ววาดหน้านี้ใหม่เอง (adjPaint) */
  var hasA=m>=ADJ_FROM, okA=!hasA||!!ADJ.d, star=okA?"":"*", totA=0;
  var drivers=allDrv.filter(function(e){ return worked[e.id] || adjSum(e.id,m).items.length; })
                    .sort(function(a,b){ return (a.name||"").localeCompare(b.name||"","th"); });
  var skipped=allDrv.length-drivers.length;
  var totFee=sumPay(list), totAllow=0;
  var h='<thead><tr><th>พนักงาน</th><th class="r">งาน</th><th class="r">วันออกงาน</th><th class="r">คืน</th><th class="r">วันขาด</th><th class="r">เบี้ยเลี้ยง</th><th class="r">ค่าเที่ยว</th>'+(hasA?'<th class="r">ปรับยอด</th>':'')+'<th class="r">รวมจ่าย</th></tr></thead><tbody>';
  drivers.forEach(function(e){
    var L=list.filter(function(j){ return j.emp===e.id; });
    var ab=absentCount(e.id,m);
    var allow=worked[e.id]?allowOf(e.id,m):0, A=adjSum(e.id,m);
    totAllow+=allow; totA+=A.st/100;
    h+='<tr><td>'+e.name+'</td><td class="r num">'+L.length+'</td><td class="r num">'+uniqDays(L)+'</td>' +
       '<td class="r num">'+sum(L,"nights")+'</td>' +
       (isAutoAbs(m)
         ? '<td class="r num" title="'+esc(absNote(e.id,m))+'">'+ab+'</td>'
         : '<td class="r"><input type="number" min="0" max="31" value="'+ab+'" data-ab="'+e.id+'" style="width:66px; text-align:right"></td>') +
       '<td class="r num">'+baht(allow)+'</td><td class="r num">'+baht(sumPay(L))+'</td>' +
       (hasA?'<td class="r num" title="'+esc(A.items.map(adjText).join(" · "))+'">'+(!okA?(ADJ.err?"!":"…"):A.items.length?adjB(A.st):"–")+'</td>':'') +
       '<td class="r num" style="font-weight:600">'+baht(allow+sumPay(L)+A.st/100)+star+'</td></tr>';
  });
  h+='</tbody><tfoot><tr><td>รวมทั้งหมด</td><td class="r num">'+list.length+'</td><td></td>' +
     '<td class="r num">'+sum(list,"nights")+'</td><td></td>' +
     '<td class="r num">'+baht(totAllow)+'</td><td class="r num">'+baht(totFee)+'</td>' +
     (hasA?'<td class="r num">'+(!okA?(ADJ.err?"!":"…"):totA?adjB(totA*100):"–")+'</td>':'') +
     '<td class="r num">'+baht(totAllow+totFee+totA)+star+'</td></tr></tfoot>';
  adjMonth(m);
  var tbl=$("monTable"); tbl.innerHTML=h;
  tbl.querySelectorAll("[data-ab]").forEach(function(inp){
    /* วันขาดไปหักเบี้ยเลี้ยง = เรื่องเงิน แอดมินดูได้แต่แก้ไม่ได้ */
    if(isAdmin(me)){ inp.disabled=true; inp.title="ต้องให้เจ้าของเป็นคนกรอกวันขาด"; return; }
    inp.onchange=function(){
      var id=inp.dataset.ab;
      DB.absent[id]=DB.absent[id]||{};
      DB.absent[id][m]=Math.max(0, parseInt(inp.value,10)||0);
      save(); renderMonth();
    };
  });
  $("slipGo").onclick=slipOpen;
  var pend=DB.job.filter(function(j){ return ym(j.date)===m&&j.status==="done"&&!j.priced; }).length;
  $("monTiles").innerHTML=
    tile("ต้นทุนคนขับรวม", baht(totFee+totAllow+totA)+star, "เบี้ยเลี้ยง + ค่าเที่ยว"+(totA?" + ปรับยอด "+adjB(totA*100):"")+" · "+fmtMonth(m)+(okA?"":" · * ยังไม่รวมรายการปรับยอด"), true) +
    tile("ค่าเที่ยว", baht(totFee), list.length+" งาน"+(pend?" · รอราคา "+pend:"")) +
    tile("เบี้ยเลี้ยง", baht(totAllow), Object.keys(worked).filter(function(k){ return allDrv.some(function(e){ return e.id===k; }); }).length+" คนที่มีงานเดือนนี้") +
    tile("ค่าค้างคืนรวม", baht(list.reduce(function(s,j){ return s+nightPay(j); },0)), sum(list,"nights")+" คืน (ราคาต่อคืนแยกตามงาน)");
  $("monHint").innerHTML = (isAdmin(me)
      ? "เบี้ยเลี้ยง"+(allowDays(m)>=allowDen(m)?"จ่ายเต็มเดือน":"<b>"+allowNote(m)+"</b>")+" หักเฉพาะวันที่ขาดงาน — <b>ช่องวันขาดต้องให้เจ้าของเป็นคนกรอก</b>"
      : "เบี้ยเลี้ยง"+(allowDays(m)>=allowDen(m)?"จ่ายเต็มเดือน":"<b>"+allowNote(m)+"</b>")+" หักเฉพาะวันที่ขาดงาน — กรอกวันขาดในตารางได้เลย") +
    (skipped ? ' · <b>ไม่แสดง '+skipped+' คนที่ไม่มีงานในเดือนนี้ (ไม่คิดเบี้ยเลี้ยงให้)</b>' : "");
  groupTable($("monType"), list, function(j){return j.type;}, function(k){return TYPE_LABEL[k];}, "ประเภทงาน");
  paintCoSplit(m);
  var drvW=drivers.filter(function(e){ return worked[e.id]; });   /* วันหยุด/ช่วงค่าแรง ดูเฉพาะคนที่มีงาน */
  paintOffDays(m, drvW);
  rvPaintMonth(m, drvW, list);
  rvPaintCmp(m);
  if(isAutoAbs(m)) $("monHint").innerHTML = "เบี้ยเลี้ยง"+(allowDays(m)>=allowDen(m)?"จ่ายเต็มเดือน":"<b>"+allowNote(m)+"</b>")+
    " · <b>วันที่ไม่มีงานลง = ลา</b> หักวันละ "+baht(dedRate(m))+" ("+baht(DB.set.allow||0)+" ÷ "+dimOf(m)+") — แก้วันหยุด/วันมาทำงานได้ที่ \"วันหยุด / วันลา\" ด้านล่าง"+
    (monthConfirmed(m)?"":" · <b>ยังไม่ยืนยัน</b>") +
    (skipped ? ' · <b>ไม่แสดง '+skipped+' คนที่ไม่มีงานในเดือนนี้ (ไม่คิดเบี้ยเลี้ยงให้)</b>' : "");
}
/* แยกต้นทุนสองบริษัท + สัดส่วน กม. ต่อคัน (v33) — นับงานที่ปิดแล้วทุกใบ ค่าเที่ยวนับเฉพาะที่ใส่ราคาแล้ว */
function paintCoSplit(m){
  var done=DB.job.filter(function(j){ return ym(j.date)===m && j.status==="done"; });
  var g={rc:{n:0,pay:0,km:0,wait:0}, ts:{n:0,pay:0,km:0,wait:0}};
  done.forEach(function(j){ var x=g[costOwner(j)]; x.n++; x.km+=kmOf(j); if(j.priced) x.pay+=payOf(j); else x.wait++; });
  var h='<thead><tr><th>บริษัท</th><th class="r">งาน</th><th class="r">กม.</th><th class="r">ค่าเที่ยว</th></tr></thead><tbody>';
  ["rc","ts"].forEach(function(k){
    var x=g[k];
    h+='<tr><td><span class="pill co-'+k+'">'+CO_ICON[k]+' '+CO_LABEL[k]+'</span>'+(x.wait?' <span class="hint">รอราคา '+x.wait+'</span>':'')+'</td>'+
       '<td class="r num">'+x.n+'</td><td class="r num">'+x.km.toFixed(0)+'</td><td class="r num">'+baht(x.pay)+'</td></tr>';
  });
  h+='</tbody><tfoot><tr><td>รวม</td><td class="r num">'+(g.rc.n+g.ts.n)+'</td><td class="r num">'+(g.rc.km+g.ts.km).toFixed(0)+
     '</td><td class="r num">'+baht(g.rc.pay+g.ts.pay)+'</td></tr></tfoot>';
  $("monCo").innerHTML=h;
  var t={};
  done.forEach(function(j){
    if(!j.truck) return;
    var x=t[j.truck]=t[j.truck]||{rc:0,ts:0,nrc:0,nts:0};
    var o=costOwner(j); x[o]+=kmOf(j); x["n"+o]++;
  });
  var ids=Object.keys(t).sort(function(a,b){ return (truck(a).plate||"").localeCompare(truck(b).plate||"","th"); });
  var h2='<thead><tr><th>รถ</th><th class="r">รุ่งชัย (กม.)</th><th class="r">ท่าทราย (กม.)</th><th class="r">ส่วนของท่าทราย</th></tr></thead><tbody>';
  if(!ids.length) h2+='<tr><td colspan="4" style="color:var(--ink3)">ไม่มีรายการ</td></tr>';
  ids.forEach(function(id){
    var x=t[id], tot=x.rc+x.ts, pct= tot>0 ? Math.round(x.ts/tot*100) : 0;
    h2+='<tr><td>'+esc(truck(id).plate||"–")+(isCompanyTruck(id)?' <span class="hint">รถบริษัท</span>':'')+'</td>'+
        '<td class="r num">'+x.rc.toFixed(0)+' <span class="hint">('+x.nrc+')</span></td>'+
        '<td class="r num">'+x.ts.toFixed(0)+' <span class="hint">('+x.nts+')</span></td>'+
        '<td class="r num" style="font-weight:600">'+(tot>0?pct+'%':'–')+'</td></tr>';
  });
  $("monCoTruck").innerHTML=h2+'</tbody>';
}
/* =============== สิทธิ์พนักงาน — เจ้าของเป็นคนกดเปิดให้คนขับใหม่ =============== */
function activeOwners(){ return DB.emp.filter(function(e){ return e.role==="owner" && e.active!==false; }); }
/* 🔴 active=false มีสองความหมาย แยกด้วย leftAt (v31 · 18 ก.ย. 2569 — เจ้าของสั่ง)
   `leftAt` ว่าง = คนใหม่ล็อกอิน LINE เข้ามาแล้วรอเจ้าของกดเปิด → ต้องเด้งกล่องเหลืองเตือน
   `leftAt` มีค่า = เจ้าของกดปิดเอง (ลาออก/พักงาน) → **ห้ามเด้งเตือน ห้ามไฮไลท์**
   [stated] เจ้าของ: "ไม่ชอบที่ชื่อนายบอยโชว์หราเป็นไฮไลท์" (บอยลาออกแต่ไปโผล่ในกล่อง "รอเปิดใช้งาน") */
function isPendingEmp(e){ return e.active===false && !e.leftAt; }
function isGoneEmp(e){    return e.active===false && !!e.leftAt; }
function goneDate(e){ var d=String(e.leftAt||"").slice(0,10); return d ? fmtDate(d) : ""; }
function pendingEmps(){ return DB.emp.filter(isPendingEmp); }
/* กดสองครั้งถึงทำจริง — ไม่ใช้ confirm() เพราะ Safari มีปุ่ม "ระงับกล่องโต้ตอบ" ที่ทำให้ปุ่มตายเงียบ */
function armBtn(btn, label, run){
  var t=null, orig=btn.innerHTML;
  btn.onclick=function(){
    if(btn.getAttribute("data-armed")==="1"){
      clearTimeout(t); btn.setAttribute("data-armed",""); btn.innerHTML=orig; run(); return;
    }
    btn.setAttribute("data-armed","1"); btn.innerHTML=label;
    t=setTimeout(function(){ btn.setAttribute("data-armed",""); btn.innerHTML=orig; }, 4500);
  };
}
/* next = สภาพหลังแก้ {role,active} — ต้องเช็กฝั่งหน้าเว็บด้วย
   เพราะ trigger employees_owner_guard เด้งตอน sync ทีหลัง หน้าจอจะไม่ตรงกับฐานข้อมูล */
function guardOwner(e, next){
  var n=DB.emp.filter(function(x){
    if(x.id===e.id) return next.role==="owner" && next.active!==false;
    return x.role==="owner" && x.active!==false;
  }).length;
  if(n===0){ toast("ต้องเหลือเจ้าของที่เปิดใช้งานอย่างน้อย 1 คน ไม่งั้นจะไม่มีใครใส่ค่าเที่ยวได้"); return false; }
  return true;
}
/* ปุ่มเปลี่ยนบทบาท โชว์เฉพาะบทบาทที่ยังไม่ใช่ของคนนี้ */
function roleBtns(e){
  var h="";
  [["owner","ตั้งเป็นเจ้าของ"],["admin","ตั้งเป็นแอดมิน"],["driver","ลดเป็นคนขับ"]].forEach(function(x){
    if(x[0]===e.role) return;
    h+='<button class="btn sm" data-emp-role="'+e.id+'" data-to="'+x[0]+'">'+x[1]+'</button>';
  });
  return h;
}
function empCard(e){
  var isMe = !!(me && e.id===me.id), pend = isPendingEmp(e), gone = isGoneEmp(e);
  /* ไฮไลท์เหลืองเก็บไว้ให้ "คนรอเปิดใช้งาน" เท่านั้น — คนที่ออกแล้วต้องเงียบๆ */
  return '<div class="card pad" style="margin-bottom:10px'+
      (pend?'; border-color:var(--warn); background:var(--warn-soft)':'')+
      (gone?'; opacity:.72':'')+'">' +
    '<div class="row" style="gap:8px; flex-wrap:wrap; align-items:center">' +
      '<b style="font-size:17px'+(gone?'; color:var(--ink3); font-weight:600':'')+'">'+esc(e.name||"(ยังไม่มีชื่อ)")+'</b>' +
      '<span class="pill '+rolePill(e.role)+'">'+roleLabel(e.role)+'</span>' +
      (pend?'<span class="pill t4">รอเปิดใช้งาน</span>':'') +
      (gone?'<span class="pill t1">ไม่ได้ใช้งานแล้ว'+(goneDate(e)?' · '+goneDate(e):'')+'</span>':'') +
      (isMe?'<span class="pill t3">คุณ</span>':'') +
      (e.payVia==="ts"?'<span class="pill co-ts">⛱️ พนักงานท่าทราย</span>':'') +
    '</div>' +
    '<div class="hint num" style="margin-top:4px; word-break:break-all">'+esc(e.line||"–")+'</div>' +
    (isDriver(e) && e.startDate ? '<div class="hint" style="margin-top:2px">เริ่มงาน '+fmtDate(e.startDate)+'</div>' : '') +
    '<div class="row" style="gap:8px; margin-top:10px; flex-wrap:wrap">' +
      '<button class="btn sm '+(pend?"primary":"ghost")+'" data-emp-act="'+e.id+'">'+
        (gone?"เปิดใช้งานอีกครั้ง":(pend?"✓ เปิดใช้งาน":"ปิดใช้งาน"))+'</button>' +
      roleBtns(e) +
      '<button class="btn sm" data-emp-ren="'+e.id+'">แก้ชื่อ</button>' +
      (isOwner(me) && isDriver(e) ? '<button class="btn sm" data-emp-pay="'+e.id+'">'+
        (e.payVia==="ts"?"ย้ายกลับเป็นพนักงานรุ่งชัย":"ตั้งเป็นพนักงานท่าทราย")+'</button>' : '') +
      (isOwner(me) && isDriver(e) ? '<button class="btn sm" data-emp-start="'+e.id+'">แก้วันเริ่มงาน</button>' : '') +
      '<button class="btn sm ghost" data-emp-del="'+e.id+'">ลบ</button>' +
    '</div></div>';
}
function wireEmpCards(){
  document.querySelectorAll("[data-emp-act]").forEach(function(b){
    var e=find(DB.emp, b.getAttribute("data-emp-act")); if(!e) return;
    var turnOn = e.active===false;
    var run=function(){
      if(!turnOn && !guardOwner(e,{role:e.role, active:false})) return;
      e.active=turnOn;
      /* ปิดเอง = ลงเวลาไว้ว่าออกแล้ว · เปิดกลับ = ล้างทิ้ง กลับมาเป็นคนทำงานปกติ */
      e.leftAt = turnOn ? null : new Date().toISOString();
      save(); render();
      toast(turnOn ? (e.name+" เปิดใช้งานแล้ว เข้าใช้ได้เลย")
                   : ("ปิดใช้งาน "+e.name+" แล้ว — เข้าแอปไม่ได้ แต่ประวัติกับยอดเงินยังอยู่ครบ"), 5000);
    };
    if(turnOn) b.onclick=run; else armBtn(b,"แน่ใจ? กดอีกครั้ง",run);
  });
  document.querySelectorAll("[data-emp-role]").forEach(function(b){
    var e=find(DB.emp, b.getAttribute("data-emp-role")); if(!e) return;
    var to = b.getAttribute("data-to");
    armBtn(b,"แน่ใจ? กดอีกครั้ง",function(){
      if(!guardOwner(e,{role:to, active:(to==="owner"?true:e.active)})) return;
      e.role=to; if(to==="owner") e.active=true;
      save(); render();
      toast(e.name+" เป็น"+roleLabel(to)+"แล้ว");
    });
  });
  /* พนักงานท่าทราย (v33) — งานทั่วไปของคนนี้นับเป็นต้นทุนท่าทรายเป็นค่าเริ่มต้น
     ต่อไปจะใช้ตัดสินว่าจ่ายเงินที่ท่าทราย (ยังไม่เปลี่ยนวิธีคิดเงินในแอปนี้) */
  document.querySelectorAll("[data-emp-pay]").forEach(function(b){
    var e=find(DB.emp, b.getAttribute("data-emp-pay")); if(!e) return;
    armBtn(b,"แน่ใจ? กดอีกครั้ง",function(){
      e.payVia = (e.payVia==="ts") ? "rc" : "ts";
      save(); render();
      toast(e.name+(e.payVia==="ts"?" เป็นพนักงานท่าทรายแล้ว — งานทั่วไปของเขานับเป็นต้นทุนท่าทราย":" กลับเป็นพนักงานรุ่งชัยแล้ว"), 5000);
    });
  });
  /* วันเริ่มงาน (v39) — เจ้าของเท่านั้น · ยิง PATCH ตรง ไม่ผ่านชั้นซิงก์ (ดูหมายเหตุที่ rowEmp)
     RLS emp_owner_all ตรวจซ้ำ · ขอแถวกลับมาเช็ก ถ้าได้ 0 แถว = ไม่มีสิทธิ์ (PostgREST ไม่ขึ้น error) */
  document.querySelectorAll("[data-emp-start]").forEach(function(b){
    var e=find(DB.emp, b.getAttribute("data-emp-start")); if(!e) return;
    b.onclick=function(){
      if(!isOwner(me) || busyGuard()) return;
      askText("วันเริ่มงานของ "+(e.name||""), "ก่อนวันนี้ไม่นับเป็นวันลา · เดือนแรกคิดเบี้ยเลี้ยงตามวันที่ทำงาน (เต็ม ÷ 30 × จำนวนวัน)", function(v){
        /* เช็กไปกลับ: new Date("2026-02-30") ไม่ error แต่เลื่อนเป็น 2 มี.ค. — ต้องได้วันเดิมกลับมา */
        var dt=/^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v+"T00:00:00") : null;
        if(!dt || isNaN(dt.getTime()) || dt.getFullYear()+"-"+pad(dt.getMonth()+1)+"-"+pad(dt.getDate())!==v || v<"2020-01-01" || v>"2100-12-31"){ toast("วันที่ไม่ถูกต้อง"); return; }
        var first=DB.job.filter(function(j){ return j.emp===e.id; }).map(function(j){ return j.date; }).sort()[0];
        rest("employees?id=eq."+e.id, {method:"PATCH", headers:{Prefer:"return=representation"}, body:{start_date:v}})
          .then(function(r){
            if(!r || !r.length) throw new Error("ไม่มีสิทธิ์แก้");
            e.startDate=r[0].start_date||v; render();
            toast("ตั้งวันเริ่มงาน "+e.name+" เป็น "+fmtDate(e.startDate)+" แล้ว"+
                  (first && first<e.startDate ? " · ⚠️ มีงานก่อนวันนี้ ("+fmtDate(first)+") — ค่าเที่ยวงานนั้นยังนับ" : ""), 6000);
          })
          .catch(function(err){ toast("บันทึกไม่สำเร็จ — "+(err&&err.message||err)); });
      }, e.startDate||today());
      $("askInput").type="date"; $("askInput").min="2020-01-01"; $("askInput").max="2100-12-31"; $("askInput").value=e.startDate||today();
    };
  });
  document.querySelectorAll("[data-emp-ren]").forEach(function(b){
    var e=find(DB.emp, b.getAttribute("data-emp-ren")); if(!e) return;
    b.onclick=function(){
      askText("แก้ชื่อพนักงาน","ชื่อที่ดึงมาจาก LINE อาจมีอิโมจิ พิมพ์ชื่อจริงทับได้เลย",function(v){
        e.name=v; save(); render(); toast("แก้ชื่อแล้ว");
      }, e.name);
    };
  });
  document.querySelectorAll("[data-emp-del]").forEach(function(b){
    var e=find(DB.emp, b.getAttribute("data-emp-del")); if(!e) return;
    armBtn(b,"ลบจริงไหม? กดอีกครั้ง",function(){
      if(!guardOwner(e,{role:"driver", active:false})) return;
      var lab=b.textContent;
      b.disabled=true; b.textContent="กำลังเช็ก…";
      countEmpRefs(e.id).then(function(n){
        b.disabled=false; b.textContent=lab;
        if(n.job || n.fuel){
          toast("ลบ "+e.name+" ไม่ได้ — มีงาน "+n.job+" ใบ · เติมน้ำมัน "+n.fuel+" รายการ ผูกอยู่\n"+
                "ใช้ \"ปิดใช้งาน\" แทน: เข้าแอปไม่ได้ ชื่อหายจากช่องเลือก แต่ประวัติกับยอดเงินยังอยู่ครบ", 7000);
          return;
        }
        lgDelMark('emp',e.id); for(var i=0;i<DB.emp.length;i++) if(DB.emp[i].id===e.id){ DB.emp.splice(i,1); break; }
        save(); render();
        toast("ลบ "+e.name+" แล้ว (ไม่มีงานหรือน้ำมันผูกอยู่)");
      }).catch(function(){
        b.disabled=false; b.textContent=lab;
        toast("เช็กข้อมูลจากคลาวด์ไม่ได้ ยังไม่ลบอะไร ลองใหม่อีกครั้ง");
      });
    });
  });
}
/* 🔴 มีงาน/น้ำมันอ้างอยู่ = ลบพนักงานไม่ได้ (18 ก.ย. 2569 — เจ้าของถามตอนนายบอยลาออก)
   `jobs_emp_id_fkey` กับ `fuel_emp_id_fkey` ไม่มี ON DELETE → ฐานข้อมูลตีกลับคำสั่งลบ
   แต่หน้าจอ splice ชื่อออกไปแล้วและ save() ไปแล้ว → **ชั้นซิงก์หยุดทั้งสาย** (กับดักข้อ 26)
   **ทางที่ถูกคือ "ปิดใช้งาน"** — เข้าแอปไม่ได้ · หายจากช่องเลือก · ประวัติกับยอดเงินยังอยู่ครบ
   ลบได้เฉพาะคนที่ไม่เคยมีงานเลย (เช่นล็อกอินผิดคน แล้วสมัครซ้ำ)
   **ต้องนับจากเซิร์ฟเวอร์ ไม่ใช่จาก DB.job/DB.fuel** เพราะ bootstrap() ดึงมาแค่ 800/400 แถวล่าสุด
   คนที่เลิกไปนานแล้วงานเก่าอาจไม่ได้โหลดมา (เหตุผลเดียวกับปุ่มเก็บกวาดรูป) */
function countEmpRefs(id){ return Promise.resolve({ job: (LG.d.jobs||[]).filter(function(j){ return j.emp_id===id; }).length, fuel: (LG.d.fuel||[]).filter(function(f){ return f.emp_id===id; }).length }); }

/* จัดกลุ่มพนักงาน เจ้าของ / คนขับ แล้วเรียงตามชื่อ
   Why: เจ้าของบอกว่ารายชื่อเรียงมั่วตามลำดับที่ล็อกอินเข้ามา หาชื่อยากมาก */
function empGroups(){
  function byName(a,b){ return (a.name||"").localeCompare(b.name||"","th"); }
  return [
    ["รอเปิดใช้งาน", "t4", DB.emp.filter(isPendingEmp).sort(byName)],
    ["เจ้าของ",      "t2", DB.emp.filter(function(e){ return e.active!==false && isOwner(e); }).sort(byName)],
    ["แอดมิน",       "t3", DB.emp.filter(function(e){ return e.active!==false && isAdmin(e); }).sort(byName)],
    ["คนขับ",        "t1", DB.emp.filter(function(e){ return e.active!==false && isDriver(e); }).sort(byName)],
    /* คนที่ออกแล้วไปอยู่ท้ายสุด สีธรรมดา และพับเก็บไว้ (ดู paintEmpList) */
    ["ไม่ได้ใช้งานแล้ว","t1", DB.emp.filter(isGoneEmp).sort(byName)]
  ];
}
var EMP_GONE_OPEN=false;
function paintEmpList(){
  var box=$("empSearch"), q=(box&&box.value||"").trim().toLowerCase();
  var pend=pendingEmps();
  var h = pend.length ? '<div class="card pad" style="margin-bottom:12px; border-color:var(--warn); background:var(--warn-soft)">' +
        '<b style="font-size:17px">มีคนรอเปิดใช้งาน '+pend.length+' คน</b>' +
        '<div class="hint" style="margin-top:4px">กดปุ่ม “✓ เปิดใช้งาน” ในการ์ดสีเหลืองด้านล่าง คนนั้นถึงจะเริ่มบันทึกงานได้</div></div>' : '';
  var shown=0;
  empGroups().forEach(function(g){
    var list=g[2].filter(function(e){
      return !q || (e.name||"").toLowerCase().indexOf(q)>=0 || (e.line||"").toLowerCase().indexOf(q)>=0;
    });
    if(!list.length) return;
    shown+=list.length;
    /* กลุ่มคนที่ออกแล้วพับไว้ก่อน — เจ้าของไม่ต้องเห็นชื่อคนลาออกทุกครั้งที่เปิดหน้านี้
       ค้นหาชื่ออยู่ = กางให้เลย (พิมพ์ค้นหาแปลว่ากำลังตามหาคนนั้น) */
    if(g[0]==="ไม่ได้ใช้งานแล้ว" && !EMP_GONE_OPEN && !q){
      h+='<div class="row" style="margin:16px 0 0"><button class="btn sm ghost" id="empGoneShow">'+
         'ดูคนที่ไม่ได้ใช้งานแล้ว ('+list.length+')</button></div>';
      return;
    }
    h+='<div class="row" style="gap:8px; align-items:center; margin:16px 0 8px">' +
       '<b style="font-size:16px">'+g[0]+'</b><span class="pill '+g[1]+'">'+list.length+' คน</span></div>';
    list.forEach(function(e){ h+=empCard(e); });
    if(g[0]==="ไม่ได้ใช้งานแล้ว" && !q){
      h+='<div class="row"><button class="btn sm ghost" id="empGoneHide">ซ่อนคนที่ไม่ได้ใช้งานแล้ว</button></div>';
    }
  });
  if(!shown) h+='<div class="card pad hint">ไม่เจอชื่อที่ค้นหา</div>';
  $("empTable").innerHTML=h;
  if($("empGoneShow")) $("empGoneShow").onclick=function(){ EMP_GONE_OPEN=true;  paintEmpList(); };
  if($("empGoneHide")) $("empGoneHide").onclick=function(){ EMP_GONE_OPEN=false; paintEmpList(); };
  wireEmpCards();
}
function renderPendBanner(){
  var host=$("pendBanner"); if(!host) return;
  var p=pendingEmps();
  if(!p.length){ host.innerHTML=""; return; }
  host.innerHTML='<div class="card pad" style="margin-bottom:14px; border-color:var(--warn); background:var(--warn-soft)">' +
    '<b style="font-size:17px">มีคนรอเปิดใช้งาน '+p.length+' คน</b>' +
    '<div class="hint" style="margin:4px 0 10px">'+esc(p.map(function(x){ return x.name||"(ยังไม่มีชื่อ)"; }).join(" · ")) +
    ' — เข้ามาแล้วแต่ยังบันทึกงานไม่ได้จนกว่าจะกดเปิด</div>' +
    '<button class="btn primary" id="pendGo">ไปหน้าตั้งค่า</button></div>';
  $("pendGo").onclick=function(){ SETCAT="empBlock"; go("set"); };
}
/* =============== เก็บกวาดรูปกำพร้าในถัง ===============
   Why ต้องระวังเป็นพิเศษ: นี่คือปุ่มลบไฟล์ถาวร และรูปพวกนี้คือบิลที่ลูกค้าเซ็นรับของ
   ลบผิดใบเดียวก็ไม่มีหลักฐานการจ่ายเงินแล้ว จึงต้องกันไว้ 3 ชั้น
     1. ห้ามใช้ DB.job / DB.fuel เป็นตัวตัดสิน เพราะ bootstrap() ดึงมาแค่ 800/400 แถวล่าสุด
        ต้องไปนับจากเซิร์ฟเวอร์ให้ครบทุกแถวจริงๆ
     2. ถ้าดึงมาได้ไม่ครบตามจำนวนที่เซิร์ฟเวอร์บอก ให้เลิกทันที ห้ามเสนอปุ่มลบ
     3. รูปที่เพิ่งขึ้นถังไม่ถึง 1 วัน ไม่นับเป็นกำพร้า เผื่อแถวยังซิงก์ตามมาไม่ทัน */
var ORPH=null;

function pullAllCol(){ return Promise.reject(new Error("ระบบใหม่จัดการรูปในถังเอง ไม่ต้องเก็บกวาด")); }

function bucketList(){ return Promise.reject(new Error("ระบบใหม่จัดการรูปในถังเอง ไม่ต้องเก็บกวาด")); }

/* list ของ Supabase คืนแค่ชั้นเดียว ต้องไล่เอง path คือ <คน>/<ปี-เดือน>/<ไฟล์> */
function bucketWalk(prefix, depth){
  return bucketList(prefix).then(function(rows){
    var files=[], subs=[];
    (rows||[]).forEach(function(x){
      if(x && x.id) files.push({name:prefix+x.name, at:(x.created_at||x.updated_at||null)});
      else if(x && x.name) subs.push(x.name);
    });
    if(depth<=0) return files;
    return subs.reduce(function(p,sub){
      return p.then(function(acc){
        return bucketWalk(prefix+sub+"/", depth-1).then(function(r){ return acc.concat(r); });
      });
    }, Promise.resolve(files));
  });
}
function orphSay(html){ var el=$("orphOut"); if(el) el.innerHTML=html; }
function orphScan(){
  var b=$("orphScan"); b.disabled=true; b.textContent="กำลังตรวจ…";
  ORPH=null;
  orphSay("กำลังนับรูปที่มีงานอ้างถึง…");
  Promise.all([
    pullAllCol("jobs","photos_start,photos_end"),
    pullAllCol("fuel","photos_receipt,photos_odo"),
    bucketWalk("",2),
    /* รูปของงานที่ถูกลบไปแล้ว ยังต้องนับว่า "มีคนใช้อยู่"
       Why: เจ้าของกู้คืนงานได้ ถ้าเก็บกวาดลบรูปทิ้งไปก่อน จะกู้งานกลับมาได้แต่ไม่มีบิล
       ซึ่งแปลว่าไม่มีหลักฐานว่าลูกค้าเซ็นรับของ */
    pullAllCol("edit_log","snapshot").catch(function(){ return null; }),
    /* v17: จุดแวะเป็นที่เก็บ path รูปที่ใหม่ ต้องนับด้วย ไม่งั้นเก็บกวาดจะลบบิลจุดแวะทิ้งทั้งหมด
       (บทเรียนเดิมข้อ 20 — เพิ่มที่เก็บรูปที่ไหน ต้องมาบอกปุ่มเก็บกวาดที่นี่เสมอ) */
    pullAllCol("job_stops","photos"),
    /* v26: รูปเดิมที่ถูก "เปลี่ยนรูป" ต้องเก็บไว้ถาวร (เจ้าของสั่ง ห้ามลบรูป) — นับว่ามีคนใช้ */
    pullAllCol("photo_swap","old_path,new_path").catch(function(){ return null; })
  ]).then(function(a){
    var J=a[0], F=a[1], files=a[2], L=a[3], S=a[4], W=a[5];
    if(!W || W.total===null || W.rows.length!==W.total){
      orphSay('<b style="color:var(--accent)">ตรวจไม่สำเร็จ — อ่านประวัติการเปลี่ยนรูปไม่ครบ</b><br>' +
              'รูปเดิมที่ถูกเปลี่ยนต้องเก็บไว้ ยังไม่ลบอะไรทั้งนั้น ลองใหม่อีกครั้ง');
      return;
    }
    if(!L || L.total===null || L.rows.length!==L.total){
      orphSay('<b style="color:var(--accent)">ตรวจไม่สำเร็จ — อ่านประวัติงานที่ถูกลบไม่ครบ</b><br>' +
              'รูปของงานที่ถูกลบต้องเก็บไว้ให้กู้คืนได้ ยังไม่ลบอะไรทั้งนั้น ลองใหม่อีกครั้ง');
      return;
    }
    if(J.total===null || J.rows.length!==J.total || F.total===null || F.rows.length!==F.total ||
       !S || S.total===null || S.rows.length!==S.total){
      orphSay('<b style="color:var(--accent)">ตรวจไม่สำเร็จ — ดึงรายการงานมาได้ไม่ครบ</b><br>' +
              'งาน '+J.rows.length+'/'+J.total+' · เติมน้ำมัน '+F.rows.length+'/'+F.total+
              ' · จุดแวะ '+((S&&S.rows.length)||0)+'/'+((S&&S.total)===null?'?':((S&&S.total)||0))+
              '<br>ยังไม่ลบอะไรทั้งนั้น ลองใหม่อีกครั้ง');
      return;
    }
    var used={};
    function mark(v){ (v||[]).forEach(function(p){ if(p) used[p]=1; }); }
    J.rows.forEach(function(r){ mark(r.photos_start); mark(r.photos_end); });
    F.rows.forEach(function(r){ mark(r.photos_receipt); mark(r.photos_odo); });
    S.rows.forEach(function(r){ mark(r.photos); });
    W.rows.forEach(function(r){ mark([r.old_path, r.new_path]); });
    var keptDel=0;
    L.rows.forEach(function(r){
      var sn=r.snapshot; if(!sn) return;
      var before=Object.keys(used).length;
      mark(sn.photos_start); mark(sn.photos_end); mark(sn.photos_receipt); mark(sn.photos_odo);
      mark(sn.photos);
      keptDel += Object.keys(used).length-before;
    });

    var cut=Date.now()-86400000;
    var fresh=0;
    var orph=files.filter(function(f){
      if(used[f.name]) return false;
      var t=f.at? new Date(f.at).getTime() : 0;
      if(t && t>cut){ fresh++; return false; }   /* เพิ่งขึ้นถัง รอแถวตามมาก่อน */
      return true;
    });
    ORPH=orph.map(function(f){ return f.name; });
    var h='ในถังมี <b>'+files.length+'</b> รูป · มีงานอ้างถึง <b>'+Object.keys(used).length+'</b>' +
          ' · งานทั้งหมด '+J.total+' รายการ เติมน้ำมัน '+F.total+' รายการ';
    if(fresh) h+='<br>ข้ามรูปที่เพิ่งขึ้นถังวันนี้ '+fresh+' รูป (รอแถวซิงก์ตามมาก่อน)';
    if(keptDel) h+='<br>เก็บรูปของงานที่ถูกลบไว้ '+keptDel+' รูป (เผื่อกู้คืน)';
    if(!orph.length){
      h+='<br><b style="color:var(--ok)">ไม่มีรูปกำพร้า ถังสะอาดดี</b>';
      orphSay(h); return;
    }
    h+='<br><b style="color:var(--warn-ink,var(--accent))">รูปที่ไม่มีใครใช้ '+orph.length+' รูป</b>' +
       /* เดิมใส่ esc(x) ทั้งก้อน ได้ [object Object] เพราะ orph เป็นรายการ object ไม่ใช่ชื่อไฟล์
          หน้านี้คือหน้ายืนยันลบถาวร ต้องอ่านชื่อไฟล์ออกก่อนกด (เจอ 1 ก.ย. 2569) */
       '<div style="margin-top:8px">' + orph.slice(0,20).map(function(x){
         return '<div style="font-size:13px">'+esc(x.name)+'</div>'; }).join("") +
       (orph.length>20?'<div style="font-size:13px">… และอีก '+(orph.length-20)+' รูป</div>':'') +
       '</div><div class="row" style="margin-top:10px"><button class="btn" id="orphDel">ลบรูปกำพร้า '+orph.length+' รูป</button></div>';
    orphSay(h);
    armBtn($("orphDel"), "กดอีกครั้งเพื่อลบถาวร", orphDelete);
  }).catch(function(e){
    orphSay('<b style="color:var(--accent)">ตรวจไม่สำเร็จ</b><br>'+esc(e.message||String(e))+'<br>ยังไม่ลบอะไรทั้งนั้น');
  }).then(function(){
    b.disabled=false; b.textContent="ตรวจหารูปที่ไม่มีใครใช้";
  });
}
function orphDelete(){ toast("ระบบใหม่จัดการรูปในถังเอง ไม่ต้องเก็บกวาด"); }


/* =============== พับรายการยาวในหน้าตั้งค่า (3 ต.ค. 2569 — เจ้าของสั่ง) ===============
   รายการไหนเกิน 3 รายการ → ซ่อนทั้งหมด เหลือปุ่ม "▸ ดูรายการ…ทั้งหมด (n)" กดเปิดเอง
   ใช้ MutationObserver ดูการวาดใหม่ของแต่ละรายการ จะได้ไม่ต้องไปแก้ทุกฟังก์ชันที่วาด
   เปิดค้างไว้ตลอดถ้า: เจ้าของกดเปิดแล้ว (จำไว้จนรีเฟรช) · พิมพ์ค้นหาชื่อพนักงานอยู่ · มีคนรอเปิดใช้งาน */
var FOLD_OPEN={};
var FOLD_HOSTS=[["empTable","พนักงาน",".card"],["truckTable","รถ","tbody tr"],["matTable","สินค้า","tbody tr"],
                ["placeTable","สถานที่",".card"],["looseTable","จุดที่ยังไม่มีชื่อ",".card"],["trashOut","งานที่ถูกลบ",".card"]];
function foldApply(id,label,sel){
  var host=$(id); if(!host || !host.parentNode) return;
  var box = host.tagName==="TABLE" ? host.parentNode : host;
  var n=host.querySelectorAll(sel).length;
  var btn=$("fold-"+id);
  if(!btn){
    btn=document.createElement("button"); btn.id="fold-"+id; btn.type="button";
    btn.className="btn sm ghost scat-fold"; btn.style.margin="0 0 8px";
    btn.onclick=function(){ FOLD_OPEN[id]=!FOLD_OPEN[id]; foldApply(id,label,sel); };
    box.parentNode.insertBefore(btn, box);
  }
  if(n<=3){ btn.classList.add("hidden"); box.style.display=""; return; }
  var force = (id==="empTable") && (((($("empSearch")||{}).value)||"").trim() || pendingEmps().length);
  var open = !!(FOLD_OPEN[id] || force);
  btn.classList.toggle("hidden", !!force);
  box.style.display = open ? "" : "none";
  btn.textContent = open ? "▾ ซ่อนรายการ"+label : "▸ ดูรายการ"+label+"ทั้งหมด ("+n+")";
}
function foldInit(){
  FOLD_HOSTS.forEach(function(x){
    var h=$(x[0]); if(!h) return;
    if(!h._fold){
      h._fold=1;
      new MutationObserver(function(){ foldApply(x[0],x[1],x[2]); }).observe(h,{childList:true, subtree:true});
    }
    foldApply(x[0],x[1],x[2]);
  });
}
function renderSettings(){
  $("sAllow").value=DB.set.allow; $("sDeduct").value=DB.set.deduct; $("sNight").value=DB.set.night;
  $("sGeneral").value=(DB.set.general==null?300:DB.set.general);
  $("sGenTrip").value=(DB.set.genTrip==null?50:DB.set.genTrip);
  $("sStopRate").value=stopRate();
  $("sImgq").value=DB.set.imgq||"ประหยัด";
  $("sFuel").value=DB.set.fuelPrice||"";
  $("sTankPrice").value=DB.set.tankPrice||36.30;
  var pics=0, bytes=0;
  DB.job.forEach(function(j){ var a=allShots(j); pics+=a.length; bytes+=sizeOf(a); });
  $("imgStat").textContent="เก็บรูปไว้แล้ว "+pics+" รูป รวม "+bytes+" KB (เฉลี่ย "+(pics?Math.round(bytes/pics):0)+" KB/รูป) · โหมด "+
    (DB.set.imgq||"ประหยัด")+" ย่อด้านยาวเหลือ "+imgProfile().max+" px";
  var adm=isAdmin(me);
  $("setAdmNote").classList.toggle("hidden", !adm);
  var mo=$("v-set").querySelectorAll('[data-money="1"]');
  for(var mi=0; mi<mo.length; mi++) mo[mi].classList.toggle("hidden", adm);
  $("empBlock").classList.toggle("hidden", adm);
  /* กู้คืนได้เฉพาะเจ้าของ (ฟังก์ชัน restore_deleted ในฐานข้อมูลก็เช็กซ้ำ) */
  $("trashBlock").classList.toggle("hidden", !isOwner(me));
  /* ลองดูหน้าจอพนักงาน — เจ้าของเท่านั้น (แอดมินเห็นหน้าตั้งค่าด้วย) */
  $("prvBlock").classList.toggle("hidden", !isOwner(me));
  $("rvBlock").classList.toggle("hidden", !isOwner(me));
  if(isOwner(me)) rvPaintSettings();
  aiPaintSettings();
  devPaintBlock();
  prvPaintSel();
  paintEmpList();
  $("empSearch").oninput=paintEmpList;
  wireMatAdd();
  var sizes=(DB.sizes&&DB.sizes.length?DB.sizes:SIZES);
  /* คนขับประจำรถ — งานที่นำเข้าจากท่าทรายรู้แค่ทะเบียน ต้องอาศัยตรงนี้ลงชื่อคนให้
     **เอาเฉพาะคนขับ ไม่เอาเจ้าของ** เพราะเงินค่าเที่ยวเป็นของคนขับ เจ้าของเป็นคนใส่ราคาให้
     ใช้เกณฑ์เดียวกับกลุ่ม "คนขับ" ใน empGroups() เป๊ะ (isDriver) สองหน้าจะได้ตรงกันเสมอ
     **เพิ่มบทบาทใหม่เมื่อไหร่ ต้องมาดูตรงนี้ด้วยทุกครั้ง** ตอนเพิ่ม "แอดมิน" เกือบหลุดมาโผล่ในช่องนี้ */
  var drvList=DB.emp.filter(function(e){ return e.active!==false && isDriver(e); })
                    .sort(function(a,b){ return (a.name||"").localeCompare(b.name||"","th"); });
  function drvOptions(cur){
    var h='<option value="">— ยังไม่ระบุ —</option>', seen=false;
    drvList.forEach(function(e){
      if(e.id===cur) seen=true;
      h+='<option value="'+e.id+'">'+esc(e.name||"(ยังไม่มีชื่อ)")+'</option>';
    });
    /* คนที่ผูกไว้แล้วแต่ตอนนี้ไม่ใช่คนขับแล้ว (เลื่อนเป็นเจ้าของ/ปิดใช้งาน) ต้องยังโชว์อยู่
       ไม่งั้นช่องจะกลายเป็นว่างเงียบๆ แล้วเจ้าของนึกว่ายังไม่เคยตั้ง แต่ของจริงยังผูกอยู่ */
    if(cur && !seen){
      var o=find(DB.emp,cur);
      h+='<option value="'+cur+'">'+esc((o&&o.name)||"(ไม่พบชื่อ)")+' — ไม่ใช่คนขับแล้ว</option>';
    }
    return h;
  }
  var t='<thead><tr><th>ทะเบียน</th><th>ประเภทรถ</th><th>คนขับประจำ</th><th class="r">รถบริษัท</th><th></th></tr></thead><tbody>';
  DB.truck.forEach(function(x){
    var opts=sizes.map(function(z){
      return '<option'+(z===x.size?' selected':'')+'>'+esc(z)+'</option>';
    }).join("");
    if(sizes.indexOf(x.size)<0) opts='<option selected>'+esc(x.size)+'</option>'+opts;
    t+='<tr'+(x.active===false?' style="opacity:.55"':'')+'><td>'+esc(x.plate)+(x.active===false?' <span class="hint">(ปิดใช้)</span>':'')+(x.trailer?'<br><span class="hint">หาง '+esc(x.trailer)+'</span>':'')+'</td>' +
       '<td><select data-size-t="'+x.id+'">'+opts+'</select></td>' +
       '<td><select data-drv-t="'+x.id+'">'+drvOptions(x.driver||"")+'</select></td>' +
       '<td class="r"><input type="checkbox" data-co-t="'+x.id+'" style="width:20px; height:20px"'+(x.company?' checked':'')+'></td>' +
       '<td class="r"><button class="btn sm ghost" data-ren-t="'+x.id+'">แก้ทะเบียน</button> ' +
       '<button class="btn sm ghost" data-trl-t="'+x.id+'">'+(x.trailer?'แก้ทะเบียนหาง':'+ ทะเบียนหาง')+'</button> ' +
       '<button class="btn sm ghost" data-off-t="'+x.id+'">'+(x.active===false?"เปิดใช้":"ปิดใช้")+'</button></td></tr>';
  });
  $("truckTable").innerHTML=t+'</tbody>';
  fillSelect($("tSize"), sizes, function(x){return x;}, function(x){return x;}, true);
  /* ระบบใหม่ไม่ลบรถ ใช้ปิดใช้/เปิดใช้แทน (ปุ่มลบเดิมกดแล้วไม่สำเร็จ · 10 ธ.ค. 69) */
  document.querySelectorAll("[data-off-t]").forEach(function(b){
    var x=find(DB.truck, b.getAttribute("data-off-t")); if(!x) return;
    var run=function(){ x.active=(x.active===false); save(); render(); toast(x.active?("เปิดใช้รถ "+x.plate+" แล้ว"):("ปิดใช้รถ "+x.plate+" แล้ว")); };
    if(x.active===false) b.onclick=run; else armBtn(b,"แน่ใจ? กดอีกครั้ง",run);
  });
  wireTruckEdit();
  setNavPaint();
}

/* แถบลัดหัวหน้าตั้งค่า + ป้ายจำนวนบนหัวหมวด (แบบ ข · 23 ต.ค. 2569)
   สร้างจากหมวดที่ "มองเห็นอยู่" เท่านั้น — แอดมินไม่เห็นหมวดพนักงาน/งานที่ถูกลบ ปุ่มลัดก็ต้องไม่โผล่ */
function setNavPaint(){
  var cnt={ emp: DB.emp.filter(function(e){ return e.active!==false; }).length+" คน",
            truck: DB.truck.length+" คัน", mat: matList().length+" รายการ",
            place: (DB.places||[]).length+" แห่ง" };
  Object.keys(cnt).forEach(function(k){ var el=$("scatN-"+k); if(el) el.textContent=cnt[k]; });
  var nav=$("setNav"); if(!nav) return;
  nav.innerHTML="";
  $("v-set").querySelectorAll(".scat").forEach(function(sec){
    if(sec.classList.contains("hidden")) return;
    var b=document.createElement("button"); b.type="button";
    b.style.cssText="--cc:"+sec.style.getPropertyValue("--cc");
    b.textContent=sec.getAttribute("data-ic")+" "+sec.getAttribute("data-t").replace(/ \(.*\)$/,"");
    b.onclick=function(){ sec.scrollIntoView({behavior:"smooth", block:"start"}); };
    nav.appendChild(b);
  });
}

/* แก้ทะเบียน / เปลี่ยนประเภทรถ ที่ลงไว้ผิด
   Why ต้องมี: เดิมมีแต่ปุ่มลบ และพอรถมีงานผูกแล้วฐานข้อมูลจะไม่ยอมให้ลบ
   พิมพ์ทะเบียนผิดครั้งเดียว = ติดถาวร แก้ทางไหนไม่ได้เลย */
function wireTruckEdit(){
  /* ติ๊กแล้วงานของรถคันนี้จะไม่มีค่าเที่ยว ระบบใส่ 0 และปิดคิวรอใส่ราคาให้เอง
     เป็นเรื่องเงิน แอดมินจึงดูได้แต่แก้ไม่ได้ (ฝั่งฐานข้อมูลกันด้วย app_is_owner อยู่แล้ว) */
  document.querySelectorAll("[data-co-t]").forEach(function(cb){
    var x=find(DB.truck, cb.getAttribute("data-co-t")); if(!x) return;
    if(!isOwner(me)){ cb.disabled=true; cb.title="ต้องให้เจ้าของเป็นคนตั้ง"; return; }
    cb.onchange=function(){
      x.company=cb.checked; save(); render();
      toast(cb.checked ? ("รถ "+x.plate+" = รถบริษัท งานต่อจากนี้จะไม่มีค่าเที่ยว")
                       : ("รถ "+x.plate+" กลับมาคิดค่าเที่ยวตามปกติ"));
    };
  });
  document.querySelectorAll("[data-drv-t]").forEach(function(sel){
    var x=find(DB.truck, sel.getAttribute("data-drv-t")); if(!x) return;
    sel.value = x.driver || "";
    sel.onchange=function(){
      x.driver = sel.value || "";
      save();
      toast(x.driver ? ("รถ "+x.plate+" คนขับประจำคือ "+emp(x.driver).name)
                     : ("ล้างคนขับประจำของรถ "+x.plate+" แล้ว"));
    };
  });
  document.querySelectorAll("[data-size-t]").forEach(function(sel){
    sel.onchange=function(){
      var x=find(DB.truck, sel.getAttribute("data-size-t")); if(!x) return;
      x.size=sel.value; save(); toast("เปลี่ยนประเภทรถเป็น "+x.size+" แล้ว");
    };
  });
  document.querySelectorAll("[data-ren-t]").forEach(function(b){
    var x=find(DB.truck, b.getAttribute("data-ren-t")); if(!x) return;
    b.onclick=function(){
      askText("แก้ทะเบียนรถ","พิมพ์ทะเบียนที่ถูกต้อง เช่น 85-1289",function(v){
        v=(v||"").trim();
        if(!v){ toast("ยังไม่ได้พิมพ์ทะเบียน"); return; }
        /* ทะเบียนซ้ำจะโดนฐานข้อมูลตีกลับตอน sync หน้าจอจะไม่ตรงกับคลาวด์ กันไว้ตรงนี้ก่อน */
        var dup=DB.truck.filter(function(o){ return o.id!==x.id && (o.plate||"").trim()===v; });
        if(dup.length){ toast("ทะเบียน "+v+" มีอยู่แล้ว"); return; }
        x.plate=v; save(); render(); toast("แก้ทะเบียนเป็น "+v+" แล้ว");
      }, x.plate);
    };
  });
  /* ทะเบียนหาง (รถพ่วง · 18 ธ.ค. 69 คุณหลิง: หัว 83-4888 + หาง 83-4889 = รถคันเดียวกัน)
     ใช้ให้ AI อ่านรูปรู้ว่าใบชั่งของหางเป็นรถคันนี้ ไม่เตือนหลอก · ไม่มีผลกับค่าเที่ยว · พิมพ์ "-" = ลบหาง (askText ไม่รับช่องว่าง) */
  document.querySelectorAll("[data-trl-t]").forEach(function(b){
    var x=find(DB.truck, b.getAttribute("data-trl-t")); if(!x) return;
    b.onclick=function(){
      askText("ทะเบียนหาง (รถพ่วง) ของ "+x.plate,"เช่น 83-4889 · พิมพ์ - (ขีด) = ลบหาง ไม่มีหาง",function(v){
        v=(v||"").trim(); if(v==="-"||v==="ไม่มี") v="";
        var nz=function(p){ return String(p||"").replace(/[\s-]/g,""); };
        if(v && nz(v)===nz(x.plate)){ toast("ทะเบียนหางต้องไม่ซ้ำกับทะเบียนหัว"); return; }
        var dup=DB.truck.filter(function(o){ return o.id!==x.id && o.active!==false && (nz(o.plate)===nz(v) || nz(o.trailer)===nz(v)); });
        if(v && dup.length){ toast("ทะเบียน "+v+" เป็นของรถ "+dup[0].plate+" อยู่แล้ว"); return; }
        if(v===(x.trailer||"")){ toast("ยังไม่ได้แก้"); return; }
        x.trailer=v; save(); render(); toast(v?("รถ "+x.plate+" หาง "+v+" แล้ว"):("ลบทะเบียนหางของรถ "+x.plate+" แล้ว"));
      }, x.trailer||"");
    };
  });
  paintMats();
  paintPlaces();
}

/* =============== รายการสินค้า (หน้าตั้งค่า) ===============
   Why: ชื่อสินค้าเพิ่มเข้าระบบได้จากทั้งฝั่งคนขับและฝั่งเจ้าของ แต่ไม่เคยมีทางลบหรือแก้เลย
        พิมพ์ผิดครั้งเดียวก็ค้างอยู่ในช่องเลือกตลอดไป (7 ก.ย. 2569 ค้างอยู่ 10 ชื่อ)
   ลำดับในตารางนี้ = sort_order ในฐานข้อมูล = ลำดับที่โผล่ในช่องเลือกสินค้าทุกที่ */
function matList(){ return (DB.mats && DB.mats.length) ? DB.mats : (DB.mats = MATS.slice()); }
function matUsed(name){
  var n=0;
  DB.job.forEach(function(j){ if((j.mat||"")===name) n++; });
  (DB.stop||[]).forEach(function(t){ if((t.mat||"")===name) n++; });
  DB.rate.forEach(function(r){ if((r.mat||"")===name) n++; });
  return n;
}
/* แก้ชื่อแล้วต้องไล่แก้ของเก่าด้วย ไม่งั้นชื่อที่พิมพ์ผิดยังค้างอยู่ในงานที่ลงไปแล้ว
   ไม่ต้องยิง REST เอง — แก้ในหน่วยความจำแล้ว save() ชั้นซิงก์จะเห็นว่าแถวเปลี่ยนแล้วส่งเอง */
function matRename(from, to){
  var n=0;
  DB.job.forEach(function(j){ if((j.mat||"")===from){ j.mat=to; n++; } });
  (DB.stop||[]).forEach(function(t){ if((t.mat||"")===from){ t.mat=to; n++; } });
  DB.rate.forEach(function(r){ if((r.mat||"")===from){ r.mat=to; n++; } });
  return n;
}
function paintMats(){
  var box=$("matTable"); if(!box) return;
  var list=matList();
  var t='<thead><tr><th>ชื่อสินค้า</th><th class="r">ใช้อยู่</th><th class="r">ลำดับ</th><th></th></tr></thead><tbody>';
  list.forEach(function(m,i){
    var used=matUsed(m);
    t+='<tr><td>'+esc(m)+'</td>' +
       '<td class="r num">'+(used?used+' รายการ':"—")+'</td>' +
       '<td class="r"><button class="btn sm ghost" data-mup="'+i+'"'+(i===0?" disabled":"")+'>▲</button> ' +
         '<button class="btn sm ghost" data-mdn="'+i+'"'+(i===list.length-1?" disabled":"")+'>▼</button></td>' +
       '<td class="r"><button class="btn sm ghost" data-mren="'+i+'">แก้ชื่อ</button> ' +
         '<button class="btn sm ghost" data-mdel="'+i+'">ลบ</button></td></tr>';
  });
  if(!list.length) t+='<tr><td colspan="4" class="hint">ยังไม่มีรายการสินค้า</td></tr>';
  box.innerHTML=t+'</tbody>';

  function move(i, d){
    var a=matList();
    if(i+d<0 || i+d>=a.length) return;
    var x=a[i]; a[i]=a[i+d]; a[i+d]=x;
    save(); render(); toast("จัดลำดับใหม่แล้ว");
  }
  document.querySelectorAll("[data-mup]").forEach(function(b){
    b.onclick=function(){ move(+b.getAttribute("data-mup"), -1); };
  });
  document.querySelectorAll("[data-mdn]").forEach(function(b){
    b.onclick=function(){ move(+b.getAttribute("data-mdn"), 1); };
  });
  document.querySelectorAll("[data-mren]").forEach(function(b){
    b.onclick=function(){
      var a=matList(), i=+b.getAttribute("data-mren"), from=a[i];
      askText("แก้ชื่อสินค้า", "งานเก่าที่ใช้ \""+from+"\" จะถูกแก้ตามให้ด้วย", function(v){
        v=(v||"").trim();
        if(!v || v===from) return;
        if(a.indexOf(v)>=0){ toast("\""+v+"\" มีอยู่ในรายการแล้ว"); return; }
        a[i]=v;
        var n=matRename(from, v);
        save(); render();
        toast("แก้เป็น \""+v+"\" แล้ว" + (n ? " · แก้ในของเก่า "+n+" รายการด้วย" : ""));
      }, from);
    };
  });
  document.querySelectorAll("[data-mdel]").forEach(function(b){
    var a=matList(), i=+b.getAttribute("data-mdel"), name=a[i], used=matUsed(name);
    armBtn(b, used ? "กดอีกครั้ง = ลบ ("+used+" รายการยังใช้อยู่)" : "กดอีกครั้ง = ลบ", function(){
      var arr=matList(), k=arr.indexOf(name);
      if(k<0) return;
      arr.splice(k,1);
      save(); render();
      toast("ลบ \""+name+"\" ออกจากรายการแล้ว" + (used ? " · งานเก่ายังเก็บชื่อเดิมไว้" : ""));
    });
  });
}
/* =============== สถานที่ (หน้าตั้งค่า · v27) =============== */
function paintPlaces(){
  var box=$("placeTable"), lbox=$("looseTable"); if(!box) return;
  var G=pinGroups("both", null), cnt={};
  G.named.forEach(function(g){ cnt[g.place.id]=g.n; });
  /* การ์ดทีละแถว ไม่ใช้ตาราง — ปุ่ม 5 ปุ่มในตารางกว้างเกินจอมือถือ ชื่อหลุดไปทางซ้าย */
  var cardCss='style="box-shadow:none; border:1px solid var(--line, #e5ddd0); padding:10px 12px"';
  var btnRow='style="display:flex; flex-wrap:wrap; gap:6px; margin-top:8px"';
  var t='';
  (DB.places||[]).forEach(function(x,i){
    t+='<div class="card" '+cardCss+'><div><b>📍 '+esc(x.name)+'</b></div>'+
       '<div class="hint">'+(cnt[x.id]||0)+' จุดในงาน · รัศมี '+(x.r>=1000 ? (x.r/1000)+' กม.' : x.r+' ม.')+
         ' · '+x.lat.toFixed(5)+', '+x.lng.toFixed(5)+
         (isQuarry(x) ? ' · ⏱️ '+(x.open ? 'เปิด '+esc(x.open)+(x.close?'–'+esc(x.close):'') : 'ยังไม่ตั้งเวลาเปิด') : '')+'</div>'+
       '<div '+btnRow+'><a class="btn sm ghost" target="_blank" rel="noopener" href="'+esc(mapsPoint(x))+'">🗺️ แผนที่</a>'+
         '<button class="btn sm ghost" data-plren="'+i+'">แก้ชื่อ</button>'+
         '<button class="btn sm ghost" data-plrad="'+i+'">รัศมี</button>'+
         (isQuarry(x) ? '<button class="btn sm ghost" data-plhrs="'+i+'">เวลาเปิด</button>' : '')+
         '<button class="btn sm ghost" data-plmv="'+i+'">ย้ายพิกัด</button>'+
         '<button class="btn sm ghost" data-pldel="'+i+'">ลบ</button></div></div>';
  });
  if(!(DB.places||[]).length) t='<p class="hint" style="margin:0">ยังไม่มีสถานที่</p>';
  box.innerHTML=t;

  var lo=G.loose.slice(0,15);
  var u='';
  lo.forEach(function(g,i){
    u+='<div class="card" '+cardCss+'><div>'+esc(g.name)+'</div>'+
       '<div class="hint">'+g.n+' จุดในงาน'+(g.hint ? ' · งานที่เคยไป: '+esc(g.hint) : '')+'</div>'+
       '<div '+btnRow+'><a class="btn sm ghost" target="_blank" rel="noopener" href="'+esc(mapsPoint(g.avg))+'">🗺️ แผนที่</a>'+
         '<button class="btn sm" data-plname="'+i+'">✏️ ตั้งชื่อ</button>'+
         (canSnapJobs() && (DB.places||[]).length ? '<button class="btn sm" data-plsnap="'+i+'">📍 ใช้สถานที่ที่มีอยู่</button>' : '')+
       '</div><div class="hidden" data-plsnappan="'+i+'" style="margin-top:10px; padding-top:10px; border-top:1px dashed var(--line)"></div></div>';
  });
  if(!lo.length) u='<p class="hint" style="margin:0">ทุกจุดมีชื่อแล้ว</p>';
  lbox.innerHTML=u;

  function pick(attr, b){ return (DB.places||[])[+b.getAttribute(attr)]; }
  box.querySelectorAll("[data-plren]").forEach(function(b){
    b.onclick=function(){
      var x=pick("data-plren",b); if(!x) return;
      askText("แก้ชื่อสถานที่", "งานเก่าไม่ต้องแก้ตาม ชื่อนี้ใช้แสดงผลอย่างเดียว", function(v){
        v=(v||"").trim(); if(!v || v===x.name) return;
        placePatch(x,{name:v}).then(function(){ render(); toast("แก้เป็น \""+v+"\" แล้ว"); })
          .catch(function(e){ toast(placeErr(e)); });
      }, x.name);
    };
  });
  box.querySelectorAll("[data-plrad]").forEach(function(b){
    b.onclick=function(){
      var x=pick("data-plrad",b); if(!x) return;
      askText("รัศมีของ \""+x.name+"\" (เมตร)", "พิกัดที่ห่างจากจุดนี้ไม่เกินเท่านี้ ถือว่าเป็นที่เดียวกัน · 100–5000", function(v){
        var n=Math.round(num(String(v).replace(/[^\d.]/g,""),0));
        if(n<100 || n>5000){ toast("ใส่ได้ 100 ถึง 5000 เมตร"); return; }
        placePatch(x,{radius_m:n}).then(function(){ render(); toast("ตั้งรัศมี "+n+" ม. แล้ว"); })
          .catch(function(e){ toast(placeErr(e)); });
      }, String(x.r));
    };
  });
  /* เวลาเปิด–ปิดโรงโม่ (v42) — ค่ารอเริ่มนับไม่ก่อนเวลาเปิด หยุดที่เวลาปิด */
  box.querySelectorAll("[data-plhrs]").forEach(function(b){
    b.onclick=function(){
      var x=pick("data-plhrs",b); if(!x) return;
      askText("เวลาเปิด–ปิด \""+x.name+"\"", "เช่น 07:00-21:00 · ไม่มีเวลาปิดใส่แค่ 07:00 · เว้นว่าง = ไม่จำกัด", function(v){
        v=(v||"").trim();
        var m=v.match(/^(\d{1,2})[:.](\d{2})\s*(?:[-–]\s*(\d{1,2})[:.](\d{2}))?$/);
        if(v && !m){ toast("อ่านเวลาไม่ออก ใส่แบบ 07:00-21:00"); return; }
        function hm(h,mi){ h=+h; mi=+mi; return (h<24 && mi<60) ? pad(h)+":"+pad(mi) : null; }
        var o=m?hm(m[1],m[2]):null, c=(m&&m[3])?hm(m[3],m[4]):null;
        if(v && (!o || (m[3] && !c))){ toast("เวลาไม่ถูกต้อง"); return; }
        placePatch(x,{open_t:o, close_t:c}).then(function(){ render(); toast(o?("ตั้งเวลาเปิด "+o+(c?"–"+c:"")+" แล้ว"):"ล้างเวลาเปิดแล้ว"); })
          .catch(function(e){ toast(placeErr(e)); });
      }, x.open ? x.open+(x.close?"-"+x.close:"") : "07:00");
    };
  });
  box.querySelectorAll("[data-plmv]").forEach(function(b){
    b.onclick=function(){
      var x=pick("data-plmv",b); if(!x) return;
      askText("ย้ายพิกัด \""+x.name+"\"", "วางพิกัดใหม่ เช่น 17.7659, 102.1627 (กดค้างที่จุดใน Google Maps แล้วคัดลอก)", function(v){
        var ll=parseLatLng(v);
        if(!ll){ toast("อ่านพิกัดไม่ออก ใส่แบบ 17.7659, 102.1627"); return; }
        placePatch(x,{lat:ll.lat, lng:ll.lng}).then(function(){ render(); toast("ย้ายพิกัดแล้ว"); })
          .catch(function(e){ toast(placeErr(e)); });
      }, x.lat.toFixed(6)+", "+x.lng.toFixed(6));
    };
  });
  box.querySelectorAll("[data-pldel]").forEach(function(b){
    var x=pick("data-pldel",b); if(!x) return;
    armBtn(b, "กดอีกครั้ง = ลบ", function(){
      placeDel(x).then(function(){ render(); toast("ลบ \""+x.name+"\" แล้ว"); })
        .catch(function(e){ toast(placeErr(e)); });
    });
  });
  lbox.querySelectorAll("[data-plsnap]").forEach(function(b){
    b.onclick=function(){
      var i=b.getAttribute("data-plsnap"), g=lo[+i], pan=lbox.querySelector('[data-plsnappan="'+i+'"]');
      if(!g || !pan) return;
      if(!pan.classList.contains("hidden")){ pan.classList.add("hidden"); pan.innerHTML=""; return; }
      pan.classList.remove("hidden"); buildSnap(pan, g);
    };
  });
  lbox.querySelectorAll("[data-plname]").forEach(function(b){
    b.onclick=function(){
      var g=lo[+b.getAttribute("data-plname")]; if(!g) return;
      nameLoose(g, function(){ render(); });
    };
  });
  var add=$("plAdd");
  if(add) add.onclick=function(){
    var nm=($("plName").value||"").trim(), ll=parseLatLng($("plLL").value);
    if(!nm){ toast("ยังไม่ได้พิมพ์ชื่อสถานที่"); $("plName").focus(); return; }
    if(!ll){ toast("อ่านพิกัดไม่ออก ใส่แบบ 17.7659, 102.1627"); $("plLL").focus(); return; }
    placeAdd(nm, ll.lat, ll.lng).then(function(x){
      $("plName").value=""; $("plLL").value=""; render(); toast("เพิ่ม \""+x.name+"\" แล้ว");
    }).catch(function(e){ toast(placeErr(e)); });
  };
}
function wireMatAdd(){
  var btn=$("mAdd"); if(!btn) return;
  btn.onclick=function(){
    var el=$("mName"), v=(el.value||"").trim();
    if(!v){ toast("ยังไม่ได้พิมพ์ชื่อสินค้า"); el.focus(); return; }
    var a=matList();
    if(a.indexOf(v)>=0){ toast("\""+v+"\" มีอยู่ในรายการแล้ว"); return; }
    a.push(v); el.value="";
    save(); render(); toast("เพิ่ม \""+v+"\" แล้ว");
  };
}
function wireDel(attr,arr){
  document.querySelectorAll("["+attr+"]").forEach(function(b){
    b.onclick=function(){
      var id=b.getAttribute(attr);
      for(var i=0;i<arr.length;i++) if(arr[i].id===id){ arr.splice(i,1); break; }
      save(); render();
    };
  });
}
/* =============== รับข้อมูลจากโปรแกรมท่าทราย ธนเศรษฐ์ศิริ ===============
   Why ทำแบบส่งข้ามแท็บ ไม่ยิงเข้าคลาวด์ตรงๆ:
     ถ้าให้หน้าเว็บท่าทรายเขียนเข้าฐานข้อมูลรุ่งชัยเอง ต้องฝังกุญแจไว้ในหน้านั้น
     ซึ่งใครเปิดดูโค้ดก็เห็น — ทางนี้คนกดคือเจ้าของที่ล็อกอินแอปค่าเที่ยวอยู่แล้ว
     ข้อมูลจึงถูกเขียนด้วยสิทธิ์ของเจ้าของเอง ไม่มีกุญแจของรุ่งชัยอยู่ฝั่งท่าทรายเลย
   ทางสำรอง: คัดลอกข้อความจากท่าทรายมาวางเอง ใช้ได้เสมอถ้าป๊อปอัปโดนบล็อก */
var THASAI_ORIGIN="https://thanasetsiri2546.pages.dev";
var IMP=null;      /* ข้อมูลชุดที่รอตรวจ */
var IMPPICK={};    /* ทะเบียนที่จับคู่ไม่ได้ เจ้าของเลือกคันเอง: ref -> truckId */

function impNorm(p){ return String(p||"").replace(/[\s.]/g,"").trim(); }
/* คิวเก็บทศนิยม 3 ตำแหน่งเท่าท่าทราย ใช้ baht() ไม่ได้เพราะมันปัดเหลือ 2 */
function kiu(n){
  var r=Math.round((n||0)*1000)/1000;
  return (Math.abs(r%1)>0.0004)
    ? r.toLocaleString("th-TH",{minimumFractionDigits:3, maximumFractionDigits:3})
    : Math.round(r).toLocaleString("th-TH");
}
function impRef(r){ return r.date+"|"+impNorm(r.plate)+"|"+(r.customer||"")+"|"+(r.src||""); }
function impFindTruck(plate){
  var k=impNorm(plate);
  for(var i=0;i<DB.truck.length;i++) if(impNorm(DB.truck[i].plate)===k) return DB.truck[i];
  return null;
}
function impTaken(ref){
  for(var i=0;i<DB.job.length;i++){
    var j=DB.job[i];
    if(j.src==="ท่าทราย" && j.srcRef===ref) return j;
  }
  return null;
}
function impSay(txt,kind){
  var el=$("impState"); if(!el) return;
  el.textContent=txt; el.className="pill "+(kind||"t1");
}
/* บอกแท็บท่าทรายว่าเราพร้อมรับแล้ว — ประกาศซ้ำเรื่อยๆ เพราะเจ้าของอาจต้องเข้า LINE ก่อน
   ซึ่งกินเวลาเป็นนาที ถ้าประกาศครั้งเดียวตอนเปิดหน้าจะพลาดกันพอดี */
function impHello(){
  if(!window.opener) return;
  var n=0;
  var t=setInterval(function(){
    try{ window.opener.postMessage({app:"rungchai-trip", type:"ready"}, THASAI_ORIGIN); }catch(e){}
    if(++n>180 || IMP) clearInterval(t);
  }, 1000);
}
function impOnMessage(ev){
  if(ev.origin!==THASAI_ORIGIN) return;               /* กันคนอื่นยิงข้อมูลปลอมเข้ามา */
  var d=ev.data;
  if(!d || d.app!=="thanasetsiri-freight") return;
  if(d.type==="ping"){
    try{ ev.source.postMessage({app:"rungchai-trip", type:"ready"}, THASAI_ORIGIN); }catch(e){}
    return;
  }
  if(d.type==="rows"){
    try{ ev.source.postMessage({app:"rungchai-trip", type:"got", count:(d.rows||[]).length}, THASAI_ORIGIN); }catch(e){}
    impTake(d);
  }
}
function impTake(d){
  if(!d || !d.rows || !d.rows.length){ toast("ข้อมูลที่ส่งมาไม่มีรายการเลย"); return; }
  IMP=d; IMPPICK={};
  if(!isStaff(me)){
    toast("รับข้อมูลไว้แล้ว "+d.rows.length+" รายการ — เข้าสู่ระบบด้วยบัญชีเจ้าของหรือแอดมินเพื่อตรวจ");
    return;
  }
  go("month");
  toast("รับข้อมูล "+d.rows.length+" รายการจากท่าทรายแล้ว ตรวจก่อนกดรับ");
}
/* จัดสถานะรายบรรทัด — ห้ามเดาทะเบียนที่จับคู่ไม่ได้ ต้องให้เจ้าของเลือกเอง */
function impRows(){
  if(!IMP) return [];
  return IMP.rows.map(function(r){
    var ref=impRef(r);
    var tk=impFindTruck(r.plate);
    if(!tk && IMPPICK[ref]) tk=find(DB.truck, IMPPICK[ref]);
    var old=impTaken(ref);
    var st="ok", why="";
    if(old){
      st="dup";
      why = (Math.abs((old.qty||0)-(r.net||0))>0.0005)
        ? ("รับไปแล้ว — แต่คิวไม่ตรง (ในระบบ "+kiu(old.qty||0)+" · ส่งมา "+kiu(r.net||0)+")")
        : "รับไปแล้ว";
    } else if(!((r.net||0)>0)){ st="zero"; why="คิวสุทธิเป็น 0 — ตรวจที่ท่าทรายก่อน"; }
    else if(!tk){ st="noplate"; why="ไม่รู้จักทะเบียนนี้"; }
    else if(!tk.driver || !find(DB.emp, tk.driver)){ st="nodrv"; why="รถคันนี้ยังไม่มีคนขับประจำ"; }
    return {r:r, ref:ref, truck:tk, old:old, st:st, why:why};
  });
}
function renderImport(){
  var box=$("impBox"); if(!box) return;
  $("impClearBtn").classList.toggle("hidden", !IMP);
  if(!IMP){ box.innerHTML=""; impSay("ยังไม่มีข้อมูลเข้ามา","t1"); return; }
  var rows=impRows();
  var okN=rows.filter(function(x){ return x.st==="ok"; }).length;
  var dupN=rows.filter(function(x){ return x.st==="dup"; }).length;
  var badN=rows.length-okN-dupN;
  impSay(IMP.month ? ("ข้อมูลเดือน "+fmtMonth(IMP.month)) : "มีข้อมูลรอตรวจ", badN?"t4":"t3");

  var h='<div class="hint" style="margin-bottom:8px">รวม '+rows.length+' รายการ · ' +
        'พร้อมรับ '+okN+' · รับไปแล้ว '+dupN+(badN?' · ติดปัญหา '+badN:'')+'</div>';
  h+='<div style="overflow-x:auto"><table style="min-width:0"><thead><tr>' +
     '<th>วันที่</th><th>ทะเบียน</th><th>ลูกค้า</th><th>ชนิด</th>' +
     '<th class="r">เที่ยว</th><th class="r">คิวสุทธิ</th><th>คนขับ</th><th>สถานะ</th>' +
     '</tr></thead><tbody>';
  rows.forEach(function(x,i){
    var pick="";
    if(x.st==="noplate"){
      pick='<select data-imp-pick="'+i+'"><option value="">— เลือกคันเอง —</option>' +
           DB.truck.map(function(t){ return '<option value="'+t.id+'">'+esc(t.plate)+'</option>'; }).join("") +
           '</select>';
    }
    var col = x.st==="ok" ? "var(--ok)" : (x.st==="dup" ? "var(--ink2)" : "var(--accent)");
    h+='<tr>' +
      '<td class="num">'+fmtDate(x.r.date)+'</td>' +
      '<td class="num">'+esc(x.r.plate)+(pick?'<br>'+pick:'')+'</td>' +
      '<td>'+esc(x.r.customer||"–")+'</td>' +
      '<td>'+esc(x.r.src||"–")+'</td>' +
      '<td class="r num">'+(x.r.trips||0)+'</td>' +
      '<td class="r num">'+kiu(x.r.net||0)+'</td>' +
      '<td>'+esc(x.truck&&x.truck.driver?emp(x.truck.driver).name:"–")+'</td>' +
      '<td style="color:'+col+'">'+(x.st==="ok"?"พร้อมรับ":esc(x.why))+'</td></tr>';
  });
  h+='</tbody></table></div>';
  h+='<div class="row" style="margin-top:12px">' +
     '<button class="btn primary" id="impGo"'+(okN?"":" disabled")+'>รับ '+okN+' รายการเข้าคิวรอใส่ราคา</button></div>';
  if(badN) h+='<div class="hint" style="margin-top:8px; color:var(--accent)">' +
     'รายการที่ติดปัญหาจะยังไม่ถูกรับ — เลือกคันเองในตาราง หรือไปตั้งคนขับประจำรถในหน้าตั้งค่าก่อน</div>';
  box.innerHTML=h;

  document.querySelectorAll("[data-imp-pick]").forEach(function(sel){
    sel.onchange=function(){
      var x=impRows()[parseInt(sel.getAttribute("data-imp-pick"),10)];
      if(!x) return;
      if(sel.value) IMPPICK[x.ref]=sel.value; else delete IMPPICK[x.ref];
      renderImport();
    };
  });
  var g=$("impGo");
  if(g) armBtn(g, "กดอีกครั้งเพื่อรับ "+okN+" รายการ", impAccept);
}
function impAccept(){
  var rows=impRows().filter(function(x){ return x.st==="ok"; });
  if(!rows.length){ toast("ไม่มีรายการที่พร้อมรับ"); return; }
  rows.forEach(function(x){
    var r=x.r;
    var lbl=(r.customer||"ไม่ระบุลูกค้า")+" — "+(r.src||"ทราย");
    var rate=findRate("ส่งสินค้า", lbl);
    DB.job.push({
      id:uid("j"), date:r.date, emp:x.truck.driver, truck:x.truck.id,
      type:"ส่งสินค้า", label:lbl,
      mat:(r.src==="ดิน"?"ดิน":"ทราย"), bill:"", dest:"",
      price: isCompanyTruck(x.truck.id) ? 0 : (rate?rate.price:0),
      priced: isCompanyTruck(x.truck.id),
      payMode:"คิว", qty:(r.net||0), days:1,
      start:null, end:null, km:0,
      nights:0, nightRate:null,
      shots:[], shotsEnd:[],
      note:"นำเข้าจากท่าทราย "+(r.trips||0)+" เที่ยว · คิวก่อนหัก "+kiu(r.kiu||0)+" หักทรายเปียก "+kiu(r.ded||0),
      status:"done", at:Date.now(),
      src:"ท่าทราย", srcRef:x.ref
    });
  });
  save();
  toast("รับ "+rows.length+" รายการเข้าคิวรอใส่ราคาแล้ว");
  go("wait");
}

function render(){
  if(!me) return;
  if(tab==="month") renderImport();
  if(tab==="home")  renderHome();
  if(tab==="mine")  renderMine();
  if(tab==="wait")  renderWait();
  if(tab==="today") renderDay();
  if(tab==="jobs")  renderJobs();
  if(tab==="rates") renderRates();
  if(tab==="month") renderMonth();
  if(tab==="set"){ renderSettings(); foldInit(); setMenuPaint(); }
  if(tab==="fuel")  renderFuel();
  if(tab==="ofuel") renderOwnerFuel();
}

/* =============== เติมน้ำมัน =============== */
var uDraft={shots:[], odoShots:[]};
function lastOdo(truckId){
  var best=null;
  DB.fuel.forEach(function(f){ if(f.truck===truckId && f.odo>0 && (best===null || f.at>best.at)) best=f; });
  return best;
}
/* รถประจำของคนขับ — เจ้าของผูกไว้ในหน้าตั้งค่า (trucks.driver_id)
   Why: คนขับคนหนึ่งอยู่กับรถคันเดิมแทบทุกวัน ให้เด้งคันของเขาขึ้นมาก่อนเสมอ
   จะได้ไม่เผลอบันทึกน้ำมันเข้าคันอื่น (เกิดจริงมาแล้ว 1 ก.ย. 2569) */
function myTruckId(empId){
  var who=empId||me.id, hit="";
  DB.truck.forEach(function(t){ if(!hit && t.driver===who && t.active!==false) hit=t.id; });
  return hit;
}
function defaultTruckId(){
  var mine=myTruckId();
  if(mine && find(DB.truck,mine)) return mine;
  var last=DB.lastTruck[me.id];
  if(last && find(DB.truck,last)) return last;
  return "";
}
/* ระยะที่วิ่งกับอัตราสิ้นเปลืองของการเติมหนึ่งครั้ง — คิดจากเลขไมล์อย่างเดียว */
function fuelRun(f){ return (f.prevOdo && f.odo>f.prevOdo) ? (f.odo-f.prevOdo) : 0; }
function fuelKmL(f){
  var run=fuelRun(f), l=f.liters||0;
  return (run>0 && l>0) ? run/l : 0;
}
/* ย้ายรายการข้ามคันแล้ว เลขไมล์ครั้งก่อนของทั้งสองคันเปลี่ยนหมด ต้องไล่ใหม่ทั้งแถว
   ฝั่งฐานข้อมูลมี trigger fuel_rechain_guard ทำให้อยู่แล้ว อันนี้ทำให้จอตรงกันทันทีโดยไม่ต้องรีเฟรช */
function rechainFuel(truckId){
  if(!truckId) return;
  var L=DB.fuel.filter(function(f){ return f.truck===truckId; })
               .sort(function(a,b){ return (a.odo-b.odo)||(a.at-b.at); });
  var prev=0;
  L.forEach(function(f){ f.prevOdo=prev; prev=f.odo||prev; });
}
/* แหล่งเติม ⛽ ปั๊ม / 🛢️ ถังท่าทราย (เจ้าของสั่ง 11 ก.ย. 2569 — คู่กับ SQL v23 ตรวจเทียบกับโปรแกรมท่าทราย)
   บังคับเลือกทุกครั้ง ไม่มีค่าเริ่มต้น
   Why: ถ้าตั้งไว้ให้ คนขับจะกดผ่านจนติดมือ แล้วระบบเทียบกับท่าทรายจะเตือนผิดคัน
   ถัง = กรอก "ลิตร" ตามมิเตอร์ตรงๆ (ตัวเลขเดียวกับที่ท่าทรายบันทึกเบิก) ราคามาจากค่าตั้ง tank_price แล้วคิดเงินให้
   Why กรอกลิตร: 11 ก.ย. แม็กเติม 100 ลิตรแต่ลง 120 เพราะต้องคิดเงินเองแล้วพิมพ์ยอด */
var uSrc="";
function tankPrice(){ return (DB.set && DB.set.tankPrice) || 36.30; }
/* ราคาปั๊มตั้งต้น = ราคาล่าสุดที่บันทึกเข้าระบบ (3 ต.ค. 2569 — เจ้าของสั่ง)
   เทียบของคลาวด์ (fuel_price_latest ทุกคน) กับรายการปั๊มล่าสุดในเครื่อง เอาอันที่ใหม่กว่า · ไม่มีเลยใช้ค่าตั้งต้น */
function pumpLatest(){
  var best=DB.fuelLatest ? {price:DB.fuelLatest.price, date:DB.fuelLatest.date} : null;
  (DB.fuel||[]).forEach(function(f){
    if(f.src==="tank" || !(f.price>0)) return;
    if(!best || (f.date||"")>(best.date||"")) best={price:f.price, date:f.date};
  });
  return best;
}
function pumpPrice(){ var b=pumpLatest(); return b ? b.price : (DB.set.fuelPrice||""); }
function paintFuelSrc(){
  var ch=$("uSrcChips").children;
  for(var i=0;i<ch.length;i++) ch[i].setAttribute("aria-pressed", ch[i].dataset.src===uSrc ? "true" : "false");
  var tank=(uSrc==="tank");
  /* กรอก "ลิตร" ทั้งสองแบบ แล้วคิดยอดเงินให้ (3 ต.ค. 2569 — เจ้าของสั่ง เดิมปั๊มกรอกยอดเงิน) */
  $("uLitLbl").textContent = tank ? "จำนวนลิตร ตามมิเตอร์ถัง" : (uSrc==="pump" ? "จำนวนลิตร ตามใบเสร็จ" : "จำนวนลิตร");
  $("uCalcLbl").textContent = "ยอดรวม (บาท)";
  var pl=pumpLatest();
  $("uPriceHint").innerHTML = tank ? "ราคาถังท่าทรายจากค่าตั้งต้น"
    : (pl ? "ราคาล่าสุดที่บันทึกในระบบ "+pl.price.toFixed(2)+" บาท ("+fmtDate(pl.date)+") — ใบเสร็จไม่ตรงให้แก้ได้" : "");
  $("uShotTitle").textContent = tank ? "รูปมิเตอร์ที่ถัง" : "รูปใบเสร็จ / หน้าปั๊ม";
  $("uShotBig").textContent = tank ? "ถ่ายรูปมิเตอร์ถัง" : "ถ่ายรูปใบเสร็จ";
  $("uShotIcon").textContent = tank ? "🛢️" : "⛽";
  $("uSrcHint").innerHTML = !uSrc
    ? '<span style="color:var(--accent); font-weight:600">* เลือกก่อนว่าเติมที่ไหน</span>'
    : (tank ? '<span style="color:var(--ink3)">ระบบจะเทียบลิตรกับที่ท่าทรายบันทึกเบิก ถ้าไม่ตรงจะแจ้งเจ้าของ</span>' : '');
  calcLiters();
  refreshCar3();
}
function setFuelSrc(v){
  if(v===uSrc) return;
  uSrc=v;
  $("uPrice").value = (v==="tank") ? tankPrice() : pumpPrice();
  paintFuelSrc();
  $("uLiters").focus();
}
function calcLiters(){
  var pr=parseFloat($("uPrice").value)||0;
  var lt=parseFloat($("uLiters").value)||0;
  var money=(lt>0 && pr>0) ? Math.round(lt*pr*100)/100 : 0;
  $("uLitersOut").textContent = money ? baht(money) : "–";
  return lt;
}
function paintOdoHint(){
  var b=lastOdo($("uTruck").value);
  if(!b){
    $("odoPrev").innerHTML='<span class="dt">ยังไม่เคยบันทึกของคันนี้</span>';
    $("odoRun").textContent="–";
    return;
  }
  $("odoPrev").innerHTML=b.odo.toLocaleString("th-TH")+'<span class="dt">'+fmtDate(b.date)+'</span>';
  var cur=parseInt($("uOdo").value,10)||0;
  var run = cur>b.odo ? cur-b.odo : 0;
  $("odoRun").innerHTML = run ? run.toLocaleString("th-TH")+'<span class="u">กม.</span>' : "–";
}
function paintTruckHint(){
  var el=$("uTruckHint"); if(!el) return;
  var mine=myTruckId(), cur=$("uTruck").value;
  if(!mine){ el.innerHTML='<span style="color:var(--ink3)">ยังไม่ได้ผูกรถประจำให้คุณ — เลือกคันที่เติมเอง</span>'; return; }
  if(cur===mine){ el.innerHTML='<span style="color:var(--ok); font-weight:600">✓ รถประจำของคุณ</span>'; return; }
  el.innerHTML='<span style="color:var(--accent); font-weight:600">⚠️ ไม่ใช่รถประจำของคุณ</span> — รถประจำคือ '+esc(truck(mine).plate)+' ถ้าเลือกผิดกดเปลี่ยนกลับได้';
}
function refreshCar3(){
  carousel($("car3"), uDraft.shots, "cnt3", refreshCar3);
  $("shot3Req").innerHTML = uDraft.shots.length
    ? '<span style="color:var(--ok); font-weight:600">✓ แนบรูปแล้ว</span>'
    : '<span style="color:var(--accent); font-weight:600">* ต้องมีรูป'+(uSrc==="tank"?"มิเตอร์ถัง":"ใบเสร็จ")+'อย่างน้อย 1 รูป</span>';
}
function refreshCar4(){
  carousel($("car4"), uDraft.odoShots, "cnt4", refreshCar4);
  $("shot4Req").innerHTML = uDraft.odoShots.length
    ? '<span style="color:var(--ok); font-weight:600">✓ แนบรูปแล้ว</span>'
    : '<span style="color:var(--accent); font-weight:600">* ต้องมีรูปเลขไมล์อย่างน้อย 1 รูป</span>';
}
function saveFuel(){
  if(FUEL_SAVING) return;
  if(busyGuard()) return;
  if(uSrc!=="pump" && uSrc!=="tank"){
    toast("เลือกก่อนว่าเติมที่ปั๊ม หรือถังท่าทราย");
    $("uSrcChips").scrollIntoView({behavior:"smooth", block:"center"}); return;
  }
  var pr=parseFloat($("uPrice").value), amt, lit;
  lit=parseFloat($("uLiters").value);
  if(!lit||lit<=0){ toast("ใส่จำนวนลิตร"+(uSrc==="tank"?"ตามมิเตอร์ถัง":"ตามใบเสร็จ")+"ก่อน"); $("uLiters").focus(); return; }
  if(lit>600){ toast("ลิตรเยอะผิดปกติ ("+lit+") ช่องนี้กรอกลิตร ไม่ใช่ยอดเงิน"); $("uLiters").focus(); return; }
  if(!pr||pr<=0){ toast("ใส่ราคาต่อลิตรก่อน"); $("uPrice").focus(); return; }
  lit=Math.round(lit*100)/100;
  amt=Math.round(lit*pr*100)/100;
  var odo=parseInt($("uOdo").value,10);
  if(!odo||odo<=0){ toast("ต้องกรอกเลขไมล์"); $("uOdo").focus(); return; }
  var prev=lastOdo($("uTruck").value);
  if(prev && odo<prev.odo){
    toast("เลขไมล์น้อยกว่าครั้งก่อน ("+prev.odo.toLocaleString("th-TH")+") ตรวจอีกที");
    $("uOdo").focus(); return;
  }
  if(!uDraft.shots.length){
    toast("ต้องแนบรูป"+(uSrc==="tank"?"มิเตอร์ถัง":"ใบเสร็จ")+"อย่างน้อย 1 รูป");
    $("car3").scrollIntoView({behavior:"smooth", block:"center"}); return;
  }
  if(!uDraft.odoShots.length){
    toast("ต้องแนบรูปเลขไมล์อย่างน้อย 1 รูป");
    $("car4").scrollIntoView({behavior:"smooth", block:"center"}); return;
  }
  var f={ id:uid("f"), date:today(), emp:me.id, truck:$("uTruck").value,
    amount:amt, price:pr, liters:lit, odo:odo, src:uSrc,
    prevOdo: prev?prev.odo:0, note:$("uNote").value.trim(),
    shots:uDraft.shots.slice(), odoShots:uDraft.odoShots.slice(),
    lat:null, lng:null, at:Date.now() };
  DB.lastTruck[me.id]=f.truck;
  /* ล็อกปุ่มทันทีที่กด (2 ต.ค. 2569)
     Why: รอ GPS ได้นานถึง 10 วิ ระหว่างนั้นจอเงียบ คนขับกดซ้ำ → ได้รายการซ้ำ 2 ใบ
     (เกิดจริง 13 ก.ย. บอย · 2 ต.ค. แม็ก) · ฐานข้อมูลกันอีกชั้นด้วย fuel_no_dup */
  fuelLock(true);
  var done=false, safety=setTimeout(function(){ fin(null); }, 15000);
  function fin(pos){
    if(done) return; done=true; clearTimeout(safety);
    fuelLock(false);
    if(pos){ f.lat=pos.lat; f.lng=pos.lng; }
    DB.fuel.push(f); save();
    if(f.src==="pump") DB.fuelLatest={price:f.price, date:f.date};
    uDraft={shots:[], odoShots:[]};
    $("uAmount").value=""; $("uLiters").value=""; $("uOdo").value=""; $("uNote").value="";
    $("uMoreBox").classList.add("hidden");
    uSrc="";
    refreshCar4(); paintFuelSrc();
    toast("บันทึกแล้ว "+(f.src==="tank" ? f.liters+" ลิตร จากถังท่าทราย" : baht(amt)+" บาท · "+f.liters.toFixed(2)+" ลิตร"));
    renderFuel();
  }
  getGeo(fin);
}
var FUEL_SAVING=false;
function fuelLock(on){
  FUEL_SAVING=on;
  var b=$("uSave"); if(!b) return;
  if(on){ if(!b.dataset.t) b.dataset.t=b.textContent; b.disabled=true; b.classList.add("saving"); b.textContent="⏳ กำลังบันทึก…"; }
  else { b.disabled=false; b.classList.remove("saving"); if(b.dataset.t) b.textContent=b.dataset.t; }
}
function fuelList(host,list,showEmp){
  host.innerHTML="";
  if(!list.length){ host.innerHTML='<div class="pad hint">ยังไม่มีรายการ</div>'; return; }
  list.forEach(function(f){
    var row=document.createElement("div"); row.className="job";
    /* รูปใบเสร็จ + รูปเลขไมล์ แยกให้เห็นทั้งสองใบ (20 ต.ค. 2569 — เจ้าของขอ)
       แตะรูปไหนก็เปิดกล่องดูรูปเต็มที่ใบนั้น ปัดดูใบอื่นต่อได้ (หมุน/ซูมได้เหมือนเดิม) */
    row.classList.add("frow");   /* ยอดเงินลอยมุมขวาบน ให้เนื้อหา+ปุ่มใช้ความกว้างเต็ม */
    var rc=(f.shots||[]), oc=(f.odoShots||[]), fpics=rc.concat(oc);
    var pc=document.createElement("div"); pc.className="fpics";
    [[rc[0],0,"ใบเสร็จ"+(rc.length>1?" ("+rc.length+")":"")],
     [oc[0],rc.length,"เลขไมล์"+(oc.length>1?" ("+oc.length+")":"")]].forEach(function(x){
      var cell=document.createElement("div"); cell.className="fpic";
      if(x[0]){
        var im=document.createElement("img"); im.className="thumb"; phSet(im,x[0]); im.alt=x[2];
        paintRot(im, x[0]);
        im.title="แตะเพื่อดูรูปเต็ม";
        im.onclick=function(){ zoom(fpics, x[1]); };
        cell.appendChild(im);
      } else {
        var ph=document.createElement("div"); ph.className="thumb none"; ph.textContent="ไม่มีรูป"; cell.appendChild(ph);
      }
      var cap=document.createElement("span"); cap.textContent=x[2]; cell.appendChild(cap);
      pc.appendChild(cell);
    });
    row.appendChild(pc);
    var body=document.createElement("div"); body.className="body";
    var run = fuelRun(f), kml = fuelKmL(f);
    body.innerHTML='<div class="jt">'+esc(truck(f.truck).plate)+(f.note?' · '+esc(f.note):'')+'</div>' +
      '<div class="meta">' +
      (f.src==="tank"?'<span class="pill t4">🛢️ ถังท่าทราย</span>':'') +
      (f.liters?'<span class="pill t3 num">'+f.liters.toFixed(2)+' ลิตร</span>':'') +
      (kml?'<span class="pill t2 num">'+kml.toFixed(2)+' กม./ล.</span>':'') +
      (f.price?'<span class="num">฿'+f.price.toFixed(2)+'/ล.</span>':'') +
      (showEmp?'<span>'+esc(emp(f.emp).name)+'</span>':'') +
      '<span class="num">'+fmtDate(f.date)+'</span><span>'+clock(f.at)+' น.</span>' +
      (f.odo?'<span class="num">ไมล์ '+f.odo.toLocaleString("th-TH")+'</span>':'') +
      (run?'<span class="num">วิ่ง '+run.toLocaleString("th-TH")+' กม.</span>':'') +
      (run&&f.amount?'<span class="num">฿'+(f.amount/run).toFixed(2)+'/กม.</span>':'') +
      (f.lat!=null?'<a class="geo" target="_blank" rel="noopener" href="'+mapsPoint(f)+'">'+(f.src==="tank"?'📍 จุดเติม':'📍 ปั๊ม')+'</a>':'') +
      '</div>';
    var amt=document.createElement("div"); amt.className="amt"; amt.textContent=baht(f.amount);
    row.appendChild(body); row.appendChild(amt); host.appendChild(row);
    dupBadge((f._pr||[]).concat(f._po||[]), body); aiBadge((f._pr||[]).concat(f._po||[]), body); reqBadge((f._pr||[]).concat(f._po||[]), body);
    /* ปุ่ม แก้รายการ · ลบ · เปลี่ยนรูป อยู่บรรทัดเดียวกันใต้การ์ด (20 ต.ค. 2569 — เจ้าของขอ) */
    var fbar=document.createElement("div"); fbar.className="fbar"; body.appendChild(fbar);
    if(canFixTruck(f)) fbar.appendChild(fixTruckBtn(f, body));
    /* ลบรายการเติมน้ำมัน (3 ต.ค. 2569 — เจ้าของขอ) เจ้าของเท่านั้น · ฐานข้อมูลเก็บสำเนาไว้ใน edit_log
       กู้คืนได้ที่หน้าตั้งค่า · trigger fuel_rechain_after ไล่เลขไมล์ครั้งก่อนของคันนั้นใหม่ให้เอง */
    if(isOwner(me)){
      var fxb=document.createElement("button");
      fxb.className="btn sm ghost"; fxb.style.cssText="margin-top:8px; margin-left:6px; color:var(--accent)";
      fxb.textContent="🗑️ ลบ";
      armBtn(fxb, "ลบจริงไหม? กดอีกครั้ง", function(){
        if(busyGuard()) return;
        lgDelMark('fuel',f.id); for(var i=0;i<DB.fuel.length;i++) if(DB.fuel[i].id===f.id){ DB.fuel.splice(i,1); break; }
        save(); render();
        toast("ลบรายการเติมน้ำมันแล้ว — กู้คืนได้ที่หน้าตั้งค่า");
      });
      fbar.appendChild(fxb);
    }
    if(canSwapPhoto(f)){
      var spn=document.createElement("div"); spn.className="jobedit hidden";
      var sbt=document.createElement("button"); sbt.className="btn sm ghost"; sbt.textContent=swapBtnLabel();
      sbt.style.cssText="margin-top:8px; margin-left:6px";
      sbt.onclick=function(){
        if(!spn.classList.contains("hidden")){ spn.classList.add("hidden"); spn.innerHTML=""; return; }
        spn.classList.remove("hidden"); buildSwapPhoto("fuel", f, spn);
      };
      fbar.appendChild(sbt); row.appendChild(spn);
    }
  });
}
function renderFuel(){
  fillSelect($("uTruck"), DB.truck, function(t){return t.id;}, function(t){return t.plate+" · "+t.size;}, true);
  if(!$("uTruck").dataset.touched){
    var def=defaultTruckId();
    if(def) $("uTruck").value=def;
  }
  if(!$("uPrice").value) $("uPrice").value = (uSrc==="tank") ? tankPrice() : pumpPrice();
  paintFuelSrc(); paintOdoHint(); paintTruckHint();
  var m=ym(today());
  var mine=DB.fuel.filter(function(f){ return f.emp===me.id && ym(f.date)===m; })
                  .sort(function(a,b){ return b.at-a.at; });
  var todayL=mine.filter(function(f){ return f.date===today(); });
  $("fuelTiles").innerHTML=
    tile("ค่าน้ำมันเดือนนี้", baht(sum(mine,"amount")), mine.length+" ครั้ง", true) +
    tile("วันนี้", baht(sum(todayL,"amount")), todayL.length+" ครั้ง");
  fuelList($("fuelList"), mine, false);
  refreshCar3(); refreshCar4();
}
/* เจ้าของเลือกได้ว่าจะดูสรุปแบบไหน — จำไว้ระหว่างที่เปิดแอปอยู่ (เจ้าของสั่ง 5 ก.ย. 2569) */
var ofuelBy="truck";
var ofuelTruck="";
function renderOwnerFuel(){
  monthOptions($("ofuelPick"), true, null, true);
  var m=$("ofuelPick").value;
  /* เปิดมาให้อยู่เดือนปัจจุบันเสมอ · ปุ่มกลับเดือนนี้โผล่เฉพาะตอนย้อนดูเดือนเก่า */
  $("ofuelNow").classList.toggle("hidden", m===ym(today()));
  var list=DB.fuel.filter(function(f){ return ym(f.date)===m; }).sort(function(a,b){ return b.at-a.at; });
  /* เลือกดูตามทะเบียน (20 ต.ค. 2569 — เจ้าของขอ) ชิปเฉพาะคันที่มีการเติมในเดือนนั้น
     เลือกแล้วกรองทั้งตัวเลขบนสุด ตารางสรุป และรายการเติม · จำไว้ระหว่างเปิดแอป */
  var tids={}; list.forEach(function(f){ if(f.truck) tids[f.truck]=true; });
  var tl=Object.keys(tids).sort(function(a,b){ return String(truck(a).plate).localeCompare(String(truck(b).plate),"th"); });
  if(ofuelTruck && !tids[ofuelTruck]) ofuelTruck="";
  var tc=$("ofuelTruckChips"); tc.innerHTML="";
  if(tl.length>1){
    [""].concat(tl).forEach(function(id){
      var b=document.createElement("button"); b.type="button"; b.className="chip";
      b.style.padding="7px 14px";
      b.textContent = id ? "🚛 "+truck(id).plate : "ทุกคัน";
      b.setAttribute("aria-pressed", id===ofuelTruck ? "true" : "false");
      b.onclick=function(){ ofuelTruck=id; renderOwnerFuel(); };
      tc.appendChild(b);
    });
  }
  if(ofuelTruck) list=list.filter(function(f){ return f.truck===ofuelTruck; });
  var lit=sum(list,"liters");
  $("ofuelTiles").innerHTML=
    tile("ค่าน้ำมันรวม", baht(sum(list,"amount")), (ofuelTruck?truck(ofuelTruck).plate+" · ":"")+fmtMonth(m)+" · "+list.length+" ครั้ง", true) +
    tile("จำนวนลิตร", lit?lit.toFixed(0):"–", lit?"ลิตร (เฉพาะที่กรอก)":"ยังไม่ได้กรอกลิตร") +
    tile("เฉลี่ยต่อครั้ง", list.length?baht(sum(list,"amount")/list.length):"0", "บาท") +
    tile("ราคาเฉลี่ย/ลิตร", lit?(sum(list,"amount")/lit).toFixed(2):"–", "บาท");
  var ch=$("ofuelByChips").children;
  for(var i=0;i<ch.length;i++)
    ch[i].setAttribute("aria-pressed", ch[i].dataset.by===ofuelBy ? "true" : "false");
  $("ofuelSumTitle").textContent = (ofuelBy==="emp") ? "สรุปแยกตามคนขับ" : "สรุปแยกตามรถ";
  $("ofuelSumHint").textContent =
    ((ofuelBy==="emp") ? "รถ = คันที่คนนั้นเติมในเดือนนี้ · " : "คนขับ = คนที่เติมของคันนั้นในเดือนนี้ · ") +
    "กม./ล. กับ บาท/กม. คิดจากเลขไมล์ นับเฉพาะการเติมที่มีเลขไมล์ครั้งก่อนให้เทียบ (ครั้งแรกของแต่ละคันยังคิดไม่ได้)";
  fuelSummary($("ofuelSum"), list, ofuelBy);
  fuelList($("ofuelList"), list, true);
}
/* ใครแก้ทะเบียนของรายการที่บันทึกไปแล้วได้ (เจ้าของตัดสิน 1 ก.ย. 2569)
   เจ้าของ = ทุกรายการ · คนขับ = ของตัวเอง เฉพาะที่บันทึกวันนี้
   ฝั่งฐานข้อมูลมี policy fuel_update_own กันไว้อีกชั้น ไม่ได้เชื่อหน้าเว็บอย่างเดียว */
function canFixTruck(f){
  if(isStaff(me)) return true;
  return f.emp===me.id && f.date===today();
}
function fixTruckBtn(f, body){
  var b=document.createElement("button");
  b.className="btn sm ghost"; b.textContent = isStaff(me) ? "✏️ แก้ไข" : "✏️ แก้ทะเบียน";
  b.style.marginTop="8px";
  b.onclick=function(){ openFixTruck(f, body, b); };
  return b;
}
function openFixTruck(f, body, btn){
  if(busyGuard()) return;
  btn.classList.add("hidden");
  var box=document.createElement("div"); box.style.marginTop="8px";
  var sel=document.createElement("select");
  DB.truck.filter(function(t){ return t.active!==false || t.id===f.truck; })
    .forEach(function(t){
      var o=document.createElement("option");
      o.value=t.id; o.textContent=t.plate+" · "+t.size;
      if(t.id===f.truck) o.selected=true;
      sel.appendChild(o);
    });
  var ok=document.createElement("button");
  ok.className="btn sm primary"; ok.textContent="เปลี่ยนทะเบียน"; ok.style.marginRight="8px";
  var no=document.createElement("button");
  no.className="btn sm ghost"; no.textContent="ยกเลิก";
  var bar=document.createElement("div"); bar.className="row"; bar.style.marginTop="8px";
  bar.appendChild(ok); bar.appendChild(no);
  box.appendChild(sel);
  /* เจ้าของ/แอดมินแก้แหล่งเติม ลิตร/เงิน และราคาได้ด้วย (11 ก.ย. 2569 — ใช้ตอนระบบเทียบถังท่าทรายเตือนว่าไม่ตรง)
     ถัง = แก้เป็นลิตร · ปั๊ม = แก้เป็นยอดเงินตามใบเสร็จ · ฐานข้อมูลคิดลิตรจาก เงิน÷ราคา เอง
     คนขับยังแก้ได้แค่ทะเบียนเหมือนเดิม (fuel_guard_edit กันอีกชั้น) */
  /* 17 ก.ย. 2569 (เจ้าของขอ): แก้จำนวนลิตรได้ด้วย ไม่ว่าเติมจากปั๊มหรือถัง
     โชว์ 3 ช่อง เงิน · ลิตร · ราคา/ลิตร ผูกกัน — ฐานข้อมูลเก็บแค่เงินกับราคา (liters = round(เงิน÷ราคา,2) คิดเอง)
     แก้ลิตร: ปั๊ม = คงยอดเงินตามใบเสร็จ แล้วคิดราคา/ลิตรใหม่ · ถัง = คงราคาถัง แล้วคิดยอดเงินใหม่
     แก้เงินหรือราคา = คิดลิตรใหม่ · บรรทัดใต้ช่องบอกลิตรที่จะบันทึกจริง (ราคาปัด 2 ตำแหน่ง ลิตรอาจคลาด 0.01) */
  var staff=isStaff(me), srcSel=null, amtIn=null, litIn=null, prc=null, prev=null;
  if(staff){
    ok.textContent="บันทึก";
    var g=document.createElement("div"); g.className="grid";
    g.style.cssText="grid-template-columns:repeat(auto-fit,minmax(110px,1fr)); gap:8px; margin-top:8px";
    srcSel=document.createElement("select");
    [["pump","⛽ ปั๊ม"],["tank","🛢️ ถังท่าทราย"]].forEach(function(p){
      var o=document.createElement("option"); o.value=p[0]; o.textContent=p[1];
      if((f.src||"pump")===p[0]) o.selected=true;
      srcSel.appendChild(o);
    });
    function numIn(v){ var i=document.createElement("input"); i.type="number"; i.step="0.01"; i.min="0"; i.inputMode="decimal"; i.value=v||""; return i; }
    amtIn=numIn(f.amount); litIn=numIn(f.liters); prc=numIn(f.price);
    function lab(t, el){ var l=document.createElement("label"); l.className="f"; l.appendChild(document.createTextNode(t)); l.appendChild(el); return l; }
    g.appendChild(lab("แหล่งเติม", srcSel));
    g.appendChild(lab("จำนวนเงิน (บาท)", amtIn));
    g.appendChild(lab("ลิตร", litIn));
    g.appendChild(lab("ราคา/ลิตร", prc));
    box.appendChild(g);
    prev=document.createElement("div"); prev.className="hint"; prev.style.marginTop="6px";
    box.appendChild(prev);
    var r2=function(x){ return Math.round(x*100)/100; };
    var paintPrev=function(){
      var a=parseFloat(amtIn.value)||0, p=parseFloat(prc.value)||0;
      if(!(a>0 && p>0)){ prev.textContent="ใส่จำนวนเงินกับราคา/ลิตรให้ครบ"; return; }
      var L=r2(a/p), run=fuelRun(f);
      prev.textContent="จะบันทึกเป็น "+L.toFixed(2)+" ลิตร · "+baht(a)+" บาท · "+p.toFixed(2)+" บาท/ลิตร"+
        (run ? " · "+(run/L).toFixed(2)+" กม./ลิตร" : "")+
        (L<5 ? "  ⚠️ ลิตรน้อยผิดปกติ — ช่องเงินใส่ถูกไหม" : "")+
        (L>600 ? "  ⚠️ ลิตรเยอะผิดปกติ" : "");
    };
    amtIn.oninput=function(){ var a=parseFloat(amtIn.value)||0, p=parseFloat(prc.value)||0; if(a>0&&p>0) litIn.value=r2(a/p); paintPrev(); };
    prc.oninput=function(){
      var a=parseFloat(amtIn.value)||0, p=parseFloat(prc.value)||0, L=parseFloat(litIn.value)||0;
      if(srcSel.value==="tank" && L>0 && p>0) amtIn.value=r2(L*p);
      else if(a>0&&p>0) litIn.value=r2(a/p);
      paintPrev();
    };
    litIn.oninput=function(){
      var a=parseFloat(amtIn.value)||0, p=parseFloat(prc.value)||0, L=parseFloat(litIn.value)||0;
      if(L>0){
        if(srcSel.value==="tank"){ if(p>0) amtIn.value=r2(L*p); }
        else if(a>0) prc.value=r2(a/L);
        else if(p>0) amtIn.value=r2(L*p);
      }
      paintPrev();
    };
    srcSel.onchange=paintPrev;
    paintPrev();
  }
  box.appendChild(bar);
  body.appendChild(box);
  no.onclick=function(){ render(); };
  ok.onclick=function(){
    var nw=sel.value, old=f.truck, changed=false, src=null, amt=0, p=0;
    if(staff){
      src=srcSel.value; p=Math.round((parseFloat(prc.value)||0)*100)/100; amt=Math.round((parseFloat(amtIn.value)||0)*100)/100;
      if(!p||p<=0){ toast("ใส่ราคาต่อลิตรก่อน"); prc.focus(); return; }
      if(!amt||amt<=0){ toast("ใส่จำนวนเงินก่อน"); amtIn.focus(); return; }
      if(amt/p>600){ toast("ลิตรเยอะผิดปกติ ("+(amt/p).toFixed(0)+" ลิตร) ตรวจช่องเงินกับราคาอีกครั้ง"); litIn.focus(); return; }
    }
    if(nw && nw!==old){ f.truck=nw; changed=true; }
    if(staff && (src!==(f.src||"pump") || amt!==f.amount || p!==f.price)){
      f.src=src; f.amount=amt; f.price=p; f.liters=Math.round(amt/p*100)/100; changed=true;
    }
    if(!changed){ render(); return; }
    /* ระยะที่วิ่งของทั้งคันเก่าและคันใหม่เปลี่ยนหมด ต้องไล่เลขไมล์ครั้งก่อนใหม่ทั้งสองคัน */
    if(f.truck!==old){ rechainFuel(old); rechainFuel(f.truck); }
    save();
    toast(f.truck!==old ? "เปลี่ยนเป็น "+truck(f.truck).plate+" แล้ว" : "แก้รายการแล้ว · "+f.liters.toFixed(2)+" ลิตร");
    render();
  };
}
/* [เลิกใช้ 5 ก.ย. 2569 — ตัวเลขไปอยู่ในตาราง fuelSummary() หมดแล้ว เก็บฟังก์ชันไว้เผื่อเอากลับมา
   จะเอากลับ: ใส่ <div id="ofuelEff"></div> ในหน้า ofuel แล้วเรียก fuelEffCards($("ofuelEff"), list)]
   การ์ดสรุปอัตราสิ้นเปลืองแยกตามรถ
   ใช้วิธีถ่วงน้ำหนัก (ระยะรวม ÷ ลิตรรวม) ไม่ใช่เฉลี่ยตัวเลขของแต่ละครั้ง
   Why: เติมครั้งละ 200 บาท กับเติมเต็มถัง ถ้าเฉลี่ยตรงๆ ครั้งเล็กจะดึงตัวเลขเพี้ยน
   และนับเฉพาะครั้งที่มีเลขไมล์ครั้งก่อนให้เทียบ ไม่งั้นลิตรของครั้งแรกจะไปหารระยะที่ไม่มี */
function fuelEffCards(host, list){
  var g={};
  list.forEach(function(f){
    var k=f.truck;
    if(!g[k]) g[k]={total:0, liters:0, n:0, run:0, runL:0, runB:0, runN:0};
    g[k].total+=(f.amount||0); g[k].liters+=(f.liters||0); g[k].n++;
    var r=fuelRun(f);
    if(r>0 && f.liters>0){ g[k].run+=r; g[k].runL+=f.liters; g[k].runB+=(f.amount||0); g[k].runN++; }
  });
  var keys=Object.keys(g);
  if(!keys.length){ host.innerHTML='<div class="card pad hint">ยังไม่มีการเติมน้ำมันในเดือนนี้</div>'; return; }
  keys.sort(function(a,b){ return truck(a).plate.localeCompare(truck(b).plate,"th"); });
  var h="";
  keys.forEach(function(k){
    var v=g[k], kml=v.runL>0 ? v.run/v.runL : 0;
    h+='<div class="card pad" style="margin-bottom:10px">' +
       '<div style="font-weight:700; margin-bottom:8px">🚛 '+esc(truck(k).plate)+' · '+esc(truck(k).size||"")+'</div>' +
       '<div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:8px; text-align:center">' +
         '<div><div class="hint">เติมทั้งหมด</div><div class="num" style="font-weight:700">฿'+baht(v.total)+'</div></div>' +
         '<div><div class="hint">ปริมาณ</div><div class="num" style="font-weight:700">'+v.liters.toFixed(1)+' ล.</div></div>' +
         '<div><div class="hint">เฉลี่ย กม./ล.</div><div class="num" style="font-weight:700; color:var(--accent)">'+(kml?kml.toFixed(2):"–")+'</div></div>' +
       '</div>' +
       '<div class="hint" style="margin-top:8px; border-top:1px solid var(--line); padding-top:8px">' +
         (kml
           ? '📏 ระยะรวม '+v.run.toLocaleString("th-TH")+' กม. · ฿'+(v.run>0?(v.runB/v.run).toFixed(2):"–")+'/กม.' +
             ' · คิดจากการเติม '+v.runN+' จาก '+v.n+' ครั้ง'
           : 'ยังคิดอัตราสิ้นเปลืองไม่ได้ — ต้องมีการเติมของคันนี้อย่างน้อย 2 ครั้งถึงจะเทียบเลขไมล์ได้') +
       '</div>' +
       '</div>';
  });
  host.innerHTML=h;
}
/* ตารางสรุปน้ำมันแยกตามรถ — รวม "แยกตามรถ" กับ "แยกตามพนักงาน" เป็นตารางเดียว (เจ้าของสั่ง 5 ก.ย. 2569)
   Why: คนขับผูกกับรถ 1:1 สองตารางเดิมจึงให้ตัวเลขชุดเดียวกันเป๊ะ อ่านแล้วซ้ำซ้อน
   กม./ล. กับ บาท/กม. ใช้ถ่วงน้ำหนัก (ระยะรวม ÷ ลิตรรวม) เหมือนการ์ดอัตราสิ้นเปลือง
   และนับเฉพาะครั้งที่มีเลขไมล์ครั้งก่อน ไม่งั้นลิตรของครั้งแรกจะไปหารระยะที่ไม่มี */
function fuelSummary(tbl, list, by){
  var isEmp = (by==="emp");
  var keyOf = isEmp ? function(f){ return f.emp||""; } : function(f){ return f.truck||""; };
  var subOf = isEmp ? function(f){ return f.truck||""; } : function(f){ return f.emp||""; };
  /* ตารางเหลือ 4 ช่อง ทะเบียน · คนขับ · กม./ล. · บาท/กม. ให้เห็นครบบนมือถือไม่ต้องเลื่อนข้าง (20 ต.ค. 2569 — เจ้าของขอ)
     ยอดเงิน/ลิตร/จำนวนครั้ง ดูที่ตัวเลขบนสุด (กดเลือกทะเบียนได้) */
  var nameOf= isEmp ? function(k){ return String(emp(k).name||"?"); }
                    : function(k){ return String(truck(k).plate||"?"); };
  var subName=isEmp ? function(k){ return String(truck(k).plate||"?"); }
                    : function(k){ return String(emp(k).name||"?"); };
  var g={};
  list.forEach(function(f){
    var k=keyOf(f);
    if(!g[k]) g[k]={n:0, liters:0, amount:0, run:0, runL:0, runB:0, runN:0, sub:{}};
    var v=g[k];
    v.n++; v.liters+=(f.liters||0); v.amount+=(f.amount||0);
    if(subOf(f)) v.sub[subOf(f)]=true;
    var r=fuelRun(f);
    if(r>0 && f.liters>0){ v.run+=r; v.runL+=f.liters; v.runB+=(f.amount||0); v.runN++; }
  });
  var keys=Object.keys(g);
  keys.sort(function(a,b){ return nameOf(a).localeCompare(nameOf(b),"th"); });
  var T={n:0, liters:0, amount:0, run:0, runL:0, runB:0};
  var h='<thead><tr><th>'+(isEmp?"คนขับ":"รถ")+'</th><th>'+(isEmp?"รถ":"คนขับ")+'</th>' +
        '<th class="r">กม./ล.</th><th class="r">บาท/กม.</th></tr></thead><tbody>';
  if(!keys.length) h+='<tr><td colspan="4" style="color:var(--ink3)">ไม่มีรายการ</td></tr>';
  keys.forEach(function(k){
    var v=g[k];
    T.n+=v.n; T.liters+=v.liters; T.amount+=v.amount;
    T.run+=v.run; T.runL+=v.runL; T.runB+=v.runB;
    /* ชื่อมาจาก LINE มี & < > ได้ ต้อง esc ก่อนเสมอ (ตารางชุดเดิมลืมจุดนี้) */
    var subs=Object.keys(v.sub).map(subName)
               .sort(function(a,b){ return a.localeCompare(b,"th"); }).join(" · ");
    var kml=v.runL>0 ? v.run/v.runL : 0;
    h+='<tr><td>'+esc(nameOf(k))+'</td>' +
       '<td>'+esc(subs||"–")+'</td>' +
       '<td class="r num">'+(kml?kml.toFixed(2):"–")+'</td>' +
       '<td class="r num">'+(v.run>0?(v.runB/v.run).toFixed(2):"–")+'</td></tr>';
  });
  var tk=T.runL>0 ? T.run/T.runL : 0;
  h+='</tbody><tfoot><tr><td>รวม</td><td>–</td>' +
     '<td class="r num">'+(tk?tk.toFixed(2):"–")+'</td>' +
     '<td class="r num">'+(T.run>0?(T.runB/T.run).toFixed(2):"–")+'</td></tr></tfoot>';
  tbl.innerHTML=h;
}

/* =============== หน้าจุดแวะรับสินค้า =============== */
var sDraft=null;
function paintStops(){
  var box=$("stopList"); if(!box) return;
  box.innerHTML="";
  var list=stopsOf(fin);
  $("stopSum").textContent = list.length ? (list.length+" จุด · +"+baht(stopsPay(fin))+" บาท") : "ยังไม่มี";
  /* ใส่เงินไว้บนปุ่มเลย — คนขับจะได้เห็นว่าบันทึกแล้วได้อะไร ไม่ใช่ปุ่มที่ไม่รู้ว่ากดไปทำไม */
  $("btnAddStop").textContent = "＋ แวะรับสินค้า (เหมา "+baht(stopRate())+" บาท/งาน)";
  list.forEach(function(t,i){
    var d=document.createElement("div");
    d.className="card pad";
    d.style.cssText="box-shadow:none; background:var(--surface2); margin-bottom:8px";
    d.innerHTML=
      '<div class="row" style="justify-content:space-between; align-items:flex-start; gap:10px">' +
        '<div><b>จุดแวะที่ '+(i+1)+(t.mat?' · '+esc(t.mat):'')+'</b>' +
          '<div class="hint">'+(t.lat!=null?'📍 '+t.lat.toFixed(5)+', '+t.lng.toFixed(5):'ไม่มีพิกัด')+
          ' · '+((t.shots&&t.shots.length)||0)+' รูป</div>' +
          (t.note?'<div class="hint">'+esc(t.note)+'</div>':'') +
        '</div>' +
        '<div class="num" style="font-weight:700; white-space:nowrap">+'+baht(stopPay(t))+'</div>' +
      '</div>';
    var bar=document.createElement("div"); bar.className="row"; bar.style.marginTop="8px";
    if(t.lat!=null){
      var mb=document.createElement("a");
      mb.className="btn sm ghost"; mb.textContent="📍 ดูจุด"; mb.target="_blank"; mb.rel="noopener";
      mb.href=mapsPoint({lat:t.lat, lng:t.lng});
      bar.appendChild(mb);
    }
    if(t.shots && t.shots.length){
      var vb=document.createElement("button");
      vb.className="btn sm ghost"; vb.textContent="🧾 ดูรูป";
      vb.onclick=function(){ zoom(t.shots,0); };
      bar.appendChild(vb);
    }
    var xb=document.createElement("button");
    xb.className="btn sm ghost"; xb.style.color="var(--accent)"; xb.textContent="🗑️ ลบจุดนี้";
    armBtn(xb, "ลบจริงไหม? กดอีกครั้ง", function(){
      lgDelMark('stop',t.id); DB.stop=DB.stop.filter(function(x){ return x.id!==t.id; });
      save(); paintStops(); paintEndGeo();
      toast("ลบจุดแวะแล้ว");
    });
    bar.appendChild(xb);
    d.appendChild(bar);
    box.appendChild(d);
  });
}
function buildStopMats(){
  var mc=$("stopMatChips"); mc.innerHTML="";
  (DB.mats||MATS).forEach(function(m){
    var b=document.createElement("button");
    b.className="chip"; b.type="button"; b.textContent=m; b.dataset.m=m;
    b.onclick=function(){ if(sDraft){ sDraft.mat=m; paintStopMats(); } };
    mc.appendChild(b);
  });
  var add=document.createElement("button");
  add.className="chip"; add.type="button"; add.textContent="＋ เพิ่มสินค้า"; add.style.borderStyle="dashed";
  add.onclick=function(){
    askText("เพิ่มสินค้า", "เช่น เหล็ก · ปูน · เสาไฟฟ้า", function(n){
      DB.mats=DB.mats||MATS.slice();
      if(DB.mats.indexOf(n)<0) DB.mats.push(n);
      if(sDraft) sDraft.mat=n;
      save(); buildStopMats(); paintStopMats();
      toast("เพิ่ม \""+n+"\" แล้ว ครั้งหน้าเลือกได้เลย");
    });
  };
  mc.appendChild(add);
}
function paintStopMats(){
  var mc=$("stopMatChips").children;
  for(var i=0;i<mc.length;i++)
    if(mc[i].dataset.m) mc[i].setAttribute("aria-pressed", (sDraft && mc[i].dataset.m===sDraft.mat)?"true":"false");
}
function paintStopGeo(){
  $("stopGeoText").textContent = (sDraft && sDraft.lat!=null)
    ? (sDraft.lat.toFixed(5)+", "+sDraft.lng.toFixed(5)) : "ยังไม่ได้ปัก";
}
function refreshCar5(){
  carousel($("car5"), sDraft?sDraft.shots:[], "cnt5", refreshCar5);
  $("shot5Req").innerHTML = (sDraft && sDraft.shots.length)
    ? '<span style="color:var(--ok); font-weight:600">✓ แนบรูปแล้ว</span>'
    : '<span style="color:var(--accent); font-weight:600">* ต้องมีรูปบิลรับสินค้า อย่างน้อย 1 รูป</span>';
}
function openStop(){
  if(!fin) return;
  sDraft={ id:uid("s"), job:fin.id, seq:stopsOf(fin).length+1,
           lat:null, lng:null, mat:"", note:"", pay:0, shots:[], _p:[] };
  $("stopTitle").textContent="จุดแวะที่ "+sDraft.seq;
  $("stopHead").innerHTML=
    '<div class="jt">'+esc(jobTitle(fin))+'</div>' +
    '<div class="meta"><span class="pill '+TYPE_PILL[fin.type]+'">'+TYPE_LABEL[fin.type]+'</span>' +
    plateChip(fin)+'<span class="num">'+fmtDate(fin.date)+'</span>' +
    '<span class="pill t3">เหมา '+baht(stopRate())+' บาท/งาน</span></div>';
  $("stopNote").value="";
  buildStopMats(); paintStopMats(); refreshCar5();
  $("stopGeoText").textContent="กำลังหาพิกัด…";
  go("stop");
  getGeo(function(p){
    if(!sDraft) return;
    if(p){ sDraft.lat=p.lat; sDraft.lng=p.lng; }
    paintStopGeo();
  });
}
/* ปักพิกัดไม่ได้ก็ยังบันทึกได้ — กติกาเดียวกับปิดงาน ห้ามให้เรื่องพิกัดขวางงานหน้างาน
   แต่รูปบิลกับสินค้าบังคับ เพราะเป็นหลักฐานว่าแวะรับจริง (เจ้าของสั่ง) */
function saveStop(){
  if(!sDraft) return;
  if(!sDraft.mat){ toast("เลือกสินค้าที่รับก่อน"); return; }
  if(!sDraft.shots.length){
    toast("ต้องแนบรูปบิลรับสินค้าอย่างน้อย 1 รูป");
    $("car5").scrollIntoView({behavior:"smooth", block:"center"});
    return;
  }
  sDraft.note=$("stopNote").value.trim();
  sDraft.at=Date.now();
  DB.stop.push(sDraft);
  var n=sDraft.seq, noGeo=(sDraft.lat==null);
  sDraft=null;
  var rk=routeKm(fin); if(rk!=null) fin.km=rk;
  save();
  paintStops(); paintEndGeo();
  go("finish");
  toast("บันทึกจุดแวะที่ "+n+" แล้ว (ค่าแวะ"+STOP_WORD+baht(stopRate())+" บาท)"+(noGeo?" (ไม่มีพิกัด)":"")+
        " — แวะเพิ่มอีกจุด หรือกดจบงานได้เลย");
}

/* ---------- CSV ---------- */
function copy(text){
  if(navigator.clipboard&&navigator.clipboard.writeText)
    navigator.clipboard.writeText(text).then(function(){ toast("คัดลอกแล้ว วางใน Excel ได้เลย"); },function(){ fb(text); });
  else fb(text);
  function fb(t){
    var ta=document.createElement("textarea"); ta.value=t; ta.style.position="fixed"; ta.style.opacity="0";
    document.body.appendChild(ta); ta.select();
    try{ document.execCommand("copy"); toast("คัดลอกแล้ว"); }catch(e){ toast("คัดลอกไม่สำเร็จ"); }
    document.body.removeChild(ta);
  }
}
function csvMonth(){
  if(($("monPick").value||ym(today()))<ADJ_FROM){ csvMonthGo(); return; }
  if(ADJ.d && Date.now()-ADJ.at<60000){ csvMonthGo(); return; }   /* คัดลอกทันทีในจังหวะกด (iPhone ไม่ให้คัดลอกหลังรอเน็ต) */
  adjGet(true).then(function(d){ toast(d?"โหลดรายการปรับยอดล่าสุดแล้ว กดคัดลอกอีกครั้ง":"ยังคัดลอกไม่ได้ — โหลดรายการปรับยอดไม่ได้ ("+ADJ.err+")",4000); });
}
function csvMonthGo(){
  var m=$("monPick").value||ym(today());
  var rows=[["พนักงาน","งาน","วันออกงาน","ค้างคืน","วันขาด","เบี้ยเลี้ยง","ค่าเที่ยว","ปรับยอด","รวมจ่าย"]];
  DB.emp.filter(isDriver).forEach(function(e){
    var L=DB.job.filter(function(j){ return ym(j.date)===m&&j.emp===e.id&&j.status==="done"&&j.priced; });
    var ab=absentCount(e.id,m);
    var allow=workedMonth(e.id,m) ? allowOf(e.id,m) : 0;
    rows.push([e.name,L.length,uniqDays(L),sum(L,"nights"),ab,allow,sumPay(L),adjSum(e.id,m).st/100,allow+sumPay(L)+adjSum(e.id,m).st/100]);
  });
  copy(rows.map(function(r){return r.join(",");}).join("\n"));
}
function csvJobs(){
  var m=$("monPick").value||ym(today());
  var rows=[["วันที่","พนักงาน","รถ","ประเภท","ชื่องาน","สินค้า","ปลายทาง","เลขบิล","กม.","ค้างคืน","คืนละ","ค่าเที่ยว","รวมจ่าย","พิกัดต้นทาง","พิกัดปลายทาง","รูป","หมายเหตุ"]];
  DB.job.filter(function(j){ return ym(j.date)===m&&j.status==="done"; })
    .sort(function(a,b){ return a.date<b.date?-1:1; })
    .forEach(function(j){
      rows.push([fmtDate(j.date), emp(j.emp).name, truck(j.truck).plate, TYPE_LABEL[j.type],
        jobTitle(j).replace(/,/g," "), j.mat||"", j.dest||"", j.bill||"",
        kmOf(j).toFixed(1), j.nights||0, nightRate(j), j.priced?j.price:"รอราคา", j.priced?payOf(j):"",
        j.start&&j.start.lat!=null?j.start.lat.toFixed(5)+" "+j.start.lng.toFixed(5):"",
        j.end&&j.end.lat!=null?j.end.lat.toFixed(5)+" "+j.end.lng.toFixed(5):"",
        allShots(j).length, (j.note||"").replace(/,/g," ")]);
    });
  copy(rows.map(function(r){return r.join(",");}).join("\n"));
}

/* ---------- ผูกปุ่ม ---------- */
$("lineBtn").onclick=lineLogin;
$("devHomeBind").onclick=devBindSession;
$("devSwitchSave").onclick=devSwitchSave;
$("devModeSel").onchange=$("devLegacySel").onchange=function(){ DEV_SW_DIRTY=true; };
$("logoutBtn").onclick=function(){
  /* เครื่องที่ผูกไว้ (v40): ออก = ลืมเครื่องนี้ ครั้งหน้าต้องยืนยัน LINE ผูกใหม่ — ไม่งั้นกดออกแล้วเปิดใหม่ก็เข้าเองอยู่ดี */
  /* มีรหัสเครื่องค้างอยู่ก็ต้องยกเลิกด้วย แม้ตอนนี้เข้าทาง LINE แบบเดิม (สวิตช์ถูกถอยกลับ) (Codex รอบ 3 ข้อ 2) */
  if(DEV_ON || devGet()){
    askChoice({
      title:"ออกจากระบบบนเครื่องนี้ ?",
      body:"ครั้งหน้าต้อง <b>ยืนยัน LINE ผูกเครื่องใหม่</b> ก่อนเข้าแอป",
      yes:"ออกจากระบบ", no:"ไม่ออก",
      onYes:function(){
        /* ยกเลิกเครื่องนี้ฝั่งเซิร์ฟเวอร์ก่อน แล้วค่อยลบในเครื่อง
           Why: ถ้าลบในเครื่องทั้งที่เซิร์ฟเวอร์ยังไม่ยกเลิก สำเนารหัสที่หลุดไปยังใช้ได้ และกดออกซ้ำไม่ได้แล้ว */
        var sec=devGet(), done=function(){
          devClear(); devPendClear(); DEV_ON=false;
          AUTH.token=null; AUTH.exp=0; me=null; clearSession();
          location.reload();
        };
        if(!sec){ done(); return; }
        devApi({action:"logout", secret:sec}).then(function(r){
          if(r && r.ok) done();
          else toast("ออกไม่สำเร็จ ("+devErr(r)+") — ลองกดออกอีกครั้ง หรือให้เจ้าของกดยกเลิกเครื่องให้", 5000);
        }, function(){ toast("ต่อเน็ตไม่ได้ — ต่อเน็ตแล้วกดออกอีกครั้ง", 4000); });
      },
      onNo:function(){}
    });
    return;
  }
  AUTH.token=null; AUTH.exp=0; me=null; clearSession();
  try{ if(typeof liff!=="undefined" && liff.isLoggedIn && liff.isLoggedIn()) liff.logout(); }catch(e){}
  location.reload();
};
$("btnNew").onclick=function(){ openNew(); };
$("typeChange").onclick=function(){ draft._picked=false; paintNew(); };
$("cancelNew").onclick=function(){ go("home"); };
$("fDate").onchange=function(){ $("dateLabel").textContent=fmtDate(this.value); };
$("btnStart").onclick=function(){
  var b = me ? activeJob(me.id) : null;
  if(b){ openFinish(b); return; }
  startJob();
};
$("backFinish").onclick=function(){ go("home"); };
$("btnEndGeo").onclick=function(){
  $("endGeoText").textContent="กำลังหาพิกัด…";
  getGeo(function(p){
    if(!p){ $("endGeoText").textContent="ปักไม่ได้"; toast("เปิดสิทธิ์ตำแหน่งในเบราว์เซอร์ก่อน แล้วลองใหม่"); return; }
    fin.end={lat:p.lat, lng:p.lng, at:Date.now()};
    save(); paintEndGeo();
    var where=placeLabel(fin.end);
    toast((where ? "ปักพิกัดแล้ว: "+where+"\n" : "ปักพิกัดปลายทางแล้ว — ")+"อย่าลืมกดปุ่ม \"งานสำเร็จ\" ด้านล่างด้วย", where ? 4500 : 0);
  });
};
$("cam1").onchange=function(){ addShots(this.files, draft.shots, refreshCar1); this.value=""; };
$("file1").onchange=function(){ addShots(this.files, draft.shots, refreshCar1); this.value=""; };
$("cam2").onchange=function(){ addShots(this.files, fin.shotsEnd, refreshCar2); this.value=""; };
$("file2").onchange=function(){ addShots(this.files, fin.shotsEnd, refreshCar2); this.value=""; };
$("cam5").onchange=function(){ if(sDraft) addShots(this.files, sDraft.shots, refreshCar5); this.value=""; };
$("file5").onchange=function(){ if(sDraft) addShots(this.files, sDraft.shots, refreshCar5); this.value=""; };
$("btnAddStop").onclick=openStop;
$("btnSaveStop").onclick=saveStop;
$("btnStopBack").onclick=function(){ sDraft=null; go("finish"); };
$("btnStopGeo").onclick=function(){
  if(!sDraft) return;
  var b=$("btnStopGeo"), orig=b.textContent;
  b.disabled=true; b.textContent="กำลังหาพิกัด…";
  getGeo(function(p){
    b.disabled=false; b.textContent=orig;
    if(!sDraft) return;
    if(!p){ $("stopGeoText").textContent="ปักไม่ได้"; toast("เปิดสิทธิ์ตำแหน่งในเบราว์เซอร์ก่อน แล้วลองใหม่"); return; }
    sDraft.lat=p.lat; sDraft.lng=p.lng; paintStopGeo();
    toast("ปักพิกัดจุดแวะแล้ว");
  });
};
$("cam3").onchange=function(){ addShots(this.files, uDraft.shots, refreshCar3); this.value=""; };
$("file3").onchange=function(){ addShots(this.files, uDraft.shots, refreshCar3); this.value=""; };
$("cam4").onchange=function(){ addShots(this.files, uDraft.odoShots, refreshCar4); this.value=""; };
$("file4").onchange=function(){ addShots(this.files, uDraft.odoShots, refreshCar4); this.value=""; };
$("uMoreToggle").onclick=function(){ $("uMoreBox").classList.toggle("hidden"); };
$("uTruck").onchange=function(){ this.dataset.touched="1"; paintOdoHint(); paintTruckHint(); };
$("uAmount").oninput=calcLiters;
$("uPrice").oninput=calcLiters;
$("uLiters").oninput=calcLiters;
$("uSrcChips").onclick=function(e){
  var b=e.target && e.target.closest ? e.target.closest("[data-src]") : null;
  if(b) setFuelSrc(b.dataset.src);
};
$("uOdo").oninput=paintOdoHint;
$("uSave").onclick=saveFuel;
$("ofuelPick").onchange=renderOwnerFuel;
$("ofuelNow").onclick=function(){ $("ofuelPick").value=ym(today()); renderOwnerFuel(); };
(function(){ var c=$("ofuelByChips").children;
  for(var i=0;i<c.length;i++) c[i].onclick=function(){ ofuelBy=this.dataset.by; renderOwnerFuel(); };
})();
$("moreToggle").onclick=function(){ $("moreBox").classList.toggle("hidden"); };
$("btnDone").onclick=doneJob;
$("btnCancelJob").onclick=function(){
  for(var i=0;i<DB.job.length;i++) if(DB.job[i].id===fin.id){ DB.job.splice(i,1); break; }
  save(); toast("ยกเลิกงานแล้ว"); go("home");
};
$("minePick").onchange=function(){ mineLimit=10; renderMine(); };
$("mineMore").onclick=function(){ mineLimit+=10; renderMine(); };
$("dayPick").onchange=renderDay;
$("dayPrev").onclick=function(){ $("dayPick").value=shift($("dayPick").value||today(),-1); renderDay(); };
$("dayNext").onclick=function(){ $("dayPick").value=shift($("dayPick").value||today(), 1); renderDay(); };
$("monPick").onchange=renderMonth;
["flEmp","flTruck","flType","flMonth"].forEach(function(id){ $(id).onchange=function(){ $("flNo").value=""; renderJobs(); }; });   /* เปลี่ยนตัวกรอง = เลิกค้นเลขงาน */
$("flNo").oninput=noSearch;
$("flNo").onkeydown=function(ev){ if(ev.key==="Enter"){ ev.preventDefault(); this.blur(); } };
$("csvMonth").onclick=csvMonth;
$("csvJobs").onclick=csvJobs;

/* ---------- ต่อสายกับโปรแกรมท่าทราย ---------- */
window.addEventListener("message", impOnMessage, false);
impHello();
$("impPasteBtn").onclick=function(){
  $("impPasteBox").classList.toggle("hidden");
  if(!$("impPasteBox").classList.contains("hidden")) $("impPasteTa").focus();
};
$("impPasteGo").onclick=function(){
  var raw=($("impPasteTa").value||"").trim();
  if(!raw){ toast("ยังไม่ได้วางข้อความ"); return; }
  var d=null;
  try{ d=JSON.parse(raw); }catch(e){ toast("อ่านข้อความไม่ออก — คัดลอกจากท่าทรายใหม่อีกครั้ง"); return; }
  if(!d || d.app!=="thanasetsiri-freight" || !d.rows){ toast("ไม่ใช่ข้อมูลจากโปรแกรมท่าทราย"); return; }
  $("impPasteTa").value=""; $("impPasteBox").classList.add("hidden");
  impTake(d);
};
armBtn($("impClearBtn"), "กดอีกครั้งเพื่อล้าง", function(){
  IMP=null; IMPPICK={}; renderImport(); toast("ล้างรายการที่รอตรวจแล้ว");
});
$("lb").onclick=function(e){ if(e.target===this) lbClose(); };
$("lbClose").onclick=lbClose;
$("trashScan").onclick=trashScan;
$("lbPrev").onclick=function(e){ e.stopPropagation(); lbGo(-1); };
$("lbNext").onclick=function(e){ e.stopPropagation(); lbGo(1); };
$("lbRotL").onclick  =function(e){ e.stopPropagation(); lbRot(-90); };
$("lbRotR").onclick  =function(e){ e.stopPropagation(); lbRot(90); };
$("lbZoomOut").onclick=function(e){ e.stopPropagation(); lbZoomBy(1/1.5); };
$("lbZoomIn").onclick =function(e){ e.stopPropagation(); lbZoomBy(1.5); };
$("lbZoomLv").onclick =function(e){ e.stopPropagation(); lbZoomBy(1,true); };
document.addEventListener("keydown",function(e){
  if(!$("lb").classList.contains("on")) return;
  if(e.key==="ArrowLeft"){ e.preventDefault(); lbGo(-1); }
  else if(e.key==="ArrowRight"){ e.preventDefault(); lbGo(1); }
  else if(e.key==="Escape"){ e.preventDefault(); lbClose(); }
  else if(e.key==="r" || e.key==="R"){ e.preventDefault(); lbRot(e.shiftKey?-90:90); }
  else if(e.key==="+" || e.key==="="){ e.preventDefault(); lbZoomBy(1.5); }
  else if(e.key==="-"){ e.preventDefault(); lbZoomBy(1/1.5); }
  else if(e.key==="0"){ e.preventDefault(); lbZoomBy(1,true); }
}, true);
$("rAdd").onclick=function(){
  var l=jnFmt($("rLabel").value), p=parseFloat($("rPrice").value);
  if(!l){ toast("ใส่ชื่องานก่อน"); return; }
  if(!p||p<=0){ toast("กรอกราคาก่อน"); return; }
  if(rateLoose($("rType").value,l).n){ toast("งานนี้มีราคาอยู่แล้ว (หรือชื่อต่างกันแค่ช่องว่าง) แก้ในตารางด้านบนได้"); return; }
  DB.rate.push({id:uid("r"), type:$("rType").value, label:l, price:p, at:today(), detail:$("rDetail").value.trim()});
  save(); $("rLabel").value=""; $("rPrice").value=""; $("rDetail").value=""; toast("เพิ่มราคางานแล้ว"); render();
};
$("orphScan").onclick=orphScan;
$("rvSave").onclick=rvSaveSettings;
$("rvBandAdd").onclick=function(){
  var last=RV_EDIT.bands.length ? RV_EDIT.bands[RV_EDIT.bands.length-1] : {to:0,price:0};
  RV_EDIT.bands.push({to:last.to+40, price:last.price+100}); rvPaintBands();
};
$("rvRoundAdd").onclick=function(){
  var L=""; DB.rate.some(function(r){ if(r.label && !rvRound(r.label) && !RV_EDIT.rounds.some(function(x){ return x.label===r.label; })){ L=r.label; return true; } return false; });
  if(!L){ toast("ไม่มีชื่องานในสมุดราคาให้เลือก — เพิ่มชื่องานในหน้าสมุดราคางานก่อน"); return; }
  RV_EDIT.rounds.push({label:L, price:20}); rvPaintRounds();
};
$("sSave").onclick=function(){
  DB.set.allow=parseFloat($("sAllow").value)||0;
  DB.set.deduct=parseFloat($("sDeduct").value)||0;
  DB.set.night=parseFloat($("sNight").value)||0;
  DB.set.general=parseFloat($("sGeneral").value)||0;
  DB.set.genTrip=parseFloat($("sGenTrip").value)||0;
  DB.set.stopRate=parseFloat($("sStopRate").value)||0;
  DB.set.imgq=$("sImgq").value;
  DB.set.fuelPrice=parseFloat($("sFuel").value)||0;
  DB.set.tankPrice=parseFloat($("sTankPrice").value)||DB.set.tankPrice||36.30;
  save(); toast("บันทึกค่าตั้งต้นแล้ว"); render();
};
$("tSizeAdd").onclick=function(){
  askText("เพิ่มประเภทรถ", "เช่น 4 ล้อ · พ่วง 22 ล้อ · รถกระบะ", function(n){
    DB.sizes=(DB.sizes&&DB.sizes.length?DB.sizes:SIZES.slice());
    if(DB.sizes.indexOf(n)<0) DB.sizes.push(n);
    save(); renderSettings();
    $("tSize").value=n;
    toast("เพิ่ม \""+n+"\" แล้ว ครั้งหน้าเลือกได้เลย");
  });
};
$("eAdd").onclick=function(){
  var n=$("eName").value.trim(); if(!n){ toast("กรอกชื่อก่อน"); return; }
  DB.emp.push({id:uid("e"), name:n, nickname:($("eNick")?$("eNick").value.trim():"")||null, role:$("eRole").value, line:"@"+uid("u")});
  save(); $("eName").value=""; if($("eNick")) $("eNick").value=""; render(); renderLogin();
};
$("tAdd").onclick=function(){
  var n=$("tPlate").value.trim(); if(!n){ toast("กรอกทะเบียนก่อน"); return; }
  DB.truck.push({id:uid("t"), plate:n, size:$("tSize").value});
  save(); $("tPlate").value=""; render();
};
$("prvGo").onclick=function(){ prvEnter($("prvWhoSel").value); };
$("prvOut").onclick=prvExit;

$("reloadCloud").onclick=function(){
  toast("กำลังดึงข้อมูล…");
  bootstrap().then(function(){ render(); buildTabs(); toast("ข้อมูลล่าสุดแล้ว"); })
             .catch(function(e){ toast("ดึงข้อมูลไม่สำเร็จ — "+(e&&e.message?e.message:e)); });
};

$("dayPick").value=today();
$("fDate").value=today();
monthOptions($("minePick"),false,3); monthOptions($("monPick")); monthOptions($("flMonth"));

/* ไอคอนแอป + manifest สำหรับ "เพิ่มลงหน้าจอโฮม" */
try{
  var ICON="data:image/webp;base64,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";
  var mf={name:"ค่าเที่ยว พนักงานขับรถ", short_name:"ค่าเที่ยว", start_url:".", display:"standalone",
    background_color:"#F6F2EC", theme_color:"#1E2A5A",
    icons:[{src:ICON, sizes:"512x512", type:"image/webp", purpose:"any maskable"}]};
  var lk=document.createElement("link"); lk.rel="manifest";
  lk.href=URL.createObjectURL(new Blob([JSON.stringify(mf)],{type:"application/manifest+json"}));
  document.head.appendChild(lk);
}catch(e){}
monthOptions($("ofuelPick"));
buildChoices();
lgBoot();
})();
