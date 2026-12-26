// rc-money.js — กติกาเงินค่าเที่ยวรุ่งชัย "ที่เดียว" (ขั้น B1 · 26 พ.ย. 69)
// ยกจาก Postgres RUNGCHAI_TRIP (backup-2026-11-23\schema.sql) ให้ผลตรงของเดิมทุกตัว:
//   jobs.total_pay (generated) · stops_recalc · jobs_guard_money · has_general_day · flat_trip_used
//   is_company_truck · job_cost_owner · v_month_pay · tha_driver_earnings · fuel.liters/dist · fuel_check_odo · fuel_source_guess
// ใช้ได้ทั้งตัวกลาง (Cloudflare /api/rc/*) และหน้าเว็บ (แสดงผล/เสนอราคา) — ไม่มี dependency · ไม่อ่าน/เขียนฐานเอง (ส่งข้อมูลเข้ามา)
//
// หน่วยเงิน: จำนวนเต็มเสมอ (กันทศนิยมลอยของ JS) — 2 ระดับ
//   "สตางค์" (*_st) = 1/100 บาท · ใช้กับช่องเงินที่ของเดิมเป็น numeric(10,2) (price, night_rate, amount ฯลฯ)
//   "หน่วยละเอียด" (*_u) = 1/100,000 บาท · ใช้กับยอดงาน/ยอดรวม เพราะของเดิม total_pay = price × qty (qty 3 ตำแหน่ง) ไม่ปัด
//   → รวมยอดด้วยหน่วยละเอียดแล้วค่อยปัด "เฉพาะจุดที่ SQL เดิมปัด" (tha_driver_earnings: job_pay ปัด 2 ตำแหน่ง · total ปัดเป็นบาท)
//   ทุกตัวเลขตรวจ Number.isSafeInteger · เกิน = โยน error (ไม่คิดเงินผิดเงียบ ๆ)
// การปัด: แบบ Postgres numeric round() = ปัดครึ่งออกจากศูนย์ (half away from zero) · ปัดครั้งเดียวจากค่าทศนิยมต้นทาง
// ค่า null: ใช้ 0 เฉพาะช่องที่ของเดิม COALESCE หรือมี default not null (price/days/nights เป็น not null ในตาราง jobs)
// วันที่: สตริง 'YYYY-MM-DD' (วันที่ไทย) · ห้ามคำนวณวันที่ของงานจาก start_at ใหม่
// งานที่ถูก void (ระบบใหม่ใช้แทนการลบจริง) ไม่นับเงินทุกจุด — ผ่าน isVoid()/payable() ตัวเดียว
//
// สัญญากับตัวกลาง (B2 · ต้องทำ ไม่งั้นยอดผิด):
//   1. jobTotalU() อ่าน stops_pay ที่เก็บในงาน → ทุกครั้งที่จุดแวะของงานเปลี่ยน/void/unvoid ต้องเรียก stopsPaySt() แล้วเขียน stops_pay ใหม่ใน transaction เดียวกัน
//   2. fuelChain() คืนค่าเท่านั้น → void/แก้/ย้ายคันของใบน้ำมัน ต้องเขียน prev_odo/dist ของทุกใบในคันนั้นใหม่ใน transaction เดียวกัน
//   3. ทุกการเปลี่ยนงาน (รวม void/unvoid) ตัวกลางคิดราคาอัตโนมัติ "ทั้งวัน" ใหม่ (rc-day.js repriceDay · แบบข้อ 13.6–13.7): void งานทั่วไปที่ได้ 300 = สิทธิ์ย้ายไปใบถัดไป · ใบที่เจ้าของใส่ราคาเองไม่แตะ
//   4. fuelOdoError() ใช้ตอน "เพิ่มใบใหม่" เท่านั้น (ตรงกับ trigger เดิม) · แก้เลขไมล์/วันที่/ย้ายคัน = rechain ตามข้อ 2 ทั้งคันเดิมและคันใหม่
//   5. autoPrice: ตัวกลางห้ามเปลี่ยน emp_id / job_date ของงานที่มีอยู่ (ต่างจาก SQL ที่ยอมให้คนขับส่ง emp_id ใหม่มาแล้วค่อยบังคับคืน — ระบบใหม่ตีกลับ)
//      → dayJobs ใช้ emp_id/job_date ของงานในฐาน · pay_mode/days/qty/night_rate/wait_* ของงานเดิม = ค่าจากฐานเสมอ (คนขับส่งมา = ตีกลับ)
//      → ตั้งราคาอัตโนมัติแล้วเขียน priced_at = เวลาเซิร์ฟเวอร์ · priced_by = null (เหมือน trigger) · src/src_ref คงค่าเดิม
//   5ข. UPDATE โดยคนที่ไม่ใช่เจ้าของ: ช่องเงินทุกช่อง = ค่าจากฐานเสมอ — price, priced, priced_at, priced_by, flat_trip, pay_mode, days, qty,
//      night_rate, stops_pay, wait_pay, wait_*, src, src_ref, emp_id, cost_owner (job_cost_owner: แก้ได้เฉพาะเจ้าของ)
//      เปลี่ยนได้ 2 ทางเท่านั้น: (ก) autoPrice('close') คืนค่า → เขียน price/priced/flat_trip + priced_at=เวลาเซิร์ฟเวอร์ + priced_by=null
//      (ข) จุดแวะเปลี่ยน → stops_pay = stopsPaySt() ตามข้อ 1 · autoPrice คืน null = คงทุกช่องเดิม · คนขับส่งช่องเหล่านี้มา = ตีกลับพร้อมเหตุผล
//   6. เขียนพร้อมกัน: งานของคนเดียวกันวันเดียวกัน (ราคาทั่วไป/เหมา50) ต้องอ่าน-เขียนเอกสาร rc_days/{emp}_{date} ใน transaction เดียวกับงาน
//      (Firestore transaction ตรวจชนที่เอกสารนี้แล้ว retry = สองคำขอพร้อมกันได้ราคาแรกแค่ใบเดียว) · จุดแวะ = transaction บนเอกสารงาน · น้ำมัน = เอกสารต่อคัน rc_fuel_chain/{truck}
//   7. ค่า settings เงิน (general_day_rate, general_trip_rate, stop_rate, allowance_per_month, deduct_per_absent_day, tank_price)
//      ระบบใหม่บังคับตอนบันทึก (/api/rc/settings) ให้เป็นตัวเลข ≥ 0 ทศนิยมไม่เกิน 2 ตำแหน่ง — ข้อจำกัดใหม่โดยตั้งใจ (ค่าจริงทุกตัวเป็นจำนวนเต็มหรือ 2 ตำแหน่ง)
//      rc-money จึงโยน error ถ้าเจอเกิน 2 ตำแหน่ง (ไม่ปัดเงียบ) · ค่าไม่มี = ค่าเริ่มต้นแบบ coalesce เดิม

