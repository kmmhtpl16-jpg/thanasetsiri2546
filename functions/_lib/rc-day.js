// rc-day.js — คิดราคาอัตโนมัติ "ทั้งวัน" ของคนหนึ่งคน + สรุปวัน/เดือน (แบบข้อ 13.6–13.7) · ขั้น B2a 26 พ.ย. 69
// ใช้กติกาจาก rc-money.js เท่านั้น · ไม่อ่าน/เขียนฐานเอง (ตัวกลางส่งงานทุกใบของวันนั้นเข้ามาในธุรกรรม)
//
// เอกสารงาน rc_jobs (ช่องเงินเป็นหน่วยย่อยจำนวนเต็ม):
//   price_st · night_rate_st|null · stops_pay_st · wait_pay_st · qty_milli|null (qty×1000) · days · nights · km_t (กม.×10)
//   pay_mode · priced · priced_at · priced_by · flat_trip · rate_snap {source, ...} · void {at,by,reason}|null · created_at · end_at · total_u
// ราคาที่ "กติกาตั้ง" (rate_snap.source = ทั่วไป / เหมา50 / รถบริษัท) หรือยังไม่มีราคา (priced=false) = ระบบคิดใหม่ได้
// ราคาที่เจ้าของตั้ง (source = เจ้าของ / สมุด / v2) = ไม่แตะเด็ดขาด (นับเป็น "ใช้สิทธิ์แล้ว" ถ้าราคา > 0 ตามกติกาเดิม)
import { isCompanyTruck, isVoid, jobTotalU, settingSt } from './rc-money.js';   // C2 r8: เดิม import * as M (ตัวรวมไม่รับ namespace import)

export const AUTO_SOURCES = ['ทั่วไป', 'เหมา50', 'รถบริษัท'];
export const OWNER_SOURCES = ['เจ้าของ', 'สมุด', 'v2'];
const TRIP = ['ส่งสินค้า', 'รับสินค้า'];

// เอกสาร rc_jobs → รูปที่ rc-money.js อ่าน (ทศนิยมแบบข้อความ ไม่ผ่าน float)
export function moneyView(j) {
  return {
    id: j.id, emp_id: j.emp_id, job_date: j.job_date, job_type: j.job_type, truck_id: j.truck_id ?? null,
    status: j.status, priced: j.priced === true, void: j.void || null, pay_mode: j.pay_mode,
    price: stDec(j.price_st), days: j.days, nights: j.nights, night_rate: j.night_rate_st == null ? null : stDec(j.night_rate_st),
    qty: j.qty_milli == null ? null : milliDec(j.qty_milli), stops_pay: stDec(z(j.stops_pay_st)), wait_pay: stDec(z(j.wait_pay_st)),
    km: kmDec(z(j.km_t)),
    src: typeof j.src === 'string' ? j.src : null   // ใช้แยกงานตกหล่นออกจากการนับวันทำงาน (rc-money.driverEarnings · 4 ธ.ค. 69) · ไม่ใช้คิดเงิน
  };
}
export function stDec(st) { if (!Number.isSafeInteger(st)) throw new Error('สตางค์ต้องเป็นจำนวนเต็ม'); const s = st < 0 ? '-' : ''; const a = Math.abs(st); return s + Math.floor(a / 100) + '.' + String(a % 100).padStart(2, '0'); }
function milliDec(m) { if (!Number.isSafeInteger(m)) throw new Error('qty ต้องเป็นจำนวนเต็ม'); const s = m < 0 ? '-' : ''; const a = Math.abs(m); return s + Math.floor(a / 1000) + '.' + String(a % 1000).padStart(3, '0'); }
function kmDec(t) { if (!Number.isSafeInteger(t)) throw new Error('กม. ต้องเป็นจำนวนเต็ม (×10)'); const s = t < 0 ? '-' : ''; const a = Math.abs(t); return s + Math.floor(a / 10) + '.' + (a % 10); }
// ช่องที่ไม่มี (null/undefined) = 0 · มีแต่ไม่ใช่จำนวนเต็ม = error (ไม่กลบค่าผิดรูป)
function z(v) { if (v === null || v === undefined) return 0; if (!Number.isSafeInteger(v)) throw new Error('ช่องเงิน/ระยะต้องเป็นจำนวนเต็ม'); return v; }
function add(a, b) { if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) throw new Error('บวกได้เฉพาะจำนวนเต็ม'); const s = a + b; if (!Number.isSafeInteger(s)) throw new Error('ผลรวมใหญ่เกิน'); return s; }
export function totalU(j) { return jobTotalU(moneyView(j)); }

