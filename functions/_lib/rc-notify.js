// rc-notify.js — แจ้งเตือนตามเหตุการณ์ (ขั้น B5d · 27 พ.ย. 69) · แทน trigger เดิม tg_new_job · tg_new_stop · tg_del_job · tg_new_fuel · tg_fix_fuel
// เขียนลง rc_tg_outbox "ในธุรกรรมเดียวกับคำสั่ง" (แบบข้อ 13 ข้อ 5: ไม่ส่ง Telegram ในธุรกรรม) · id = ev_<opHash>_<ชนิด> → คำสั่งส่งซ้ำ (replay) ไม่แจ้งซ้ำ
// ข้อความธรรมดา (ไม่ใช้ HTML) · ข้อความจากผู้ใช้ผ่าน oneLine (ตัดอักขระควบคุม/ตัวแบ่งบรรทัด)
// ต่างจากเดิม: "ลบงาน" → ระบบใหม่ไม่ลบจริง = แจ้ง "ยกเลิกงาน" พร้อมเหตุผล · "พนักงานใหม่เข้ามาเอง" ไม่มีแล้ว (เจ้าของเพิ่มเอง · คำขอเครื่องแจ้งอยู่แล้ว)
import { wSet } from './rc-store.js';
import { oneLine } from './rc-text.js';   // C2 r3: เดิม rc-tank.js (ตัดวง import)