export const STOPS_MAX_FROM = '2026-09-01';   // stops_recalc: ตั้งแต่ 1 ก.ย. 69 = จุดแวะจ่าย max · ก่อนนั้น = sum
export const ALLOW_NEW_FROM = '2026-10';      // tha_driver_earnings: สูตรเบี้ยเลี้ยงแบบใหม่ (หารตามจำนวนวันจริงของเดือน + นับวันลาจากงาน)
export const DEFAULTS = Object.freeze({
  general_day_rate: 300, general_trip_rate: 50, stop_rate: 100, night_rate_default: 200,
  allowance_per_month: 0, deduct_per_absent_day: 0, tank_price: 36.30
});

// ---------- ตัวเลข ----------
function safe(n, what) { if (!Number.isSafeInteger(n)) throw new Error('ตัวเลขใหญ่เกินคิดได้แม่นยำ: ' + (what || n)); return n; }
// ทศนิยมต้นทาง → จำนวนเต็ม × 10^scale ปัดครั้งเดียวแบบครึ่งออกจากศูนย์
//   number: ใช้รูปข้อความสั้นสุดที่ JS แทนค่านั้น (= ข้อความใน JSON เดิม เช่น 43.29 → "43.29") ไม่ toFixed ก่อน (กันปัดสองรอบ)
//   string: รับ [-]ตัวเลข[.ตัวเลข] หรือ [-].ตัวเลข · รูปอื่น ("." "-" "1e2" "+1" "") = error (เข้มกว่า Postgres โดยตั้งใจ: ข้อมูลเงินมาจากตัวกลางเท่านั้น)
export function parseDec(v, scale) {
  let s;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error('ไม่ใช่ตัวเลข: ' + v);
    s = String(v);
    if (/e/i.test(s)) s = expandExp(s);
  } else s = String(v).trim();
  const m = /^(-?)(\d+)(?:\.(\d+))?$|^(-?)\.(\d+)$/.exec(s);
  if (!m) throw new Error('ตัวเลขผิดรูป: ' + s);
  const neg = (m[1] || m[4]) === '-', ip = m[2] || '0', fp = m[3] || m[5] || '';
  const head = (fp + '0'.repeat(scale)).slice(0, scale), rest = fp.slice(scale);
  let n = safe(Number(ip) * 10 ** scale + Number(head || '0'), s);
  if (rest && rest[0] >= '5') n = safe(n + 1, s);
  return neg ? -n : n;
}
// จำนวนตำแหน่งทศนิยมที่มีความหมาย (ไม่นับศูนย์ท้าย)
function decPlaces(v) {
  let s = typeof v === 'number' ? String(v) : String(v).trim();
  if (/e/i.test(s)) s = expandExp(s);
  return (s.split('.')[1] || '').replace(/0+$/, '').length;
}
function expandExp(s) {   // "1.5e-7" → "0.00000015" · "1e21" → "1000000000000000000000" (แบบข้อความ ไม่ผ่าน float)
  const [mant, ex] = s.toLowerCase().split('e'); const e = Number(ex);
  const neg = mant[0] === '-'; const [a, b = ''] = mant.replace('-', '').split('.');
  let digits = a + b, point = a.length + e;
  if (point <= 0) { digits = '0'.repeat(1 - point) + digits; point = 1; }
  if (point >= digits.length) return (neg ? '-' : '') + digits + '0'.repeat(point - digits.length);
  return (neg ? '-' : '') + digits.slice(0, point) + '.' + digits.slice(point);
}
// เงิน → สตางค์ · null/undefined = 0 (ใช้กับช่องที่ของเดิม COALESCE เท่านั้น) · สตริงว่าง = error (Postgres cast '' เป็น numeric ไม่ได้)
export function toSt(v) { return (v === null || v === undefined) ? 0 : parseDec(v, 2); }
export function fromSt(st) { return st / 100; }
export const U_PER_ST = 1000, U_PER_BAHT = 100000;
// ปัดเศษส่วน a/b (จำนวนเต็ม, b>0) แบบครึ่งออกจากศูนย์
export function roundDiv(a, b) {
  if (!(b > 0)) throw new Error('ตัวหารต้องเป็นบวก');
  safe(a, 'ตัวตั้ง'); safe(2 * Math.abs(a) + b, 'ตัวตั้ง×2');
  const s = a < 0 ? -1 : 1, x = Math.abs(a);
  return s * Math.floor((2 * x + b) / (2 * b));
}