// ระบบคิดราคาใบนี้ได้ไหม: แหล่งราคาเจ้าของ "มาก่อน" สถานะ priced เสมอ
//   เจ้าของ/สมุด/v2 = ไม่แตะ (ถ้า priced ไม่ใช่ true = ข้อมูลขัดกัน → error ไม่แก้เอง)
//   ทั่วไป/เหมา50/รถบริษัท หรือยังไม่มีแหล่ง+ยังไม่มีราคา = ระบบคุม
export function isAuto(j) {
  const src = (j.rate_snap && j.rate_snap.source) || null;
  if (src && OWNER_SOURCES.indexOf(src) >= 0) { if (j.priced !== true) throw new Error('ข้อมูลขัดกัน: ราคาเจ้าของแต่ priced ไม่ใช่ true (' + j.id + ')'); return false; }
  if (src && AUTO_SOURCES.indexOf(src) >= 0) return true;
  if (src) throw new Error('แหล่งราคาไม่รู้จัก: ' + src);
  if (j.priced === true) throw new Error('ข้อมูลขัดกัน: มีราคาแต่ไม่มีแหล่งราคา (' + j.id + ')');
  return true;
}
function ts(v, what, j) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)) throw new Error('เวลา ' + what + ' ผิดรูป (' + j.id + ')');
  const ms = Date.parse(v); if (!Number.isFinite(ms) || new Date(ms).toISOString() !== v) throw new Error('เวลา ' + what + ' ไม่มีจริง (' + j.id + ')');
  return v;
}
function validDate(d) { if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false; const ms = Date.parse(d + 'T00:00:00.000Z'); return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === d; }
function byCreated(a, b) { return ts(a.created_at, 'created_at', a).localeCompare(ts(b.created_at, 'created_at', b)) || String(a.id).localeCompare(String(b.id)); }
// ลำดับสิทธิ์เหมา "คงที่" (ไม่ขึ้นกับผลการคิดรอบก่อน): ใบที่ระบบคุม = เวลาปิดงาน (closed_at) · ใบราคาเจ้าของ = เวลาที่เจ้าของใส่ราคา (rate_snap.at)
//   reprice ไม่เคยแก้ closed_at และ rate_snap.at ของใบเจ้าของ → เรียกซ้ำได้ผลเดิมเสมอ
function payKey(j) { return isAuto(j) ? ts(j.closed_at, 'closed_at', j) : ts(j.rate_snap.at, 'rate_snap.at', j); }
function byPay(a, b) { return payKey(a).localeCompare(payKey(b)) || byCreated(a, b); }

// เพดานระยะเหมา (กม. จำนวนเต็ม) ของวัน · ไม่มี/0 = กติกาเดิม (เหมาทุกระยะ) · ค่าผิดรูป = error
export function flatKmOf(settings) {
  const v = settings ? settings.flat_km : undefined;
  if (v === undefined || v === null || v === 0) return 0;
  if (!Number.isSafeInteger(v) || v < 0 || v > 1000) throw new Error('ค่าตั้ง flat_km ผิดรูป');
  return v;
}
// ราคาเจ้าของก่อนถูกติดป้ายเหมา (เก็บไว้คืนเมื่อไม่เข้าเหมาแล้ว)
function ownerPrev(j) {
  return { snap: j.rate_snap, price_st: z(j.price_st), pay_mode: j.pay_mode, days: j.days, qty_milli: j.qty_milli ?? null, priced_at: j.priced_at ?? null, priced_by: j.priced_by ?? null };
}
function sj(v) { if (v === null || typeof v !== 'object') return JSON.stringify(v); if (Array.isArray(v)) return '[' + v.map(sj).join(',') + ']'; return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + sj(v[k]); }).join(',') + '}'; }