function thDate(d) { const p = String(d || '').split('-'); return p.length === 3 ? Number(p[2]) + '/' + Number(p[1]) + '/' + (Number(p[0]) + 543) : '–'; }
const baht = function (st) { return (st / 100).toLocaleString('th-TH', { maximumFractionDigits: 2 }); };
const lit = function (c) { return (c / 100).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
const nf = function (n) { return Number(n).toLocaleString('th-TH'); };
function ev(ctx, kind, text) { return wSet('rc_tg_outbox/ev_' + ctx.opHash.slice(0, 32) + '_' + kind, { text: text.slice(0, 3900), at: ctx.now, created_at: ctx.now, status: 'pending', by: ctx.actor.emp, tries: 0 }, { mustNotExist: true }); }
function truckOf(cfg, id) { return ((cfg && cfg.trucks) || []).find(function (t) { return t.id === id; }) || null; }
const plate = function (cfg, id) { const t = truckOf(cfg, id); return t ? oneLine(t.plate, 30) : '–'; };
const nameOf = function (e) { return e ? oneLine(e.nickname || e.name, 40) : '–'; };
const what = function (j) { return [j.job_type, j.material, j.label].map(function (x) { return oneLine(x, 60); }).filter(Boolean).join(' · '); };

// ปกติงานใหม่เด้งในแอปอย่างเดียว (19 ธ.ค. 69) · ใช้เฉพาะตอนสร้างข้อความเด้งไม่ได้
export function newJob(ctx, job, who) {
  const t = truckOf(ctx.cfg, job.truck_id);
  return ev(ctx, 'job', '🚚 งานใหม่\nคนขับ: ' + nameOf(who) + '\nรถ: ' + (t ? oneLine(t.plate, 30) + (t.size ? ' (' + oneLine(t.size, 20) + ')' : '') : '–') + '\nประเภท: ' + what(job) + '\nวันที่: ' + thDate(job.job_date));
}
export function voidJob(ctx, job, driver, reason) {
  return ev(ctx, 'void', '🗑️ ยกเลิกงาน\nคนยกเลิก: ' + oneLine(ctx.actor.name || '–', 40) + '\nของคนขับ: ' + nameOf(driver) + '\nรถ: ' + plate(ctx.cfg, job.truck_id) + '\nประเภท: ' + [oneLine(job.job_type), oneLine(job.label)].filter(Boolean).join(' · ') + '\nเหตุผล: "' + oneLine(reason, 120) + '"\nค่าเที่ยว: ' + (job.priced ? baht(job.price_st || 0) + ' บาท' : 'ยังไม่ได้ใส่ราคา') + '\nวันที่งาน: ' + thDate(job.job_date) + '\nคืนงานได้ที่หน้าเจ้าของ (งานทั้งหมด)');
}
// กติกาเหมาตามระยะ (4 ธ.ค. 69): ราคาเจ้าของถูกเปลี่ยนเป็นเหมา / คืนราคาเดิม · 1 ข้อความต่อใบต่อคำสั่ง (id มีเลขงาน)
const km1 = function (t) { return Number.isSafeInteger(t) ? (t / 10).toFixed(1) + ' กม.' : 'ยังไม่มีระยะ'; };
export function flatRelabel(ctx, j0, j, who) {
  return ev(ctx, 'flat_' + j.id, '🔁 เปลี่ยนเป็นงานเหมา (วันงานทั่วไป)\nคนขับ: ' + nameOf(who) + ' · รถ ' + plate(ctx.cfg, j.truck_id) + '\nงาน: ' + what(j) + ' · ' + thDate(j.job_date)
    + '\nระยะถนน: ' + km1(j.road_km_t) + ' (ไม่เกินเพดานเหมา)\nค่าเที่ยว: ' + baht(j0.price_st || 0) + ' → ' + baht(j.price_st || 0) + ' บาท' + (j.price_st ? '' : ' (เหมาใบแรกของวันได้ไปแล้ว)')
    + '\nราคาเดิมเก็บไว้ ถ้ายกเลิกงานทั่วไปหรือระยะเกิน ระบบคืนให้เอง');
}
export function flatRestore(ctx, j0, j, who) {
  return ev(ctx, 'unflat_' + j.id, '↩️ คืนราคาเดิม (ไม่เข้างานเหมาแล้ว)\nคนขับ: ' + nameOf(who) + ' · รถ ' + plate(ctx.cfg, j.truck_id) + '\nงาน: ' + what(j) + ' · ' + thDate(j.job_date)
    + '\nระยะถนน: ' + km1(j.road_km_t) + '\nค่าเที่ยว: ' + baht(j0.price_st || 0) + ' → ' + baht(j.price_st || 0) + ' บาท');
}
// เติมน้ำมันใหม่ · dup = เวลาของใบที่คนเดียวกัน รถเดียวกัน เลขไมล์+ยอดเท่ากัน ภายใน 30 นาที · minC = ลิตรต่ำผิดปกติ (ค่าตั้ง fuel_min_liters ×100)
// 19 ธ.ค. 69 คุณหลิงเลือก: รายการปกติไม่ส่ง (อยู่ในสรุป 17:00) · ส่งเฉพาะ ซ้ำ / ลิตรต่ำ / ระยะกระโดด (jump)
//   และใบที่สรุป 17:00 ไม่มีทางเห็น: ลงย้อนหลัง หรือลงตั้งแต่ 16:55 (สรุปอ่านเฉพาะน้ำมันของวันนั้น ครั้งเดียวต่อวัน · เผื่อ 5 นาทีกันบันทึกเสร็จหลังสรุปอ่าน)
export function newFuel(ctx, f, who, litersC, dist, dupAt, minC, jump) {
  const t7 = new Date(ctx.nowMs + 7 * 3600e3), missed = f.fuel_date !== t7.toISOString().slice(0, 10) || t7.getUTCHours() * 60 + t7.getUTCMinutes() >= 16 * 60 + 55;
  if (!dupAt && !jump && !(Number.isSafeInteger(minC) && litersC < minC) && !missed) return null;
  const tank = f.source === 'tank';
  let t = (tank ? '🛢️ เติมน้ำมันจากถังท่าทราย' : '⛽ เติมน้ำมัน') + '\nคนขับ: ' + nameOf(who) + '\nรถ: ' + plate(ctx.cfg, f.truck_id) + '\n';
  t += tank ? 'ปริมาณ: ' + lit(litersC) + ' ลิตร · ' + baht(f.amount_st) + ' บาท (' + baht(f.price_per_l_st) + ' บาท/ลิตร)' : 'เป็นเงิน: ' + baht(f.amount_st) + ' บาท · ' + lit(litersC) + ' ลิตร (' + baht(f.price_per_l_st) + ' บาท/ลิตร)';
  t += '\nเลขไมล์: ' + nf(f.odo) + (Number.isSafeInteger(dist) && dist > 0 ? ' · วิ่งมา ' + nf(dist) + ' กม.' : '') + '\nวันที่: ' + thDate(f.fuel_date);
  if (dupAt) t += '\n🚨 อาจเป็นรายการซ้ำ — คันนี้เพิ่งลงยอดเท่ากันไปเมื่อ ' + dupAt + ' น.\nถ้าซ้ำจริง ให้ยกเลิกออกให้เหลือใบเดียว';
  if (Number.isSafeInteger(minC) && litersC < minC) t += '\n🚨 ลิตรน้อยผิดปกติ (' + lit(litersC) + ' ลิตร)\nเช็กว่าใส่ราคาต่อลิตรผิดหรือเปล่า';
  if (jump) t += '\n🚨 ' + jump;
  return ev(ctx, 'fuel', t);
}
// แก้รายการเติมน้ำมัน: เฉพาะช่องที่มีผลกับเงิน/การเทียบ (รถ แหล่ง ยอด ราคาต่อลิตร เลขไมล์ วันที่) · ไม่เปลี่ยน = ไม่แจ้ง
export function editFuel(ctx, f0, f, who, litersC, minC) {
  const L = [];
  const src = function (s) { return s === 'tank' ? 'ถังท่าทราย' : 'ปั๊ม'; };
  if (f.truck_id !== f0.truck_id) L.push('รถ: ' + plate(ctx.cfg, f0.truck_id) + ' → ' + plate(ctx.cfg, f.truck_id));
  if (f.source !== f0.source) L.push('แหล่งเติม: ' + src(f0.source) + ' → ' + src(f.source));
  if (f.amount_st !== f0.amount_st) L.push('เป็นเงิน: ' + baht(f0.amount_st) + ' → ' + baht(f.amount_st) + ' บาท');
  if (f.price_per_l_st !== f0.price_per_l_st) L.push('ราคาต่อลิตร: ' + baht(f0.price_per_l_st) + ' → ' + baht(f.price_per_l_st) + ' บาท');
  if (f.odo !== f0.odo) L.push('เลขไมล์: ' + nf(f0.odo) + ' → ' + nf(f.odo));
  if (f.fuel_date !== f0.fuel_date) L.push('วันที่: ' + thDate(f0.fuel_date) + ' → ' + thDate(f.fuel_date));
  if (!L.length) return null;
  return ev(ctx, 'fuelfix', '✏️ แก้รายการเติมน้ำมัน\nคนขับ: ' + nameOf(who) + ' · ' + thDate(f.fuel_date) + '\nคนแก้: ' + oneLine(ctx.actor.name || '–', 40) + '\n' + L.join('\n') + '\nตอนนี้: ' + baht(f.amount_st) + ' บาท · ' + lit(litersC) + ' ลิตร' + (f.source === 'tank' ? ' 🛢️' : '') + (Number.isSafeInteger(minC) && litersC < minC ? '\n🚨 ลิตรน้อยผิดปกติ เช็กราคาต่อลิตรอีกที' : ''));
}
// ค่าตั้งลิตรต่ำผิดปกติ (เดิม fuel_min_liters = 5)
export function minLitersC(settings) { const n = Number(settings && settings.fuel_min_liters); return Math.round((Number.isFinite(n) && n >= 0 && n <= 1000 ? n : 5) * 100); }