// ค่า settings เงิน → สตางค์ · ไม่มีค่า = ค่าเริ่มต้น (coalesce เดิม) · ผิดรูป/เกิน 2 ตำแหน่ง/ติดลบ = error (สัญญาข้อ 7)
//   หมายเหตุ: ของเดิม private.setting_num (allowance, deduct, tank_price) คืนค่าเริ่มต้นเมื่อแปลงไม่ได้ แต่ trigger (general_*, stop_rate) error
//   ระบบใหม่ตรวจที่ตอนบันทึก จึงไม่มีค่าผิดรูปในฐาน — เจอ = ข้อมูลเสีย หยุดคิดเงิน ดีกว่าเดา
export function settingSt(settings, key) {
  const v = settings ? settings[key] : undefined;
  if (v === undefined || v === null) return parseDec(DEFAULTS[key], 2);
  const s2 = parseDec(v, 2);
  if (decPlaces(v) > 2) throw new Error('ค่าตั้ง ' + key + ' ทศนิยมเกิน 2 ตำแหน่ง: ' + v);
  if (s2 < 0) throw new Error('ค่าตั้ง ' + key + ' ติดลบ: ' + v);
  return s2;
}

// ---------- วันที่ ----------
export function ymOf(dateStr) { return String(dateStr).slice(0, 7); }
export function daysInMonth(ym) { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
function dayOf(dateStr) { return Number(String(dateStr).slice(8, 10)); }
function ymd(ym, d) { return ym + '-' + String(d).padStart(2, '0'); }

// ---------- งาน ----------
export function isVoid(job) { return !!(job && job.void); }
// นับเป็นเงินได้ = ปิดแล้ว + มีราคาแล้ว + ไม่ถูก void (ตรงกับ v_month_pay / tha_driver_earnings: status='done' and priced)
export function payable(job) { return !!job && !isVoid(job) && job.status === 'done' && job.priced === true; }

// jobs.total_pay (generated column) แบบไม่ปัด — หน่วยละเอียด (1/100,000 บาท)
//   วัน = price × days · คิว = price × COALESCE(qty,0) · อื่น = price   + nights × COALESCE(night_rate,0) + COALESCE(stops_pay,0) + COALESCE(wait_pay,0)
//   price/days/nights เป็น not null ในตารางเดิม → ค่าว่าง = ข้อมูลผิด โยน error
export function jobTotalU(job) {
  const price = parseDec(req(job.price, 'price'), 2);                       // สตางค์
  let baseU;
  const days = intOf(req(job.days, 'days'));                                 // not null ทุกงาน
  if (job.pay_mode === 'วัน') baseU = safe(price * days * U_PER_ST, 'price×days');
  else if (job.pay_mode === 'คิว') baseU = (job.qty === null || job.qty === undefined) ? 0 : safe(price * parseDec(job.qty, 3), 'price×qty');   // สตางค์ × qty×1000 = หน่วยละเอียด
  else baseU = safe(price * U_PER_ST, 'price');
  const nightsU = safe(intOf(req(job.nights, 'nights')) * toSt(job.night_rate) * U_PER_ST, 'nights');
  return safe(baseU + nightsU + toSt(job.stops_pay) * U_PER_ST + toSt(job.wait_pay) * U_PER_ST, 'total_pay');
}
// ยอดงานปัดเป็นสตางค์ (ไว้แสดงผล/เทียบกับ total_pay ที่เป็น 2 ตำแหน่ง) — การรวมยอดให้ใช้ jobTotalU
export function jobTotalSt(job) { return roundDiv(jobTotalU(job), U_PER_ST); }
function req(v, name) { if (v === null || v === undefined || v === '') throw new Error('ช่อง ' + name + ' ว่าง (ตารางเดิมเป็น not null)'); return v; }
function intOf(v) {
  if (typeof v === 'string' && !/^-?\d+$/.test(v.trim())) throw new Error('ต้องเป็นจำนวนเต็ม: ' + v);
  const n = Number(v); if (!Number.isInteger(n)) throw new Error('ต้องเป็นจำนวนเต็ม: ' + v); return safe(n);
}

// stops_recalc: ค่าจุดแวะของงาน (สตางค์) จากรายการจุดแวะของงานนั้น
export function stopsPaySt(jobDate, stops) {
  const pays = (stops || []).filter(s => !isVoid(s)).map(s => toSt(s.pay));
  if (!pays.length) return 0;
  return String(jobDate) >= STOPS_MAX_FROM ? Math.max(...pays) : pays.reduce((a, b) => a + b, 0);
}
// stops_guard: จุดแวะที่คนไม่ใช่เจ้าของเพิ่ม ได้เรตจากตั้งค่าเสมอ
export function stopRateSt(settings) { return settingSt(settings, 'stop_rate'); }

// has_general_day / flat_trip_used — ส่งงานของคนนั้นในวันนั้นเข้ามา (ไม่รวม void)
export function hasGeneralDay(dayJobs) { return (dayJobs || []).some(j => !isVoid(j) && j.job_type === 'ทั่วไป'); }
export function flatTripUsed(dayJobs, exceptId) {
  return (dayJobs || []).some(j => !isVoid(j) && (j.job_type === 'ส่งสินค้า' || j.job_type === 'รับสินค้า') && j.id !== exceptId && toSt(j.price) > 0);
}
function generalPaidToday(dayJobs, exceptId) {
  return (dayJobs || []).some(j => !isVoid(j) && j.job_type === 'ทั่วไป' && j.id !== exceptId && toSt(j.price) > 0);
}
export function isCompanyTruck(trucks, truckId) {
  const t = (trucks || []).find(x => x.id === truckId);
  return !!(t && t.company === true);
}

// jobs_guard_money สำหรับคนที่ "ไม่ใช่เจ้าของ" — คืนค่าช่องเงินที่ระบบกำหนด (ตัวกลางใช้ค่านี้เท่านั้น)
//   op = 'open'  (INSERT): คืนเสมอ — งานทั่วไป → ราคาวัน · งานอื่น → { price_st:0, pay_mode:'เที่ยว', days:1, priced:false }
//        แล้วถ้า status='done' ตอนสร้าง ค่อยเช็กเหมา50/รถบริษัท (ตาม SQL INSERT)
//   op = 'close' (UPDATE): oldJob = ค่าเดิมในฐาน · job = ค่าใหม่ · ตั้งราคาเฉพาะ new.status='done' และ old.priced=false
//        คืนเฉพาะ { price_st, priced, flat_trip, source } (pay_mode/days/qty คงค่าเดิมตาม SQL) · ไม่เข้าเงื่อนไข = null (ตัวกลางคงช่องเงินเดิม)
//   dayJobs = งานอื่นของคนเดียวกันวันเดียวกัน (ไม่รวมใบนี้ · ตัวกลางอ่านใน transaction)
//   ระบบใหม่: ช่องเงินที่คนขับส่งมาเอง = ตีกลับพร้อมเหตุผล ไม่คงค่าเงียบ ๆ (ทำที่ตัวกลาง)
export function autoPrice({ op, job, oldJob, dayJobs, trucks, settings }) {
  const others = (dayJobs || []).filter(j => j.id !== job.id);
  const flat = () => ({ price_st: flatTripUsed(others, job.id) ? 0 : settingSt(settings, 'general_trip_rate'), priced: true, flat_trip: true, source: 'เหมา50' });
  const isTrip = job.job_type === 'ส่งสินค้า' || job.job_type === 'รับสินค้า';
  if (op === 'open') {
    // SQL INSERT ล้างช่องเงินเสริมทุกช่องก่อนเสมอ: night_rate/qty/src/src_ref = null · stops_pay = 0 (มาจากจุดแวะเท่านั้น) · wait_pay = 0
    //   (ช่องเวลารอ wait_at/wait_from/wait_lat/wait_lng/wait_place/wait_flag ล้างถ้าไม่ใช่ 'รับสินค้า' — ไม่ใช่เงิน ตัวกลางทำตาม clearWait)
    // ตัวกลางต้องเขียนทุกช่องในผลนี้ทับค่าที่คนขับส่งมา (หรือตีกลับถ้าคนขับส่งช่องเหล่านี้มา)
    const reset = { night_rate_st: null, qty: null, src: null, src_ref: null, stops_pay_st: 0, wait_pay_st: 0, clearWait: job.job_type !== 'รับสินค้า', priced_by: null };
    if (job.job_type === 'ทั่วไป') {
      const used = generalPaidToday(others, job.id);
      return { ...reset, price_st: used ? 0 : settingSt(settings, 'general_day_rate'), pay_mode: 'วัน', days: 1, priced: true, flat_trip: false, source: 'ทั่วไป' };
    }
    const base = { ...reset, price_st: 0, pay_mode: 'เที่ยว', days: 1, priced: false, flat_trip: false, source: null };
    if (job.status !== 'done') return base;
    // ค่าเที่ยวเหมาวันงานทั่วไป มาก่อนกติการถบริษัท (50 = ค่าแรงคนกินรายวัน ไม่ใช่ค่าเช่ารถ)
    if (isTrip && hasGeneralDay(others)) return { ...base, ...flat() };
    if (isCompanyTruck(trucks, job.truck_id)) return { ...base, priced: true, source: 'รถบริษัท' };
    return base;
  }
  if (op === 'close') {
    if (!oldJob) throw new Error('close ต้องส่ง oldJob (ค่าเดิมในฐาน)');
    if (job.status !== 'done' || oldJob.priced !== false) return null;
    if (isTrip && hasGeneralDay(others)) return flat();
    if (isCompanyTruck(trucks, job.truck_id)) return { price_st: 0, priced: true, flat_trip: false, source: 'รถบริษัท' };
    return null;
  }
  throw new Error('op ต้องเป็น open หรือ close');
}

// job_cost_owner: งานนี้ใครออกค่าแรง ('rc' = รุ่งชัย · 'ts' = ท่าทราย)
export function costOwner(job, places, employees) {
  if (job.cost_owner !== null && job.cost_owner !== undefined) return job.cost_owner;
  // SQL: ค่า null ในการลบ = null → เงื่อนไขไม่จริง · JS ต้องเช็กเองทั้ง 4 ค่า (ไม่งั้น null ถูกนับเป็น 0 แล้ว "ตรงโรงงาน" ได้)
  const has = v => v !== null && v !== undefined;
  const atFactory = has(job.end_lat) && (places || []).some(p =>
    String(p.name || '').startsWith('โรงงานรุ่งชัย') && has(p.lat) && has(p.lng) && has(job.end_lng) &&
    Math.abs(p.lat - job.end_lat) < 0.005 && Math.abs(p.lng - job.end_lng) < 0.005);
  const noEndFactory = (job.end_lat === null || job.end_lat === undefined) && job.dest === 'โรงงาน';
  if (atFactory || noEndFactory) return 'rc';
  if (job.job_type === 'ทั่วไป') { const e = (employees || []).find(x => x.id === job.emp_id); return (e && e.pay_via != null) ? e.pay_via : 'rc'; }   // coalesce = แทนเฉพาะ null
  if (String(job.material || '').startsWith('ทราย')) return 'ts';
  return 'rc';
}

// ---------- สรุปเดือน ----------
// v_month_pay: ต่อคนต่อเดือน (เฉพาะงาน payable) → { jobs, work_days, nights, km_tenths, trip_u (ไม่ปัด เหมือน sum(total_pay)) }
export function monthTrip(jobs, empId, ym) {
  const js = (jobs || []).filter(j => j.emp_id === empId && ymOf(j.job_date) === ym && payable(j));
  const days = new Set(js.map(j => j.job_date));
  return {
    jobs: js.length,
    work_days: days.size,
    nights: js.reduce((a, j) => a + intOf(req(j.nights, "nights")), 0),
    km_tenths: js.reduce((a, j) => a + parseDec(req(j.km, "km"), 1), 0),   // km numeric(8,1) not null → หน่วย 0.1 กม.
    trip_u: js.reduce((a, j) => safe(a + jobTotalU(j), 'trip_pay'), 0)
  };
}

// tha_driver_earnings(p_ym, p_upto): รายได้คนขับถึงวัน upTo + เบี้ยเลี้ยง/วันลา
//   data = { jobs, employees, trucks, dayMarks, absences, settings } · today = 'YYYY-MM-DD' วันที่ไทยปัจจุบัน
//   คืน [{ rc_emp_id, name, nickname, job_pay_st, job_count, allowance, leave_days, deduct, total }] เรียงชื่อ
//   ทุกช่องเงินเป็นสตางค์ (*_st): job_pay_st = round(sum(total_pay),2) · allowance/deduct ตามสูตรเดิม (สูตรใหม่ปัดเป็นบาท) · total_st = round(pay+net) เป็นบาทเต็ม
export const MISSED_SRC = 'ตกหล่น';
export function driverEarnings(ym, upTo, today, data) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(ym))) throw new Error('ym ต้องเป็นรูปแบบ YYYY-MM');
  const { jobs = [], employees = [], trucks = [], dayMarks = [], absences = [], settings = {}, adjusts = [] } = data || {};   // adjusts = รายการปรับยอดตอนจ่ายของรอบนี้ [{ emp_id, amount_st }] (ผู้เรียกกรองเดือนแล้ว) · นับครบทุกค่า upTo เพราะเป็นของทั้งรอบ
  const m0 = ymd(ym, 1), dim = daysInMonth(ym), m1 = ymd(ym, dim);
  const vNew = ym >= ALLOW_NEW_FROM;
  const den = vNew ? dim : 30;
  const vUpTo = upTo || (today < m1 ? today : m1);
  if (vUpTo < m0 || vUpTo > m1) throw new Error('upTo ต้องอยู่ในเดือน ' + ym);
  const d = dayOf(vUpTo);
  const vAbsLast = vUpTo < today ? d : d - 1;   // วันสุดท้ายที่นับลา: ขอถึงวันที่ผ่านไปแล้ว (รวมเดือนที่จบแล้ว) = ถึงวันนั้น · ขอถึงวันนี้ = ถึงเมื่อวาน (วันนี้ยังไม่จบ)
  const vFull = settingSt(settings, 'allowance_per_month');   // สตางค์
  const vDed = settingSt(settings, 'deduct_per_absent_day');
  const mj = jobs.filter(j => !isVoid(j) && j.job_date >= m0 && j.job_date <= vUpTo);
  const holidays = new Set(dayMarks.filter(k => k.kind === 'holiday').map(k => k.d));
  const out = [];
  for (const e of employees.filter(x => x.role === 'driver')) {
    const sd = (ym < ALLOW_NEW_FROM || !e.start_date || e.start_date <= m0) ? 1 : (e.start_date > m1 ? 99 : dayOf(e.start_date));
    const days = sd <= 1 ? ((d >= dim || d >= den) ? den : d) : Math.max(0, Math.min(den, d - sd + 1));
    const base = days >= den ? vFull : roundDiv(vFull * days, den * 100) * 100;   // round(v_full/den*days) → บาทเต็ม
    const ej = mj.filter(j => j.emp_id === e.id);
    const paid = ej.filter(payable);
    const payU = paid.reduce((a, j) => safe(a + jobTotalU(j), 'pay'), 0);
    // งานตกหล่น (src 'ตกหล่น' · เจ้าของเพิ่มหลังบ้านให้งานเดือนที่ปิดแล้ว) ไม่นับเป็นวันทำงาน — ตามของเดิม v46 (3 ธ.ค. 69): src is distinct from 'ตกหล่น'
    const worked = ej.some(j => j.src !== MISSED_SRC && (j.job_type === 'ทั่วไป' || !isCompanyTruck(trucks, j.truck_id)));
    let n;
    if (vNew) {
      n = 0;
      const allEmp = jobs.filter(j => !isVoid(j) && j.emp_id === e.id && j.src !== MISSED_SRC);   // ของเดิม: exists ในตาราง jobs ทั้งหมด (ไม่กรองสถานะ · ไม่นับงานตกหล่น)
      const jobDays = new Set(allEmp.map(j => j.job_date));
      const workMarks = new Set(dayMarks.filter(k => k.kind === 'work' && k.emp_id === e.id).map(k => k.d));
      for (let g = 1; g <= vAbsLast; g++) {
        if (g < sd) continue;
        const ds = ymd(ym, g);
        if (!jobDays.has(ds) && !holidays.has(ds) && !workMarks.has(ds)) n++;
      }
    } else {
      const a = absences.find(x => x.emp_id === e.id && x.ym === ym);
      n = a ? intOf(a.days) : 0;
    }
    const net = !vNew ? Math.max(0, base - Math.min(n * vDed, base))
      : (days >= den && n === 0) ? vFull
      : Math.max(0, roundDiv(vFull * Math.max(0, days - n), den * 100) * 100);
    const mine = adjusts.filter(a => a.emp_id === e.id), adj = mine.reduce((a, x) => safe(a + intOf(x.amount_st), 'adjust'), 0);
    if (!(worked || e.active || mine.length)) continue;
    out.push({
      rc_emp_id: e.id, name: e.name, nickname: e.nickname ?? null,
      job_pay_st: roundDiv(payU, U_PER_ST), job_count: paid.length,
      allowance_st: worked ? base : 0,
      leave_days: worked ? n : 0,
      deduct_st: worked ? base - net : 0,
      adjust_st: adj, adjusts: mine,
      total_st: roundDiv(safe(payU + (worked ? net : 0) * U_PER_ST, 'total'), U_PER_BAHT) * 100 + adj   // ยอดปรับเป็นบาทเต็ม บวกหลังปัดเศษ
    });
  }
  // ของเดิม order by e.name (collation ของฐาน) — เรียงแบบ localeCompare ภาษาไทย ไว้แสดงผล · การเทียบยอดใช้ rc_emp_id
  out.sort((a, b) => String(a.name).localeCompare(String(b.name), 'th'));
  return out;
}