// คิดราคาอัตโนมัติทั้งวัน · jobs = งานทุกใบของคนนั้นวันนั้น (รวม void) · คืน { id: {ช่องที่ต้องเปลี่ยน} } เฉพาะใบที่ค่าเปลี่ยน
//   nowIso = เวลาเซิร์ฟเวอร์ (ใส่ priced_at ให้ใบที่เพิ่งได้ราคา)
export function repriceDay(jobs, trucks, settings, nowIso) {
  const live = jobs.filter(function (j) { return !isVoid(j); });
  const want = {};   // id → { price_st, priced, flat_trip, source, pay_mode?, days? }
  const genRate = settingSt(settings, 'general_day_rate'), flatRate = settingSt(settings, 'general_trip_rate');
  // 1) งานทั่วไป: ใบแรกตามเวลาสร้างที่ยังไม่มีใบที่ "ได้เงิน" ก่อนหน้า = ค่าแรงวัน · ใบถัดไป = 0
  let usedGen = false;
  live.filter(function (j) { return j.job_type === 'ทั่วไป'; }).sort(byCreated).forEach(function (j) {
    if (isAuto(j)) { const p = usedGen ? 0 : genRate; want[j.id] = { price_st: p, priced: true, flat_trip: false, source: 'ทั่วไป', pay_mode: 'วัน', days: 1 }; usedGen = usedGen || p > 0; }
    else usedGen = usedGen || z(j.price_st) > 0;
  });
  const hasGen = live.some(function (j) { return j.job_type === 'ทั่วไป'; });
  // 2) งานส่ง/รับ ที่ปิดแล้ว ในวันที่มีงานทั่วไป = เหมา (มาก่อนรถบริษัท) · ใบแรกตามลำดับได้ราคา = เหมา · ถัดไป 0
  let usedFlat = false;
  const done = live.filter(function (j) { return j.status === 'done' && j.job_type !== 'ทั่วไป'; });
  const flatKm = flatKmOf(settings);
  if (flatKm) {   // กติกาเหมาตามระยะ (เจ้าของเคาะ 4 ธ.ค. 69) — วันที่ค่าตั้งตรึง flat_km > 0 เท่านั้น
    done.forEach(function (j) { ts(j.closed_at, 'closed_at', j); byCreated(j, j); });
    done.sort(function (a, b) { return a.closed_at.localeCompare(b.closed_at) || byCreated(a, b); });   // ลำดับตามเวลาปิดงานทุกใบ (ไม่ขึ้นกับว่าใครตั้งราคา → เรียกซ้ำได้ผลเดิม)
    done.forEach(function (j) { flatKmStep(j); });
  } else {
  done.forEach(function (j) { payKey(j); byCreated(j, j); });   // ตรวจเวลาทุกใบ แม้มีใบเดียว (ไม่พึ่งการเรียงที่อาจไม่เรียกตัวเทียบ)
  done.sort(byPay);
  }
  // กติกาเหมาตามระยะ: งานทั่วไปลงก่อนหรือหลังก็ได้ · ระยะถนน (road_km_t) ≤ flat_km = เหมา แม้เจ้าของใส่ราคาไว้แล้ว (เก็บราคาเดิมไว้ใน rate_snap.prev คืนให้ถ้าไม่เข้าเหมาแล้ว)
  //   ระยะเกิน = ไม่เหมา (ราคาเจ้าของ / รอเจ้าของใส่ราคาตามตารางระยะ) · ยังไม่มีระยะถนน = ใบที่ระบบคุมรอราคา (ระยะมาถึงแล้ว cron คิดวันใหม่)
  function flatKmStep(j) {
    const trip = TRIP.indexOf(j.job_type) >= 0, auto = isAuto(j);
    const near = trip && hasGen && Number.isSafeInteger(j.road_km_t) && j.road_km_t >= 0 && j.road_km_t <= flatKm * 10;
    const prev = auto ? ((j.rate_snap && j.rate_snap.prev) || null) : ownerPrev(j);
    if (near) {
      const p = usedFlat ? 0 : flatRate; usedFlat = usedFlat || p > 0;
      want[j.id] = { price_st: p, priced: true, flat_trip: true, source: 'เหมา50', pay_mode: 'เที่ยว', days: 1, qty_milli: null, prev: prev };
      return;
    }
    if (!auto) return;   // ราคาเจ้าของ (ไกลเกิน/ไม่มีระยะ/ไม่มีงานทั่วไป) = ไม่แตะ · ไม่นับเป็นสิทธิ์เหมา
    // Codex C3 r4 ข้อ A2: ใบที่ติดป้ายเหมาแล้ว (มีราคาเจ้าของเก็บไว้) แต่ระยะถนนถูกล้างรอคิดใหม่ (แก้พิกัด) = คงป้ายเหมาไว้ก่อน
    //   ไม่คืนราคาเจ้าของ (สูงกว่า) ระหว่างรอ · ไม่แจ้ง Telegram ไป-กลับ · ระยะมาแล้วค่อยตัดสินตามกติกา (ใกล้ = คงเหมา · ไกล = คืนราคาเจ้าของ)
    //   r5 (Codex C3 r5 ข้อ 2): ใบที่รอระยะเข้าคิวจัดสิทธิ์ 50 ตามลำดับเวลาปิดเหมือนใบใกล้ (ใบก่อนหน้าได้ 50 แล้ว = ใบนี้ 0 · ใบก่อนหน้าหลุดเหมา = ใบนี้ได้ 50) ไม่นับซ้ำ
    if (prev && j.flat_trip && trip && hasGen && !(Number.isSafeInteger(j.road_km_t) && j.road_km_t >= 0)) {
      const p = usedFlat ? 0 : flatRate; usedFlat = usedFlat || p > 0;
      want[j.id] = { price_st: p, priced: true, flat_trip: true, source: 'เหมา50', pay_mode: 'เที่ยว', days: 1, qty_milli: null, prev: prev };
      return;
    }
    if (prev) { want[j.id] = { restore: prev }; return; }   // เคยเป็นราคาเจ้าของก่อนถูกติดป้ายเหมา → คืนราคาเดิม
    // วันงานทั่วไป + ยังไม่มีระยะถนน = รอ (แม้รถบริษัท) — ยังไม่รู้ว่าเหมา 50 หรือไม่ (Codex flat45 r1 ข้อร้ายแรง 2)
    if (trip && hasGen && !(Number.isSafeInteger(j.road_km_t) && j.road_km_t >= 0)) { want[j.id] = { price_st: 0, priced: false, flat_trip: false, source: null }; return; }
    if (isCompanyTruck(trucks, j.truck_id)) { want[j.id] = { price_st: 0, priced: true, flat_trip: false, source: 'รถบริษัท' }; return; }
    want[j.id] = { price_st: 0, priced: false, flat_trip: false, source: null };
  }
  if (!flatKm) done.forEach(function (j) {
    const trip = TRIP.indexOf(j.job_type) >= 0;
    if (!isAuto(j)) { if (trip) usedFlat = usedFlat || z(j.price_st) > 0; return; }
    if (trip && hasGen) { const p = usedFlat ? 0 : flatRate; want[j.id] = { price_st: p, priced: true, flat_trip: true, source: 'เหมา50' }; usedFlat = usedFlat || p > 0; return; }
    if (isCompanyTruck(trucks, j.truck_id)) { want[j.id] = { price_st: 0, priced: true, flat_trip: false, source: 'รถบริษัท' }; return; }
    want[j.id] = { price_st: 0, priced: false, flat_trip: false, source: null };   // รอเจ้าของใส่ราคา
  });
  // 3) งานยังไม่ปิด (ไม่ใช่ทั่วไป) ที่ระบบคุม = ยังไม่มีราคา
  live.filter(function (j) { return j.status !== 'done' && j.job_type !== 'ทั่วไป' && isAuto(j); }).forEach(function (j) {
    want[j.id] = { price_st: 0, priced: false, flat_trip: false, source: null };
  });
  // 4) เทียบกับค่าปัจจุบัน → ช่องที่ต้องเขียน
  const out = {};
  live.forEach(function (j) {
    const w = want[j.id]; if (!w) return;
    const ch = {};
    if (w.restore) {   // คืนราคาเจ้าของเดิมทุกช่อง (ค่าที่เก็บไว้ตอนติดป้ายเหมา)
      const r = w.restore;
      ['price_st', 'pay_mode', 'days', 'qty_milli', 'priced_at', 'priced_by'].forEach(function (k) { if (j[k] !== r[k]) ch[k] = r[k]; });
      if (j.priced !== true) ch.priced = true;
      if (j.flat_trip === true) ch.flat_trip = false;
      ch.rate_snap = r.snap;
      out[j.id] = ch; return;
    }
    if (z(j.price_st) !== w.price_st) ch.price_st = w.price_st;
    if ((j.priced === true) !== w.priced) ch.priced = w.priced;
    if ((j.flat_trip === true) !== w.flat_trip) ch.flat_trip = w.flat_trip;
    const curSrc = (j.rate_snap && j.rate_snap.source) || null;
    const curPrev = (j.rate_snap && j.rate_snap.prev) || null;
    const snapOf = function () { const s = { source: w.source, price_st: w.price_st, by: 'ระบบ', at: nowIso }; if (w.prev) s.prev = w.prev; return s; };
    if (curSrc !== w.source) ch.rate_snap = w.source ? snapOf() : null;
    else if (w.source && (j.rate_snap.price_st !== w.price_st || sj(curPrev) !== sj(w.prev || null))) ch.rate_snap = snapOf();
    if (w.pay_mode && j.pay_mode !== w.pay_mode) ch.pay_mode = w.pay_mode;
    if (w.days && j.days !== w.days) ch.days = w.days;
    if ('qty_milli' in w && (j.qty_milli ?? null) !== w.qty_milli) ch.qty_milli = w.qty_milli;
    if (ch.priced === true || (w.priced && ch.price_st !== undefined)) { ch.priced_at = nowIso; ch.priced_by = null; }
    if (ch.priced === false) { ch.priced_at = null; ch.priced_by = null; }
    if (Object.keys(ch).length) out[j.id] = ch;
  });
  return out;
}

// สรุปวัน (เอกสาร rc_days/{emp}_{date}) จากงานทุกใบของวันนั้นหลังแก้
export function daySummary(emp, date, jobs, trucks) {
  const live = jobs.filter(function (j) { return !isVoid(j); });
  const paid = live.filter(function (j) { return j.status === 'done' && j.priced === true; });
  return {
    emp_id: emp, job_date: date, ym: date.slice(0, 7),
    jobs: live.slice().sort(byCreated).map(function (j) { return j.id; }),
    has_general: live.some(function (j) { return j.job_type === 'ทั่วไป'; }),
    active_job: (live.find(function (j) { return j.status !== 'done'; }) || {}).id || null,
    any_job: live.length > 0,                                                     // ใช้นับวันลา (ของเดิม: มีงานใด ๆ ในวันนั้น)
    worked: live.some(function (j) { return j.job_type === 'ทั่วไป' || !isCompanyTruck(trucks, j.truck_id); }),
    paid_n: paid.length,
    paid_u: paid.reduce(function (a, j) { return add(a, totalU(j)); }, 0),
    km_t: paid.reduce(function (a, j) { return add(a, z(j.km_t)); }, 0),
    nights: paid.reduce(function (a, j) { return add(a, z(j.nights)); }, 0)
  };
}
// สรุปเดือน (เอกสาร rc_month/{emp}_{ym}): เอาค่าเดิม แทนที่วันที่เปลี่ยน แล้วรวมใหม่ (ไม่ต้องอ่านงานทั้งเดือน)
//   ผู้เรียกต้องส่งสรุปวัน "ทุกวันที่แตะ" ของคนนี้ในเดือนนี้ (วันเดิมที่ย้ายออกจะมี any_job=false → ลบออก)
//   ย้ายงานข้ามคน/ข้ามเดือน = เรียก monthMerge แยกทีละ (คน, เดือน) ทั้งต้นทางและปลายทาง
export function monthMerge(emp, ym, prev, dayDocs) {
  if (prev && (prev.emp_id !== emp || prev.ym !== ym)) throw new Error('สรุปเดือนเดิมไม่ใช่ของคน/เดือนนี้');
  const days = Object.assign({}, (prev && prev.days) || {});
  const okDay = function (x) { return !!x && typeof x.any_job === 'boolean' && typeof x.worked === 'boolean' && [x.paid_n, x.paid_u, x.km_t, x.nights].every(function (n) { return Number.isSafeInteger(n) && n >= 0; }) && (x.any_job || (x.paid_n === 0 && !x.worked)) && (x.paid_n > 0 || (x.paid_u === 0 && x.km_t === 0 && x.nights === 0)); };   // ไม่มีงานที่จ่าย = ต้องไม่มียอด/กม./คืน
  Object.keys(days).forEach(function (k) {   // ข้อมูลเดิมต้องถูกรูปทุกวัน (กันยอดเพี้ยนสะสม)
    if (!validDate(k) || k.slice(0, 7) !== ym || !okDay(days[k])) throw new Error('สรุปเดือนเดิมผิดรูปที่วัน ' + k);
  });
  dayDocs.forEach(function (d) {
    if (d.emp_id !== emp || d.ym !== ym || !validDate(d.job_date) || d.job_date.slice(0, 7) !== ym) throw new Error('สรุปวันไม่ใช่ของคน/เดือนนี้');
    if (!okDay(d)) throw new Error('สรุปวันผิดรูป ' + d.job_date);
    if (!d.any_job) delete days[d.job_date];
    else days[d.job_date] = { any_job: d.any_job, worked: d.worked, paid_n: d.paid_n, paid_u: d.paid_u, km_t: d.km_t, nights: d.nights };
  });
  const t = { jobs: 0, work_days: 0, trip_u: 0, km_t: 0, nights: 0 };
  Object.keys(days).forEach(function (k) { const x = days[k]; t.jobs = add(t.jobs, x.paid_n); if (x.paid_n > 0) t.work_days++; t.trip_u = add(t.trip_u, x.paid_u); t.km_t = add(t.km_t, x.km_t); t.nights = add(t.nights, x.nights); });
  return { emp_id: emp, ym: ym, days: days, totals: t };
}