// ---------- น้ำมัน ----------
// fuel.liters = round(amount / price_per_l, 2) → คืนเป็น "ร้อยของลิตร" (จำนวนเต็ม)
export function fuelLitersCenti(amount, pricePerL) {
  const a = toSt(amount), p = toSt(pricePerL);
  if (p <= 0) throw new Error('ราคาต่อลิตรต้องมากกว่า 0');
  return roundDiv(a * 100, p);
}
// fuel_check_odo + generated dist: prev_odo = เลขไมล์มากสุดของรถคันเดียวกันที่ "น้อยกว่า" ใบนี้ (ไม่รวมตัวเอง/ใบ void)
export function fuelPrevOdo(truckFuel, row) {
  let best = null;
  for (const f of truckFuel || []) {
    if (f.id === row.id || isVoid(f) || f.truck_id !== row.truck_id) continue;
    const o = intOf(req(f.odo, "odo"));
    if (o < intOf(req(row.odo, "odo")) && (best === null || o > best)) best = o;
  }
  return best;
}
export function fuelDist(odo, prevOdo) { return (prevOdo !== null && prevOdo !== undefined && odo > prevOdo) ? odo - prevOdo : null; }
// fuel_check_odo ตอนเพิ่มใบใหม่: เลขไมล์ต้องไม่น้อยกว่าครั้งก่อนของคันนี้ · คืนข้อความผิด หรือ null
export function fuelOdoError(truckFuel, row) {
  const odos = (truckFuel || []).filter(f => !isVoid(f) && f.truck_id === row.truck_id && f.id !== row.id).map(f => intOf(req(f.odo, "odo")));
  if (!odos.length) return null;
  const last = Math.max(...odos);
  return intOf(req(row.odo, "odo")) < last ? `เลขไมล์ ${row.odo} น้อยกว่าครั้งก่อนของรถคันนี้ (${last})` : null;
}
// ไล่คำนวณ prev_odo/dist ใหม่ทั้งคัน (fuel_rechain) — คืน map id → { prev_odo, dist }
export function fuelChain(truckFuel) {
  const out = {};
  for (const f of truckFuel || []) {
    if (isVoid(f)) continue;
    const prev = fuelPrevOdo(truckFuel, f);
    out[f.id] = { prev_odo: prev, dist: fuelDist(intOf(req(f.odo, "odo")), prev) };
  }
  return out;
}
// fuel_source_guess: ไม่ระบุแหล่ง → 'tank' ถ้าราคาเท่าราคาถังท่าทราย หรือหมายเหตุมีคำว่า "ท่าทราย" · อื่น ๆ 'pump'
export function fuelSourceGuess(row, settings) {
  if (row.source !== null && row.source !== undefined) return row.source;   // ของเดิม: เดาเฉพาะ source IS NULL
  const tankSt = settingSt(settings, 'tank_price');
  return (toSt(row.price_per_l) === tankSt || /ท่า\s*ทรา/.test(String(row.note || ''))) ? 'tank' : 'pump';
}
